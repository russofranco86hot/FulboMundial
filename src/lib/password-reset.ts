/**
 * Recuperación de contraseña por email.
 *
 * - Solo aplica a cuentas con contraseña (tabla player_credentials). Las de Google no la necesitan.
 * - El token es aleatorio (32 bytes) y en la base se guarda solo su hash SHA-256: quien lea la DB
 *   no puede usarlo. Vence en 1 hora y es de un solo uso.
 * - Al restablecer se invalidan todos los demás tokens pendientes del jugador.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { hashPassword } from "./auth-credentials";
import { sendEmail, isEmailConfigured } from "./email";

const TOKEN_TTL_MS = 60 * 60 * 1000;

let tableReady: Promise<void> | null = null;

async function ensureTable() {
  if (!tableReady) {
    tableReady = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS password_reset_tokens (
          id SERIAL PRIMARY KEY,
          player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          used_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(
        sql`CREATE UNIQUE INDEX IF NOT EXISTS password_reset_token_uniq ON password_reset_tokens(token_hash)`
      );
      await db.execute(
        sql`CREATE INDEX IF NOT EXISTS password_reset_player_idx ON password_reset_tokens(player_id)`
      );
    })().catch((err) => {
      tableReady = null;
      throw err;
    });
  }
  return tableReady;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function generateResetToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

export async function hashResetToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return toHex(new Uint8Array(digest));
}

export function isValidTokenFormat(token: string): boolean {
  return /^[0-9a-f]{64}$/.test(token);
}

export function renderPasswordResetEmail(params: { name: string; link: string }) {
  const { name, link } = params;
  const safeName = name.replace(/[<>&"]/g, "");
  return {
    subject: "Restablecé tu contraseña de FulboMundial",
    text: `Hola ${safeName}:\n\nPediste restablecer tu contraseña de FulboMundial. Entrá a este link (vence en 1 hora):\n\n${link}\n\nSi no fuiste vos, ignorá este correo: tu contraseña no cambia.\n\nFulboMundial`,
    html: `<!doctype html><html><body style="margin:0;background:#f0fdf4;font-family:system-ui,-apple-system,Segoe UI,sans-serif">
<div style="max-width:480px;margin:0 auto;padding:24px">
  <div style="background:#ffffff;border-radius:16px;padding:28px;border:1px solid #bbf7d0">
    <div style="font-size:22px;font-weight:800;color:#14532d">⚽ FulboMundial</div>
    <p style="color:#1f2937;font-size:15px">Hola ${safeName}:</p>
    <p style="color:#1f2937;font-size:15px">Pediste restablecer tu contraseña. Tocá el botón para elegir una nueva. El link vence en 1 hora y sirve una sola vez.</p>
    <p style="text-align:center;margin:28px 0">
      <a href="${link}" style="background:#16a34a;color:#ffffff;text-decoration:none;font-weight:800;padding:14px 24px;border-radius:12px;display:inline-block">Elegir nueva contraseña</a>
    </p>
    <p style="color:#6b7280;font-size:13px">Si no fuiste vos, ignorá este correo: tu contraseña no cambia.</p>
  </div>
</div></body></html>`,
  };
}

export type RequestResetResult =
  | { ok: true }
  | { ok: false; reason: "email_not_configured" };

/**
 * Crea un token y manda el email si el correo tiene contraseña registrada.
 * Para no revelar qué emails existen, devuelve ok aunque la cuenta no exista.
 */
export async function requestPasswordReset(email: string, appUrl: string): Promise<RequestResetResult> {
  if (!isEmailConfigured()) return { ok: false, reason: "email_not_configured" };
  await ensureTable();

  const normalized = email.trim().toLowerCase();
  const res = await db.execute(sql`
    SELECT pc.player_id, p.name
    FROM player_credentials pc
    JOIN players p ON p.id = pc.player_id
    WHERE lower(pc.email) = ${normalized}
    LIMIT 1
  `);
  const row = res.rows[0] as { player_id: number; name: string | null } | undefined;
  if (!row) return { ok: true };

  const token = generateResetToken();
  const tokenHash = await hashResetToken(token);
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
  await db.execute(sql`
    INSERT INTO password_reset_tokens (player_id, token_hash, expires_at)
    VALUES (${row.player_id}, ${tokenHash}, ${expiresAt.toISOString()})
  `);

  const link = `${appUrl.replace(/\/$/, "")}/login/restablecer?token=${token}`;
  const mail = renderPasswordResetEmail({ name: row.name || "crack", link });
  const sent = await sendEmail({ to: normalized, ...mail });
  if (!sent.ok) console.error("[password-reset] No se pudo enviar el email:", sent.error);
  return { ok: true };
}

export type ResetResult = { ok: true; email: string } | { ok: false; error: string };

/** Valida el token (vigente, sin usar) y guarda la nueva contraseña. */
export async function resetPasswordWithToken(token: string, newPassword: string): Promise<ResetResult> {
  const invalid = { ok: false as const, error: "El link no es válido o ya venció. Pedí uno nuevo." };
  if (!isValidTokenFormat(token)) return invalid;
  if (newPassword.length < 8 || newPassword.length > 200) {
    return { ok: false, error: "La contraseña debe tener entre 8 y 200 caracteres." };
  }
  await ensureTable();

  const tokenHash = await hashResetToken(token);
  // Marca el token como usado de forma atómica: si dos requests llegan juntas, solo una gana.
  const claimed = await db.execute(sql`
    UPDATE password_reset_tokens
    SET used_at = NOW()
    WHERE token_hash = ${tokenHash} AND used_at IS NULL AND expires_at > NOW()
    RETURNING player_id
  `);
  const row = claimed.rows[0] as { player_id: number } | undefined;
  if (!row) return invalid;

  const cred = await db.execute(sql`
    SELECT email FROM player_credentials WHERE player_id = ${row.player_id} LIMIT 1
  `);
  const credRow = cred.rows[0] as { email: string } | undefined;
  if (!credRow) return invalid;

  const passHash = await hashPassword(newPassword);
  await db.execute(sql`
    UPDATE player_credentials SET password_hash = ${passHash} WHERE player_id = ${row.player_id}
  `);
  await db.execute(sql`
    UPDATE password_reset_tokens SET used_at = NOW()
    WHERE player_id = ${row.player_id} AND used_at IS NULL
  `);
  return { ok: true, email: credRow.email };
}
