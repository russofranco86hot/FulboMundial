/**
 * Voz del relator con Gemini TTS (docs: aistudio.google.com/docs/speech-generation).
 * POST v1beta/interactions, modelo gemini-3.8-flash-tts. La entonación se dirige con
 * `speech_metadata.style` (no se lee en voz alta) y devuelve WAV 24 kHz mono.
 */
import { cleanAudioText, type ChronicleStyle } from "./ai-chronicle";

export const RELATOR_TTS_MODEL = "gemini-3.8-flash-tts";

const STYLES: Record<ChronicleStyle, { voice: string; style: string }> = {
  relator: {
    voice: "Fenrir",
    style:
      "Relator de fútbol argentino de radio, acento rioplatense bien marcado, exaltado y apasionado, " +
      "a ritmo muy rápido como en los últimos minutos de una final, sube la intensidad y grita los goles estirando la o.",
  },
  picante: {
    voice: "Puck",
    style:
      "Relator argentino canchero y burlón, acento rioplatense, ritmo rápido y gracioso, " +
      "tono de gastada de vestuario entre amigos, con risas cortas.",
  },
  periodista: {
    voice: "Charon",
    style:
      "Periodista deportivo argentino épico y dramático, acento rioplatense, voz grave y cinematográfica, " +
      "ritmo ágil y pausas con suspenso antes de los momentos clave.",
  },
};

export function relatorTtsRequest(text: string, style: ChronicleStyle = "relator") {
  const cfg = STYLES[style] ?? STYLES.relator;
  return {
    model: RELATOR_TTS_MODEL,
    input: [
      {
        type: "user_input",
        content: [
          {
            type: "text",
            text,
            annotations: [{ type: "speech_metadata", style: cfg.style }],
          },
        ],
      },
    ],
    response_format: { type: "audio", mime_type: "audio/wav" },
    generation_config: { speech_config: [{ voice: cfg.voice }] },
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

/** Genera el audio del relato. Devuelve WAV en base64 o null si Gemini no está configurado o falla. */
export async function generateRelatorAudio(rawText: string, style: ChronicleStyle): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) return null;
  const text = cleanAudioText(rawText).slice(0, 1800);
  if (!text) return null;
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify(relatorTtsRequest(text, style)),
  });
  if (!res.ok) {
    console.warn("[relator-tts] Gemini TTS HTTP", res.status, (await res.text()).slice(0, 300));
    return null;
  }
  return extractAudioBase64(await res.json());
}
