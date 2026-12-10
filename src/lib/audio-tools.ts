/**
 * Herramientas de audio para el relato (del lado del navegador, sin servidor):
 *  - timeStretch: acelera la voz SIN cambiar el tono (WSOLA). Acelerar con playbackRate sube
 *    el tono y suena "ardilla"; esto conserva la voz grave del relator.
 *  - encodeWav / encodeMp3: para reproducir y para mandar el audio por WhatsApp (MP3 es el
 *    formato que WhatsApp acepta como audio en todos lados).
 */

/** Acelera (rate > 1) o frena (rate < 1) manteniendo el tono. Mono, Float32 en [-1, 1]. */
export function timeStretch(input: Float32Array, sampleRate: number, rate: number): Float32Array {
  if (!(rate > 0) || Math.abs(rate - 1) < 0.01 || input.length === 0) return input.slice();
  const win = Math.max(64, Math.round(sampleRate * 0.03)); // ventanas de 30 ms
  const hopOut = Math.round(win / 2); // 50% de solapamiento
  const hopIn = Math.max(1, Math.round(hopOut * rate));
  const tol = Math.round(sampleRate * 0.008); // búsqueda ±8 ms para empalmar en fase

  const hann = new Float32Array(win);
  for (let i = 0; i < win; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (win - 1));

  const outLen = Math.ceil(input.length / rate) + win;
  const out = new Float32Array(outLen);
  const norm = new Float32Array(outLen);

  let prevSrc = 0; // inicio en la entrada del último bloque usado
  let nominal = 0; // posición "teórica" en la entrada
  let outPos = 0;
  while (nominal + win < input.length && outPos + win < outLen) {
    let best = Math.max(0, Math.min(nominal, input.length - win));
    if (outPos > 0) {
      // Continuación natural del bloque anterior: lo que debería seguir para no cortar la onda.
      const natural = prevSrc + hopOut;
      let bestScore = -Infinity;
      const from = Math.max(0, nominal - tol);
      const to = Math.min(input.length - win, nominal + tol);
      for (let cand = from; cand <= to; cand++) {
        let score = 0;
        for (let k = 0; k < hopOut; k += 2) {
          const a = input[natural + k] ?? 0;
          score += a * input[cand + k];
        }
        if (score > bestScore) {
          bestScore = score;
          best = cand;
        }
      }
    }
    for (let k = 0; k < win; k++) {
      out[outPos + k] += input[best + k] * hann[k];
      norm[outPos + k] += hann[k];
    }
    prevSrc = best;
    nominal += hopIn;
    outPos += hopOut;
  }
  const len = Math.min(outLen, outPos + hopOut);
  const result = new Float32Array(len);
  for (let i = 0; i < len; i++) result[i] = norm[i] > 1e-3 ? out[i] / norm[i] : 0;
  return result;
}

function toInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/** WAV PCM 16-bit mono. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const data = toInt16(samples);
  const buf = new ArrayBuffer(44 + data.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + data.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, data.length * 2, true);
  new Int16Array(buf, 44).set(data);
  return new Uint8Array(buf);
}

/** MP3 mono (64 kbps alcanza para voz). Carga el codificador solo cuando se usa. */
export async function encodeMp3(samples: Float32Array, sampleRate: number, kbps = 64): Promise<Uint8Array> {
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const enc = new Mp3Encoder(1, sampleRate, kbps);
  const pcm = toInt16(samples);
  const parts: Uint8Array[] = [];
  const block = 1152;
  for (let i = 0; i < pcm.length; i += block) {
    const chunk = enc.encodeBuffer(pcm.subarray(i, i + block));
    if (chunk.length) parts.push(new Uint8Array(chunk));
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Junta varios AudioBuffer en una sola pista mono. */
export function mixdownMono(buffers: AudioBuffer[]): { samples: Float32Array; sampleRate: number } {
  const sampleRate = buffers[0]?.sampleRate ?? 24000;
  const total = buffers.reduce((n, b) => n + b.length, 0);
  const samples = new Float32Array(total);
  let off = 0;
  for (const b of buffers) {
    const chans = b.numberOfChannels;
    for (let i = 0; i < b.length; i++) {
      let s = 0;
      for (let c = 0; c < chans; c++) s += b.getChannelData(c)[i];
      samples[off + i] = s / chans;
    }
    off += b.length;
  }
  return { samples, sampleRate };
}
