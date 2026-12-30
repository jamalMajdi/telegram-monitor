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
import { query, withTransaction } from '../../db/pool.js';
import { classifyServiceCategory } from '../processing/serviceCategory.js';
import type { ServiceCategoryConfig } from '../processing/serviceCategoryConfig.js';
import { logger } from '../../lib/logger.js';
import type { PublishStore, RoutingCandidateRow } from './publishRepository.js';
import { classifyEligible, type AiGate } from './aiGate.js';
import { evaluateSmartFunnel } from './smartFunnel.js';
import { env } from '../../config/env.js';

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
  categoryConfig?: (userId: string) => Promise<ServiceCategoryConfig | null>;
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

    const profile = await this.deps.categoryConfig?.(input.userId);
    let classificationId = await this.deps.store.effectiveClassificationId(input.identityId);
    let selectedDestination: string | null = null;
    let manualClassificationId: string | null = null;
    if (profile) {
      const data = await query<{ message_text: string | null; caption: string | null; manual_id: string | null; is_repeat: boolean }>(
        `select c.message_text, c.caption, m.classification_id as manual_id, i.is_repeat
           from message_identity i join message_content c on c.identity_id=i.id and c.retention_expires_at > now()
           left join message_classification m on m.identity_id=i.id and m.origin='manual'
          where i.id=$1 and i.user_id=$2 and i.source_id=$3`, [input.identityId, input.userId, input.sourceId]);
      const row = data.rows[0];
      if (!row || row.is_repeat) return empty;
      // Hard deterministic rejection precedes even the ambiguous-category review path.
      // It remains enforced if the external AI gate is disabled or unavailable.
      const rule = evaluateSmartFunnel({ text: row.message_text ?? '', caption: row.caption ?? '' });
      if (rule.route === 'reject' && !(rule.reason === 'rules:block_short' &&
          classifyServiceCategory(row.message_text ?? '', row.caption ?? '') === 'awaiting_review')) {
        const rejected = await withTransaction(async (client) => {
          const locked = await client.query<{ publish_state: RoutingOutcome['publishState'] }>(
            'select publish_state from message_identity where id=$1 and user_id=$2 for update', [input.identityId, input.userId]);
          if (!locked.rowCount) return false;
          const existing = await client.query('select 1 from deliveries where identity_id=$1 limit 1', [input.identityId]);
          if (existing.rowCount) return false;
          await client.query(`update message_identity set ai_decision='reject', ai_category=$2, ai_provider='rules',
            ai_reason=$3, ai_confidence=null, ai_latency_ms=0, review_state='none', publish_state='rejected_by_ai'
            where id=$1`, [input.identityId, rule.category, rule.reason]);
          return true;
        });
        return rejected ? { ...empty, publishState: 'rejected_by_ai' } : empty;
      }
      manualClassificationId = row.manual_id;
      const category = manualClassificationId === profile.programmingClassificationId ? 'programming'
        : manualClassificationId === profile.studentClassificationId ? 'student'
        : manualClassificationId ? 'awaiting_review' : classifyServiceCategory(row.message_text ?? '', row.caption ?? '');
      if (category === 'unrelated') return empty;
      if (category === 'awaiting_review') {
        await withTransaction(async (client) => {
          const locked = await client.query<{ publish_state: string }>('select publish_state from message_identity where id=$1 and user_id=$2 for update', [input.identityId, input.userId]);
          if (!locked.rowCount || locked.rows[0]?.publish_state === 'rejected_by_ai') return;
          const existing = await client.query('select 1 from deliveries where identity_id=$1 limit 1', [input.identityId]);
          if (!existing.rowCount) await client.query("update message_identity set review_state='needs_review', publish_state='awaiting_review' where id=$1", [input.identityId]);
        });
        return { ...empty, publishState: 'awaiting_review' };
      }
      classificationId = category === 'programming' ? profile.programmingClassificationId : profile.studentClassificationId;
      selectedDestination = category === 'programming' ? profile.programmingDestinationId : profile.studentDestinationId;
    }
    let candidates = await this.deps.store.listRoutingCandidates({
      userId: input.userId,
      sourceId: input.sourceId,
      filterIds: input.matchedFilterIds,
      classificationId,
    });
    if (profile) candidates = candidates.filter((candidate) => candidate.destinationId === selectedDestination);
    if (candidates.length === 0) return empty;

    // Category is selected first. A provider failure is fallback_allow; a real
    // disagreement about intent is reviewable rather than silently discarded.
    const ai = this.deps.aiGate?.enabled ? await classifyEligible(this.deps.aiGate, input.userId, input.identityId) : null;
    const aiDisagrees = Boolean(profile && ai?.decision === 'reject' &&
      (ai.provider !== 'rules' || ai.reason === 'rules:block_ad'));
    let unsafeFallback = false;
    if (ai?.decision === 'fallback_allow') {
      const data = await query<{ message_text: string | null; caption: string | null }>(
        `select c.message_text,c.caption from message_content c join message_identity i on i.id=c.identity_id
         where i.id=$1 and i.user_id=$2 and c.retention_expires_at > now()`, [input.identityId, input.userId]);
      const row = data.rows[0];
      const category = row ? classifyServiceCategory(row.message_text ?? '', row.caption ?? '') : 'unrelated';
      unsafeFallback = category !== 'programming' && category !== 'student';
    }
    let plan = planDeliveries(candidates, {
      resolvedTemplateId: context.resolvedTemplateId,
      messageNeedsReview: context.reviewState === 'needs_review' || aiDisagrees || unsafeFallback,
    });

    const createdIds: string[] = [];
    const outcome = await withTransaction(async (client) => {
      let created = 0;
      let reviewRequested = 0;
      // Serialize matching hashes across different identities. The earlier is_repeat
      // lookup alone cannot prevent simultaneous first-time processing races.
      await client.query(`select pg_advisory_xact_lock(hashtextextended(i.user_id::text || ':' || i.content_hash, 0))
        from message_identity i where i.id=$1 and i.user_id=$2 and i.content_hash is not null`, [input.identityId, input.userId]);
      const repeat = await client.query<{ duplicate: boolean }>(`select (i.is_repeat or exists (
        select 1 from message_identity other join deliveries d on d.identity_id=other.id
         where other.user_id=i.user_id and other.id<>i.id and other.content_hash=i.content_hash
           and other.first_seen_at > now() - make_interval(days => $3::int)
      )) as duplicate from message_identity i where i.id=$1 and i.user_id=$2`, [input.identityId, input.userId, env.DEDUP_WINDOW_DAYS]);
      if (repeat.rows[0]?.duplicate) {
        await client.query('update message_identity set is_repeat=true where id=$1 and user_id=$2', [input.identityId, input.userId]);
        return { created, reviewRequested, publishState: 'not_routed' as const };
      }
      if (profile) {
        const locked = await client.query<{ publish_state: RoutingOutcome['publishState']; review_state: string }>(
          'select publish_state, review_state::text from message_identity where id=$1 and user_id=$2 for update', [input.identityId, input.userId]);
        if (!locked.rowCount) throw new Error('identity_not_found');
        const current = locked.rows[0]!;
        if (current.publish_state === 'rejected_by_ai') return { created, reviewRequested, publishState: 'rejected_by_ai' as const };
        const existing = await client.query('select 1 from deliveries where identity_id=$1 limit 1', [input.identityId]);
        if (existing.rowCount) return { created, reviewRequested, publishState: current.publish_state };
        const manual = await client.query<{ classification_id: string }>("select classification_id from message_classification where identity_id=$1 and origin='manual'", [input.identityId]);
        if ((manual.rows[0]?.classification_id ?? null) !== manualClassificationId) {
          return { created, reviewRequested, publishState: current.publish_state };
        }
        plan = planDeliveries(candidates, { resolvedTemplateId: context.resolvedTemplateId, messageNeedsReview: current.review_state === 'needs_review' || aiDisagrees || unsafeFallback });
        if (aiDisagrees || unsafeFallback) await client.query("update message_identity set review_state='needs_review' where id=$1", [input.identityId]);
      }
      if (ai) {
        // Lock the identity and don't change an already-created delivery on reprocessing.
        const locked = await client.query<{publish_state: string}>('select publish_state from message_identity where id=$1 and user_id=$2 for update', [input.identityId, input.userId]);
        if (!locked.rowCount) throw new Error('identity_not_found');
        if (locked.rows[0]?.publish_state === 'rejected_by_ai') return { created: 0, reviewRequested: 0, publishState: 'rejected_by_ai' as const };
        const existing = await client.query('select 1 from deliveries where identity_id=$1 and user_id=$2 limit 1', [input.identityId, input.userId]);
        if (existing.rowCount) return { created: 0, reviewRequested: 0, publishState: context.reviewState === 'needs_review' ? 'awaiting_review' as const : 'routed' as const };
        await client.query(`update message_identity set ai_decision=$3, ai_category=$4, ai_provider=$5, ai_reason=$6, ai_latency_ms=$7, ai_confidence=$8,
          publish_state=case when $3='reject' and ($5='rules' or not $9::boolean) then 'rejected_by_ai' else publish_state end
          where id=$1 and user_id=$2`, [input.identityId, input.userId, ai.decision, ai.category, ai.provider, ai.reason, ai.latencyMs, ai.confidence, Boolean(profile)]);
        if (ai.decision === 'reject' && (!profile || ai.provider === 'rules')) return { created: 0, reviewRequested: 0, publishState: 'rejected_by_ai' as const };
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
