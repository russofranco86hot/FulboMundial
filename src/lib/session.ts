import { getRequestContext, requestCache as cache, type ContextUser } from "./request-context";
import { db, players, groupMembers, groups, teams, matches, type Player, type Group } from "@/db";
import { isAdmin as isLegacyAdmin } from "@/lib/admin";
import { eq, or, and, sql } from "drizzle-orm";
import { ensureDbUpgrades, ensureAdminNotifyPreferenceColumn } from "@/lib/db-migrations";

export type SessionUser = ContextUser;

export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const ctx = getRequestContext();
  return ctx?.user ?? null;
});

/**
 * Resuelve el `Player` vinculado al usuario logueado.
 * Busca primero por google_id; si no, por email (insensible a mayúsculas/minúsculas).
 * Si coincide por email y no tenía googleId guardado, lo vincula automáticamente.
 */
export const getCurrentPlayer = cache(async (): Promise<Player | null> => {
  try {
    await ensureDbUpgrades();
    await ensureAdminNotifyPreferenceColumn();
    const user = await getSessionUser();
    if (!user) return null;

    const conds = [];
    if (user.googleId) conds.push(eq(players.googleId, user.googleId));
    if (user.email) conds.push(sql`lower(${players.email}) = ${user.email.toLowerCase().trim()}`);
    if (conds.length === 0) return null;

    let rows: Player[] = [];
    try {
      rows = await db
        .select()
        .from(players)
        .where(conds.length === 1 ? conds[0] : or(...conds))
        .limit(1);
    } catch (err) {
      console.warn("Could not query players, retrying:", err);
      rows = await db
        .select()
        .from(players)
        .where(conds.length === 1 ? conds[0] : or(...conds))
        .limit(1);
    }

    let player = rows[0] ?? null;

    // Si el usuario está autenticado pero aún no tiene fila en players, la creamos automáticamente
    if (!player && (user.email || user.googleId)) {
      try {
        const defaultName =
          user.name?.trim() || (user.email ? user.email.split("@")[0] : "Jugador");
        const inserted = await db
          .insert(players)
          .values({
            name: defaultName,
            email: user.email ? user.email.toLowerCase().trim() : null,
            googleId: user.googleId || null,
            stars: "3.0",
            priorityOrder: 99,
            preferredPosition: "MED",
            preferredFoot: "R",
          })
          .returning();
        if (inserted[0]) {
          player = inserted[0];
        }
      } catch (e) {
        console.error("Error auto-creando jugador para usuario autenticado:", e);
        try {
          const requery = await db
            .select()
            .from(players)
            .where(conds.length === 1 ? conds[0] : or(...conds))
            .limit(1);
          player = requery[0] ?? null;
        } catch {}
      }
    } else if (player && user.googleId && !player.googleId) {
      try {
        await db.update(players).set({ googleId: user.googleId }).where(eq(players.id, player.id));
        player.googleId = user.googleId;
      } catch (e) {
        console.warn("Could not link googleId to existing player:", e);
      }
    }

    return player;
  } catch (err) {
    console.error("[getCurrentPlayer] Error:", err);
    return null;
  }
});

/**
 * Devuelve el rol del jugador actual en el grupo dado.
 * Retorna null si no es miembro activo.
 */
export const getPlayerGroupRole = cache(async (
  groupId: number
): Promise<"admin" | "member" | null> => {
  try {
    const player = await getCurrentPlayer();
    if (!player) return null;

    const row = await db
      .select({ role: groupMembers.role, status: groupMembers.status })
      .from(groupMembers)
      .where(
        and(
          eq(groupMembers.groupId, groupId),
          eq(groupMembers.playerId, player.id),
          eq(groupMembers.status, "active")
        )
      )
      .limit(1);

    if (row[0]?.role) {
      return row[0].role;
    }

    const grp = (
      await db
        .select({ createdBy: groups.createdBy })
        .from(groups)
        .where(eq(groups.id, groupId))
        .limit(1)
    )[0];

    if (grp && grp.createdBy === player.id) {
      return "admin";
    }

    return null;
  } catch (err) {
    console.error("[getPlayerGroupRole] Error:", err);
    return null;
  }
});

/**
 * Verifica si el jugador actual es admin del grupo.
 */
