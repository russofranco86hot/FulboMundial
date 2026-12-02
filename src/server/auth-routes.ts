import { Hono } from "hono";
import { verifyCredentials, registerOrSetPassword } from "@/lib/auth-credentials";
import {
  clearSessionCookieHeader,
  createSessionCookieHeader,
  signSessionJwt,
} from "@/lib/edge-auth";
import { getRequestContext, runWithRequestContext, type ContextUser } from "@/lib/request-context";
import { getCurrentPlayer, getSessionUser } from "@/lib/session";
import { isSuperAdmin } from "@/lib/superadmin";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { requestPasswordReset, resetPasswordWithToken } from "@/lib/password-reset";
import { db, players } from "@/db";
import { sql } from "drizzle-orm";

const TOO_MANY = "Demasiados intentos. Esperá un minuto y probá de nuevo.";

export const authApp = new Hono();

const OAUTH_STATE_COOKIE = "fm_oauth_state";

function oauthStateCookie(value: string, reqUrl: string, maxAge: number): string {
  const host = new URL(reqUrl).hostname;
  const parts = [
    `${OAUTH_STATE_COOKIE}=${value}`,
    "Path=/api/auth",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (reqUrl.startsWith("https://")) parts.push("Secure");
  // Mismo criterio que la cookie de sesión: compartida entre apex, www y api.
  if (host === "fulbomundial.com.ar" || host.endsWith(".fulbomundial.com.ar")) {
    parts.push("Domain=.fulbomundial.com.ar");
  }
  return parts.join("; ");
}

function getCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

function safeOriginForOAuth(reqUrl: string): string {
  const url = new URL(reqUrl);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
    return url.origin;
  }
  return process.env.APP_URL || "https://fulbomundial.com.ar";
}

function safeCallbackUrl(raw: string | null | undefined, fallback = "/grupos"): string {
  if (!raw) return fallback;
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return fallback;
}

authApp.get("/session", async (c) => {
  const user = await getSessionUser();
  if (!user) {
    return c.json({ user: null, player: null, superAdmin: false });
  }
  const [player, superAdmin] = await Promise.all([
    getCurrentPlayer(),
    isSuperAdmin(),
  ]);
  return c.json({ user, player, superAdmin });
});

authApp.post("/login", async (c) => {
  try {
    const body = (await c.req.json()) as { email?: string; password?: string };
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");

    if (!email || !password) {
      return c.json({ ok: false, error: "Por favor ingresá tu correo y contraseña." }, 400);
    }

    const ip = clientIp(c.req.raw);
    const [ipOk, emailOk] = await Promise.all([
      checkRateLimit("auth", `login-ip:${ip}`),
      checkRateLimit("auth", `login-email:${email}`),
    ]);
    if (!ipOk || !emailOk) {
      return c.json({ ok: false, error: TOO_MANY }, 429);
    }

    const player = await verifyCredentials(email, password);
    if (!player) {
      return c.json({ ok: false, error: "Correo o contraseña incorrectos." }, 401);
    }

    const sessionUser: ContextUser = {
      name: player.name,
      email: player.email,
      googleId: player.googleId || undefined,
    };

    const token = await signSessionJwt(sessionUser);
    const ctx = getRequestContext();
    if (ctx) {
      ctx.setCookies.push(createSessionCookieHeader(token, c.req.url));
    }

    return c.json({ ok: true, token, user: sessionUser });
  } catch (err) {
    console.error("[POST /api/auth/login] Error:", err);
    return c.json({ ok: false, error: "Error al iniciar sesión." }, 500);
  }
});

authApp.post("/register", async (c) => {
  try {
    const body = (await c.req.json()) as {
      name?: string;
      email?: string;
      password?: string;
      confirmPassword?: string;
    };
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const confirmPassword = String(body.confirmPassword || "");

    if (!name || !email || !password) {
      return c.json({ ok: false, error: "Por favor completá todos los campos obligatorios." }, 400);
    }
    if (!(await checkRateLimit("auth", `register-ip:${clientIp(c.req.raw)}`))) {
      return c.json({ ok: false, error: TOO_MANY }, 429);
    }
    if (name.length > 60 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return c.json({ ok: false, error: "Revisá el nombre y el correo." }, 400);
    }
    if (password !== confirmPassword) {
      return c.json({ ok: false, error: "Las contraseñas no coinciden." }, 400);
    }
    if (password.length < 8 || password.length > 200) {
      return c.json({ ok: false, error: "La contraseña debe tener entre 8 y 200 caracteres." }, 400);
    }

    const res = await registerOrSetPassword({ name, email, password });
    if (!res.ok) {
      return c.json({ ok: false, error: res.error }, 400);
    }

    const sessionUser: ContextUser = { name, email };
    const token = await signSessionJwt(sessionUser);
    const ctx = getRequestContext();
    if (ctx) {
      ctx.setCookies.push(createSessionCookieHeader(token, c.req.url));
    }

    return c.json({ ok: true, token, user: sessionUser });
  } catch (err) {
    console.error("[POST /api/auth/register] Error:", err);
    return c.json({ ok: false, error: "Error registrando la cuenta." }, 500);
  }
});

