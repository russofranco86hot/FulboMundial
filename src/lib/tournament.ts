/**
 * Estadísticas del torneo vigente: tabla completa (sin filtrar ausentes), podio y destacados.
 *
 * Diferencia con getStandings: aquella oculta a quien no jugó alguno de los últimos 5 partidos
 * (sirve para la tabla "activa"), pero para el podio del torneo cuenta todo lo jugado.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { computeVoteLeaders } from "./vote-leaders";
import { formatArt } from "./time";

export interface TournamentRow {
  playerId: number;
  name: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  pts: number;
  goals: number;
  assists: number;
  mvp: number;
  tronco: number;
  bestGoal: number;
}

export interface TournamentHighlight {
  key: "goleador" | "asistidor" | "mvp" | "presente" | "efectividad" | "tronco";
  title: string;
  emoji: string;
  name: string;
  value: string;
}

export interface TournamentStats {
  table: TournamentRow[];
  podium: TournamentRow[];
  highlights: TournamentHighlight[];
  matchesPlayed: number;
  totalGoals: number;
}

/** Orden del torneo: puntos, luego victorias, luego menos partidos, luego goles, luego nombre. */
export function rankTournament(rows: TournamentRow[]): TournamentRow[] {
  return [...rows]
    .filter((r) => r.played > 0)
    .sort(
      (a, b) =>
        b.pts - a.pts ||
        b.won - a.won ||
        a.played - b.played ||
        b.goals - a.goals ||
        a.name.localeCompare(b.name)
    );
}

export function computeHighlights(table: TournamentRow[]): TournamentHighlight[] {
  const out: TournamentHighlight[] = [];
  const top = (key: keyof TournamentRow, min = 1) =>
    [...table].filter((r) => Number(r[key]) >= min).sort((a, b) => Number(b[key]) - Number(a[key]) || a.name.localeCompare(b.name))[0];

  const g = top("goals");
  if (g) out.push({ key: "goleador", title: "Goleador", emoji: "⚽", name: g.name, value: `${g.goals} goles` });
  const a = top("assists");
  if (a) out.push({ key: "asistidor", title: "Asistidor", emoji: "🎯", name: a.name, value: `${a.assists} asistencias` });
  const m = top("mvp");
  if (m) out.push({ key: "mvp", title: "Más MVPs", emoji: "🏆", name: m.name, value: `${m.mvp} MVP` });
  const p = top("played");
  if (p) out.push({ key: "presente", title: "Nunca faltó", emoji: "📅", name: p.name, value: `${p.played} partidos` });
  const eff = [...table]
    .filter((r) => r.played >= 3)
    .sort((x, y) => y.won / y.played - x.won / x.played || y.played - x.played)[0];
  if (eff) {
    out.push({
      key: "efectividad",
      title: "Mejor efectividad",
      emoji: "📈",
      name: eff.name,
      value: `${Math.round((eff.won / eff.played) * 100)}% de victorias`,
    });
  }
  const t = top("tronco");
  if (t) out.push({ key: "tronco", title: "Tronco del torneo", emoji: "🪵", name: t.name, value: `${t.tronco} votos ganados` });
  return out;
}

/** Fechas que quedan (incluida la de `matchDate`) hasta el cierre, partido semanal. */
export function remainingWeeklyDates(matchDate: Date | string, endDateYmd: string | null | undefined): number | null {
  if (!endDateYmd) return null;
  const matchYmd = formatArt(matchDate, "yyyy-MM-dd");
  if (matchYmd > endDateYmd) return 0;
  const toUtcDay = (ymd: string) => {
    const [y, mo, d] = ymd.split("-").map(Number);
    return Date.UTC(y, mo - 1, d);
  };
  const days = Math.round((toUtcDay(endDateYmd) - toUtcDay(matchYmd)) / 86400000);
  return Math.floor(days / 7) + 1;
}

type Row = Record<string, unknown>;

