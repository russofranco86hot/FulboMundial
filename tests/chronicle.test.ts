import "./setup-env";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { generateMatchChronicle, RELATOR_SYSTEM_PROMPT } from "../src/lib/ai-chronicle";
import { extractText, parseJsonLoose } from "../src/lib/gemini-text";

const realFetch = globalThis.fetch;
let bodies: { model: string; system_instruction: string; input: string }[] = [];
let failModels = new Set<string>();

beforeEach(() => {
  bodies = [];
  failModels = new Set();
  process.env.GEMINI_API_KEY = "test-key";
  delete process.env.GEMINI_TEXT_MODEL;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.includes("generativelanguage.googleapis.com/v1beta/interactions")) return realFetch(input as RequestInfo, init);
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    if (failModels.has(body.model)) return new Response("not found", { status: 404 });
    const json = {
      steps: [
        { type: "user_input" },
        { type: "thought", content: [{ type: "text", text: "pensando" }] },
        {
          type: "model_output",
          content: [{ type: "text", text: '```json\n{"title":"¡Batalla en el coliseo!","chronicle":"Relato épico","punchline":"¡Qué partido!","audioScript":"¡Gol! ⚽"}\n```' }],
        },
      ],
    };
    return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.GEMINI_API_KEY;
});

const input = {
  matchDate: "2026-12-10T01:00:00Z",
  teamAName: "Claro",
  teamBName: "Oscuro",
  scoreA: 3,
  scoreB: 2,
  playersA: ["Juan", "Pedro"],
  playersB: ["Lucho", "Fran"],
  scorers: [{ name: "Juan", goals: 2, assists: 0, team: "A" as const }],
  customNotes: "Lo dimos vuelta en el último minuto con golazo de Juan",
  groupName: "Miércoles",
};

test("relato: usa la habilidad del organizador como instrucción de sistema y los datos reales", async () => {
  const r = await generateMatchChronicle(input);
  assert.equal(r.title, "¡Batalla en el coliseo!");
  assert.equal(r.chronicle, "Relato épico");
  assert.equal(r.audioScript.includes("⚽"), false, "el guion de audio va sin emojis");
  const b = bodies[0];
  assert.equal(b.model, "gemini-4-neon");
  assert.equal(b.system_instruction, RELATOR_SYSTEM_PROMPT);
  assert.match(b.system_instruction, /guerreros del área/);
  assert.match(b.input, /Claro 3 - 2 Oscuro/);
  assert.match(b.input, /Juan \(2\)/);
  assert.match(b.input, /Lo dimos vuelta en el último minuto/);
});

test("relato: si el modelo principal no responde, usa el de respaldo", async () => {
  failModels.add("gemini-4-neon");
  const r = await generateMatchChronicle(input);
  assert.equal(r.chronicle, "Relato épico");
  assert.deepEqual(bodies.map((b) => b.model), ["gemini-4-neon", "gemini-3.8-flash"]);
});

test("relato: sin clave de Gemini usa el motor local (no se rompe)", async () => {
  delete process.env.GEMINI_API_KEY;
  const r = await generateMatchChronicle(input);
  assert.ok(r.chronicle.length > 20);
  assert.equal(bodies.length, 0);
});

test("gemini: extrae el texto final e interpreta JSON con o sin bloque de código", () => {
  assert.equal(extractText({ output_text: "hola" }), "hola");
  assert.equal(extractText({ steps: [{ type: "model_output", content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] }] }), "ab");
  assert.equal(extractText({}), null);
  assert.deepEqual(parseJsonLoose('Acá va: {"x":1} listo'), { x: 1 });
  assert.equal(parseJsonLoose("sin json"), null);
});
