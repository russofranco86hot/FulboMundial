/**
 * Voz del relator con Gemini TTS (docs: aistudio.google.com/docs/speech-generation y la referencia
 * de la API: api-reference/interactions-api/create-interaction).
 *
 * - POST v1beta/interactions, modelo gemini-3.8-flash-tts, WAV 24 kHz mono.
 * - La voz va en generation_config.structured_speech_config (referencia de la API). La guía de voz
 *   muestra generation_config.speech_config: si la API rechaza un formato (400), se prueba el otro.
 * - La entonación se dirige con speech_metadata.style (no se lee en voz alta).
 * - Los relatos largos se parten en fragmentos por oración (en paralelo): cada pedido es corto y
 *   no se pasa del tiempo máximo de respuesta.
 */
import { cleanAudioText, type ChronicleStyle } from "./ai-chronicle";

export const RELATOR_TTS_MODEL = "gemini-3.8-flash-tts";
/** Si el principal está saturado (503/429), se usa el hermano liviano (mismo formato). */
export const RELATOR_TTS_MODELS = [RELATOR_TTS_MODEL, "gemini-3.8-flash-lite-tts"] as const;
const RETRY_DELAYS_MS = [600, 1800];
const RETRYABLE = new Set([429, 500, 503]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAX_CHUNK_CHARS = 650;
const MAX_TOTAL_CHARS = 2600;

/** Tonos de voz que puede elegir el usuario. */
export const RELATOR_VOICES = {
  exaltado: { voice: "Fenrir", label: "Exaltado" },
  grave: { voice: "Algenib", label: "Grave de radio" },
  clasico: { voice: "Gacrux", label: "Clásico" },
  canchero: { voice: "Puck", label: "Canchero" },
  periodista: { voice: "Charon", label: "Periodista" },
} as const;
export type RelatorVoiceId = keyof typeof RELATOR_VOICES;

const DEFAULT_VOICE: Record<ChronicleStyle, RelatorVoiceId> = {
  relator: "exaltado",
  picante: "canchero",
  periodista: "periodista",
};

const VARIETY =
  " Con mucha variación de tono, énfasis y ritmo: sube y baja la voz, acelera en las jugadas y explota en los goles; nada monótono.";

const STYLE_TEXT: Record<ChronicleStyle, string> = {
  relator:
    "Relator de fútbol argentino de radio, acento rioplatense bien marcado, exaltado y apasionado, " +
    "a ritmo muy rápido como en los últimos minutos de una final, grita los goles estirando la o." + VARIETY,
  picante:
    "Relator argentino canchero y burlón, acento rioplatense, ritmo rápido y gracioso, " +
    "tono de gastada de vestuario entre amigos, con risas cortas." + VARIETY,
  periodista:
    "Periodista deportivo argentino épico y dramático, acento rioplatense, voz grave y cinematográfica, " +
    "ritmo ágil, pausas con suspenso antes de los momentos clave." + VARIETY,
};

export type SpeechConfigFormat = "structured" | "legacy";

export function resolveVoice(style: ChronicleStyle, voiceId?: string | null): string {
  const id = (voiceId && voiceId in RELATOR_VOICES ? voiceId : DEFAULT_VOICE[style] ?? "exaltado") as RelatorVoiceId;
  return RELATOR_VOICES[id].voice;
}

export function relatorTtsRequest(
  text: string,
  style: ChronicleStyle = "relator",
  opts: { voiceId?: string | null; format?: SpeechConfigFormat; model?: string } = {}
) {
  const voice = resolveVoice(style, opts.voiceId);
  const generation_config =
    opts.format === "legacy"
      ? { speech_config: [{ voice }] }
      : { structured_speech_config: [{ voice }] };
  return {
    model: opts.model ?? RELATOR_TTS_MODEL,
    input: [
      {
        type: "user_input",
        content: [
          {
            type: "text",
            text,
            annotations: [{ type: "speech_metadata", style: STYLE_TEXT[style] ?? STYLE_TEXT.relator }],
          },
        ],
      },
    ],
    response_format: { type: "audio", mime_type: "audio/wav" },
    generation_config,
  };
}

/** Extrae el audio (base64) de la respuesta: `output_audio.data` o el último audio de `steps`. */
export function extractAudioBase64(json: unknown): string | null {
  const j = json as {
    output_audio?: { data?: string };
    steps?: { type?: string; content?: { type?: string; data?: string }[] }[];
  };
  if (j?.output_audio?.data) return j.output_audio.data;
  let last: string | null = null;
  for (const step of j?.steps ?? []) {
    if (step.type !== "model_output") continue;
    for (const c of step.content ?? []) if (c.type === "audio" && c.data) last = c.data;
  }
  return last;
}

/** Parte el texto en fragmentos de hasta `max` caracteres respetando oraciones. */
export function splitForTts(text: string, max = MAX_CHUNK_CHARS): string[] {
  const sentences = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?¡¿…])\s+/);
  const out: string[] = [];
  let cur = "";
  for (const sRaw of sentences) {
    let s = sRaw;
    while (s.length > max) {
      // Oración larguísima: se corta en la última coma o espacio antes del límite.
      const cut = Math.max(s.lastIndexOf(", ", max), s.lastIndexOf(" ", max));
      const at = cut > max / 2 ? cut + 1 : max;
      if (cur) out.push(cur), (cur = "");
      out.push(s.slice(0, at).trim());
      s = s.slice(at).trim();
    }
    if (!s) continue;
    if ((cur + " " + s).trim().length <= max) cur = (cur + " " + s).trim();
    else {
      if (cur) out.push(cur);
      cur = s;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export type RelatorAudioResult =
  | { ok: true; chunks: string[]; format: SpeechConfigFormat; model: string }
  | { ok: false; reason: string };

let preferredFormat: SpeechConfigFormat = "structured";

type Attempt = { ok: true; audio: string } | { ok: false; status: number; detail: string };

async function ttsOnce(
  apiKey: string,
  text: string,
  style: ChronicleStyle,
  voiceId: string | null | undefined,
  format: SpeechConfigFormat,
  model: string
): Promise<Attempt> {
  try {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(relatorTtsRequest(text, style, { voiceId, format, model })),
    });
    if (!res.ok) return { ok: false, status: res.status, detail: (await res.text()).slice(0, 300) };
    const audio = extractAudioBase64(await res.json());
    return audio ? { ok: true, audio } : { ok: false, status: 200, detail: "La respuesta no trae audio." };
  } catch (err) {
    return { ok: false, status: 0, detail: String((err as Error)?.message || err).slice(0, 200) };
  }
}

