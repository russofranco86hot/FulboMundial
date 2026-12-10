/**
 * Encuesta de alternativas de equipos: el admin publica hasta 4 distribuciones, los miembros
 * votan una (pueden cambiar el voto) y el admin elige la que quiera (no está obligado a la más
 * votada). Al elegir, la distribución se copia a la tabla `teams` del partido.
 *
 * Privacidad: las opciones guardan solo nombres e ids, nunca estrellas.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { TeamAlternative } from "./teams";

export interface PollPlayer {
  playerId: number | null;
  isGuest: boolean;
  name: string;
}

export interface PollOption {
  teamA: PollPlayer[];
  teamB: PollPlayer[];
  /** Diferencia de promedio (solo se muestra al admin). */
  diff: number;
}

export interface TeamPoll {
  matchId: number;
  options: PollOption[];
  votes: Record<string, number>;
  status: "open" | "chosen";
  chosenIndex: number | null;
}

let tableReady: Promise<void> | null = null;

/** Misma estructura que drizzle/0001_team_polls.sql (por si la migración todavía no corrió). */
async function ensureTable() {
  if (!tableReady) {
    tableReady = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "team_polls" (
          "id" serial PRIMARY KEY NOT NULL,
          "match_id" integer NOT NULL,
          "options" jsonb NOT NULL,
          "votes" jsonb DEFAULT '{}'::jsonb NOT NULL,
          "status" text DEFAULT 'open' NOT NULL,
          "chosen_index" integer,
          "created_at" timestamp with time zone DEFAULT now() NOT NULL,
          CONSTRAINT "team_polls_match_uniq" UNIQUE("match_id"),
          CONSTRAINT "team_polls_match_id_matches_id_fk" FOREIGN KEY ("match_id")
            REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action
        )
      `);
    })().catch((err) => {
      tableReady = null;
      throw err;
    });
  }
  return tableReady;
}

export function toPollOptions(alts: TeamAlternative[]): PollOption[] {
  const strip = (p: TeamAlternative["teamA"][number]): PollPlayer => ({
    playerId: p.playerId,
    isGuest: p.isGuest,
    name: p.name,
  });
  return alts.map((a) => ({
    teamA: a.teamA.map(strip),
    teamB: a.teamB.map(strip),
    diff: Math.round(a.diff * 100) / 100,
  }));
}

/** Cuenta votos por opción. */
export function tallyVotes(poll: Pick<TeamPoll, "options" | "votes">): number[] {
  const counts = poll.options.map(() => 0);
  for (const idx of Object.values(poll.votes)) {
    if (Number.isInteger(idx) && idx >= 0 && idx < counts.length) counts[idx]++;
  }
  return counts;
}

/** Una opción sigue siendo válida si tiene exactamente a los jugadores que hoy juegan. */
export function optionMatchesPool(option: PollOption, poolKeys: Set<string>): boolean {
  const keys = [...option.teamA, ...option.teamB].map((p) =>
    p.playerId != null ? `p${p.playerId}` : `g:${p.name}`
  );
  return keys.length === poolKeys.size && keys.every((k) => poolKeys.has(k));
}

function rowToPoll(r: Record<string, unknown>): TeamPoll {
  const parse = <T,>(v: unknown, fallback: T): T => {
    if (v == null) return fallback;
    if (typeof v === "string") {
      try {
        return JSON.parse(v) as T;
      } catch {
        return fallback;
      }
    }
    return v as T;
  };
  return {
    matchId: Number(r.match_id),
    options: parse<PollOption[]>(r.options, []),
    votes: parse<Record<string, number>>(r.votes, {}),
    status: r.status === "chosen" ? "chosen" : "open",
    chosenIndex: r.chosen_index == null ? null : Number(r.chosen_index),
  };
}

export async function getTeamPoll(matchId: number): Promise<TeamPoll | null> {
  await ensureTable();
  const res = await db.execute(sql`SELECT * FROM team_polls WHERE match_id = ${matchId} LIMIT 1`);
  const row = (res.rows as Record<string, unknown>[])[0];
  return row ? rowToPoll(row) : null;
}

/** Crea (o reemplaza, reiniciando los votos) la encuesta del partido. */
export async function saveTeamPoll(matchId: number, options: PollOption[]): Promise<void> {
  await ensureTable();
  const json = JSON.stringify(options);
  await db.execute(sql`
    INSERT INTO team_polls (match_id, options, votes, status, chosen_index)
    VALUES (${matchId}, ${json}::jsonb, '{}'::jsonb, 'open', NULL)
    ON CONFLICT (match_id) DO UPDATE
      SET options = EXCLUDED.options, votes = '{}'::jsonb, status = 'open', chosen_index = NULL, created_at = NOW()
  `);
}

/** Registra (o cambia) el voto de un jugador. Atómico: no pisa votos de otros. */
export async function voteTeamPoll(matchId: number, playerId: number, optionIndex: number): Promise<boolean> {
  await ensureTable();
  const res = await db.execute(sql`
    UPDATE team_polls
    SET votes = votes || jsonb_build_object(${String(playerId)}::text, ${optionIndex}::int)
    WHERE match_id = ${matchId}
      AND status = 'open'
      AND ${optionIndex}::int >= 0
      AND ${optionIndex}::int < jsonb_array_length(options)
    RETURNING id
  `);
  return (res.rows as unknown[]).length > 0;
}

export async function markTeamPollChosen(matchId: number, optionIndex: number): Promise<void> {
  await ensureTable();
  await db.execute(sql`
    UPDATE team_polls SET status = 'chosen', chosen_index = ${optionIndex} WHERE match_id = ${matchId}
  `);
}

export async function deleteTeamPoll(matchId: number): Promise<void> {
  await ensureTable();
  await db.execute(sql`DELETE FROM team_polls WHERE match_id = ${matchId}`);
}

export interface TeamPollView {
  status: "open" | "chosen";
  chosenIndex: number | null;
  options: { teamA: string[]; teamB: string[]; votes: number; diff?: number; valid?: boolean }[];
  totalVotes: number;
  myVote: number | null;
}

/** Lo que ve cada uno: los miembros, nombres y votos; el admin además la paridad y si la opción sigue vigente. */
export function buildPollView(
  poll: TeamPoll,
  opts: { viewerPlayerId?: number | null; isAdmin?: boolean; poolKeys?: Set<string> }
): TeamPollView {
  const counts = tallyVotes(poll);
  const mine = opts.viewerPlayerId != null ? poll.votes[String(opts.viewerPlayerId)] : undefined;
  return {
    status: poll.status,
    chosenIndex: poll.chosenIndex,
    totalVotes: counts.reduce((a, b) => a + b, 0),
    myVote: Number.isInteger(mine) ? (mine as number) : null,
    options: poll.options.map((o, i) => ({
      teamA: o.teamA.map((p) => p.name),
      teamB: o.teamB.map((p) => p.name),
      votes: counts[i],
      ...(opts.isAdmin
        ? { diff: o.diff, valid: opts.poolKeys ? optionMatchesPool(o, opts.poolKeys) : true }
        : {}),
    })),
  };
}

export function poolKeysFrom(
  selection: { playerId: number; status: string }[],
  teamRows: { playerId: number | null; isGuest: boolean; name: string }[]
): Set<string> {
  const keys = new Set<string>();
  for (const s of selection) if (s.status === "playing") keys.add(`p${s.playerId}`);
  for (const t of teamRows) if (t.isGuest) keys.add(t.playerId != null ? `p${t.playerId}` : `g:${t.name}`);
  return keys;
}
