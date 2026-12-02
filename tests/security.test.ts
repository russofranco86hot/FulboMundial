import "./setup-env";
// Tests de seguridad sin base de datos. Ejercitan el Worker real (worker.ts) cuando aplica.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

import { signSessionJwt, verifySessionJwt } from "../src/lib/edge-auth";
import { getSigningSecret } from "../src/lib/secrets";
import { hashPassword, verifyPassword } from "../src/lib/auth-credentials";
import { checkAdminPassword } from "../src/lib/admin";
import { verifyStripeWebhookSignature, verifyMercadoPagoWebhookSignature } from "../src/lib/billing";
import { checkRateLimit, __test as rl } from "../src/lib/rate-limit";
import { publicErrorMessage } from "../src/server/rpc";
import worker from "../worker";

beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret-0123456789abcdef-test";
  rl.memory.clear();
});

// ─── Sesiones ────────────────────────────────────────────────────────────────
test("JWT: firma/verifica y rechaza tokens adulterados o vencidos", async () => {
  const tok = await signSessionJwt({ name: "Fran", email: "a@b.com" });
  assert.equal((await verifySessionJwt(tok))?.email, "a@b.com");

  const [h, p, s] = tok.split(".");
  const forged = Buffer.from(JSON.stringify({ email: "owner@x.com", exp: 9e9 })).toString("base64url");
  assert.equal(await verifySessionJwt(`${h}.${forged}.${s}`), null);

  const expired = await signSessionJwt({ email: "a@b.com" }, -10);
  assert.equal(await verifySessionJwt(expired), null);
  void p;
});

test("JWT: el viejo secreto público de respaldo ya no sirve para forjar sesiones", async () => {
  delete process.env.AUTH_SECRET;
  process.env.DATABASE_URL = "postgresql://real:secret@db.example/neondb";
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(JSON.stringify({ email: "owner@x.com", exp: 9e9 })).toString("base64url");
  const sig = crypto
    .createHmac("sha256", "fulbomundial-dev-fallback-secret-change-in-prod")
    .update(`${h}.${p}`)
    .digest("base64url");
  assert.equal(await verifySessionJwt(`${h}.${p}.${sig}`), null);
  process.env.DATABASE_URL = "postgresql://invalid:invalid@localhost/invalid";
});

test("secretos: sin AUTH_SECRET ni otra variable privada, falla cerrado", () => {
  delete process.env.AUTH_SECRET;
  const prevDb = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  assert.throws(() => getSigningSecret());
  process.env.DATABASE_URL = prevDb;
});

test("admin legacy: sin ADMIN_PASSWORD o con 'pelota' no se puede entrar", () => {
  delete process.env.ADMIN_PASSWORD;
  assert.equal(checkAdminPassword("pelota"), false);
  process.env.ADMIN_PASSWORD = "pelota";
  assert.equal(checkAdminPassword("pelota"), false);
  process.env.ADMIN_PASSWORD = "una-clave-larga";
  assert.equal(checkAdminPassword("una-clave-larga"), true);
  assert.equal(checkAdminPassword("otra"), false);
  delete process.env.ADMIN_PASSWORD;
});

// ─── Contraseñas ─────────────────────────────────────────────────────────────
test("contraseñas: hash PBKDF2 100k, verifica y acepta hashes viejos de 50k", async () => {
  const h = await hashPassword("clave-segura");
  assert.match(h, /^pbkdf2:100000:/);
  assert.equal((await verifyPassword("clave-segura", h)).valid, true);
  assert.equal((await verifyPassword("otra", h)).valid, false);

  // Hash generado como lo hacía la versión anterior (50k iteraciones).
  const salt = crypto.randomBytes(16);
  const key = crypto.pbkdf2Sync("vieja", salt, 50000, 32, "sha256");
  const legacy = `pbkdf2:50000:${salt.toString("hex")}:${key.toString("hex")}`;
  assert.equal((await verifyPassword("vieja", legacy)).valid, true);
});

