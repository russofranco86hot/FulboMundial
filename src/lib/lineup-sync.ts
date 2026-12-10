/**
 * Mantiene los equipos armados en sincronía con la lista de titulares.
 *
 * Cuando un titular se baja (o el admin cambia la lista) con los equipos ya armados, el que salió
 * deja su lugar al suplente que sube, en el MISMO equipo. Queda registrado en
 * match_lineup_changes para que el admin vea el aviso ("¿Querés regenerar los equipos?") aunque
 * no tenga las notificaciones activadas.
 */
import { eq, inArray, sql } from "drizzle-orm";
import { db, teams, players, type Match } from "@/db";

export interface TeamRowLite {
  id: number;
  team: "A" | "B";
  playerId: number | null;
  isGuest: boolean;
}

export interface TeamSyncPlan {
  replacements: { rowId: number; outId: number; inId: number; team: "A" | "B" }[];
  removals: { rowId: number; outId: number; team: "A" | "B" }[];
  additions: { inId: number; team: "A" | "B" }[];
}

/** Decide los cambios. Pura: no toca la base. */
export function planTeamSync(rows: TeamRowLite[], beforePlaying: number[], afterPlaying: number[]): TeamSyncPlan {
  const plan: TeamSyncPlan = { replacements: [], removals: [], additions: [] };
  if (rows.length === 0) return plan;

  const inTeams = new Set(rows.filter((r) => r.playerId != null).map((r) => r.playerId as number));
  const after = new Set(afterPlaying);
  const before = new Set(beforePlaying);
  const outs = rows.filter((r) => !r.isGuest && r.playerId != null && before.has(r.playerId) && !after.has(r.playerId));
  const ins = afterPlaying.filter((id) => !before.has(id) && !inTeams.has(id));

  const count = { A: rows.filter((r) => r.team === "A").length, B: rows.filter((r) => r.team === "B").length };
  for (const row of outs) {
    const inId = ins.shift();
    if (inId !== undefined) {
      plan.replacements.push({ rowId: row.id, outId: row.playerId as number, inId, team: row.team });
    } else {
      plan.removals.push({ rowId: row.id, outId: row.playerId as number, team: row.team });
      count[row.team]--;
    }
  }
  for (const inId of ins) {
    const team: "A" | "B" = count.A <= count.B ? "A" : "B";
    plan.additions.push({ inId, team });
    count[team]++;
  }
  return plan;
}

export function planIsEmpty(p: TeamSyncPlan): boolean {
  return p.replacements.length + p.removals.length + p.additions.length === 0;
}

let tableReady: Promise<void> | null = null;

/** Misma estructura que drizzle/0002_lineup_changes.sql (por si la migración todavía no corrió). */
async function ensureTable() {
  if (!tableReady) {
    tableReady = db
      .execute(
        sql`CREATE TABLE IF NOT EXISTS "match_lineup_changes" (
          "id" serial PRIMARY KEY NOT NULL,
          "match_id" integer NOT NULL,
          "summary" text NOT NULL,
          "dismissed" boolean DEFAULT false NOT NULL,
          "created_at" timestamp with time zone DEFAULT now() NOT NULL,
          CONSTRAINT "match_lineup_changes_match_id_matches_id_fk" FOREIGN KEY ("match_id")
            REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action
        )`
      )
      .then(() => undefined)
      .catch((err) => {
        tableReady = null;
        throw err;
      });
  }
  return tableReady;
}

export function describePlan(
  plan: TeamSyncPlan,
  names: Map<number, string>,
  teamNames: { A: string; B: string }
): string[] {
  const n = (id: number) => names.get(id) ?? "un jugador";
  return [
    ...plan.replacements.map((r) => `Se bajó ${n(r.outId)}: entró ${n(r.inId)} en ${teamNames[r.team]}.`),
    ...plan.removals.map((r) => `Se bajó ${n(r.outId)} y no hay suplente: ${teamNames[r.team]} queda con uno menos.`),
    ...plan.additions.map((a) => `${n(a.inId)} subió a titular y quedó en ${teamNames[a.team]}.`),
  ];
}

