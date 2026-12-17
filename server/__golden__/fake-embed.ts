// A deterministic stand-in for the MiniLM embedding model, for the
// characterisation suites only. Words are hashed into a fixed number of
// buckets and the vector is normalised, so texts sharing words score higher —
// enough for retrieval to make real, repeatable choices without a download.

const DIM = 384;

function hash(word: string): number {
  let h = 2166136261;
  for (let i = 0; i < word.length; i++) {
    h ^= word.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % DIM;
}

export function fakeEmbed(text: string): Float32Array {
  const v = new Float32Array(DIM);
  for (const w of text.toLowerCase().match(/[a-z0-9-]+/g) ?? []) v[hash(w)] += 1;
  let norm = 0;
  for (let i = 0; i < DIM; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < DIM; i++) v[i] /= norm;
  return v;
}
