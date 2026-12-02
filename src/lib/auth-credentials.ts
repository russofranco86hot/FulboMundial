import { scryptSync, timingSafeEqual } from "node:crypto";
import { db, players } from "@/db";
import { eq, sql } from "drizzle-orm";

// 100k es el máximo que admite crypto.subtle en Cloudflare Workers. Los hashes viejos
// (50k) siguen verificando porque las iteraciones se guardan en el propio hash.
const PBKDF2_ITERATIONS = 100000;
const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePbkdf2Hex(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: salt as BufferSource,
      iterations,
    },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

let credentialsTableChecked = false;

export async function ensureCredentialsTable() {
  if (process.env.RUN_DB_MIGRATIONS !== "true") return;
  if (credentialsTableChecked) return;
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS player_credentials (
        id SERIAL PRIMARY KEY,
        player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT player_credentials_email_uniq UNIQUE (email)
      )
    `);
    await db.execute(sql`
      CREATE INDEX IF NOT EXISTS player_credentials_player_idx ON player_credentials(player_id)
    `);
    credentialsTableChecked = true;
  } catch (err) {
    console.error("Error creating player_credentials table:", err);
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2Hex(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2:${PBKDF2_ITERATIONS}:${bytesToHex(salt)}:${bytesToHex(derived)}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<{ valid: boolean; needsUpgrade: boolean }> {
  try {
    if (storedHash.startsWith("pbkdf2:")) {
      const [, iterStr, saltHex, keyHex] = storedHash.split(":");
      const iterations = Number(iterStr);
      if (!iterations || !saltHex || !keyHex) {
        return { valid: false, needsUpgrade: false };
      }
      const derived = await derivePbkdf2Hex(password, hexToBytes(saltHex), iterations);
      const expected = hexToBytes(keyHex);
      return { valid: timingSafeEqualBytes(derived, expected), needsUpgrade: false };
    }

    // Fallback legacy scrypt (<saltHex>:<scryptHex>): verifica y marca para migrar a PBKDF2
    const [salt, key] = storedHash.split(":");
    if (!salt || !key) return { valid: false, needsUpgrade: false };
    const derived = scryptSync(password, salt, 64);
    const keyBuffer = Buffer.from(key, "hex");
    if (derived.length !== keyBuffer.length) return { valid: false, needsUpgrade: false };
    return { valid: timingSafeEqual(derived, keyBuffer), needsUpgrade: true };
  } catch {
    return { valid: false, needsUpgrade: false };
  }
}

/**
 * Valida email y contraseña contra la base de datos.
 * Retorna el objeto Player si es correcto, o null si falla.
 */
export async function verifyCredentials(emailInput: string, passwordInput: string) {
  await ensureCredentialsTable();
  const normalizedEmail = emailInput.toLowerCase().trim();

  let credRow: { player_id: number; password_hash: string } | undefined;
  try {
    const res = await db.execute(sql`
      SELECT player_id, password_hash
      FROM player_credentials
      WHERE lower(email) = ${normalizedEmail}
      LIMIT 1
    `);
    credRow = res.rows[0] as { player_id: number; password_hash: string } | undefined;
  } catch (err) {
    console.warn("Could not query player_credentials:", err);
    return null;
  }

  if (!credRow) return null;

  const { valid, needsUpgrade } = await verifyPassword(passwordInput, credRow.password_hash);
  if (!valid) return null;

  if (needsUpgrade) {
    try {
      const upgradedHash = await hashPassword(passwordInput);
      await db.execute(sql`
        UPDATE player_credentials
        SET password_hash = ${upgradedHash}
        WHERE player_id = ${credRow.player_id}
      `);
    } catch (err) {
      console.warn("Could not upgrade scrypt hash to pbkdf2:", err);
    }
  }

  // Obtener el jugador
  const player = (
    await db
      .select()
      .from(players)
      .where(eq(players.id, credRow.player_id))
      .limit(1)
  )[0];

  return player ?? null;
}

/**
 * Registra o establece una contraseña para un email.
 * Si ya existía un jugador con este email en la tabla players (agregado por un admin),
 * se le asocia la contraseña sin duplicar el jugador.
 */
export async function registerOrSetPassword(params: {
  name: string;
  email: string;
  password: string;
}) {
  await ensureCredentialsTable();
  const normalizedEmail = params.email.toLowerCase().trim();
  const name = params.name.trim();

  if (params.password.length < 8) {
    return { ok: false, error: "La contraseña debe tener al menos 8 caracteres." };
  }

  // Verificar si ya tiene contraseña registrada
  try {
    const existingCred = await db.execute(sql`
      SELECT id FROM player_credentials
      WHERE lower(email) = ${normalizedEmail}
      LIMIT 1
    `);
    if (existingCred.rows.length > 0) {
      return {
        ok: false,
        error: "Este correo ya tiene una contraseña registrada. Podés iniciar sesión directamente.",
      };
    }
  } catch (err) {
    console.warn("Error checking existing creds:", err);
  }

  // Los emails de dueño nunca se pueden reclamar por registro con contraseña:
  // el superadmin se determina por email y no verificamos la casilla.
  const { getSuperAdminEmails } = await import("./superadmin");
  if (getSuperAdminEmails().has(normalizedEmail)) {
    return {
      ok: false,
      error: "Este correo no puede registrarse con contraseña. Iniciá sesión con Google.",
    };
  }

  // Buscar si ya existe el jugador en la tabla players
  const existingPlayer = (
    await db
      .select()
      .from(players)
      .where(sql`lower(${players.email}) = ${normalizedEmail}`)
      .limit(1)
  )[0];

  // Si el jugador ya está vinculado a una cuenta de Google, la única prueba de que
  // el email es de quien se registra es entrar con Google. Sin esto, cualquiera podría
  // ponerle contraseña a la cuenta de otro y entrar como él.
  if (existingPlayer?.googleId) {
    return {
      ok: false,
      error:
        "Este correo ya está vinculado a una cuenta de Google. Iniciá sesión con Google.",
    };
  }

  let targetPlayerId: number;

  if (existingPlayer) {
    targetPlayerId = existingPlayer.id;
    // Si no tenía nombre o era genérico y se proporcionó uno nuevo, actualizar
    if (name && (!existingPlayer.name || existingPlayer.name === "Jugador")) {
      await db.update(players).set({ name }).where(eq(players.id, targetPlayerId));
    }
  } else {
    // Crear el jugador nuevo
    const inserted = await db
      .insert(players)
      .values({
        name: name || "Jugador",
        email: normalizedEmail,
        isGuest: false,
        isHistorico: false,
        priorityOrder: 99,
        stars: "3",
      })
      .returning();
    targetPlayerId = inserted[0].id;
  }

  // Guardar credenciales
  const passHash = await hashPassword(params.password);
  await db.execute(sql`
    INSERT INTO player_credentials (player_id, email, password_hash, created_at)
    VALUES (${targetPlayerId}, ${normalizedEmail}, ${passHash}, NOW())
    ON CONFLICT (email) DO NOTHING
  `);

  return { ok: true, playerId: targetPlayerId };
}

export async function adminResetPlayerPassword(playerId: number, newPassword: string) {
  await ensureCredentialsTable();
  if (newPassword.length < 6) {
    return { ok: false, error: "La contraseña debe tener al menos 6 caracteres." };
  }
  const player = (
    await db
      .select({ id: players.id, email: players.email })
      .from(players)
      .where(eq(players.id, playerId))
      .limit(1)
  )[0];

  if (!player || !player.email) {
    return { ok: false, error: "El jugador no existe o no tiene un correo asignado." };
  }

  const normalizedEmail = player.email.toLowerCase().trim();
  const passHash = await hashPassword(newPassword);

  await db.execute(sql`
    INSERT INTO player_credentials (player_id, email, password_hash, created_at)
    VALUES (${player.id}, ${normalizedEmail}, ${passHash}, NOW())
    ON CONFLICT (email) DO UPDATE
    SET password_hash = ${passHash}, player_id = ${player.id}
  `);

  return { ok: true };
}