/** Carga las estadísticas del torneo vigente del grupo. */
export async function loadTournamentStats(group: {
  id: number;
  championshipStartedAt?: Date | string | null;
  championshipEndDate?: string | null;
  ptsWin?: number | null;
  ptsDraw?: number | null;
  ptsLoss?: number | null;
}): Promise<TournamentStats> {
  const startedIso = group.championshipStartedAt ? new Date(group.championshipStartedAt).toISOString() : null;
  const endYmd = group.championshipEndDate || null;
  const ptsWin = group.ptsWin ?? 3;
  const ptsDraw = group.ptsDraw ?? 2;
  const ptsLoss = group.ptsLoss ?? 1;

  // Partidos del torneo: finalizados con resultado, desde el inicio y hasta la fecha de cierre (ART).
  const matchRes = await db.execute(sql`
    SELECT m.id, m.match_date, r.result::text AS result
    FROM matches m JOIN results r ON r.match_id = m.id
    WHERE m.group_id = ${group.id} AND m.status = 'finished'
      AND (${startedIso}::timestamptz IS NULL OR r.created_at >= ${startedIso}::timestamptz)
  `);
  const tournamentMatches = (matchRes.rows as Row[]).filter(
    (m) => !endYmd || formatArt(new Date(String(m.match_date)), "yyyy-MM-dd") <= endYmd
  );
  const ids = tournamentMatches.map((m) => Number(m.id));
  if (ids.length === 0) return { table: [], podium: [], highlights: [], matchesPlayed: 0, totalGoals: 0 };
  const idList = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  const resultByMatch = new Map(tournamentMatches.map((m) => [Number(m.id), String(m.result)]));

  const [teamRes, goalRes, voteRes] = await Promise.all([
    db.execute(sql`
      SELECT t.match_id, t.team::text AS team, p.id AS player_id, p.name
      FROM teams t JOIN players p ON p.id = t.player_id
      WHERE t.match_id IN (${idList}) AND p.is_guest = false
    `),
    db.execute(sql`
      SELECT player_id, COALESCE(SUM(goals),0)::int AS goals, COALESCE(SUM(assists),0)::int AS assists
      FROM match_goals WHERE match_id IN (${idList}) GROUP BY player_id
    `),
    db.execute(sql`
      SELECT match_id, category_id::text AS category_id, candidate_id
      FROM match_votes WHERE match_id IN (${idList})
    `),
  ]);

  const table = new Map<number, TournamentRow>();
  const get = (id: number, name: string) => {
    let r = table.get(id);
    if (!r) {
      r = { playerId: id, name, played: 0, won: 0, drawn: 0, lost: 0, pts: 0, goals: 0, assists: 0, mvp: 0, tronco: 0, bestGoal: 0 };
      table.set(id, r);
    }
    return r;
  };
  const namesByMatch = new Map<number, { playerId: number; name: string }[]>();
  for (const t of teamRes.rows as Row[]) {
    const mid = Number(t.match_id);
    const r = get(Number(t.player_id), String(t.name));
    const res = resultByMatch.get(mid);
    r.played++;
    if (res === "draw") {
      r.drawn++;
      r.pts += ptsDraw;
    } else if (res === String(t.team)) {
      r.won++;
      r.pts += ptsWin;
    } else {
      r.lost++;
      r.pts += ptsLoss;
    }
    const list = namesByMatch.get(mid) ?? [];
    list.push({ playerId: r.playerId, name: r.name });
    namesByMatch.set(mid, list);
  }
  let totalGoals = 0;
  for (const g of goalRes.rows as Row[]) {
    const r = table.get(Number(g.player_id));
    totalGoals += Number(g.goals) || 0;
    if (!r) continue;
    r.goals = Number(g.goals) || 0;
    r.assists = Number(g.assists) || 0;
  }
  const votesByMatch = new Map<number, { categoryId: string; candidateId: number }[]>();
  for (const v of voteRes.rows as Row[]) {
    const mid = Number(v.match_id);
    const list = votesByMatch.get(mid) ?? [];
    list.push({ categoryId: String(v.category_id), candidateId: Number(v.candidate_id) });
    votesByMatch.set(mid, list);
  }
  for (const [mid, votes] of votesByMatch) {
    const players = namesByMatch.get(mid) ?? [];
    const leaders = computeVoteLeaders(votes, players);
    const byName = (n?: string | null) => (n ? players.find((p) => p.name === n) : undefined);
    const mvp = byName(leaders.mvpLeader?.name);
    if (mvp) table.get(mvp.playerId)!.mvp++;
    const gol = byName(leaders.golLeader?.name);
    if (gol) table.get(gol.playerId)!.bestGoal++;
    const tr = byName(leaders.burroLeader?.name);
    if (tr) table.get(tr.playerId)!.tronco++;
  }

  const ranked = rankTournament([...table.values()]);
  return {
    table: ranked,
    podium: ranked.slice(0, 3),
    highlights: computeHighlights(ranked),
    matchesPlayed: ids.length,
    totalGoals,
  };
}

/** Texto para compartir el podio por WhatsApp. */
export function waPodiumMessage(opts: {
  championshipName: string;
  groupName: string;
  podium: TournamentRow[];
  highlights: TournamentHighlight[];
  finished: boolean;
  url: string;
}): string {
  const medals = ["🥇", "🥈", "🥉"];
  const lines = [
    `🏆 *${opts.championshipName}* — ${opts.groupName}`,
    opts.finished ? "¡Terminó el torneo! Así quedó el podio:" : "Así está el podio por ahora:",
    "",
    ...opts.podium.map((p, i) => `${medals[i]} *${p.name}* — ${p.pts} pts (${p.won}G ${p.drawn}E ${p.lost}P)`),
  ];
  if (opts.highlights.length) {
    lines.push("", ...opts.highlights.slice(0, 4).map((h) => `${h.emoji} ${h.title}: ${h.name} (${h.value})`));
  }
  lines.push("", opts.url);
  return lines.join("\n");
}
