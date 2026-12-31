/** Bounded hashed-token Jaccard signatures; original text is never persisted here. */
import { createHash } from 'node:crypto';
import { normalizeArabic } from './normalization.js';
export const NEAR_DUPLICATE_THRESHOLD = 0.8;
export const NEAR_DUPLICATE_MIN_TOKENS = 10;
export const NEAR_DUPLICATE_MAX_TOKENS = 128;

export function nearDuplicateSignature(text: string, caption = ''): number[] | null {
  const clean = normalizeArabic(`${text} ${caption}`)
    .replace(/(?:https?:\/\/|www\.)\S+|t\.me\/\S+/giu, ' ')
    .replace(/@[\p{L}\p{N}_]+/gu, ' ')
    .replace(/[\p{N}]+/gu, ' ')
    .replace(/[^\p{L}]+/gu, ' ');
  const words = [...new Set(clean.split(/\s+/u).filter(word => word.length >= 3))];
  if (words.length < NEAR_DUPLICATE_MIN_TOKENS || words.length > NEAR_DUPLICATE_MAX_TOKENS) return null;
  const tokens = [...new Set(words.map(word => createHash('sha256').update(word).digest().readInt32BE(0)))].sort((a,b)=>a-b);
  return tokens.length >= NEAR_DUPLICATE_MIN_TOKENS ? tokens : null;
}

export function jaccardSimilarity(a: number[], b: number[]): number {
  const left = new Set(a), right = new Set(b);
  if (!left.size || !right.size) return 0;
  let common = 0; for (const item of left) if (right.has(item)) common++;
  return common / (left.size + right.size - common);
}