export async function isGroupAdmin(groupId: number): Promise<boolean> {
  const role = await getPlayerGroupRole(groupId);
  if (role === "admin") return true;

  const player = await getCurrentPlayer();
  if (!player) return false;

  try {
    const grp = (
      await db
        .select({ createdBy: groups.createdBy })
        .from(groups)
        .where(eq(groups.id, groupId))
        .limit(1)
    )[0];

    if (grp && grp.createdBy === player.id) {
      await db
        .insert(groupMembers)
        .values({ groupId, playerId: player.id, role: "admin", status: "active" })
        .onConflictDoUpdate({
          target: [groupMembers.groupId, groupMembers.playerId],
          set: { role: "admin", status: "active" },
        });
      return true;
    }
  } catch (err) {
    console.error("[isGroupAdmin] Error:", err);
  }

  return false;
}

/**
 * Lanza si el usuario no es admin del grupo.
 */
export async function requireGroupAdmin(groupId: number): Promise<void> {
  if (!(await isGroupAdmin(groupId))) {
    throw new Error("No autorizado: se requiere rol de admin en este grupo.");
  }
}

/**
 * Autoriza una operación sobre una fila de `teams` resolviendo a qué grupo pertenece
 * (teams → matches → group). Partidos legacy sin grupo exigen la sesión de admin legacy.
 * Devuelve el groupId (o null si es legacy). Lanza si la fila no existe o no hay permiso.
 */
export async function requireTeamRowAdmin(rowId: number): Promise<number | null> {
  if (!Number.isInteger(rowId) || rowId <= 0) {
    throw new Error("Fila de equipo inválida.");
  }
  const row = (
    await db
      .select({ groupId: matches.groupId })
      .from(teams)
      .innerJoin(matches, eq(matches.id, teams.matchId))
      .where(eq(teams.id, rowId))
      .limit(1)
  )[0];
  if (!row) throw new Error("Fila de equipo no encontrada.");
  if (row.groupId == null) {
    if (!(await isLegacyAdmin())) {
      throw new Error("No autorizado: se requiere sesión de admin.");
    }
    return null;
  }
  await requireGroupAdmin(row.groupId);
  return row.groupId;
}

/**
 * Verifica si el jugador actual es miembro activo del grupo.
 */
export async function isGroupMember(groupId: number): Promise<boolean> {
  const role = await getPlayerGroupRole(groupId);
  return role !== null;
}

async function queryPlayerGroups(playerId: number) {
  return await db
    .select({
      id: groups.id,
      name: groups.name,
      slug: groups.slug,
      description: groups.description,
      format: groups.format,
      defaultCapacity: groups.defaultCapacity,
      defaultDayOfWeek: groups.defaultDayOfWeek,
      defaultTime: groups.defaultTime,
      inviteCode: groups.inviteCode,
      ptsWin: groups.ptsWin,
      ptsDraw: groups.ptsDraw,
      ptsLoss: groups.ptsLoss,
      teamAName: groups.teamAName,
      teamBName: groups.teamBName,
      adminNotifyPreference: groups.adminNotifyPreference,
      signupPriorityOrder: groups.signupPriorityOrder,
      championshipName: groups.championshipName,
      championshipEndDate: groups.championshipEndDate,
      championshipStartedAt: groups.championshipStartedAt,
      championshipSummary: groups.championshipSummary,
      championshipHistory: groups.championshipHistory,
      isPro: groups.isPro,
      proPlan: groups.proPlan,
      proExpiresAt: groups.proExpiresAt,
      stripeCustomerId: groups.stripeCustomerId,
      stripeSubscriptionId: groups.stripeSubscriptionId,
      mpPreapprovalId: groups.mpPreapprovalId,
      createdBy: groups.createdBy,
      createdAt: groups.createdAt,
      role: groupMembers.role,
    })
    .from(groupMembers)
    .innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .where(
      and(
        eq(groupMembers.playerId, playerId),
        eq(groupMembers.status, "active")
      )
    );
}

/**
 * Devuelve todos los grupos activos del jugador actual.
 */
export const getPlayerGroups = cache(
  async (): Promise<(Group & { role: "admin" | "member"; pendingRequests?: number })[]> => {
    try {
      const player = await getCurrentPlayer();
      if (!player) return [];

      try {
        return await queryPlayerGroups(player.id);
      } catch (err: any) {
        console.warn("[getPlayerGroups] Error querying groups, ensuring schema and retrying:", err?.message || err);
        await ensureAdminNotifyPreferenceColumn(true);
        return await queryPlayerGroups(player.id);
      }
    } catch (err) {
      console.error("[getPlayerGroups] Error:", err);
      return [];
    }
  }
);