// ─── Recuperar contraseña ───────────────────────────────────────────────────
authApp.post("/forgot-password", async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as { email?: string };
    const email = String(body.email || "").trim().toLowerCase();
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return c.json({ ok: false, error: "Ingresá un correo válido." }, 400);
    }
    const [ipOk, emailOk] = await Promise.all([
      checkRateLimit("auth", `forgot-ip:${clientIp(c.req.raw)}`),
      checkRateLimit("auth", `forgot-email:${email}`),
    ]);
    if (!ipOk || !emailOk) return c.json({ ok: false, error: TOO_MANY }, 429);

    const appUrl = safeOriginForOAuth(c.req.url);
    const res = await requestPasswordReset(email, appUrl);
    if (!res.ok) {
      return c.json(
        {
          ok: false,
          error:
            "La recuperación por correo todavía no está disponible. Pedile al admin de tu grupo que te genere una clave nueva.",
        },
        503
      );
    }
    // Misma respuesta exista o no la cuenta: no revela qué emails están registrados.
    return c.json({
      ok: true,
      message: "Si ese correo tiene una cuenta con contraseña, te mandamos un link para restablecerla.",
    });
  } catch (err) {
    console.error("[POST /api/auth/forgot-password] Error:", err);
    return c.json({ ok: false, error: "No se pudo procesar el pedido. Probá de nuevo." }, 500);
  }
});

authApp.post("/reset-password", async (c) => {
  try {
    if (!(await checkRateLimit("auth", `reset-ip:${clientIp(c.req.raw)}`))) {
      return c.json({ ok: false, error: TOO_MANY }, 429);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      token?: string;
      password?: string;
      confirmPassword?: string;
    };
    const token = String(body.token || "").trim();
    const password = String(body.password || "");
    if (password !== String(body.confirmPassword || "")) {
      return c.json({ ok: false, error: "Las contraseñas no coinciden." }, 400);
    }

    const res = await resetPasswordWithToken(token, password);
    if (!res.ok) return c.json({ ok: false, error: res.error }, 400);

    // Inicia sesión directamente con la cuenta recuperada.
    const player = (
      await db
        .select({ name: players.name, email: players.email, googleId: players.googleId })
        .from(players)
        .where(sql`lower(${players.email}) = ${res.email.toLowerCase()}`)
        .limit(1)
    )[0];
    const sessionUser: ContextUser = {
      name: player?.name ?? null,
      email: res.email,
      ...(player?.googleId ? { googleId: player.googleId } : {}),
    };
    const token2 = await signSessionJwt(sessionUser);
    const ctx = getRequestContext();
    if (ctx) ctx.setCookies.push(createSessionCookieHeader(token2, c.req.url));
    return c.json({ ok: true, token: token2, user: sessionUser });
  } catch (err) {
    console.error("[POST /api/auth/reset-password] Error:", err);
    return c.json({ ok: false, error: "No se pudo restablecer la contraseña." }, 500);
  }
});

authApp.post("/logout", async (c) => {
  const ctx = getRequestContext();
  if (ctx) {
    ctx.setCookies.push(clearSessionCookieHeader(c.req.url));
  }
  return c.json({ ok: true });
});

authApp.get("/logout", async (c) => {
  const cb = safeCallbackUrl(c.req.query("callbackUrl"), "/");
  c.header("Set-Cookie", clearSessionCookieHeader(c.req.url));
  return c.redirect(cb);
});

