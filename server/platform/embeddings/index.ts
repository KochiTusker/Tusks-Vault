import { pipeline, env } from "@huggingface/transformers";
import fs from "fs";
import { MODELS_CACHE_DIR } from "../paths";

// Local model cache lives inside the repo (models/ is gitignored). Keeps the
// user's ~/.cache clean and makes "delete the install" a single-folder action.
if (!fs.existsSync(MODELS_CACHE_DIR)) fs.mkdirSync(MODELS_CACHE_DIR, { recursive: true });
env.cacheDir = MODELS_CACHE_DIR;
env.allowLocalModels = true;
env.allowRemoteModels = true;
// `useBrowserCache` only matters in browser builds; harmless to set false here.
(env as any).useBrowserCache = false;

export const EMBEDDING_MODEL = "Xenova/all-MiniLM-L6-v2";
export const EMBEDDING_DIM = 384;

let extractorPromise: Promise<any> | null = null;

async function getExtractor(): Promise<any> {
  if (!extractorPromise) {
    console.log(`[embeddings] Loading ${EMBEDDING_MODEL} (first call may download ~25 MB)...`);
    extractorPromise = pipeline("feature-extraction", EMBEDDING_MODEL).then(p => {
      console.log("[embeddings] Model ready");
      return p;
    });
  }
  return extractorPromise;
}

// The last few texts embedded, so one question is embedded once even though
// both the vault selection and the clarification lookup ask for it. The model
// is deterministic, so a remembered vector is the vector it would compute.
// Kept small: this saves repeats within a question, not a corpus.
const RECENT_LIMIT = 32;
const recent = new Map<string, Promise<Float32Array>>();

export async function embed(text: string): Promise<Float32Array> {
  if (!text || !text.trim()) throw new Error("embed(): empty input");
  let vector = recent.get(text);
  if (vector) {
    recent.delete(text); // most recently used goes last
  } else {
    vector = computeEmbedding(text);
    // A failure is not remembered: the next call tries again.
    vector.catch(() => recent.get(text) === vector && recent.delete(text));
    if (recent.size >= RECENT_LIMIT) recent.delete(recent.keys().next().value as string);
  }
  recent.set(text, vector);
  // A copy each time, so one caller changing its vector cannot change another's.
  return new Float32Array(await vector);
}

async function computeEmbedding(text: string): Promise<Float32Array> {
  const extractor = await getExtractor();
  const out = await extractor(text, { pooling: "mean", normalize: true });
  // `out.data` is a TypedArray (Float32Array). Copy so consumers can't mutate
  // the pipeline's internal buffer.
  return new Float32Array(out.data as Float32Array);
}

// Fire-and-forget warmup at server boot. The first real `embed()` call still
// awaits the same promise so there's no race; this just pulls the cold-start
// cost forward so the first Discord message isn't ~3-5 s slower.
export function warmupEmbeddings(): void {
  void getExtractor().catch(err => {
    console.error("[embeddings] Failed to load model:", err);
  });
}