// ─── Webhooks ────────────────────────────────────────────────────────────────
test("webhook Stripe: firma válida pasa, inválida o vieja no", () => {
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
  const body = JSON.stringify({ id: "evt_1" });
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", "whsec_test").update(`${t}.${body}`).digest("hex");
  assert.equal(verifyStripeWebhookSignature({ rawBody: body, signatureHeader: `t=${t},v1=${sig}` }), true);
  assert.equal(verifyStripeWebhookSignature({ rawBody: body + "x", signatureHeader: `t=${t},v1=${sig}` }), false);
  const old = t - 3600;
  const oldSig = crypto.createHmac("sha256", "whsec_test").update(`${old}.${body}`).digest("hex");
  assert.equal(verifyStripeWebhookSignature({ rawBody: body, signatureHeader: `t=${old},v1=${oldSig}` }), false);
});

test("webhook Mercado Pago: valida la firma cuando hay secreto", () => {
  process.env.MP_WEBHOOK_SECRET = "mp_secret";
  const ts = "1700000000";
  const v1 = crypto
    .createHmac("sha256", "mp_secret")
    .update(`id:123;request-id:req-1;ts:${ts};`)
    .digest("hex");
  assert.equal(
    verifyMercadoPagoWebhookSignature({ xSignature: `ts=${ts},v1=${v1}`, xRequestId: "req-1", dataId: "123" }),
    true
  );
  assert.equal(
    verifyMercadoPagoWebhookSignature({ xSignature: `ts=${ts},v1=${v1}`, xRequestId: "req-1", dataId: "999" }),
    false
  );
  delete process.env.MP_WEBHOOK_SECRET;
});

// ─── Rate limit ──────────────────────────────────────────────────────────────
test("rate limit: corta después del límite y es por clave", async () => {
  for (let i = 0; i < 10; i++) assert.equal(await checkRateLimit("auth", "ip-1"), true);
  assert.equal(await checkRateLimit("auth", "ip-1"), false);
  assert.equal(await checkRateLimit("auth", "ip-2"), true);
});

// ─── RPC ─────────────────────────────────────────────────────────────────────
test("RPC: oculta errores internos de la base y deja pasar los mensajes para el usuario", () => {
  assert.equal(publicErrorMessage(new Error("Grupo no encontrado.")), "Grupo no encontrado.");
  assert.match(publicErrorMessage(new Error('Failed query: select * from "players"')), /No se pudo/);
  assert.match(publicErrorMessage(new TypeError("x is undefined")), /No se pudo/);
});

async function rpc(module: string, fn: string, args: unknown[] = [], headers: Record<string, string> = {}) {
  const res = await worker.fetch(
    new Request("http://localhost/api/rpc", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ module, fn, args }),
    }),
    {},
    { waitUntil() {} }
  );
  return { status: res.status, body: (await res.json()) as { ok: boolean; error?: string } };
}

test("RPC: sin sesión no se puede mover ni borrar jugadores de equipos (antes era público)", async () => {
  for (const [m, f, a] of [
    ["group-admin", "adminGroupMoveTeam", [1, "A", "x"]],
    ["group-admin", "adminGroupRemoveRow", [1, "x"]],
    ["grupos", "actionMoveTeamInGroup", [1, "A", "x"]],
    ["grupos", "actionRemoveTeamRowInGroup", [1, "x"]],
  ] as const) {
    const r = await rpc(m, f, [...a]);
    assert.equal(r.status, 401, `${m}.${f}`);
    assert.equal(r.body.ok, false);
  }
});

test("RPC: superadmin y admin legacy exigen permisos; funciones inexistentes o heredadas se rechazan", async () => {
  assert.equal((await rpc("superadmin", "actionSuperAdminDeleteGroup", [])).status, 401);
  assert.equal((await rpc("superadmin", "actionSuperAdminDeleteCredential", [{ __formData: [["playerId", "1"]] }])).status, 401);
  assert.equal((await rpc("admin", "deletePlayer", [])).status, 403);
  assert.equal((await rpc("app", "constructor", [])).status, 400);
  assert.equal((await rpc("app", "noExiste", [])).status, 400);
  assert.equal((await rpc("nada", "x", [])).status, 400);
});

test("RPC: un token firmado con otro secreto no da sesión", async () => {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(JSON.stringify({ email: "owner@x.com", exp: 9e9 })).toString("base64url");
  const sig = crypto.createHmac("sha256", "otro").update(`${h}.${p}`).digest("base64url");
  const r = await rpc("group-admin", "adminGroupMoveTeam", [1, "A", "x"], {
    Authorization: `Bearer ${h}.${p}.${sig}`,
  });
  assert.equal(r.status, 401);
});

