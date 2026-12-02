// A placeholder matcher that works the same in every language without translating anything.
// It compares character bigrams, so it needs no word boundaries (Japanese, Chinese) and no stemming.
// Replace it with embeddings later; whatever replaces it must also compare text as spoken.

function chars(text: string): string[] {
  return [...text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')];
}

function grams(cs: string[], n: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + n <= cs.length; i++) out.add(cs.slice(i, i + n).join(''));
  return out;
}

/** The share of the query's bigrams found in the content, in 0..1. A one-character query compares single characters. */
export function relevance(query: string, content: string): number {
  const qs = chars(query);
  const n = Math.min(2, qs.length);
  if (n === 0) return 0;
  const q = grams(qs, n);
  const c = grams(chars(content), n);
  let hit = 0;
  for (const g of q) if (c.has(g)) hit++;
  return hit / q.size;
}