/** Un fragmento con reintentos ante saturación (503/429/500) y caída al modelo liviano. */
async function ttsWithResilience(
  apiKey: string,
  text: string,
  style: ChronicleStyle,
  voiceId: string | null | undefined,
  format: SpeechConfigFormat,
  models: readonly string[]
): Promise<Attempt & { model?: string }> {
  let last: Attempt = { ok: false, status: 0, detail: "sin intentos" };
  for (const model of models) {
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      last = await ttsOnce(apiKey, text, style, voiceId, format, model);
      if (last.ok) return { ...last, model };
      if (!RETRYABLE.has(last.status) && last.status !== 0) return last; // error no transitorio
      if (attempt < RETRY_DELAYS_MS.length) await sleep(RETRY_DELAYS_MS[attempt]);
    }
    console.warn(`[relator-tts] ${model} saturado (${last.ok ? "" : last.status}); pruebo el siguiente modelo.`);
  }
  return last;
}

/** Motivo entendible para mostrar al usuario (sin el JSON crudo de Google). */
export function friendlyTtsReason(status: number, detail: string): string {
  if (status === 503 || status === 429 || /high demand|overloaded|RESOURCE_EXHAUSTED/i.test(detail)) {
    return "La voz del relator de Google está saturada en este momento. Probá de nuevo en unos minutos.";
  }
  if (status === 401 || status === 403 || /API key/i.test(detail)) {
    return "La clave de Gemini no es válida o no tiene permiso para la voz (revisá GEMINI_API_KEY).";
  }
  if (status === 0) return `No se pudo conectar con Gemini (${detail.slice(0, 80)})`;
  return `Gemini respondió ${status}: ${detail.replace(/\s+/g, " ").slice(0, 120)}`;
}

/** Genera el audio del relato en uno o más WAV (base64), en orden. */
export async function generateRelatorAudio(
  rawText: string,
  style: ChronicleStyle,
  voiceId?: string | null,
  models: readonly string[] = RELATOR_TTS_MODELS
): Promise<RelatorAudioResult> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) return { ok: false, reason: "Falta GEMINI_API_KEY en el servidor" };
  const text = cleanAudioText(rawText).slice(0, MAX_TOTAL_CHARS);
  if (!text) return { ok: false, reason: "No hay texto para leer" };
  const pieces = splitForTts(text);

  // Formato de voz: se descubre con el primer fragmento (si uno da 400, se prueba el otro).
  let format = preferredFormat;
  let first = await ttsWithResilience(apiKey, pieces[0], style, voiceId, format, models);
  if (!first.ok && first.status === 400) {
    const other: SpeechConfigFormat = format === "structured" ? "legacy" : "structured";
    const retry = await ttsWithResilience(apiKey, pieces[0], style, voiceId, other, models);
    if (retry.ok) {
      format = other;
      preferredFormat = other;
    }
    first = retry.ok ? retry : first;
  }
  if (!first.ok) {
    console.warn("[relator-tts] Gemini TTS falló:", first.status, first.detail);
    return { ok: false, reason: friendlyTtsReason(first.status, first.detail) };
  }

  // El resto con el modelo que respondió primero (y los siguientes de respaldo), de a 3.
  const usable = [first.model!, ...models.filter((m) => m !== first.model)];
  const chunks: string[] = [first.audio];
  for (let i = 1; i < pieces.length; i += 3) {
    const batch = await Promise.all(
      pieces.slice(i, i + 3).map((p) => ttsWithResilience(apiKey, p, style, voiceId, format, usable))
    );
    for (const r of batch) {
      if (!r.ok) {
        console.warn("[relator-tts] Fragmento falló:", r.status, r.detail);
        return { ok: false, reason: friendlyTtsReason(r.status, r.detail) };
      }
      chunks.push(r.audio);
    }
  }
  return { ok: true, chunks, format, model: first.model! };
}
