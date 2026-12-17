import { Platform } from 'react-native';
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import type { LlamaContext } from 'llama.rn';
import { ChatMessage, SLOT_SCHEMA } from './commentBuilder';

/**
 * The language model runs on the phone (llama.rn = llama.cpp). It is a native module: Expo Go and the web build do
 * not have it, so load it defensively -- without it the "Write with AI" button simply does not appear.
 */
type LlamaModule = typeof import('llama.rn');
let llama: LlamaModule | null = null;
if (Platform.OS !== 'web') {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    llama = require('llama.rn') as LlamaModule;
  } catch {
    llama = null;
  }
}
export const aiCommentAvailable = llama !== null;
if (__DEV__) console.log(`[AI comment] on-device model library ${aiCommentAvailable ? 'loaded' : 'NOT available (Expo Go / web)'}`);

/**
 * Qwen2.5 1.5B Instruct, 4-bit (Apache-2.0). Small enough for a mid-range phone (about 1.5 GB of memory while
 * writing), good at following a JSON schema. Downloaded once on first use, not shipped inside the APK.
 */
export const MODEL = {
  name: 'Qwen2.5 1.5B Instruct',
  url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
  fileName: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
  bytes: 1117320736,
};

function modelDir(): Directory {
  return new Directory(Paths.document, 'ai-models');
}
function modelFile(): File {
  return new File(modelDir(), MODEL.fileName);
}

export function isModelDownloaded(): boolean {
  try {
    const f = modelFile();
    return f.exists && f.size === MODEL.bytes;
  } catch {
    return false;
  }
}

/** Free space check before a 1.1 GB download (keeps 300 MB spare for photos). */
export function hasRoomForModel(): boolean {
  try {
    return Paths.availableDiskSpace > MODEL.bytes + 300 * 1024 * 1024;
  } catch {
    return true;
  }
}

const CHUNK_BYTES = 8 * 1024 * 1024;
const partFile = () => new File(modelDir(), `${MODEL.fileName}.part`);
const chunkFile = () => new File(modelDir(), `${MODEL.fileName}.chunk`);

/** How much of the model is already on the phone (0..1) -- an earlier download that stopped part-way is kept. */
export function downloadedFraction(): number {
  if (isModelDownloaded()) return 1;
  try {
    const part = partFile();
    return part.exists ? Math.min(1, (part.size ?? 0) / MODEL.bytes) : 0;
  } catch {
    return 0;
  }
}

/**
 * Downloads the model in 8 MB pieces (HTTP Range requests) appended to a ".part" file, so on a slow or patchy
 * connection a dropped piece is simply retried, and closing the app or losing signal only loses the current piece:
 * the next tap carries on from where it stopped. Only a complete, correctly sized file becomes the model.
 */
export async function downloadModel(onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<void> {
  const dir = modelDir();
  dir.create({ idempotent: true, intermediates: true });
  const part = partFile();
  if (!part.exists) part.create();
  let have = part.size ?? 0;
  if (have > MODEL.bytes) {
    part.delete();
    part.create();
    have = 0;
  }
  const chunk = chunkFile();
  let failures = 0;
  while (have < MODEL.bytes) {
    if (signal?.aborted) throw new Error('Download cancelled.');
    const end = Math.min(have + CHUNK_BYTES, MODEL.bytes) - 1;
    try {
      if (chunk.exists) chunk.delete();
      const from = have;
      await File.downloadFileAsync(MODEL.url, chunk, {
        headers: { Range: `bytes=${from}-${end}` },
        idempotent: true,
        signal,
        onProgress: ({ bytesWritten }) => onProgress(Math.min(1, (from + bytesWritten) / MODEL.bytes)),
      });
      const bytes = await chunk.bytes();
      if (bytes.length !== end - from + 1) throw new Error(`Got ${bytes.length} bytes instead of ${end - from + 1}.`);
      const handle = part.open(FileMode.ReadWrite);
      try {
        handle.offset = from;
        handle.writeBytesSync(bytes);
      } finally {
        handle.close();
      }
      have = from + bytes.length;
      failures = 0;
      onProgress(have / MODEL.bytes);
    } catch (e) {
      if (signal?.aborted) throw e;
      failures += 1;
      if (failures >= 8) {
        throw new Error(
          `The connection keeps dropping (stopped at ${Math.round((have / MODEL.bytes) * 100)}%). Tap Write with AI again later -- it carries on from there.`,
        );
      }
      await new Promise((r) => setTimeout(r, Math.min(30000, 3000 * failures)));
    }
  }
  if (chunk.exists) chunk.delete();
  if (part.size !== MODEL.bytes) {
    part.delete();
    throw new Error('The AI model download was corrupted. Tap Write with AI to download it again.');
  }
  const final = modelFile();
  if (final.exists) final.delete();
  await part.move(final);
}

/** Frees the 1.1 GB file (e.g. from Settings). */
export async function deleteModel(): Promise<void> {
  await releaseContext();
  for (const f of [modelFile(), partFile(), chunkFile()]) if (f.exists) f.delete();
}

// The model takes a few seconds and ~1.5 GB of memory to load, so keep it loaded while the inspector is writing
// notes, and let it go after two quiet minutes so the camera and the rest of the app get the memory back.
const IDLE_MS = 2 * 60 * 1000;
let contextPromise: Promise<LlamaContext> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

function getContext(): Promise<LlamaContext> {
  if (!llama) return Promise.reject(new Error('Write with AI needs the installed app (not Expo Go).'));
  if (!contextPromise) {
    contextPromise = llama
      .initLlama({ model: modelFile().uri, n_ctx: 2048, n_gpu_layers: 0, use_mlock: false })
      .catch((e: unknown) => {
        contextPromise = null;
        throw e;
      });
  }
  return contextPromise;
}

async function releaseContext(): Promise<void> {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  const p = contextPromise;
  contextPromise = null;
  if (p) {
    try {
      await (await p).release();
    } catch {
      // already released
    }
  }
}

function scheduleRelease() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => void releaseContext(), IDLE_MS);
}

/** Runs the model on the prompt; the reply is JSON constrained to SLOT_SCHEMA. */
export async function runCommentModel(messages: ChatMessage[]): Promise<string> {
  if (idleTimer) clearTimeout(idleTimer);
  try {
    const ctx = await getContext();
    const res = await ctx.completion({
      messages,
      jinja: true,
      response_format: { type: 'json_schema', json_schema: { strict: true, schema: SLOT_SCHEMA } },
      n_predict: 400,
      temperature: 0.2,
    });
    return res.text;
  } finally {
    scheduleRelease();
  }
}