/**
 * Aplica la sincronización y deja registrado el cambio. Devuelve los textos del cambio
 * (vacío si no había equipos armados o no cambió nada).
 */
export async function syncTeamsWithLineup(
  match: Match,
  beforePlaying: number[],
  afterPlaying: number[],
  teamNames: { A: string; B: string }
): Promise<string[]> {
  const rows = (await db
    .select({ id: teams.id, team: teams.team, playerId: teams.playerId, isGuest: teams.isGuest })
    .from(teams)
    .where(eq(teams.matchId, match.id))) as TeamRowLite[];
  const plan = planTeamSync(rows, beforePlaying, afterPlaying);
  if (planIsEmpty(plan)) return [];

  for (const r of plan.replacements) {
    await db.update(teams).set({ playerId: r.inId, isGuest: false }).where(eq(teams.id, r.rowId));
  }
  if (plan.removals.length) {
    await db.delete(teams).where(inArray(teams.id, plan.removals.map((r) => r.rowId)));
  }
  if (plan.additions.length) {
    await db.insert(teams).values(plan.additions.map((a) => ({ matchId: match.id, team: a.team, playerId: a.inId, isGuest: false })));
  }

  const ids = [
    ...plan.replacements.flatMap((r) => [r.outId, r.inId]),
    ...plan.removals.map((r) => r.outId),
    ...plan.additions.map((a) => a.inId),
  ];
  const nameRows = await db.select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, ids));
  const lines = describePlan(plan, new Map(nameRows.map((r) => [r.id, r.name])), teamNames);

  try {
    await ensureTable();
    await db.execute(
      sql`INSERT INTO match_lineup_changes (match_id, summary) VALUES (${match.id}, ${lines.join("\n")})`
    );
  } catch (err) {
    console.error("[lineup-sync] No se pudo registrar el cambio:", err);
  }
  return lines;
}

/** Cambios de equipo pendientes de revisión por el admin. */
export async function getPendingLineupChanges(matchId: number): Promise<{ id: number; summary: string; createdAt: string }[]> {
  await ensureTable();
  const res = await db.execute(sql`
    SELECT id, summary, created_at FROM match_lineup_changes
    WHERE match_id = ${matchId} AND dismissed = false ORDER BY created_at ASC
  `);
  return (res.rows as Record<string, unknown>[]).map((r) => ({
    id: Number(r.id),
    summary: String(r.summary),
    createdAt: new Date(String(r.created_at)).toISOString(),
  }));
}

export async function dismissLineupChanges(matchId: number): Promise<void> {
  await ensureTable();
  await db.execute(sql`UPDATE match_lineup_changes SET dismissed = true WHERE match_id = ${matchId}`);
}

/**
 * Atajo para las acciones: sincroniza equipos tras un cambio de titulares y, si hubo cambios y
 * `notifyAdmins`, avisa a los admins del grupo con la opción de regenerar.
 */
export async function syncTeamsAfterLineupChange(
  match: Match,
  beforePlaying: number[],
  opts: { notifyAdmins: boolean; groupSlug?: string | null }
): Promise<string[]> {
  try {
    const { getSelection } = await import("./queries");
    const after = (await getSelection(match)).filter((s) => s.status === "playing").map((s) => s.playerId);
    const lines = await syncTeamsWithLineup(match, beforePlaying, after, {
      A: match.teamAName || "Claro",
      B: match.teamBName || "Oscuro",
    });
    if (lines.length && opts.notifyAdmins && match.groupId) {
      const { pushToGroupAdmins } = await import("./push");
      await pushToGroupAdmins(match.groupId, {
        title: "⚠️ Cambió un jugador en los equipos",
        body: `${lines[0]} ¿Querés regenerar los equipos?`,
        url: opts.groupSlug ? `/grupos/${opts.groupSlug}/admin/partido` : "/grupos",
        tag: `lineup-${match.id}`,
      }).catch((err) => console.warn("[lineup-sync] push:", err));
    }
    return lines;
  } catch (err) {
    console.error("[lineup-sync] Error sincronizando equipos:", err);
    return [];
  }
}
