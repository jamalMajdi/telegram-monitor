/** Deterministic rules over eligible messages only. Never logs or stores original content. */
export const FUNNEL_LOW_THRESHOLD = 0;
export const FUNNEL_HIGH_THRESHOLD = 5;
const MAX_SCORE_GROUPS = 4;

/** Normalize for matching only, never alter the original published message. */
export function normalizeArabic(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/(?:https?:\/\/|www\.)\S+/giu, ' ')
    .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/gu, '')
    .replace(/[أإآٱ]/gu, 'ا').replace(/[ىي]/gu, 'ي').replace(/ة/gu, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/gu, ' ').trim();
}
const expression = (s: string) => new RegExp(`(?:^| )(?:و|ف)?(?:(?:ب|ك|ل)?(?:ال)?|لل)(?:${s})(?= |$)`, 'u');
const any = (patterns: RegExp[], text: string) => patterns.some(p => p.test(text));
const scoreMatches = (patterns: RegExp[], text: string) => Math.min(MAX_SCORE_GROUPS, patterns.filter(p => p.test(text)).length);

const ads = [
  'تاهيل شامل', 'نقدم خدمات', 'للتواصل واتساب',
  'نقدم خدمه', 'اقدم خدمات', 'اقدم خدمه', 'متوفر لدينا', 'اتواصل واتساب', 'خدمات طلابيه', 'حل واجبات باسعار',
].map(expression);
const medical = /(?:عذر طبي|تقرير طبي|تطبيق صحتي|سكليف)/u;
const medicalCommercial = /(?:متوفر|اصدار|نصدر|سكليف|تواصل خاص|واتس|سعر|اسعار|فوري|معتمد)/u;
const phoneOffer = [
  'نقدم', 'اقدم', 'نوفر', 'متوفر', 'متوفره', 'اسعار', 'باسعار', 'للبيع', 'للتواصل',
  'راسلني', 'اعلان', 'خصم', 'للطلب', 'لدينا', 'نحل', 'احل', 'اصمم', 'نسوي', 'اسوي',
].map(expression);
const serviceGroups = [
  'مشروع(?:ات|ي|ك|ه)?|بروجكت(?:ات)?', 'بحث(?:ي|ك|ه|وث)?', 'واجب(?:ات|ي|ك|ه)?|اسايمنت(?:ات)?',
  'كويز(?:ات)?|اختبار(?:ات|ي)?', 'برمجه|مبرمج(?:ه|ين)?|كود(?:ات)?|جافا|بايثون',
  'بوربوينت|باوربوينت|عرض تقديمي|عروض تقديميه', 'تقرير(?:ات|ي)?', 'تصميم|مصمم(?:ه|ين)?',
  'شرح|يشرح|مدرس(?:ه)?|خصوصي', 'تلخيص|ترجمه', 'موقع|تطبيق|نظام|قواعد البيانات|بوت(?:ات)?', 'فوتوشوب|photoshop', 'مراجعه|مراجعات',
].map(expression);
const intentGroups = [
  'ابي|ابغي|احتاج|محتاج(?:ه)?|اريد|ارغب', 'مين يحل|مين يسوي|مين يشرح|ياليت احد|احد يساعدني|احد يشرح|احد يحل|احد فاضي|مين يقدر|فيه احد يعرف|التاكد من حل|متمكن من',
  'مطلوب|متوهق(?:ه)?|فزعه|ابحث عن|كم تسوون|ابغا',
].map(expression);
const target = ['احد|شخص|مدرس(?:ه)?|معلم(?:ه)?|مبرمج(?:ه)?|مصمم(?:ه)?'].map(expression);
const execution = ['يحل|يسوي|يشرح|ينفذ|يعمل|يبرمج|يصمم|يساعدني|ساعدني|مين يحل|مين يسوي|مين يشرح'].map(expression);
const directRequestAction = ['برمجه|تطوير|انشاء|تصميم|تنفيذ|اصلاح|حل(?:ها)?|متمكن من'].map(expression);
const profession = ['مبرمج(?:ه)?|مصمم(?:ه)?|مدرس خصوصي|مدرسه خصوصيه'].map(expression);
const negatives = [
  'حرمان|الحرمان', 'غياب|الغياب', 'بانر|البانر', 'حذف واضافه|الحذف والاضافه',
  'تغيير التخصص|تغير التخصص|التخصص|تحويل', 'مكافاه|المكافاه', 'قبول|القبول|رفض',
  'مسائي|المسائي|ابشر', 'قيد التنفيذ|بالمثبته|المثبته', 'ارسلي ايميل|ارسلي ايميل للدكتور',
  'رئيس القسم|متي يفتح|متي يتقفل|كيف اعرف|كم درجه', 'التسجيل|تسجيل|مواعيد التسجيل',
].map(expression);
const negatedIntent = ['ما ابي','لا ابي','ما احتاج','لا احتاج','لا ابغي','ما ابغي'].map(expression);
export type FunnelResult =
  | { route: 'keep' | 'reject'; score: number; category: 'student_request' | 'tech_request' | 'advertiser' | 'chatter' | 'other'; reason: string }
  | { route: 'ai'; score: number; reason: 'rules:gray' };
