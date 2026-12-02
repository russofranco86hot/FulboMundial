/**
 * Carta pública del jugador (estilo FUT) para compartir.
 *
 * Privacidad: la carta NO usa las estrellas que pone el admin (son una calificación privada,
 * por eso tampoco aparecen en la cancha). La media (OVR) sale solo de rendimiento real.
 * Tampoco expone email ni otros datos de contacto.
 *
 * El link público lleva un código firmado `g<groupId>p<playerId>.<firma>`: no se puede adivinar
 * ni recorrer cambiando números, y solo lo genera alguien del grupo.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getSigningSecret } from "./secrets";
import { computeVoteLeaders } from "./vote-leaders";

export type CardPosition = "ARQ" | "DEF" | "MED" | "DEL";

export interface CardRawStats {
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goals: number;
  assists: number;
  mvp: number;
  bestGoal: number;
  tronco: number;
  form: ("W" | "D" | "L")[]; // más reciente al final
}

export interface PlayerCardData {
  playerName: string;
  groupName: string;
  position: CardPosition;
  foot: "D" | "Z" | "AMB" | null;
  ovr: number | null; // null = menos de 3 partidos ("DEBUT")
  tier: "bronce" | "plata" | "oro" | "icono" | "debut";
  stats: { label: string; value: string }[];
  awards: { mvp: number; bestGoal: number; tronco: number };
  form: ("W" | "D" | "L")[];
  raw: CardRawStats;
}

const MIN_GAMES_FOR_OVR = 3;

export function positionOf(isGoalkeeper: boolean, preferred: string | null | undefined): CardPosition {
  const p = (preferred || "").toUpperCase();
  if (isGoalkeeper || p === "GK" || p === "POR" || p === "ARQ") return "ARQ";
  if (p === "DEF") return "DEF";
  if (p === "FWD" || p === "DEL") return "DEL";
  return "MED";
}

/** Media de 50 a 97 basada en rendimiento. Pura y determinística. */
export function computeOvr(s: CardRawStats): number | null {
  if (s.played < MIN_GAMES_FOR_OVR) return null;
  const winRate = s.won / s.played;
  const goalsPg = s.goals / s.played;
  const assistsPg = s.assists / s.played;
  const score =
    55 +
    winRate * 20 + // hasta +20 por ganar
    Math.min(8, goalsPg * 6) + // hasta +8 por gol
    Math.min(4, assistsPg * 4) + // hasta +4 por asistencias
    Math.min(6, s.mvp * 1.5) + // hasta +6 por MVPs
    Math.min(6, s.played * 0.25); // hasta +6 por experiencia (24 partidos)
  return Math.max(50, Math.min(97, Math.round(score)));
}

export function tierOf(ovr: number | null): PlayerCardData["tier"] {
  if (ovr === null) return "debut";
  if (ovr >= 88) return "icono";
  if (ovr >= 75) return "oro";
  if (ovr >= 65) return "plata";
  return "bronce";
}

export function buildCard(input: {
  playerName: string;
  groupName: string;
  isGoalkeeper: boolean;
  preferredPosition: string | null;
  preferredFoot: string | null;
  raw: CardRawStats;
}): PlayerCardData {
  const { raw } = input;
  const ovr = computeOvr(raw);
  const winPct = raw.played ? Math.round((raw.won / raw.played) * 100) : 0;
  const foot =
    input.preferredFoot === "L" ? "Z" : input.preferredFoot === "BOTH" ? "AMB" : input.preferredFoot === "R" ? "D" : null;
  return {
    playerName: input.playerName,
    groupName: input.groupName,
    position: positionOf(input.isGoalkeeper, input.preferredPosition),
    foot,
    ovr,
    tier: tierOf(ovr),
    stats: [
      { label: "PJ", value: String(raw.played) },
      { label: "VIC", value: `${winPct}%` },
      { label: "GOL", value: String(raw.goals) },
      { label: "ASI", value: String(raw.assists) },
      { label: "MVP", value: String(raw.mvp) },
      { label: "G-E-P", value: `${raw.won}-${raw.drawn}-${raw.lost}` },
    ],
    awards: { mvp: raw.mvp, bestGoal: raw.bestGoal, tronco: raw.tronco },
    form: raw.form.slice(-5),
    raw,
  };
}

// ─── Código firmado para el link público ─────────────────────────────────────

