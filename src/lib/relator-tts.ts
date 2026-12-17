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
  opts: { voiceId?: string | null; format?: SpeechConfigFormat } = {}
) {
  const voice = resolveVoice(style, opts.voiceId);
  const generation_config =
    opts.format === "legacy"
      ? { speech_config: [{ voice }] }
      : { structured_speech_config: [{ voice }] };
  return {
    model: RELATOR_TTS_MODEL,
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
  | { ok: true; chunks: string[]; format: SpeechConfigFormat }
  | { ok: false; reason: string };

let preferredFormat: SpeechConfigFormat = "structured";

async function ttsOnce(
  apiKey: string,
  text: string,
  style: ChronicleStyle,
  voiceId: string | null | undefined,
  format: SpeechConfigFormat
): Promise<{ ok: true; audio: string } | { ok: false; status: number; detail: string }> {
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify(relatorTtsRequest(text, style, { voiceId, format })),
  });
  if (!res.ok) return { ok: false, status: res.status, detail: (await res.text()).slice(0, 300) };
  const audio = extractAudioBase64(await res.json());
  return audio ? { ok: true, audio } : { ok: false, status: 200, detail: "La respuesta no trae audio." };
}

/** Genera el audio del relato en uno o más WAV (base64), en orden. */
export async function generateRelatorAudio(
  rawText: string,
  style: ChronicleStyle,
  voiceId?: string | null
): Promise<RelatorAudioResult> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) return { ok: false, reason: "Falta GEMINI_API_KEY en el servidor." };
  const text = cleanAudioText(rawText).slice(0, MAX_TOTAL_CHARS);
  if (!text) return { ok: false, reason: "No hay texto para leer." };
  const pieces = splitForTts(text);

  // Se descubre el formato aceptado con el primer fragmento y se usa para el resto.
  let format = preferredFormat;
  let first = await ttsOnce(apiKey, pieces[0], style, voiceId, format);
  if (!first.ok && first.status === 400) {
    const other: SpeechConfigFormat = format === "structured" ? "legacy" : "structured";
    const retry = await ttsOnce(apiKey, pieces[0], style, voiceId, other);
    if (retry.ok) {
      format = other;
      preferredFormat = other;
    }
    first = retry.ok ? retry : first;
  }
  if (!first.ok) {
    console.warn("[relator-tts] Gemini TTS falló:", first.status, first.detail);
    return { ok: false, reason: `Gemini respondió ${first.status}: ${first.detail.slice(0, 160)}` };
  }

  const chunks: string[] = [first.audio];
  // Resto en paralelo, de a 3.
  for (let i = 1; i < pieces.length; i += 3) {
    const batch = await Promise.all(
      pieces.slice(i, i + 3).map((p) => ttsOnce(apiKey, p, style, voiceId, format))
    );
    for (const r of batch) {
      if (!r.ok) {
        console.warn("[relator-tts] Fragmento falló:", r.status, r.detail);
        return { ok: false, reason: `Gemini respondió ${r.status} en un fragmento: ${r.detail.slice(0, 160)}` };
      }
      chunks.push(r.audio);
    }
  }
  return { ok: true, chunks, format };
}
