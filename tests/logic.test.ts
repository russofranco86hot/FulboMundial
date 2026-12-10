// Lógica núcleo sin DB: selección por prioridad, armado de equipos, fechas ART y rating.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSelection } from "../src/lib/selection";
import { buildBalancedTeams, type TeamPlayer } from "../src/lib/teams";
import { nextMatchDate, signupWindow, formatArt } from "../src/lib/time";
import { suggestRating } from "../src/lib/rating";

test("selección: juegan los de mayor prioridad sin importar el orden de anotación", () => {
  const base = new Date("2026-06-20T12:00:00Z").getTime();
  const signups = Array.from({ length: 12 }, (_, i) => ({
    playerId: i + 1,
    priorityOrder: i + 1,
    signupAt: new Date(base + (12 - i) * 1000),
  }));
  const sel = computeSelection(signups, 10);
  const playing = sel.filter((s) => s.status === "playing").map((s) => s.playerId);
  assert.deepEqual(playing, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const subs = sel.filter((s) => s.status === "substitute");
  assert.equal(subs.length, 2);
  assert.equal(subs[0].substituteIndex, 1);
  assert.equal(subs[0].playerId, 11);
});

test("selección: con misma prioridad desempata la hora de anotación", () => {
  const sel = computeSelection(
    [
      { playerId: 100, priorityOrder: 8, signupAt: new Date("2026-06-20T11:00:00Z") },
      { playerId: 101, priorityOrder: 8, signupAt: new Date("2026-06-20T10:00:00Z") },
    ],
    1
  );
  assert.equal(sel[0].playerId, 101);
});

test("equipos: 5 vs 5 parejos con un arquero por lado", () => {
  const stars = [5, 4.5, 4, 3.5, 3, 2.5, 2, 2, 4, 3];
  const players: TeamPlayer[] = stars.map((s, i) => ({
    playerId: i + 1,
    name: `P${i}`,
    stars: s,
    isGoalkeeper: i === 6 || i === 7,
    isGuest: false,
  }));
  const split = buildBalancedTeams(players, 42);
  assert.equal(split.teamA.length, 5);
  assert.equal(split.teamB.length, 5);
  assert.equal(split.teamA.filter((p) => p.isGoalkeeper).length, 1);
  assert.equal(split.teamB.filter((p) => p.isGoalkeeper).length, 1);
  assert.ok(split.diff <= 0.4, `Δprom=${split.diff}`);
});

test("equipos: con 11 jugadores reparte 6 vs 5 y promedios parejos", () => {
  const players: TeamPlayer[] = Array.from({ length: 11 }, (_, i) => ({
    playerId: i + 1,
    name: `P${i}`,
    stars: 3 + ((i % 5) - 2) * 0.5,
    isGoalkeeper: i < 2,
    isGuest: false,
  }));
  const split = buildBalancedTeams(players, 7);
  assert.deepEqual([split.teamA.length, split.teamB.length].sort(), [5, 6]);
  assert.ok(split.diff <= 0.3, `Δprom=${split.diff}`);
});

test("equipos: todos los jugadores quedan asignados exactamente una vez", () => {
  for (const n of [6, 8, 10, 12, 14]) {
    const players: TeamPlayer[] = Array.from({ length: n }, (_, i) => ({
      playerId: i + 1,
      name: `P${i}`,
      stars: 1 + (i % 5),
      isGoalkeeper: false,
      isGuest: false,
    }));
    const split = buildBalancedTeams(players, n);
    const ids = [...split.teamA, ...split.teamB].map((p) => Number(p.playerId)).sort((a, b) => a - b);
    assert.deepEqual(ids, players.map((p) => p.playerId));
  }
});

test("rating: sugiere subir/bajar solo con suficiente muestra y respeta el tope", () => {
  assert.equal(suggestRating({ won: 2, drawn: 0, lost: 1 }, 3), null);
  const up = suggestRating({ won: 9, drawn: 1, lost: 2 }, 3);
  assert.ok(up && up.direction === "up" && up.delta >= 0.5);
  const down = suggestRating({ won: 1, drawn: 1, lost: 8 }, 4);
  assert.ok(down && down.direction === "down" && down.delta <= -0.5);
  assert.equal(suggestRating({ won: 5, drawn: 2, lost: 5 }, 3), null);
  assert.equal(suggestRating({ won: 20, drawn: 0, lost: 0 }, 5), null);
});

test("fechas ART: partido 22:00, cierre 24 h antes, apertura miércoles previo 23:00", () => {
  const md = nextMatchDate(new Date("2026-06-21T15:00:00Z"));
  assert.match(formatArt(md, "HH:mm"), /22:00/);
  const { opensAt, closesAt } = signupWindow(md);
  // Desde 6364a17 la lista cierra exactamente 24 h antes del partido.
  assert.equal(md.getTime() - closesAt.getTime(), 24 * 60 * 60 * 1000);
  assert.equal(formatArt(opensAt, "HH:mm"), "23:00");
  assert.ok(opensAt.getTime() < closesAt.getTime());
});

// ─── Próximo partido (bug: se abría a las 23:00 / fecha rara) ───────────────
import { resolveNextMatchDate, shouldAutoOpenNextMatch } from "../src/lib/match-actions";

test("próximo partido: miércoles 22:00 aunque el cron corra el miércoles 23:00", () => {
  const grupo = { defaultDayOfWeek: 3, defaultTime: "22:00" };
  const ultimo = new Date("2026-12-10T01:00:00Z"); // miércoles 09/12 22:00 ART
  const cron = new Date("2026-12-10T02:00:00Z"); // miércoles 09/12 23:00 ART (cron "0 2 * * 4")
  const next = resolveNextMatchDate(grupo, ultimo, cron);
  assert.equal(formatArt(next, "EEEE dd/MM HH:mm"), "miércoles 16/12 22:00");
});

test("próximo partido: si el último quedó viejo, toma el próximo día habitual desde hoy", () => {
  const grupo = { defaultDayOfWeek: 3, defaultTime: "22:00" };
  const next = resolveNextMatchDate(grupo, new Date("2026-10-01T01:00:00Z"), new Date("2026-12-10T15:00:00Z"));
  assert.equal(formatArt(next, "EEEE dd/MM HH:mm"), "miércoles 16/12 22:00");
});

test("próximo partido: sin día configurado mantiene el día y la hora del último", () => {
  const next = resolveNextMatchDate({ defaultDayOfWeek: null, defaultTime: null }, new Date("2026-12-09T00:30:00Z"), new Date("2026-12-09T03:00:00Z"));
  assert.equal(formatArt(next, "EEEE dd/MM HH:mm"), "martes 15/12 21:30");
});

test("cron: solo abre si no hay partido activo, jugó hace poco y no terminó el torneo", () => {
  const now = new Date("2026-12-10T02:00:00Z");
  const reciente = new Date("2026-12-10T01:00:00Z");
  assert.equal(shouldAutoOpenNextMatch({ hasActiveMatch: false, lastMatchDate: reciente, lastWasFinalChampionshipMatch: false, now }), true);
  assert.equal(shouldAutoOpenNextMatch({ hasActiveMatch: true, lastMatchDate: reciente, lastWasFinalChampionshipMatch: false, now }), false, "ya hay partido abierto (el que se creó al cargar el resultado)");
  assert.equal(shouldAutoOpenNextMatch({ hasActiveMatch: false, lastMatchDate: reciente, lastWasFinalChampionshipMatch: true, now }), false, "terminó el torneo");
  assert.equal(shouldAutoOpenNextMatch({ hasActiveMatch: false, lastMatchDate: new Date("2026-10-01T00:00:00Z"), lastWasFinalChampionshipMatch: false, now }), false, "grupo abandonado");
  assert.equal(shouldAutoOpenNextMatch({ hasActiveMatch: false, lastMatchDate: null, lastWasFinalChampionshipMatch: false, now }), false, "grupo sin partidos");
});

// ─── Alternativas de equipos ────────────────────────────────────────────────
import { buildTeamAlternatives, changedPlayers } from "../src/lib/teams";

test("alternativas: 4 distribuciones parejas, distintas entre sí y completas", () => {
  const stars = [5, 4.5, 4, 4, 3.5, 3, 3, 2.5, 2, 2];
  const players: TeamPlayer[] = stars.map((s, i) => ({
    playerId: i + 1, name: `P${i}`, stars: s, isGoalkeeper: i === 8 || i === 9, isGuest: false,
  }));
  const alts = buildTeamAlternatives(players, 7);
  assert.equal(alts.length, 4);
  for (const a of alts) {
    assert.equal(a.teamA.length, 5);
    assert.equal(a.teamB.length, 5);
    assert.equal(a.teamA.filter((p) => p.isGoalkeeper).length, 1, "un arquero por lado");
    assert.ok(a.diff <= 0.5, `pareja (Δ=${a.diff})`);
    const ids = [...a.teamA, ...a.teamB].map((p) => Number(p.playerId)).sort((x, y) => x - y);
    assert.deepEqual(ids, players.map((p) => Number(p.playerId)));
  }
  for (let i = 0; i < alts.length; i++)
    for (let j = i + 1; j < alts.length; j++)
      assert.ok(changedPlayers(alts[i], alts[j]) >= 2, `opción ${i + 1} vs ${j + 1} cambian jugadores`);
  // ordenadas de más a menos pareja
  for (let i = 1; i < alts.length; i++) assert.ok(alts[i].score >= alts[i - 1].score);
});

test("alternativas: con pocos jugadores devuelve las que existan sin romperse", () => {
  const players: TeamPlayer[] = [1, 2, 3].map((i) => ({ playerId: i, name: `P${i}`, stars: 3, isGoalkeeper: false, isGuest: false }));
  const alts = buildTeamAlternatives(players, 1);
  assert.ok(alts.length >= 1 && alts.length <= 4);
  assert.deepEqual(buildTeamAlternatives([], 1), []);
});

// ─── Baja con equipos armados ───────────────────────────────────────────────
import { planTeamSync, describePlan } from "../src/lib/lineup-sync";

const rowsAB = [
  { id: 1, team: "A" as const, playerId: 10, isGuest: false },
  { id: 2, team: "A" as const, playerId: 11, isGuest: false },
  { id: 3, team: "B" as const, playerId: 12, isGuest: false },
  { id: 4, team: "B" as const, playerId: 13, isGuest: false },
];

test("baja: el suplente entra en el mismo equipo del que se bajó", () => {
  const plan = planTeamSync(rowsAB, [10, 11, 12, 13], [10, 11, 13, 20]); // se baja 12 (B), sube 20
  assert.deepEqual(plan.replacements, [{ rowId: 3, outId: 12, inId: 20, team: "B" }]);
  assert.equal(plan.removals.length + plan.additions.length, 0);
  const txt = describePlan(plan, new Map([[12, "Juan"], [20, "Pedro"]]), { A: "Claro", B: "Oscuro" });
  assert.deepEqual(txt, ["Se bajó Juan: entró Pedro en Oscuro."]);
});

test("baja: sin suplente, el equipo queda con uno menos", () => {
  const plan = planTeamSync(rowsAB, [10, 11, 12, 13], [10, 11, 13]);
  assert.deepEqual(plan.removals, [{ rowId: 3, outId: 12, team: "B" }]);
  assert.equal(plan.replacements.length, 0);
});

test("baja: sin equipos armados o sin cambios no hace nada", () => {
  const vacio = planTeamSync([], [1, 2], [2, 3]);
  assert.equal(vacio.replacements.length + vacio.removals.length + vacio.additions.length, 0);
  const igual = planTeamSync(rowsAB, [10, 11, 12, 13], [10, 11, 12, 13]);
  assert.equal(igual.replacements.length + igual.removals.length + igual.additions.length, 0);
});

test("baja: un titular nuevo sin reemplazo va al equipo con menos jugadores; invitados no se tocan", () => {
  const rows = [...rowsAB.slice(0, 3), { id: 9, team: "B" as const, playerId: 99, isGuest: true }];
  const plan = planTeamSync(rows, [10, 11, 12], [10, 11, 12, 30]); // A=2, B=2 → empate → A
  assert.deepEqual(plan.additions, [{ inId: 30, team: "A" }]);
  const conInvitado = planTeamSync(rows, [10, 11, 12], [10, 11, 12]);
  assert.equal(conInvitado.removals.length, 0, "el invitado (99) no está en la lista pero no se saca");
});
