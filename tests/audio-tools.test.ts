import "./setup-env";
import { test } from "node:test";
import assert from "node:assert/strict";
import { timeStretch, encodeWav, encodeMp3 } from "../src/lib/audio-tools";
import { relatorTtsRequest, extractAudioBase64, splitForTts, generateRelatorAudio, friendlyTtsReason } from "../src/lib/relator-tts";

const SR = 24000;
function tone(freq: number, seconds: number): Float32Array {
  const out = new Float32Array(Math.round(SR * seconds));
  for (let i = 0; i < out.length; i++) out[i] = 0.5 * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}
function zeroCrossingsPerSecond(x: Float32Array, from: number, to: number): number {
  let n = 0;
  for (let i = from + 1; i < to; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) n++;
  return n / ((to - from) / SR);
}

test("audio: acelerar a 1.5x acorta la duración y NO cambia el tono", () => {
  const input = tone(220, 3);
  const out = timeStretch(input, SR, 1.5);
  const expected = input.length / 1.5;
  assert.ok(Math.abs(out.length - expected) / expected < 0.05, `duración ${out.length} vs ${expected}`);
  // 220 Hz → 440 cruces por segundo. Medimos en el medio (sin bordes).
  const zc = zeroCrossingsPerSecond(out, SR * 0.2, out.length - SR * 0.2);
  assert.ok(Math.abs(zc - 440) < 15, `tono conservado (${zc.toFixed(1)} cruces/s)`);
  assert.ok(out.every((v) => Number.isFinite(v) && Math.abs(v) <= 1.01));
});

test("audio: 1x devuelve una copia igual", () => {
  const input = tone(300, 0.5);
  const out = timeStretch(input, SR, 1);
  assert.equal(out.length, input.length);
  assert.notEqual(out, input);
});

test("audio: WAV con cabecera válida y MP3 con frames MPEG", async () => {
  const wav = encodeWav(tone(440, 0.5), SR);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), "RIFF");
  assert.equal(wav.length, 44 + SR * 0.5 * 2);
  const mp3 = await encodeMp3(tone(440, 1), SR);
  assert.ok(mp3.length > 1000, `mp3 de ${mp3.length} bytes`);
  // Sincronismo de frame MPEG: 11 bits en 1 (0xFFE)
  assert.equal(mp3[0], 0xff);
  assert.equal(mp3[1] & 0xe0, 0xe0);
});

test("relator: el pedido a Gemini lleva modelo, voz, estilo variado y el formato de voz de la referencia", () => {
  const r = relatorTtsRequest("¡Gol de Juan!", "relator");
  assert.equal(r.model, "gemini-3.8-flash-tts");
  assert.deepEqual(r.generation_config, { structured_speech_config: [{ voice: "Fenrir" }] });
  const style = r.input[0].content[0].annotations[0].style;
  assert.match(style, /rioplatense/);
  assert.match(style, /nada monótono/);
  assert.equal(r.input[0].content[0].text, "¡Gol de Juan!", "el texto va tal cual (el estilo no se lee)");
  assert.deepEqual(relatorTtsRequest("x", "relator", { format: "legacy" }).generation_config, { speech_config: [{ voice: "Fenrir" }] });
  assert.deepEqual(relatorTtsRequest("x", "periodista").generation_config, { structured_speech_config: [{ voice: "Charon" }] });
  assert.deepEqual(relatorTtsRequest("x", "relator", { voiceId: "grave" }).generation_config, { structured_speech_config: [{ voice: "Algenib" }] });
  assert.deepEqual(relatorTtsRequest("x", "relator", { voiceId: "inventada" }).generation_config, { structured_speech_config: [{ voice: "Fenrir" }] });
});

test("relator: los relatos largos se parten por oración sin perder texto", () => {
  const largo = Array.from({ length: 30 }, (_, i) => `Oración número ${i + 1} del relato con algo de texto.`).join(" ");
  const parts = splitForTts(largo, 200);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 200));
  assert.equal(parts.join(" "), largo);
  assert.ok(splitForTts("a".repeat(500), 200).every((p) => p.length <= 200), "una oración gigante también se corta");
});

test("relator: extrae el audio de la respuesta en sus dos formas", () => {
  assert.equal(extractAudioBase64({ output_audio: { data: "AAA" } }), "AAA");
  assert.equal(
    extractAudioBase64({ steps: [{ type: "user_input" }, { type: "model_output", content: [{ type: "text", data: "x" }, { type: "audio", data: "BBB" }] }] }),
    "BBB"
  );
  assert.equal(extractAudioBase64({}), null);
});

test("relator: si la API rechaza un formato de voz (400) reintenta con el otro", async () => {
  const real = globalThis.fetch;
  const seen: string[] = [];
  process.env.GEMINI_API_KEY = "k";
  globalThis.fetch = (async (_u: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    const fmt = "structured_speech_config" in body.generation_config ? "structured" : "legacy";
    seen.push(fmt);
    if (fmt === "structured") return new Response('{"error":{"message":"Unknown name structured_speech_config"}}', { status: 400 });
    return new Response(JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "audio", data: "UklGRg==" }] }] }), { status: 200 });
  }) as typeof fetch;
  try {
    const r = await generateRelatorAudio("¡Gol! ¡Golazo de Juan!", "relator");
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.format, "legacy");
      assert.deepEqual(r.chunks, ["UklGRg=="]);
    }
    assert.deepEqual(seen, ["structured", "legacy"]);
    // Sin clave: motivo claro, sin llamar a nada.
    delete process.env.GEMINI_API_KEY;
    const sinClave = await generateRelatorAudio("hola", "relator");
    assert.equal(sinClave.ok, false);
    if (!sinClave.ok) assert.match(sinClave.reason, /GEMINI_API_KEY/);
  } finally {
    globalThis.fetch = real;
  }
});

test("relator: ante saturación (503) reintenta y pasa al modelo liviano; mensajes entendibles", async () => {
  const real = globalThis.fetch;
  const calls: string[] = [];
  process.env.GEMINI_API_KEY = "k";
  globalThis.fetch = (async (_u: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    calls.push(body.model);
    if (body.model === "gemini-3.8-flash-tts") {
      return new Response('{"error":{"message":"gemini-3.8-flash-tts is currently experiencing high demand","code":503}}', { status: 503 });
    }
    return new Response(JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "audio", data: "UklGRg==" }] }] }), { status: 200 });
  }) as typeof fetch;
  try {
    const r = await generateRelatorAudio("¡Gol!", "relator");
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.model, "gemini-3.8-flash-lite-tts");
    assert.deepEqual(calls, ["gemini-3.8-flash-tts", "gemini-3.8-flash-tts", "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"], "3 intentos y después el liviano");
  } finally {
    globalThis.fetch = real;
  }
  assert.match(friendlyTtsReason(503, '{"error":{"message":"high demand"}}'), /saturada/);
  assert.match(friendlyTtsReason(403, "API key not valid"), /clave de Gemini/);
  assert.equal(friendlyTtsReason(503, "x").includes("{"), false, "sin JSON crudo");
});
