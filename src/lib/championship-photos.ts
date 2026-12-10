/**
 * Fotos del torneo (p. ej. la del campeón). Se guardan en Postgres en base64, ya comprimidas en el
 * navegador. Solo las ven los miembros del grupo.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";

export const MAX_PHOTOS_PER_TOURNAMENT = 12;
export const MAX_PHOTO_BYTES = 600 * 1024;
const ALLOWED = ["image/jpeg", "image/png", "image/webp"] as const;
export type PhotoMime = (typeof ALLOWED)[number];

/** Clave del torneo vigente: su fecha de inicio (o "inicial" si nunca se reinició). */
export function tournamentPhotoKey(championshipStartedAt: Date | string | null | undefined): string {
  return championshipStartedAt ? `start:${new Date(championshipStartedAt).toISOString()}` : "inicial";
}

/** Verifica que el contenido sea realmente una imagen del tipo declarado (firma de archivo). */
export function sniffImage(bytes: Uint8Array): PhotoMime | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (
    bytes.length > 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  )
    return "image/webp";
  return null;
}

export function decodeBase64(b64: string): Uint8Array | null {
  try {
    const clean = b64.replace(/^data:[^,]*,/, "");
    if (!/^[A-Za-z0-9+/]+=*$/.test(clean)) return null;
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export type ValidatedPhoto = { ok: true; mime: PhotoMime; base64: string } | { ok: false; error: string };

export function validatePhoto(base64: string): ValidatedPhoto {
  const bytes = decodeBase64(String(base64 || ""));
  if (!bytes || bytes.length === 0) return { ok: false, error: "La imagen no es válida." };
  if (bytes.length > MAX_PHOTO_BYTES) return { ok: false, error: "La imagen es muy pesada (máximo 600 KB)." };
  const mime = sniffImage(bytes);
  if (!mime) return { ok: false, error: "Solo se aceptan fotos JPG, PNG o WebP." };
  return { ok: true, mime, base64: String(base64).replace(/^data:[^,]*,/, "") };
}

let tableReady: Promise<void> | null = null;

/** Misma estructura que drizzle/0003_championship_photos.sql (por si la migración no corrió). */
async function ensureTable() {
  if (!tableReady) {
    tableReady = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "championship_photos" (
          "id" serial PRIMARY KEY NOT NULL,
          "group_id" integer NOT NULL,
          "photo_key" text NOT NULL,
          "mime" text NOT NULL,
          "data" text NOT NULL,
          "caption" text,
          "uploaded_by" integer,
          "created_at" timestamp with time zone DEFAULT now() NOT NULL,
          CONSTRAINT "championship_photos_group_id_groups_id_fk" FOREIGN KEY ("group_id")
            REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action,
          CONSTRAINT "championship_photos_uploaded_by_players_id_fk" FOREIGN KEY ("uploaded_by")
            REFERENCES "public"."players"("id") ON DELETE set null ON UPDATE no action
        )
      `);
      await db.execute(
        sql`CREATE INDEX IF NOT EXISTS "championship_photos_group_key_idx" ON "championship_photos" USING btree ("group_id","photo_key")`
      );
    })().catch((err) => {
      tableReady = null;
      throw err;
    });
  }
  return tableReady;
}

export interface PhotoMeta {
  id: number;
  caption: string | null;
  uploadedBy: number | null;
  uploaderName: string | null;
  createdAt: string;
}

export async function listPhotos(groupId: number, photoKey: string): Promise<PhotoMeta[]> {
  await ensureTable();
  const res = await db.execute(sql`
    SELECT cp.id, cp.caption, cp.uploaded_by, p.name AS uploader, cp.created_at
    FROM championship_photos cp LEFT JOIN players p ON p.id = cp.uploaded_by
    WHERE cp.group_id = ${groupId} AND cp.photo_key = ${photoKey}
    ORDER BY cp.created_at ASC
  `);
  return (res.rows as Record<string, unknown>[]).map((r) => ({
    id: Number(r.id),
    caption: (r.caption as string | null) ?? null,
    uploadedBy: r.uploaded_by == null ? null : Number(r.uploaded_by),
    uploaderName: (r.uploader as string | null) ?? null,
    createdAt: new Date(String(r.created_at)).toISOString(),
  }));
}

export async function addPhoto(opts: {
  groupId: number;
  photoKey: string;
  mime: PhotoMime;
  base64: string;
  caption: string | null;
  uploadedBy: number | null;
}): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  await ensureTable();
  const count = await db.execute(
    sql`SELECT count(*)::int AS n FROM championship_photos WHERE group_id = ${opts.groupId} AND photo_key = ${opts.photoKey}`
  );
  if (Number((count.rows[0] as { n: number }).n) >= MAX_PHOTOS_PER_TOURNAMENT) {
    return { ok: false, error: `Ya hay ${MAX_PHOTOS_PER_TOURNAMENT} fotos de este torneo. Borrá alguna para subir otra.` };
  }
  const res = await db.execute(sql`
    INSERT INTO championship_photos (group_id, photo_key, mime, data, caption, uploaded_by)
    VALUES (${opts.groupId}, ${opts.photoKey}, ${opts.mime}, ${opts.base64}, ${opts.caption}, ${opts.uploadedBy})
    RETURNING id
  `);
  return { ok: true, id: Number((res.rows[0] as { id: number }).id) };
}

export async function getPhoto(id: number): Promise<{ groupId: number; mime: string; data: string; uploadedBy: number | null } | null> {
  await ensureTable();
  const res = await db.execute(sql`SELECT group_id, mime, data, uploaded_by FROM championship_photos WHERE id = ${id} LIMIT 1`);
  const r = (res.rows as Record<string, unknown>[])[0];
  return r
    ? { groupId: Number(r.group_id), mime: String(r.mime), data: String(r.data), uploadedBy: r.uploaded_by == null ? null : Number(r.uploaded_by) }
    : null;
}

export async function deletePhoto(id: number): Promise<void> {
  await ensureTable();
  await db.execute(sql`DELETE FROM championship_photos WHERE id = ${id}`);
}