authApp.get("/google", async (c) => {
  const clientId = process.env.AUTH_GOOGLE_ID || process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return c.json({ error: "Google OAuth no configurado (AUTH_GOOGLE_ID)." }, 500);
  }
  const cb = safeCallbackUrl(c.req.query("callbackUrl"), "/grupos");
  const origin = safeOriginForOAuth(c.req.url);
  const redirectUri = `${origin}/api/auth/callback/google`;

  const nonce = crypto.randomUUID();
  const stateObj = { callbackUrl: cb, nonce };
  const state = btoa(JSON.stringify(stateObj)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  const googleAuthUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  googleAuthUrl.searchParams.set("client_id", clientId);
  googleAuthUrl.searchParams.set("redirect_uri", redirectUri);
  googleAuthUrl.searchParams.set("response_type", "code");
  googleAuthUrl.searchParams.set("scope", "openid email profile");
  googleAuthUrl.searchParams.set("prompt", "select_account");
  googleAuthUrl.searchParams.set("state", state);

  // El nonce viaja también en una cookie: el callback solo acepta un state emitido a este
  // navegador (evita login-CSRF, donde un atacante te hace entrar con SU cuenta).
  c.header("Set-Cookie", oauthStateCookie(nonce, c.req.url, 600));
  return c.redirect(googleAuthUrl.toString());
});

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  try {
    const parts = jwt.split(".");
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/") + "==".slice(0, (4 - (parts[1].length % 4)) % 4);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

authApp.get("/callback/google", async (c) => {
  const code = c.req.query("code");
  const stateParam = c.req.query("state");
  const errParam = c.req.query("error");

  let cb = "/grupos";
  let stateNonce: string | undefined;
  if (stateParam) {
    try {
      const b64 = stateParam.replace(/-/g, "+").replace(/_/g, "/") + "==".slice(0, (4 - (stateParam.length % 4)) % 4);
      const parsed = JSON.parse(atob(b64)) as { callbackUrl?: string; nonce?: string };
      cb = safeCallbackUrl(parsed.callbackUrl, "/grupos");
      stateNonce = typeof parsed.nonce === "string" ? parsed.nonce : undefined;
    } catch {}
  }

  const origin = safeOriginForOAuth(c.req.url);
  const cookieNonce = getCookie(c.req.header("cookie"), OAUTH_STATE_COOKIE);
  c.header("Set-Cookie", oauthStateCookie("", c.req.url, 0), { append: true });

  if (!errParam && code && (!stateNonce || !cookieNonce || stateNonce !== cookieNonce)) {
    return c.redirect(`${origin}/login?error=oauth_state_mismatch`);
  }

  if (errParam || !code) {
    return c.redirect(`${origin}/login?error=${encodeURIComponent(errParam || "oauth_failed")}`);
  }

  const clientId = process.env.AUTH_GOOGLE_ID || process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.AUTH_GOOGLE_SECRET || process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return c.redirect(`${origin}/login?error=oauth_misconfigured`);
  }

  const redirectUri = `${origin}/api/auth/callback/google`;

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      const text = await tokenRes.text();
      console.error("[Google OAuth] token error:", tokenRes.status, text);
      return c.redirect(`${origin}/login?error=google_token_error`);
    }

    const tokenJson = (await tokenRes.json()) as {
      id_token?: string;
      access_token?: string;
    };

    let profile = tokenJson.id_token ? decodeJwtPayload(tokenJson.id_token) : null;
    if (!profile && tokenJson.access_token) {
      const userRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      if (userRes.ok) {
        profile = (await userRes.json()) as Record<string, unknown>;
      }
    }

    if (!profile || (!profile.email && !profile.sub)) {
      return c.redirect(`${origin}/login?error=google_profile_missing`);
    }
    // Los jugadores se vinculan por email: solo aceptamos emails que Google verificó.
    if (profile.email && profile.email_verified === false) {
      return c.redirect(`${origin}/login?error=google_email_unverified`);
    }

    const sessionUser: ContextUser = {
      name: typeof profile.name === "string" ? profile.name : null,
      email: typeof profile.email === "string" ? profile.email.toLowerCase().trim() : null,
      image: typeof profile.picture === "string" ? profile.picture : null,
      googleId: typeof profile.sub === "string" ? profile.sub : undefined,
    };

    // Asegura creación o vinculación inmediata del Player en Neon
    await runWithRequestContext(
      { user: sessionUser, reqUrl: c.req.url, cookies: {} },
      async () => {
        await getCurrentPlayer();
      }
    );

    const jwt = await signSessionJwt(sessionUser);
    c.header("Set-Cookie", createSessionCookieHeader(jwt, c.req.url), { append: true });

    return c.redirect(`${origin}${cb}`);
  } catch (err) {
    console.error("[Google OAuth callback] Exception:", err);
    return c.redirect(`${origin}/login?error=google_callback_exception`);
  }
});
