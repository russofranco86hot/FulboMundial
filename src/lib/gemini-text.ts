/**
 * Generación de texto con Gemini (docs: aistudio.google.com/docs/text-generation).
 *
 * Usa la API actual `POST v1beta/interactions`. El modelo anterior (`gemini-2.5-flash` por
 * generateContent) está deprecado y Google lo redirige a `gemini-3.5-flash-lite`, el más básico:
 * por eso los relatos salían pobres. Modelo configurable con GEMINI_TEXT_MODEL; si el principal
 * no responde se prueba el estable de respaldo.
 */

export const GEMINI_TEXT_MODELS = ["gemini-4-neon", "gemini-3.8-flash"] as const;

export function geminiApiKey(): string | null {
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || null;
}

export function buildTextRequest(model: string, systemInstruction: string, prompt: string) {
  return {
    model,
    system_instruction: systemInstruction,
    input: prompt,
    // Los modelos Gemini 3.6+/4 ignoran temperature/top_p; se controla el razonamiento.
    generation_config: { thinking_level: "low" },
  };
}

/** Texto final del modelo: `output_text` o el último bloque de texto de `steps` de salida. */
export function extractText(json: unknown): string | null {
  const j = json as {
    output_text?: string;
    steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
  };
  if (typeof j?.output_text === "string" && j.output_text.trim()) return j.output_text.trim();
  let last: string[] = [];
  for (const step of j?.steps ?? []) {
    if (step.type !== "model_output") continue;
    const texts = (step.content ?? []).filter((c) => c.type === "text" && c.text).map((c) => c.text as string);
    if (texts.length) last = texts;
  }
  const out = last.join("").trim();
  return out || null;
}

/** Saca el primer objeto JSON de un texto (tolera ```json ... ``` y texto alrededor). */
export function parseJsonLoose<T>(text: string): T | null {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

export async function generateGeminiText(opts: {
  system: string;
  prompt: string;
  models?: readonly string[];
}): Promise<{ text: string; model: string } | null> {
  const apiKey = geminiApiKey();
  if (!apiKey) return null;
  const custom = process.env.GEMINI_TEXT_MODEL?.trim();
  const models = opts.models ?? (custom ? [custom, ...GEMINI_TEXT_MODELS] : GEMINI_TEXT_MODELS);

  for (const model of [...new Set(models)]) {
    try {
      const call = () =>
        fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
          method: "POST",
          headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
          body: JSON.stringify(buildTextRequest(model, opts.system, opts.prompt)),
        });
      let res = await call();
      // Saturación temporal (503/429): un reintento corto antes de pasar al modelo siguiente.
      if (res.status === 503 || res.status === 429) {
        await new Promise((r) => setTimeout(r, 800));
        res = await call();
      }
      if (!res.ok) {
        console.warn(`[gemini-text] ${model} → HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        continue;
      }
      const text = extractText(await res.json());
      if (text) return { text, model };
    } catch (err) {
      console.warn(`[gemini-text] ${model} falló:`, err);
    }
  }
  return null;
}

/** Prueba cada modelo de texto con un pedido mínimo y devuelve el resultado de cada uno (diagnóstico). */
export async function diagnoseGeminiText(): Promise<{ model: string; ok: boolean; status: number; detail: string }[]> {
  const apiKey = geminiApiKey();
  if (!apiKey) return [{ model: "-", ok: false, status: 0, detail: "Falta GEMINI_API_KEY en el servidor." }];
  const custom = process.env.GEMINI_TEXT_MODEL?.trim();
  const models = [...new Set(custom ? [custom, ...GEMINI_TEXT_MODELS] : GEMINI_TEXT_MODELS)];
  const out = [];
  for (const model of models) {
    try {
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(buildTextRequest(model, "Respondé en una sola palabra.", "Decí: listo")),
      });
      const raw = await res.text();
      let detail = raw.slice(0, 200);
      if (res.ok) {
        try {
          detail = `Respuesta: "${extractText(JSON.parse(raw)) ?? "(sin texto)"}"`;
        } catch {}
      }
      out.push({ model, ok: res.ok, status: res.status, detail });
    } catch (err) {
      out.push({ model, ok: false, status: 0, detail: String((err as Error)?.message || err).slice(0, 200) });
    }
  }
  return out;
}
