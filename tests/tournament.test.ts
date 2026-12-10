import "./setup-env";
import { test } from "node:test";
import assert from "node:assert/strict";
import { rankTournament, computeHighlights, remainingWeeklyDates, waPodiumMessage, type TournamentRow } from "../src/lib/tournament";

const row = (o: Partial<TournamentRow> & { name: string }): TournamentRow => ({
  playerId: o.name.length, played: 0, won: 0, drawn: 0, lost: 0, pts: 0, goals: 0, assists: 0, mvp: 0, tronco: 0, bestGoal: 0, ...o,
});

test("torneo: podio por puntos y desempates (victorias, menos partidos, goles)", () => {
  const table = rankTournament([
    row({ playerId: 1, name: "Ana", played: 10, won: 6, pts: 22 }),
    row({ playerId: 2, name: "Beto", played: 10, won: 7, pts: 22 }), // más victorias
    row({ playerId: 3, name: "Caro", played: 8, won: 5, pts: 20 }),
    row({ playerId: 4, name: "Dani", played: 9, won: 5, pts: 20 }), // más partidos → abajo de Caro
    row({ playerId: 5, name: "Eze", played: 0 }), // no jugó: fuera
  ]);
  assert.deepEqual(table.map((r) => r.name), ["Beto", "Ana", "Caro", "Dani"]);
});

test("torneo: destacados con mínimos (efectividad requiere 3 partidos)", () => {
  const h = computeHighlights([
    row({ name: "Ana", played: 2, won: 2, goals: 9, mvp: 3 }),
    row({ name: "Beto", played: 10, won: 6, assists: 4, tronco: 2 }),
  ]);
  const by = Object.fromEntries(h.map((x) => [x.key, x.name]));
  assert.equal(by.goleador, "Ana");
  assert.equal(by.mvp, "Ana");
  assert.equal(by.asistidor, "Beto");
  assert.equal(by.efectividad, "Beto", "Ana tiene 100% pero solo 2 partidos");
  assert.equal(by.tronco, "Beto");
  assert.equal(by.presente, "Beto");
});

test("torneo: fechas que quedan hasta el cierre (partido semanal)", () => {
  const wed = (d: string) => new Date(`${d}T01:00:00Z`); // miércoles 22:00 ART del día anterior
  assert.equal(remainingWeeklyDates(wed("2026-12-10"), "2026-12-23"), 3); // 09/12, 16/12, 23/12
  assert.equal(remainingWeeklyDates(wed("2026-12-17"), "2026-12-23"), 2);
  assert.equal(remainingWeeklyDates(wed("2026-12-24"), "2026-12-23"), 1, "la del 23/12 es la última");
  assert.equal(remainingWeeklyDates(wed("2026-12-31"), "2026-12-23"), 0);
  assert.equal(remainingWeeklyDates(wed("2026-12-10"), null), null);
});

test("torneo: mensaje de WhatsApp con medallas", () => {
  const msg = waPodiumMessage({
    championshipName: "Apertura", groupName: "Miércoles", finished: true, url: "https://x/t",
    podium: [row({ name: "Beto", pts: 22, won: 7 }), row({ name: "Ana", pts: 22 }), row({ name: "Caro", pts: 20 })],
    highlights: [],
  });
  assert.match(msg, /🥇 \*Beto\* — 22 pts/);
  assert.match(msg, /🥉 \*Caro\*/);
  assert.match(msg, /Terminó el torneo/);
});

// ─── Fotos del torneo ───────────────────────────────────────────────────────
import { validatePhoto, sniffImage, tournamentPhotoKey, MAX_PHOTO_BYTES } from "../src/lib/championship-photos";
import worker from "../worker";

const b64 = (bytes: number[]) => Buffer.from(Uint8Array.from(bytes)).toString("base64");
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];

test("fotos: se valida el contenido real, no lo que dice el archivo", () => {
  assert.equal(sniffImage(Uint8Array.from(JPEG)), "image/jpeg");
  assert.equal(sniffImage(Uint8Array.from(PNG)), "image/png");
  const ok = validatePhoto(`data:image/jpeg;base64,${b64(JPEG)}`);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.mime, "image/jpeg");
  const html = validatePhoto(Buffer.from("<script>alert(1)</script>").toString("base64"));
  assert.equal(html.ok, false, "un HTML disfrazado de imagen se rechaza");
  const big = validatePhoto(Buffer.concat([Buffer.from(JPEG), Buffer.alloc(MAX_PHOTO_BYTES)]).toString("base64"));
  assert.equal(big.ok, false);
  assert.equal(validatePhoto("no es base64 !!!").ok, false);
});

test("fotos: la clave cambia con cada torneo", () => {
  assert.equal(tournamentPhotoKey(null), "inicial");
  assert.notEqual(tournamentPhotoKey("2026-01-01T00:00:00Z"), tournamentPhotoKey("2026-07-01T00:00:00Z"));
});

test("fotos: sin sesión no se puede subir", async () => {
  const res = await worker.fetch(
    new Request("http://localhost/api/group/x/torneo/fotos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: b64(JPEG) }) }),
    {},
    { waitUntil() {} }
  );
  assert.equal(res.status, 401);
});