export function evaluateSmartFunnel(input: {text: string; caption: string}, thresholds = {low:FUNNEL_LOW_THRESHOLD, high:FUNNEL_HIGH_THRESHOLD}): FunnelResult {
  if (!Number.isInteger(thresholds.low) || !Number.isInteger(thresholds.high) || thresholds.low >= thresholds.high) throw new Error('invalid_funnel_thresholds');
  const raw = `${input.text}\n${input.caption}`;
  const text = normalizeArabic(raw);
  const words = text.split(' ').filter(w => /\p{L}/u.test(w));
  if (words.length < 3) return {route:'reject', score:0, category:'other', reason:'rules:block_short'};
  const numberText = raw.normalize('NFKC').replace(/[٠-٩۰-۹]/gu, c => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c) >= 0 ? '٠١٢٣٤٥٦٧٨٩'.indexOf(c) : '۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));
  const phone = /(?:\+?966[\s().-]*5(?:[\s().-]*\d){8}|(?:^|\D)05(?:[\s().-]*\d){8})(?!\d)/u.test(numberText);
  if (any(ads,text) || (medical.test(text) && medicalCommercial.test(text)) || (phone && any(phoneOffer,text))) return {route:'reject',score:0,category:'advertiser',reason:'rules:block_ad'};
  const services = scoreMatches(serviceGroups,text), intents = scoreMatches(intentGroups,text), admin = scoreMatches(negatives,text);
  const rawScore = services*2 + intents*3 - admin*4;
  // Cap ambiguous/high-risk signals below HIGH: many service keywords alone do not prove demand.
  const eligibleHigh = services > 0 && intents > 0 && ((any(target,text) && any(execution,text)) || any(profession,text) || any(directRequestAction,text) || any(['مين يحل','مين يسوي','مين يشرح','احد يساعدني'].map(expression),text)) && admin === 0 && !any(negatedIntent,text) && !phone && !any(phoneOffer,text);
  const score = eligibleHigh ? rawScore : Math.min(rawScore, thresholds.high - 1);
  if (score >= thresholds.high) {
    const category = expression('برمجه|مبرمج(?:ه|ين)?|كود(?:ات)?|جافا|بايثون|موقع|تطبيق').test(text) ? 'tech_request' : 'student_request';
    return {route:'keep',score,category,reason:`rules:high_score:${score}`};
  }
  if (score <= thresholds.low) return {route:'reject',score,category:admin ? 'chatter':'other',reason:`rules:low_score:${score}`};
  return {route:'ai',score,reason:'rules:gray'};
}