async function hmac(message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`player-card:${getSigningSecret()}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  let bin = "";
  for (const b of sig) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 16);
}

export async function createCardCode(groupId: number, playerId: number): Promise<string> {
  return `g${groupId}p${playerId}.${await hmac(`${groupId}:${playerId}`)}`;
}

export async function parseCardCode(code: string): Promise<{ groupId: number; playerId: number } | null> {
  const m = /^g(\d{1,9})p(\d{1,9})\.([A-Za-z0-9_-]{16})$/.exec(code || "");
  if (!m) return null;
  const groupId = Number(m[1]);
  const playerId = Number(m[2]);
  const expected = await hmac(`${groupId}:${playerId}`);
  // Comparación en tiempo constante.
  let diff = expected.length ^ m[3].length;
  for (let i = 0; i < Math.min(expected.length, m[3].length); i++) {
    diff |= expected.charCodeAt(i) ^ m[3].charCodeAt(i);
  }
  return diff === 0 ? { groupId, playerId } : null;
}

// ─── Carga desde la base ─────────────────────────────────────────────────────

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] }).rows ?? (r as Row[])) || [];

/** Arma la carta de un jugador dentro de un grupo. Devuelve null si no es miembro activo. */
export async function loadPlayerCard(groupId: number, playerId: number): Promise<PlayerCardData | null> {
  const base = rowsOf(
    await db.execute(sql`
      SELECT p.name, p.is_goalkeeper, p.preferred_position, p.preferred_foot, g.name AS group_name
      FROM players p
      JOIN group_members gm ON gm.player_id = p.id AND gm.group_id = ${groupId} AND gm.status = 'active'
      JOIN groups g ON g.id = gm.group_id
      WHERE p.id = ${playerId} AND p.is_guest = false
      LIMIT 1
    `)
  )[0];
  if (!base) return null;

  const [games, goals, votes] = await Promise.all([
    db.execute(sql`
      SELECT m.id AS match_id, m.match_date, t.team::text AS team, r.result::text AS result
      FROM teams t
      JOIN matches m ON m.id = t.match_id
      JOIN results r ON r.match_id = m.id
      WHERE t.player_id = ${playerId} AND m.group_id = ${groupId} AND m.status = 'finished'
      ORDER BY m.match_date ASC
    `),
    db.execute(sql`
      SELECT COALESCE(SUM(mg.goals), 0)::int AS goals, COALESCE(SUM(mg.assists), 0)::int AS assists
      FROM match_goals mg
      JOIN matches m ON m.id = mg.match_id
      WHERE mg.player_id = ${playerId} AND m.group_id = ${groupId}
    `),
    // Votos de los partidos que jugó: para contar en cuántos fue el más votado de cada categoría.
    db.execute(sql`
      SELECT v.match_id, v.category_id::text AS category_id, v.candidate_id
      FROM match_votes v
      JOIN matches m ON m.id = v.match_id
      WHERE m.group_id = ${groupId}
        AND v.match_id IN (SELECT t.match_id FROM teams t WHERE t.player_id = ${playerId})
    `),
  ]);

  const gameRows = rowsOf(games);
  let won = 0;
  let drawn = 0;
  let lost = 0;
  const form: ("W" | "D" | "L")[] = [];
  for (const g of gameRows) {
    const res = String(g.result);
    const r = res === "draw" ? "D" : res === String(g.team) ? "W" : "L";
    if (r === "W") won++;
    else if (r === "D") drawn++;
    else lost++;
    form.push(r);
  }

  const votesByMatch = new Map<number, { categoryId: string; candidateId: number }[]>();
  for (const v of rowsOf(votes)) {
    const mid = Number(v.match_id);
    const list = votesByMatch.get(mid) ?? [];
    list.push({ categoryId: String(v.category_id), candidateId: Number(v.candidate_id) });
    votesByMatch.set(mid, list);
  }
  let mvp = 0;
  let bestGoal = 0;
  let tronco = 0;
  const me = [{ playerId, name: "me" }];
  for (const list of votesByMatch.values()) {
    // computeVoteLeaders solo devuelve nombre si el ganador está en `teams`: le pasamos solo a este jugador.
    const leaders = computeVoteLeaders(list, me);
    if (leaders.mvpLeader) mvp++;
    if (leaders.golLeader) bestGoal++;
    if (leaders.burroLeader) tronco++;
  }

  const g0 = rowsOf(goals)[0] ?? {};
  return buildCard({
    playerName: String(base.name),
    groupName: String(base.group_name),
    isGoalkeeper: Boolean(base.is_goalkeeper),
    preferredPosition: (base.preferred_position as string | null) ?? null,
    preferredFoot: (base.preferred_foot as string | null) ?? null,
    raw: {
      played: gameRows.length,
      won,
      drawn,
      lost,
      goals: Number(g0.goals) || 0,
      assists: Number(g0.assists) || 0,
      mvp,
      bestGoal,
      tronco,
      form,
    },
  });
}
