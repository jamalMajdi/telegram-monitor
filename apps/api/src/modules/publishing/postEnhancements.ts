/** Deterministic, bounded post labels; never modifies or logs the source text. */
import { normalizeArabic } from '../processing/normalization.js';
import { effectiveAttributionMode, originalMessageUrl, sanitizeUsername, type AttributionInput } from './attribution.js';

export interface InlineButton { text: string; url: string }
export interface InlineKeyboard { inline_keyboard: InlineButton[][] }

const labels: [RegExp, string][] = [
  [/\bflutter\b|فلتر/u, '#Flutter'], [/\blaravel\b|لارافيل/u, '#Laravel'],
  [/\breact(?:js)?\b|رياكت/u, '#React'], [/\bpython\b|بايثون/u, '#Python'],
  [/(?:^|\s)(?:و|ف|ب|ل)?(?:ال)?(?:موقع|مواقع)(?=\s|$)/u, '#مواقع'], [/(?:^|\s)(?:ال)?تطبيق(?:ات)?(?=\s|$)/u, '#تطبيقات'],
  [/(?:^|\s)(?:ال)?تخرج(?=\s|$)/u, '#تخرج'], [/(?:^|\s)(?:ال)?واجب(?:ات)?(?=\s|$)/u, '#واجبات'],
  [/(?:^|\s)(?:ال)?تصميم(?=\s|$)|\bphotoshop\b|فوتوشوب/u, '#تصميم'],
];

export function postEnhancements(text: string, caption = ''): {priority: boolean; hashtags: string[]} {
  const normalized = normalizeArabic(`${text} ${caption}`).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const priority = /(?:^|\s)(?:و|ف)?(?:عاجل|اليوم|بمقابل|مدفوع|ميزانيه|ميزانية|مستعجل|فوري)(?=\s|$)/u.test(normalized);
  return {priority, hashtags: labels.filter(([pattern]) => pattern.test(normalized)).slice(0, 4).map(([, tag]) => tag)};
}

/** Respect the same attribution/username visibility controls as the existing footer. */
export function postKeyboard(input: AttributionInput, sourceIsChannel = true): InlineKeyboard | null {
  const mode = effectiveAttributionMode(input).mode;
  if (mode === 'off') return null;
  const rows: InlineButton[][] = [];
  if ((mode === 'sender' || mode === 'both') && input.config.showUsername) {
    const username = sanitizeUsername(input.sender.username);
    if (username) rows.push([{text:'💬 تواصل مع العميل',url:`https://t.me/${username}`}]);
  }
  if (mode === 'source' || mode === 'both') {
    const username = input.config.showUsername ? sanitizeUsername(input.source.username) : null;
    const url = username ? originalMessageUrl(input.source, true) : sourceIsChannel ? originalMessageUrl(input.source, false) : null;
    if (url) rows.push([{text:'🔗 الرسالة الأصلية',url}]);
  }
  return rows.length ? {inline_keyboard:rows} : null;
}
