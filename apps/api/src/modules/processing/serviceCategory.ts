/** تصنيف محافظ للخدمات؛ لا يحتوي على وصول لقاعدة البيانات أو نشر. */
export type ServiceCategory = 'programming' | 'student' | 'awaiting_review' | 'unrelated';

function normalize(text: string): string {
  return text.normalize('NFKC')
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي')
    .replace(/[\u200b-\u200f\ufeff]/g, '').replace(/\s+/g, ' ').toLowerCase();
}

// Optional Arabic proclitics must precede a complete lexical match: never substring-match.
const word = (body: string) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:(?:و|ف)?(?:(?:ب|ك|ل)?(?:ال)?|لل))?(?:${body})(?![\\p{L}\\p{N}_])`, 'u');
const OBJECT = word('(?:ال)?موقع(?:ا|ات)?|(?:ال)?مواقع|(?:ال)?تطبيق(?:ا|ات)?|(?:ال)?نظام(?:ا|ات)?|(?:ال)?سكربت(?:ا|ات)?|(?:ال)?كود|(?:ال)?شفرة|(?:ال)?شفره|(?:ال)?برنامج(?:ا|ات)?|قواعد البيانات|قاعده بيانات|بوت(?:ات)?|software|websites?|apps?|applications?|scripts?|code');
const ACTION = word('(?:ال)?برمج(?:ة|ه|تها|ته)?|(?:ال)?تطوير|تطويره|تطويرها|(?:ال)?بناء|(?:ال)?انشاء|(?:ال)?تصميم|(?:ال)?تنفيذ|(?:ال)?اصلاح|(?:ال)?تصليح|(?:ال)?تعديل|develop(?:ment)?|build|create|fix|programming');
const PROJECT = word('مشروع(?:ات|ي|ك|ه)?');
const DESIGN = word('تصميم|تصاميم|تصميمات|designer|design');
const PROGRAMMER = word('مبرمج(?:ين|ة|ه)?|برمجي(?:ة|ه)?|مصمم(?:ين|ة|ه)?|فوتوشوب|photoshop|programmer|coding');
const ACADEMIC = word('(?:ال)?بحث(?:ا|ي|يه|ية|ين|ات)?|بحوث|ابحاث|(?:ال)?واجب(?:ا|ات)?|(?:ال)?تكليف(?:ا|ات)?|(?:ال)?تقرير(?:ا|ات)?|تقارير|(?:ال)?تلخيص|ملخص(?:ا|ات)?|(?:ال)?عرض(?:ا|ين)?|عروض|برزنتيشن|شرح|يشرح|مراجع(?:ة|ه|ات)|حل(?:ها|ه)?|presentation|presentations|homework|assignments?|research|reports?');
const ABOUT = /(?:بحث|بحوث|ابحاث|تقرير|تقارير|تلخيص|ملخص|واجب|تكليف|عرض|عروض|برزنتيشن|شرح)(?:\s+(?:تقديمي|بوربوينت|باوربوينت|اكاديمي|علمي)){0,2}\s+(?:عن|حول|في)\s+/u;
const GRADUATION = /مشروع(?:ات)?\s+(?:ال)?تخرج/u;
const THEORY = word('نظري(?:ة|ه)?|اكاديمي(?:ة|ه)?|theoretical|academic');
const NEGATED_SERVICE = /(?:لا|ليس|ليست|غير|بدون|دون|not|without)\s+(?:(?:اريد|نريد|احتاج|ابغي|مطلوب|اي|a|to)\s+){0,2}(?:برمج|تطوير|تنفيذ|تصميم|انشاء|اصلاح|موقع|تطبيق|نظام|سكربت|كود|بحث|تقرير|واجب|program|develop|build|research)/u;
const OFFER = /(?:اقدم|نقدم|نوفر|متوفر لدينا|اعرض خدمات|خدماتنا|لدي خبرة|انا مبرمج|مبرمج محترف|نبرمج|نصمم|our services|i offer)/u;
const REQUEST = word('(?:و|ف)?(?:مطلوب|احتاج|محتاج(?:ه|ة)?|ابغي|ابغا|ابي|اريد|نحتاج|ارغب|ابحث عن|مين يسوي|مين يحل|مين يشرح|مين يقدر|احد يساعدني|ياليت احد|احد يشرح|احد يحل|احد فاضي|فيه احد يعرف|التاكد من حل|متمكن من|need|needed|want|looking for)');
const ADMIN = /(?:رئيس القسم|اختبار(?:ات)? (?:ال)?بديل(?:ه|ة)?|نموذج تحويل|التسجيل)/u;
const STUDY_MATERIALS = /(?:امتحانات سابق(?:ه|ة)|تجميعات)/u;
const REVIEW_SOLUTION = /مراجع(?:ه|ة|ات).{0,60}حل|حل.{0,60}مراجع(?:ه|ة|ات)/u;
// These are provider offers or promotional calls, not requests from a customer.
const PROMOTION = /(?:(?:بيع|نوفر|متوفر|للبيع).{0,32}اشتراكات|اشتراكات.{0,32}(?:للبيع|جاهزه|اسعار)|متوفر حسابات|حسابات جاهزه|دوره مجانيه|دورة مجانية|مدرب(?: بمجال| قواعد| برمج)|شوفوا الفيديو|شاهدوا مشروعي|شاركونا رايكم|instant (?:bot|delivery)|reseller api|flash deals|auto.delivery bot|official full catalog)/u;

/** Negated demand is never eligible for live automatic publishing. */
export function hasNegatedServiceRequest(text: string, caption = ''): boolean {
  const value = normalize(`${text}\n${caption}`);
  return NEGATED_SERVICE.test(value) || /(?:^|\s)(?:ما|لا)\s+(?:ابي|ابغي|ابغا|اريد|احتاج|نحتاج)(?:\s|$)/u.test(value);
}

/** تنفيذ فعلي يتقدّم على الدراسة؛ ذكر التقنية كموضوع لبحث لا يعني تنفيذها. */
export function classifyServiceCategory(text: string, caption = ''): ServiceCategory {
  const value = normalize(`${text}\n${caption}`);
  if (!value.trim()) return 'unrelated';
  const object = OBJECT.test(value);
  const academic = ACADEMIC.test(value) || GRADUATION.test(value);
  const programmer = PROGRAMMER.test(value);
  const project = PROJECT.test(value);
  if (OFFER.test(value) || PROMOTION.test(value)) return 'unrelated';
  if (ADMIN.test(value) && !(object && ACTION.test(value) && REQUEST.test(value))) return 'unrelated';
  if (STUDY_MATERIALS.test(value) && !/(?:حل|يشرح|شرح|مدرس خصوصي)/u.test(value)) return 'unrelated';
  if (!object && !academic && !programmer && !project && !ACTION.test(value)) return REQUEST.test(value) ? 'awaiting_review' : 'unrelated';
  if (NEGATED_SERVICE.test(value)) return 'awaiting_review';
  if (!REQUEST.test(value) && !REVIEW_SOLUTION.test(value)) return 'unrelated';
  const about = ABOUT.exec(value);
  // Subject after "عن" does not become an implementation request. A separate,
  // explicit request in the remainder can still override the academic output.
  if (about) {
    const remainder = value.slice(about.index + about[0].length);
    const separate = /(?:،|,|;|؛|\sو|\sمع\s+|\sثم\s+)\s*(?:(احتاج|ابغي|اريد|مطلوب|نحتاج)\s+)?/gu;
    for (const match of remainder.matchAll(separate)) {
      const second = remainder.slice(match.index! + match[0].length);
      if ((ACTION.test(second) && OBJECT.test(second)) || PROGRAMMER.test(second)) {
        // Without an explicit second request it may still describe the research topic.
        return match[1] ? 'programming' : 'awaiting_review';
      }
      if (REQUEST.test(second)) return 'awaiting_review';
    }
    return 'student';
  }
  if ((object && ACTION.test(value)) || programmer || DESIGN.test(value) || (GRADUATION.test(value) && object && !THEORY.test(value))) return 'programming';
  if (academic && (!object || THEORY.test(value))) return 'student';
  return 'awaiting_review';
}