// ─── IA ──────────────────────────────────────────────────────────────────────
test("IA: crónica y TTS exigen sesión", async () => {
  for (const path of ["/api/chronicle", "/api/chronicle/tts"]) {
    const res = await worker.fetch(
      new Request(`http://localhost${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "hola" }),
      }),
      {},
      { waitUntil() {} }
    );
    assert.equal(res.status, 401, path);
  }
});

// ─── OAuth ───────────────────────────────────────────────────────────────────
test("OAuth Google: el callback rechaza un state que no emitió este navegador", async () => {
  process.env.AUTH_GOOGLE_ID = "id";
  process.env.AUTH_GOOGLE_SECRET = "secret";
  const start = await worker.fetch(new Request("http://localhost/api/auth/google"), {}, { waitUntil() {} });
  assert.equal(start.status, 302);
  const cookie = start.headers.get("set-cookie") || "";
  assert.match(cookie, /fm_oauth_state=[0-9a-f-]{36}/);
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;

  // Sin la cookie (p.ej. link armado por un atacante) → rechazo, sin llamar a Google.
  const bad = await worker.fetch(
    new Request(`http://localhost/api/auth/callback/google?code=abc&state=${state}`),
    {},
    { waitUntil() {} }
  );
  assert.equal(bad.status, 302);
  assert.match(bad.headers.get("location") || "", /oauth_state_mismatch/);
});

// ─── Recuperar contraseña ────────────────────────────────────────────────────
import {
  generateResetToken,
  hashResetToken,
  isValidTokenFormat,
  renderPasswordResetEmail,
} from "../src/lib/password-reset";

test("reset: tokens aleatorios de 64 hex, hash determinístico y distinto del token", async () => {
  const a = generateResetToken();
  const b = generateResetToken();
  assert.ok(isValidTokenFormat(a) && isValidTokenFormat(b));
  assert.notEqual(a, b);
  const h = await hashResetToken(a);
  assert.equal(h, await hashResetToken(a));
  assert.notEqual(h, a);
  assert.equal(isValidTokenFormat("../../etc"), false);
  assert.equal(isValidTokenFormat(a.toUpperCase()), false);
});

test("reset: el email no permite inyectar HTML con el nombre", () => {
  const mail = renderPasswordResetEmail({ name: '<script>x</script>"', link: "https://x/y?token=ab" });
  assert.equal(mail.html.includes("<script>"), false);
  assert.match(mail.html, /token=ab/);
});

async function post(path: string, body: unknown) {
  const res = await worker.fetch(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": `10.0.0.${Math.random()}` },
      body: JSON.stringify(body),
    }),
    {},
    { waitUntil() {} }
  );
  return { status: res.status, body: (await res.json()) as { ok: boolean; error?: string } };
}

test("reset: sin proveedor de correo avisa que no está disponible (sin tocar la DB)", async () => {
  delete process.env.RESEND_API_KEY;
  delete process.env.BREVO_API_KEY;
  const r = await post("/api/auth/forgot-password", { email: "alguien@example.com" });
  assert.equal(r.status, 503);
  assert.match(r.body.error || "", /admin/);
  assert.equal((await post("/api/auth/forgot-password", { email: "no-es-email" })).status, 400);
});

test("reset: token inválido o contraseñas distintas se rechazan", async () => {
  const bad = await post("/api/auth/reset-password", { token: "abc", password: "12345678", confirmPassword: "12345678" });
  assert.equal(bad.status, 400);
  const mismatch = await post("/api/auth/reset-password", {
    token: "a".repeat(64),
    password: "12345678",
    confirmPassword: "87654321",
  });
  assert.equal(mismatch.status, 400);
  assert.match(mismatch.body.error || "", /no coinciden/);
});

// ─── SEO ─────────────────────────────────────────────────────────────────────
test("Search Console: el archivo de verificación de Google responde 200 sin redirección", async () => {
  const res = await worker.fetch(
    new Request("http://localhost/google5c97d2952d91c877.html"),
    {},
    { waitUntil() {} }
  );
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "google-site-verification: google5c97d2952d91c877.html");
});
