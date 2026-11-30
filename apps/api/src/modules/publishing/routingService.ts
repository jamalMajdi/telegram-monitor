/**
 * محرك التوجيه (الدفعة 7-ب): من «رسالة معالَجة» إلى «تسليمات» بلا إرسال.
 *
 * قواعد معتمدة:
 * - **الوجهة هي وحدة التنفيذ (D05):** أي عدد من المسارات/الفلاتر المؤهلة لوجهة واحدة ⇒ تسليم واحد.
 * - **القالب (O02):** قالب المسار يتقدّم على القالب المحدَّد في المعالجة (مصدر/فلتر/تصنيف/افتراضي).
 * - **المراجعة (D01 + Q4):** طلب أي مسار مؤهل للمراجعة يُلزم الوجهة كلها، والرسالة الموسومة
 *   `needs_review` تُلزم المراجعة حتى لو كان المسار تلقائياً.
 * - **الذرّية:** إنشاء التسليمات وتحديث حالة النشر على الهوية في معاملة واحدة،
 *   مع `on conflict do nothing` على (الهوية، الوجهة) كخط دفاع أخير ضد إعادة المعالجة.
 * - لا نص منشور هنا: خطة الأجزاء والتنسيق في الدفعة 7-ج.
 */
import { withTransaction } from '../../db/pool.js';
import { logger } from '../../lib/logger.js';
import type { PublishStore, RoutingCandidateRow } from './publishRepository.js';
import { classifyEligible, type AiGate } from './aiGate.js';

export interface RoutingOutcome {
  destinations: number;
  deliveries: number;
  reviewRequested: number;
  publishState: 'not_routed' | 'routed' | 'awaiting_review' | 'rejected_by_ai';
}

interface PlannedDelivery {
  destinationId: string;
  routeId: string;
  templateId: string | null;
  reviewRequired: boolean;
  reviewReason: 'route' | 'message' | null;
}

export interface RoutingServiceDeps {
  store: Pick<
    PublishStore,
    | 'identityRoutingContext'
    | 'effectiveClassificationId'
    | 'listRoutingCandidates'
    | 'createDelivery'
    | 'setIdentityPublishState'
  >;
  /** مفتاح تشغيل من البيئة (TG_ROUTING_ENABLED). التعطيل يوقف إنشاء التسليمات فقط. */
  enabled: boolean;
  aiGate?: AiGate;
  /** مخطِّط الأجزاء (7-ج): يبني نص المنشور ويُثبّته. غيابه يعني تسليماً بلا أجزاء. */
  planner?: { plan(deliveryId: string, userId: string): Promise<{ ok: boolean; parts: number; reason?: string }> };
}

export class RoutingService {
  constructor(private readonly deps: RoutingServiceDeps) {}

  get enabled(): boolean {
    return this.deps.enabled;
  }

