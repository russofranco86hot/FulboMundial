import { db, matches, signups, type Match } from "@/db";
import { and, desc, eq } from "drizzle-orm";
import { artWallTimeToUtc, ART_TZ, formatArt, nextGroupMatchDate } from "./time";
import { toZonedTime } from "date-fns-tz";
import { getSelection } from "./queries";
import { pushToAll, pushToGroupMembers, pushToPlayer } from "./push";
import { isLastChampionshipMatch } from "./championship";

/**
 * Calcula la ventana de inscripción para un partido (cierra 24 hs antes).
 */
export function signupWindow(matchDate: Date): { opensAt: Date; closesAt: Date } {
  const closesAt = new Date(matchDate.getTime() - 24 * 60 * 60 * 1000);
  const prev = new Date(matchDate.getTime() - 7 * 24 * 60 * 60 * 1000);
  const pz = toZonedTime(prev, ART_TZ);
  const opensAt = artWallTimeToUtc(pz.getFullYear(), pz.getMonth() + 1, pz.getDate(), 23, 0);
  return { opensAt, closesAt };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Fecha del próximo partido cuando nadie la indica: día y hora habituales del grupo, una semana
 * después del último partido (o el próximo de ese día si el último ya quedó viejo).
 *
 * Antes se usaba "ahora + 7 días": el cron de los miércoles 23:00 creaba un partido duplicado
 * a las 23:00 en vez de a la hora del grupo.
 */
export function resolveNextMatchDate(
  group: { defaultDayOfWeek?: number | null; defaultTime?: string | null } | null,
  lastMatchDate: Date | string | null | undefined,
  now: Date = new Date()
): Date {
  const time = group?.defaultTime || "21:00";
  const fromLast = lastMatchDate ? nextGroupMatchDate(group?.defaultDayOfWeek, time, now, lastMatchDate) : null;
  if (fromLast && fromLast.getTime() > now.getTime()) return fromLast;
  return nextGroupMatchDate(
    group?.defaultDayOfWeek ?? (lastMatchDate ? null : 3),
    time,
    now,
    null
  );
}

/**
 * Decide si el cron debe abrir automáticamente el próximo partido de un grupo. Es una red de
 * seguridad: lo normal es que se abra al cargar el resultado. Solo abre si no hay partido activo,
 * el grupo jugó hace poco (no despierta grupos abandonados) y el torneo no terminó.
 */
export function shouldAutoOpenNextMatch(opts: {
  hasActiveMatch: boolean;
  lastMatchDate: Date | string | null | undefined;
  lastWasFinalChampionshipMatch: boolean;
  now?: Date;
}): boolean {
  if (opts.hasActiveMatch || !opts.lastMatchDate || opts.lastWasFinalChampionshipMatch) return false;
  const now = opts.now ?? new Date();
  const last = new Date(opts.lastMatchDate).getTime();
  return now.getTime() - last <= 21 * DAY_MS;
}

/**
 * Crea (si no existe) el próximo partido del grupo y abre la inscripción.
 * Acepta fecha/hora custom para soporte multi-grupo.
 */
export async function openNextMatch(opts: {
  groupId?: number;
  matchDate?: Date;
  capacity?: number;
  format?: string;
  notify?: boolean;
  teamAName?: string;
  teamBName?: string;
} = {}): Promise<Match> {
  let targetGroupId = opts.groupId;
  if (!targetGroupId) {
    const { groups } = await import("@/db/schema");
    const g = (await db.select({ id: groups.id }).from(groups).where(eq(groups.slug, "futbol-miercoles")).limit(1))[0]
      || (await db.select({ id: groups.id }).from(groups).limit(1))[0];
    if (g) targetGroupId = g.id;
  }

  let matchDate = opts.matchDate;
  if (!matchDate) {
    const { groups } = await import("@/db/schema");
    const grp = targetGroupId
      ? (
          await db
            .select({ defaultDayOfWeek: groups.defaultDayOfWeek, defaultTime: groups.defaultTime })
            .from(groups)
            .where(eq(groups.id, targetGroupId))
            .limit(1)
        )[0] ?? null
      : null;
    const last = targetGroupId
      ? (
          await db
            .select({ matchDate: matches.matchDate })
            .from(matches)
            .where(eq(matches.groupId, targetGroupId))
            .orderBy(desc(matches.matchDate))
            .limit(1)
        )[0]
      : undefined;
    matchDate = resolveNextMatchDate(grp, last?.matchDate ?? null);
  }
  const capacity = opts.capacity ?? 10;
  const format = opts.format ?? "F5";
  const { opensAt, closesAt } = signupWindow(matchDate);

  const conds = [eq(matches.matchDate, matchDate)];
  if (targetGroupId) conds.push(eq(matches.groupId, targetGroupId));

  const existing = await db
    .select()
    .from(matches)
    .where(and(...conds))
    .limit(1);

  let match: Match;
  if (existing[0]) {
    const updated = await db
      .update(matches)
      .set({
        status: "open",
        signupOpensAt: opensAt,
        signupClosesAt: closesAt,
        capacity,
        format,
        ...(opts.teamAName ? { teamAName: opts.teamAName } : {}),
        ...(opts.teamBName ? { teamBName: opts.teamBName } : {}),
      })
      .where(eq(matches.id, existing[0].id))
      .returning();
    match = updated[0]!;
  } else {
    const inserted = await db
      .insert(matches)
      .values({
        groupId: targetGroupId,
        matchDate,
        signupOpensAt: opensAt,
        signupClosesAt: closesAt,
        status: "open",
        capacity,
        format,
        ...(opts.teamAName ? { teamAName: opts.teamAName } : {}),
        ...(opts.teamBName ? { teamBName: opts.teamBName } : {}),
      })
      .returning();
    match = inserted[0]!;
  }

  if (opts.notify !== false) {
    const dateStr = formatArt(matchDate, "EEEE dd/MM 'a las' HH:mm");
    let groupMeta: {
      name: string;
      slug: string;
      championshipEndDate: string | null;
      defaultDayOfWeek: number | null;
    } | null = null;
    if (targetGroupId) {
      try {
        const { groups } = await import("@/db/schema");
        groupMeta =
          (
            await db
              .select({
                name: groups.name,
                slug: groups.slug,
                championshipEndDate: groups.championshipEndDate,
                defaultDayOfWeek: groups.defaultDayOfWeek,
              })
              .from(groups)
              .where(eq(groups.id, targetGroupId))
              .limit(1)
          )[0] ?? null;
      } catch (err) {
        console.warn("[openNextMatch] No se pudo leer metadata del campeonato:", err);
      }
    }

    const isLast = isLastChampionshipMatch(
      matchDate,
      groupMeta?.championshipEndDate,
      groupMeta?.defaultDayOfWeek
    );
    const targetUrl = groupMeta?.slug ? `/grupos/${groupMeta.slug}` : "/";

    // Recta final: cuando quedan 3 o 2 fechas, el aviso de lista lo dice y muestra el podio.
    let closingTitle: string | null = null;
    let closingBody: string | null = null;
    if (targetGroupId && groupMeta?.championshipEndDate && !isLast) {
      try {
        const { remainingWeeklyDates, loadTournamentStats } = await import("./tournament");
        const left = remainingWeeklyDates(matchDate, groupMeta.championshipEndDate);
        if (left === 2 || left === 3) {
          const { groups } = await import("@/db/schema");
          const g = (await db.select().from(groups).where(eq(groups.id, targetGroupId)).limit(1))[0];
          const stats = g ? await loadTournamentStats(g) : null;
          const medals = ["🥇", "🥈", "🥉"];
          const podium = (stats?.podium ?? []).map((p, i) => `${medals[i]} ${p.name} (${p.pts})`).join(" · ");
          closingTitle = `⏳ ¡Quedan ${left} fechas para el cierre! Se abrió la lista ⚽`;
          closingBody = `${podium ? `Así va el podio: ${podium}. ` : ""}Anotate para el ${dateStr}.`;
        }
      } catch (err) {
        console.warn("[openNextMatch] No se pudo calcular la recta final:", err);
      }
    }

    if (targetGroupId) {
      await pushToGroupMembers(targetGroupId, closingTitle ? {
        title: closingTitle,
        body: closingBody ?? "",
        url: groupMeta?.slug ? `/grupos/${groupMeta.slug}/torneo` : targetUrl,
        tag: `lista-abierta-${match.id}`,
      } : {
        title: isLast
          ? "🏆 ¡ÚLTIMA FECHA DEL CAMPEONATO! Se abrió la lista ⚽"
          : "¡Se abrió la lista para el próximo partido! ⚽",
        body: isLast
          ? `Es el último partido del campeonato en ${groupMeta?.name || "el grupo"} (${dateStr}). ¡Anotate ahora!`
          : `Ya podés anotarte en ${groupMeta?.name || "el grupo"} para el ${dateStr}. ¡No te quedes afuera!`,
        url: targetUrl,
        tag: `lista-abierta-${match.id}`,
      });
    } else {
      await pushToAll({
        title: "¡Se abrió la lista para el próximo partido! ⚽",
        body: `Ya podés anotarte para el ${dateStr}. ¡No te quedes afuera!`,
        url: "/",
        tag: `lista-abierta-${match.id}`,
      });
    }
  }
  return match;
}

/**
 * Recalcula titulares/suplentes (final_status) de un partido.
 */
export async function recomputeFinalStatuses(match: Match) {
  const selection = await getSelection(match);
  for (const row of selection) {
    await db
      .update(signups)
      .set({ finalStatus: row.status })
      .where(and(eq(signups.matchId, match.id), eq(signups.playerId, row.playerId)));
  }
  return selection;
}

/**
 * Cierra la lista: fija titulares + suplentes, marca como `closed` y notifica.
 */
export async function closeSignups(match: Match, opts: { notify?: boolean } = {}) {
  const selection = await recomputeFinalStatuses(match);
  await db.update(matches).set({ status: "closed" }).where(eq(matches.id, match.id));

  const playing = selection.filter((s) => s.status === "playing");
  const subs = selection.filter((s) => s.status === "substitute");

  if (opts.notify !== false) {
    const titulares = playing.map((p) => p.name).join(", ") || "—";
    const suplentes = subs.map((p, i) => `${i + 1}. ${p.name}`).join(" · ") || "ninguno";
    await pushToAll({
      title: "Lista cerrada — estos juegan ⚽",
      body: `Titulares: ${titulares}. Suplentes: ${suplentes}.`,
      url: "/",
      tag: "lista-cerrada",
    });
  }
  return selection;
}

/**
 * Tras una baja con la lista ya cerrada: promueve al primer suplente y le avisa.
 */
export async function handlePostCloseWithdrawal(match: Match, beforePlayingIds: number[]) {
  const selection = await recomputeFinalStatuses(match);
  const nowPlaying = selection.filter((s) => s.status === "playing").map((s) => s.playerId);
  const promoted = nowPlaying.filter((id) => !beforePlayingIds.includes(id));

  for (const id of promoted) {
    await pushToPlayer(id, {
      title: "¡Subiste a titular! ⚽",
      body: `Se liberó un lugar y entrás. ¡Nos vemos!`,
      url: "/",
      tag: "promovido",
    });
  }
  return { selection, promoted };
}
