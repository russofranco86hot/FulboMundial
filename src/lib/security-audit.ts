/**
 * Auditoría de contraseñas para el dueño.
 *
 * Hasta diciembre 2026 el registro con contraseña permitía ponerle clave a cualquier cuenta
 * existente sin verificar el email (incluidas las vinculadas a Google y los emails de dueño).
 * Esto lista las credenciales que caen en esos casos para que el dueño decida. Ojo: no todas son
 * ataques; alguien que se registró con contraseña y DESPUÉS entró con Google queda igual.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getSuperAdminEmails, requireSuperAdmin } from "./superadmin";

export interface CredentialAuditRow {
  playerId: number;
  name: string;
  email: string;
  googleLinked: boolean;
  ownerEmail: boolean;
  credentialCreatedAt: string;
  playerCreatedAt: string;
  /** La contraseña se creó después de que el jugador ya existía (caso más sospechoso). */
  createdAfterPlayer: boolean;
}

export async function loadCredentialAudit(): Promise<CredentialAuditRow[]> {
  await requireSuperAdmin();
  const owners = [...getSuperAdminEmails()];
  const res = await db.execute(sql`
    SELECT pc.player_id, p.name, pc.email, p.google_id IS NOT NULL AS google_linked,
           pc.created_at AS cred_created, p.created_at AS player_created
    FROM player_credentials pc
    JOIN players p ON p.id = pc.player_id
    WHERE p.google_id IS NOT NULL
       OR lower(pc.email) IN (${sql.join(owners.map((e) => sql`${e}`), sql`, `)})
    ORDER BY pc.created_at DESC
    LIMIT 200
  `);
  const ownerSet = new Set(owners);
  return (res.rows as Record<string, unknown>[]).map((r) => {
    const cred = new Date(String(r.cred_created));
    const player = new Date(String(r.player_created));
    return {
      playerId: Number(r.player_id),
      name: String(r.name),
      email: String(r.email),
      googleLinked: Boolean(r.google_linked),
      ownerEmail: ownerSet.has(String(r.email).toLowerCase()),
      credentialCreatedAt: cred.toISOString(),
      playerCreatedAt: player.toISOString(),
      // Margen de 10 minutos: el registro normal crea jugador y contraseña juntos.
      createdAfterPlayer: cred.getTime() - player.getTime() > 10 * 60 * 1000,
    };
  });
}

/** Quita la contraseña de un jugador: tendrá que entrar con Google (o recuperar la clave). */
export async function deletePlayerCredential(playerId: number): Promise<void> {
  await requireSuperAdmin();
  await db.execute(sql`DELETE FROM player_credentials WHERE player_id = ${playerId}`);
  await db.execute(
    sql`UPDATE password_reset_tokens SET used_at = NOW() WHERE player_id = ${playerId} AND used_at IS NULL`
  ).catch(() => {});
}
