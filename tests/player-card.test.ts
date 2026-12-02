import "./setup-env";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeOvr,
  tierOf,
  positionOf,
  buildCard,
  createCardCode,
  parseCardCode,
  type CardRawStats,
} from "../src/lib/player-card";
import worker from "../worker";

const raw = (o: Partial<CardRawStats>): CardRawStats => ({
  played: 0, won: 0, drawn: 0, lost: 0, goals: 0, assists: 0, mvp: 0, bestGoal: 0, tronco: 0, form: [], ...o,
});

test("carta: con menos de 3 partidos es DEBUT (sin media inventada)", () => {
  assert.equal(computeOvr(raw({ played: 2, won: 2 })), null);
  assert.equal(tierOf(null), "debut");
});

test("carta: la media sube con el rendimiento y queda entre 50 y 97", () => {
  const malo = computeOvr(raw({ played: 10, won: 1, lost: 9 }))!;
  const medio = computeOvr(raw({ played: 10, won: 5, drawn: 2, lost: 3, goals: 5 }))!;
  const crack = computeOvr(raw({ played: 30, won: 25, lost: 5, goals: 60, assists: 30, mvp: 10 }))!;
  assert.ok(malo < medio && medio < crack, `${malo} < ${medio} < ${crack}`);
  assert.ok(malo >= 50 && crack <= 97);
  assert.equal(crack, 96);
  const perfecto = computeOvr(raw({ played: 40, won: 40, goals: 80, assists: 40, mvp: 20 }))!;
  assert.equal(perfecto, 97, "topea en 97 aunque la fórmula dé 99");
  assert.equal(tierOf(crack), "icono");
  assert.equal(tierOf(70), "plata");
  assert.equal(tierOf(60), "bronce");
});

test("carta: posición y datos visibles", () => {
  assert.equal(positionOf(true, "MED"), "ARQ");
  assert.equal(positionOf(false, "FWD"), "DEL");
  assert.equal(positionOf(false, null), "MED");
  const c = buildCard({
    playerName: "Fran", groupName: "Miércoles", isGoalkeeper: false, preferredPosition: "DEF", preferredFoot: "L",
    raw: raw({ played: 4, won: 3, lost: 1, goals: 2, form: ["W", "W", "L", "W", "W", "W"] }),
  });
  assert.equal(c.position, "DEF");
  assert.equal(c.foot, "Z");
  assert.equal(c.stats.find((s) => s.label === "VIC")?.value, "75%");
  assert.equal(c.form.length, 5, "solo los últimos 5");
  assert.equal(JSON.stringify(c).includes("stars"), false, "nunca expone estrellas");
});

test("carta: el código firmado no se puede adulterar ni recorrer", async () => {
  const code = await createCardCode(12, 34);
  assert.deepEqual(await parseCardCode(code), { groupId: 12, playerId: 34 });
  const [, sig] = code.split(".");
  assert.equal(await parseCardCode(`g12p35.${sig}`), null, "cambiar el jugador invalida la firma");
  assert.equal(await parseCardCode(`g13p34.${sig}`), null);
  assert.equal(await parseCardCode("g12p34.AAAAAAAAAAAAAAAA"), null);
  assert.equal(await parseCardCode("cualquier-cosa"), null);
});

test("carta: el endpoint público rechaza códigos inválidos sin tocar la base", async () => {
  const res = await worker.fetch(new Request("http://localhost/api/public/carta?c=g1p1.xxxxxxxxxxxxxxxx"), {}, { waitUntil() {} });
  assert.equal(res.status, 404);
});
