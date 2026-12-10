import "./setup-env";
import { test } from "node:test";
import assert from "node:assert/strict";
import { timeStretch, encodeWav, encodeMp3 } from "../src/lib/audio-tools";
import { relatorTtsRequest, extractAudioBase64 } from "../src/lib/relator-tts";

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

test("relator: el pedido a Gemini lleva modelo, voz y estilo según el tipo de crónica", () => {
  const r = relatorTtsRequest("¡Gol de Juan!", "relator");
  assert.equal(r.model, "gemini-3.8-flash-tts");
  assert.equal(r.generation_config.speech_config[0].voice, "Fenrir");
  assert.match(r.input[0].content[0].annotations[0].style, /rioplatense/);
  assert.match(r.input[0].content[0].annotations[0].style, /ritmo muy rápido/);
  assert.equal(r.input[0].content[0].text, "¡Gol de Juan!", "el texto va tal cual (el estilo no se lee)");
  assert.equal(relatorTtsRequest("x", "periodista").generation_config.speech_config[0].voice, "Charon");
});

test("relator: extrae el audio de la respuesta en sus dos formas", () => {
  assert.equal(extractAudioBase64({ output_audio: { data: "AAA" } }), "AAA");
  assert.equal(
    extractAudioBase64({ steps: [{ type: "user_input" }, { type: "model_output", content: [{ type: "text", data: "x" }, { type: "audio", data: "BBB" }] }] }),
    "BBB"
  );
  assert.equal(extractAudioBase64({}), null);
});