  /**
   * يوجّه رسالة معالَجة إلى وجهاتها. لا يرفع الخطأ أبداً: التوجيه لا يُسقط المعالجة،
   * وفشله يُعاد في النتيجة للتشخيص (نمط Q4 نفسه المستخدم في المعالجة).
   */
  async routeMessage(input: {
    userId: string;
    identityId: string;
    sourceId: string;
    matchedFilterIds: string[];
  }): Promise<RoutingOutcome> {
    const empty: RoutingOutcome = { destinations: 0, deliveries: 0, reviewRequested: 0, publishState: 'not_routed' };
    if (!this.deps.enabled) return empty;

    const context = await this.deps.store.identityRoutingContext(input.identityId, input.userId);
    if (!context) return empty;
    // An AI rejection cannot be bypassed by disabling the gate or retrying routing.
    if (context.publishState === 'rejected_by_ai') return { ...empty, publishState: 'rejected_by_ai' };

    const classificationId = await this.deps.store.effectiveClassificationId(input.identityId);
    const candidates = await this.deps.store.listRoutingCandidates({
      userId: input.userId,
      sourceId: input.sourceId,
      filterIds: input.matchedFilterIds,
      classificationId,
    });
    if (candidates.length === 0) return empty;

    // The gate runs only for matched, processed messages with at least one route.
    const ai = this.deps.aiGate?.enabled ? await classifyEligible(this.deps.aiGate, input.userId, input.identityId) : null;
    const plan = planDeliveries(candidates, {
      resolvedTemplateId: context.resolvedTemplateId,
      messageNeedsReview: context.reviewState === 'needs_review' || ai?.decision === 'fallback_review',
    });

    const createdIds: string[] = [];
    const outcome = await withTransaction(async (client) => {
      let created = 0;
      let reviewRequested = 0;
      if (ai) {
        // Lock the identity and don't change an already-created delivery on reprocessing.
        const locked = await client.query<{publish_state: string}>('select publish_state from message_identity where id=$1 and user_id=$2 for update', [input.identityId, input.userId]);
        if (!locked.rowCount) throw new Error('identity_not_found');
        if (locked.rows[0]?.publish_state === 'rejected_by_ai') return { created: 0, reviewRequested: 0, publishState: 'rejected_by_ai' as const };
        const existing = await client.query('select 1 from deliveries where identity_id=$1 and user_id=$2 limit 1', [input.identityId, input.userId]);
        if (existing.rowCount) return { created: 0, reviewRequested: 0, publishState: context.reviewState === 'needs_review' ? 'awaiting_review' as const : 'routed' as const };
        await client.query(`update message_identity set ai_decision=$3, ai_category=$4, ai_provider=$5, ai_reason=$6, ai_latency_ms=$7, ai_confidence=$8,
          publish_state=case when $3='reject' then 'rejected_by_ai' else publish_state end,
          review_state=case when $3='fallback_review' and review_state='none' then 'needs_review'::message_review_state else review_state end
          where id=$1 and user_id=$2`, [input.identityId, input.userId, ai.decision, ai.category, ai.provider, ai.reason, ai.latencyMs, ai.confidence]);
        if (ai.decision === 'reject') return { created: 0, reviewRequested: 0, publishState: 'rejected_by_ai' as const };
      }
      for (const item of plan) {
        const inserted = await this.deps.store.createDelivery({
          userId: input.userId,
          identityId: input.identityId,
          destinationId: item.destinationId,
          routeId: item.routeId,
          templateId: item.templateId,
          reviewRequired: item.reviewRequired,
          reviewReason: item.reviewReason,
          client,
        });
        if (inserted) {
          created += 1;
          createdIds.push(inserted);
          if (item.reviewRequired) reviewRequested += 1;
        }
      }
      // حالة النشر على الهوية مشتقة من الخطة لا من عدد الصفوف المُدرجة (إعادة المعالجة لا تغيّر الحالة).
      const anyReview = plan.some((item) => item.reviewRequired);
      const publishState = anyReview ? 'awaiting_review' : 'routed';
      await this.deps.store.setIdentityPublishState(input.identityId, publishState, client);
      return { created, reviewRequested, publishState } as const;
    });

    // التخطيط بعد تثبيت التسليمات: فشله يُغلق التسليم بسببه ولا يُسقط التوجيه.
    if (this.deps.planner) {
      for (const deliveryId of createdIds) {
        try {
          await this.deps.planner.plan(deliveryId, input.userId);
        } catch (err) {
          logger.error(
            { deliveryId, err: (err as Error).message },
            'فشل تخطيط أجزاء التسليم — يبقى التسليم قابلاً لإعادة التخطيط',
          );
        }
      }
    }

    if (outcome.created > 0) {
      logger.info(
        { identityId: input.identityId, destinations: plan.length, created: outcome.created },
        'أُنشئت تسليمات نشر',
      );
    }
    return {
      destinations: plan.length,
      deliveries: outcome.created,
      reviewRequested: outcome.reviewRequested,
      publishState: outcome.publishState,
    };
  }
}

/**
 * تخطيط التسليمات: تجميع المرشّحين حسب الوجهة، واختيار قرار واحد لكل وجهة.
 * المرشّحون مرتَّبون في الاستعلام بحسب `created_at`، فأول مرشّح للوجهة هو صاحب القالب
 * (كسر تعادل حتمي: الأقدم أولاً).
 */
export function planDeliveries(
  candidates: RoutingCandidateRow[],
  context: { resolvedTemplateId: string | null; messageNeedsReview: boolean },
): PlannedDelivery[] {
  const byDestination = new Map<string, PlannedDelivery>();
  for (const candidate of candidates) {
    const existing = byDestination.get(candidate.destinationId);
    const routeWantsReview = candidate.publishMode === 'review';
    if (!existing) {
      const reviewRequired = routeWantsReview || context.messageNeedsReview;
      byDestination.set(candidate.destinationId, {
        destinationId: candidate.destinationId,
        routeId: candidate.routeId,
        templateId: candidate.templateId ?? context.resolvedTemplateId,
        reviewRequired,
        reviewReason: reviewRequired ? (context.messageNeedsReview ? 'message' : 'route') : null,
      });
      continue;
    }
    // مسار آخر إلى الوجهة نفسها: لا يغيّر القالب، لكن طلبه للمراجعة يُلزم الوجهة كلها.
    if (routeWantsReview && !existing.reviewRequired) {
      existing.reviewRequired = true;
      existing.reviewReason = 'route';
    }
  }
  return [...byDestination.values()];
}
