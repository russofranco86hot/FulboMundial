import { Hono } from "hono";
import { z } from "zod";
import { eq, and, gte, lte, sql } from "drizzle-orm";
import {
  db,
  pushSubscriptions,
  matches,
  groups,
  signups,
  matchVotes,
} from "@/db";
import { getCurrentPlayer } from "@/lib/session";
import { getGroupBySlug } from "@/lib/groups";
import {
  createMercadoPagoPreference,
  createStripeCheckoutSession,
  verifyAndActivateMercadoPagoPayment,
  verifyMercadoPagoWebhookSignature,
  activateGroupPro,
  deactivateGroupProBySubscription,
  verifyStripeWebhookSignature,
  createMercadoPagoSubscription,
  syncMercadoPagoPreapproval,
  processMercadoPagoAuthorizedPayment,
  SUBSCRIBABLE_PLANS,
} from "@/lib/billing";
import { PRO_PLANS, type ProPlanId } from "@/lib/plans";
import {
  generateMatchChronicle,
  cleanAudioText,
  type ChronicleInput,
} from "@/lib/ai-chronicle";
import { isAuthorizedCron } from "@/lib/cron";
import { openNextMatch, closeSignups } from "@/lib/match-actions";
import { getCurrentMatch } from "@/lib/queries";
import { pushToGroupMembers } from "@/lib/push";
import { formatArt } from "@/lib/time";
import { getSessionUser } from "@/lib/session";
import { checkRateLimit } from "@/lib/rate-limit";
import { loadPlayerCard, parseCardCode } from "@/lib/player-card";

/** Exige sesión y aplica el rate limit de IA por usuario. Devuelve un Response si hay que cortar. */
async function guardAiRequest(): Promise<{ status: 401 | 429; error: string } | null> {
  const user = await getSessionUser();
  if (!user) return { status: 401, error: "Tenés que iniciar sesión." };
  const who = user.email || user.googleId || "anon";
  if (!(await checkRateLimit("ai", `ai:${who}`))) {
    return { status: 429, error: "Muchas generaciones seguidas. Esperá un minuto." };
  }
  return null;
}

const clip = (v: unknown, max: number) => String(v ?? "").slice(0, max);

/** Normaliza y acota el input de la crónica para no mandar prompts gigantes a Gemini. */
function sanitizeChronicleInput(raw: unknown): ChronicleInput {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const names = (v: unknown) =>
    (Array.isArray(v) ? v : []).slice(0, 30).map((x) => clip(x, 60));
  const roles = (v: unknown) =>
    (Array.isArray(v) ? v : []).slice(0, 30).map((r) => {
      const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
      return {
        name: clip(o.name, 60),
        position: o.position == null ? null : clip(o.position, 10),
        isGoalkeeper: Boolean(o.isGoalkeeper),
      };
    });
  const num = (v: unknown) => Math.max(0, Math.min(99, Math.floor(Number(v) || 0)));
  const style = ["relator", "picante", "periodista"].includes(String(b.style))
    ? (b.style as ChronicleInput["style"])
    : "relator";
  return {
    matchDate: clip(b.matchDate, 40) || new Date().toISOString(),
    teamAName: clip(b.teamAName, 40) || "Equipo A",
    teamBName: clip(b.teamBName, 40) || "Equipo B",
    scoreA: num(b.scoreA),
    scoreB: num(b.scoreB),
    playersA: names(b.playersA),
    playersB: names(b.playersB),
    playerRolesA: roles(b.playerRolesA),
    playerRolesB: roles(b.playerRolesB),
    scorers: (Array.isArray(b.scorers) ? b.scorers : []).slice(0, 30).map((x) => {
      const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      return {
        name: clip(o.name, 60),
        goals: num(o.goals),
        assists: num(o.assists),
        team: o.team === "B" ? ("B" as const) : ("A" as const),
      };
    }),
    style,
    customNotes: b.customNotes == null ? undefined : clip(b.customNotes, 1500),
    appUrl: b.appUrl == null ? undefined : clip(b.appUrl, 200),
    groupName: b.groupName == null ? undefined : clip(b.groupName, 60),
  };
}

export const apiRoutesApp = new Hono();

// ─── Billing Checkout ───────────────────────────────────────────────────────
const checkoutSchema = z.object({
  groupSlug: z.string().min(1),
  planId: z.enum(["pro_monthly", "pro_annual", "pro_lifetime"]).default("pro_annual"),
  provider: z.enum(["mercadopago", "stripe"]).default("mercadopago"),
  autoRenew: z.boolean().default(false),
  payerEmail: z.string().email().max(254).optional(),
});

apiRoutesApp.post("/billing/checkout", async (c) => {
  try {
    const player = await getCurrentPlayer();
    if (!player) {
      return c.json({ error: "Debés iniciar sesión para activar FulboMundial PRO." }, 401);
    }

    const raw = await c.req.json();
    const parsed = checkoutSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        { error: "Datos de checkout inválidos.", details: parsed.error.flatten() },
        400
      );
    }

    const { groupSlug, planId, provider, autoRenew, payerEmail } = parsed.data;
    const group = await getGroupBySlug(groupSlug);
    if (!group) {
      return c.json({ error: "Grupo no encontrado." }, 404);
    }
    if (!PRO_PLANS[planId as ProPlanId]) {
      return c.json({ error: "Plan seleccionado inválido." }, 400);
    }

    const reqOrigin = new URL(c.req.url).origin;
    const frontendOrigin =
      process.env.APP_URL ||
      (reqOrigin.includes("localhost") ? reqOrigin : "https://fulbomundial.com.ar");

    if (provider === "mercadopago" && autoRenew) {
      if (!SUBSCRIBABLE_PLANS.includes(planId as ProPlanId)) {
        return c.json({ error: "La renovación automática es solo para los planes mensual y anual." }, 400);
      }
      const email = payerEmail || player.email;
      if (!email) {
        return c.json({ error: "Indicá el email de tu cuenta de Mercado Pago." }, 400);
      }
      const result = await createMercadoPagoSubscription({
        groupId: group.id,
        groupSlug: group.slug,
        groupName: group.name,
        playerId: player.id,
        payerEmail: email.toLowerCase(),
        planId: planId as ProPlanId,
        origin: frontendOrigin,
      });
      return c.json({
        ok: true,
        provider: "mercadopago",
        checkoutUrl: result.checkoutUrl,
        preapprovalId: result.preapprovalId,
      });
    }

    if (provider === "mercadopago") {
      const result = await createMercadoPagoPreference({
        groupId: group.id,
        groupSlug: group.slug,
        groupName: group.name,
        playerId: player.id,
        playerEmail: player.email,
        planId,
        origin: frontendOrigin,
      });

      return c.json({
        ok: true,
        provider: "mercadopago",
        checkoutUrl: result.checkoutUrl,
        preferenceId: result.preferenceId,
      });
    }

    const result = await createStripeCheckoutSession({
      groupId: group.id,
      groupSlug: group.slug,
      groupName: group.name,
      playerId: player.id,
      playerEmail: player.email,
      planId,
      origin: frontendOrigin,
    });

    return c.json({
      ok: true,
      provider: "stripe",
      checkoutUrl: result.checkoutUrl,
      sessionId: result.sessionId,
    });
  } catch (err) {
    console.error("[POST /api/billing/checkout] Error:", err);
    return c.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "No se pudo iniciar la sesión de pago. Intentá nuevamente.",
      },
      500
    );
  }
});

// ─── Chronicle & TTS ────────────────────────────────────────────────────────
apiRoutesApp.post("/chronicle", async (c) => {
  try {
    const blocked = await guardAiRequest();
    if (blocked) return c.json({ error: blocked.error }, blocked.status);
    const body = sanitizeChronicleInput(await c.req.json());
    const result = await generateMatchChronicle(body);
    return c.json(result);
  } catch (error) {
    console.error("Error generating match chronicle:", error);
    return c.json({ error: "No se pudo generar la crónica del partido." }, 500);
  }
});

function splitIntoChunks(text: string, maxLen = 200): string[] {
  const cleaned = cleanAudioText(text);
  if (!cleaned) return [];

  const sentences = cleaned.split(/(?<=[.!?¡¿,;])\s+/);
  const chunks: string[] = [];
  let current = "";

  for (const s of sentences) {
    if (!s.trim()) continue;
    if ((current + " " + s).trim().length <= maxLen) {
      current = (current + " " + s).trim();
    } else {
      if (current) chunks.push(current);
      if (s.length <= maxLen) {
        current = s;
      } else {
        const words = s.split(" ");
        let temp = "";
        for (const w of words) {
          if ((temp + " " + w).trim().length <= maxLen) {
            temp = (temp + " " + w).trim();
          } else {
            if (temp) chunks.push(temp);
            temp = w;
          }
        }
        current = temp;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks.slice(0, 8);
}

apiRoutesApp.post("/chronicle/tts", async (c) => {
  let geminiReason = "";
  try {
    const blocked = await guardAiRequest();
    if (blocked) return c.json({ ok: false, error: blocked.error }, blocked.status);
    const body = (await c.req.json()) as { text?: string; style?: string };
    const rawText = String(body.text || "").trim().slice(0, 2000);
    if (!rawText) {
      return c.json({ error: "Texto vacío" }, 400);
    }

    // 1) Gemini TTS con entonación de relator (uno o más WAV en orden).
    const style = ["relator", "picante", "periodista"].includes(String(body.style))
      ? (body.style as "relator" | "picante" | "periodista")
      : "relator";
    try {
      const { generateRelatorAudio } = await import("@/lib/relator-tts");
      const r = await generateRelatorAudio(rawText, style, (body as { voice?: string }).voice ?? null);
      if (r.ok) return c.json({ ok: true, format: "wav", provider: "gemini", chunks: r.chunks });
      geminiReason = r.reason;
    } catch (err) {
      geminiReason = err instanceof Error ? err.message : "error desconocido";
      console.warn("[api/chronicle/tts] Gemini TTS falló, uso el respaldo:", err);
    }

    // 2) Respaldo: TTS por fragmentos (MP3).
    const chunks = splitIntoChunks(rawText, 190);
    if (chunks.length === 0) {
      return c.json({ error: "Sin contenido" }, 400);
    }

    const voice = "es_mx_002";
    const audioBase64List = await Promise.all(
      chunks.map(async (chunk) => {
        const res = await fetch("https://tiktok-tts.weilnet.workers.dev/api/generation", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: chunk, voice }),
        });
        if (!res.ok) {
          throw new Error(`TTS upstream HTTP ${res.status}`);
        }
        const json = (await res.json()) as { success?: boolean; data?: string };
        if (!json.data) {
          throw new Error("TTS upstream sin audio");
        }
        return json.data;
      })
    );

    return c.json({ ok: true, format: "mp3-chunks", provider: "respaldo", geminiReason, chunks: audioBase64List });
  } catch (err) {
    console.warn("[api/chronicle/tts] Fallback required:", err);
    return c.json({ ok: false, error: "No se pudo generar la voz del relator.", reason: geminiReason || String((err as Error)?.message || err).slice(0, 200) }, 502);
  }
});

// ─── Fotos del torneo (solo miembros del grupo) ─────────────────────────────
apiRoutesApp.post("/group/:groupSlug/torneo/fotos", async (c) => {
  const player = await getCurrentPlayer();
  if (!player) return c.json({ ok: false, error: "Tenés que iniciar sesión." }, 401);
  const group = await getGroupBySlug(c.req.param("groupSlug"));
  if (!group) return c.json({ ok: false, error: "Grupo no encontrado." }, 404);
  const { getPlayerGroupRole } = await import("@/lib/session");
  if (!(await getPlayerGroupRole(group.id))) return c.json({ ok: false, error: "No sos parte de este grupo." }, 403);
  if (!(await checkRateLimit("auth", `photo-upload:${player.id}`))) {
    return c.json({ ok: false, error: "Subiste muchas fotos seguidas. Esperá un minuto." }, 429);
  }
  const body = (await c.req.json().catch(() => ({}))) as { data?: string; caption?: string };
  const { validatePhoto, addPhoto, tournamentPhotoKey } = await import("@/lib/championship-photos");
  const v = validatePhoto(String(body.data || ""));
  if (!v.ok) return c.json({ ok: false, error: v.error }, 400);
  const caption = String(body.caption || "").trim().slice(0, 140) || null;
  const res = await addPhoto({
    groupId: group.id,
    photoKey: tournamentPhotoKey(group.championshipStartedAt),
    mime: v.mime,
    base64: v.base64,
    caption,
    uploadedBy: player.id,
  });
  if (!res.ok) return c.json(res, 400);
  return c.json(res);
});

apiRoutesApp.get("/group-photo/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.text("No encontrada", 404);
  const { getPhoto } = await import("@/lib/championship-photos");
  const photo = await getPhoto(id);
  if (!photo) return c.text("No encontrada", 404);
  const { getPlayerGroupRole } = await import("@/lib/session");
  const { isSuperAdmin } = await import("@/lib/superadmin");
  if (!(await getPlayerGroupRole(photo.groupId)) && !(await isSuperAdmin())) return c.text("No autorizado", 403);
  const bin = atob(photo.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, {
    headers: { "Content-Type": photo.mime, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" },
  });
});

// ─── Diagnóstico de IA (solo dueño) ─────────────────────────────────────────
// Abrir https://fulbomundial.com.ar/api/superadmin/diag/ia logueado como dueño.
apiRoutesApp.get("/superadmin/diag/ia", async (c) => {
  const { isSuperAdmin } = await import("@/lib/superadmin");
  if (!(await isSuperAdmin())) return c.json({ error: "No autorizado" }, 403);
  const { diagnoseGeminiText } = await import("@/lib/gemini-text");
  const { generateRelatorAudio } = await import("@/lib/relator-tts");
  const started = Date.now();
  const [texto, voz] = await Promise.all([
    diagnoseGeminiText(),
    generateRelatorAudio("¡Gooool! ¡Golazo de prueba de FulboMundial!", "relator"),
  ]);
  return c.json({
    claveGemini: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY),
    texto,
    voz: voz.ok
      ? { ok: true, modelo: voz.model, formato: voz.format, fragmentos: voz.chunks.length, kb: Math.round((voz.chunks[0].length * 0.75) / 1024) }
      : { ok: false, motivo: voz.reason },
    ms: Date.now() - started,
  });
});

// ─── Carta pública del jugador ──────────────────────────────────────────────
apiRoutesApp.get("/public/carta", async (c) => {
  const parsed = await parseCardCode(String(c.req.query("c") || ""));
  if (!parsed) return c.json({ error: "Carta no encontrada." }, 404);
  const card = await loadPlayerCard(parsed.groupId, parsed.playerId);
  if (!card) return c.json({ error: "Carta no encontrada." }, 404);
  c.header("Cache-Control", "public, max-age=300");
  return c.json({ card });
});

// ─── Push Subscriptions ─────────────────────────────────────────────────────
// Clave PÚBLICA VAPID (no es secreta): el front la pide en runtime en vez de depender del build.
apiRoutesApp.get("/push/vapid-public-key", (c) => {
  const key = process.env.VAPID_PUBLIC_KEY || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null;
  c.header("Cache-Control", "public, max-age=3600");
  return c.json({ key });
});

apiRoutesApp.post("/push/subscribe", async (c) => {
  try {
    const body = await c.req.json();
    const sub = body?.subscription;
    if (!sub?.endpoint || !sub?.keys) {
      return c.json({ error: "Suscripción inválida" }, 400);
    }

    if (
      typeof sub.endpoint !== "string" ||
      sub.endpoint.length > 1000 ||
      !sub.endpoint.startsWith("https://") ||
      typeof sub.keys?.p256dh !== "string" ||
      typeof sub.keys?.auth !== "string"
    ) {
      return c.json({ error: "Suscripción inválida" }, 400);
    }
    const keys = { p256dh: sub.keys.p256dh.slice(0, 200), auth: sub.keys.auth.slice(0, 100) };

    const player = await getCurrentPlayer();

    // Un endpoint ya asociado a otro jugador no se puede "robar": solo se refrescan las claves
    // si es del mismo jugador o no tenía dueño. (Un navegador que cambia de cuenta debe
    // desuscribirse primero, lo que hace PushManager al cerrar sesión.)
    const existing = (
      await db
        .select({ playerId: pushSubscriptions.playerId })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.endpoint, sub.endpoint))
        .limit(1)
    )[0];

    if (!existing) {
      await db
        .insert(pushSubscriptions)
        .values({ endpoint: sub.endpoint, keys, playerId: player?.id ?? null })
        .onConflictDoNothing();
    } else if (existing.playerId == null || existing.playerId === player?.id) {
      await db
        .update(pushSubscriptions)
        .set({ keys, playerId: player?.id ?? existing.playerId })
        .where(eq(pushSubscriptions.endpoint, sub.endpoint));
    } else if (player) {
      // El mismo navegador ahora lo usa otra persona logueada: reasignamos (tiene las claves).
      await db
        .update(pushSubscriptions)
        .set({ keys, playerId: player.id })
        .where(eq(pushSubscriptions.endpoint, sub.endpoint));
    }

    return c.json({ ok: true });
  } catch (e) {
    console.error("[push/subscribe]", e);
    return c.json({ error: "Error guardando la suscripción" }, 500);
  }
});

apiRoutesApp.post("/push/unsubscribe", async (c) => {
  try {
    const body = await c.req.json();
    const endpoint = body?.endpoint;
    if (!endpoint) {
      return c.json({ error: "Falta endpoint" }, 400);
    }
    // Solo el dueño de la suscripción (o una sin dueño) puede borrarla.
    const player = await getCurrentPlayer();
    const existing = (
      await db
        .select({ playerId: pushSubscriptions.playerId })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.endpoint, String(endpoint)))
        .limit(1)
    )[0];
    if (existing && existing.playerId != null && existing.playerId !== player?.id) {
      return c.json({ error: "No autorizado" }, 403);
    }
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, String(endpoint)));
    return c.json({ ok: true });
  } catch (e) {
    console.error("[push/unsubscribe]", e);
    return c.json({ error: "Error" }, 500);
  }
});

// ─── Webhooks: MercadoPago & Stripe ─────────────────────────────────────────
async function handleMercadoPagoNotification(req: Request) {
  try {
    const url = new URL(req.url);
    const body =
      req.method === "POST"
        ? ((await req.json().catch(() => ({}))) as {
            id?: string | number;
            type?: string;
            action?: string;
            topic?: string;
            data?: { id?: string | number };
          })
        : {};

    const topic =
      body.type || body.topic || url.searchParams.get("type") || url.searchParams.get("topic");
    const dataId = String(
      body.data?.id || url.searchParams.get("data.id") || url.searchParams.get("id") || ""
    ).trim();

    if (!dataId) {
      return { status: 200 as const, payload: { received: true, ignored: true } };
    }
    const isSubscription = topic === "subscription_preapproval" || topic === "preapproval";
    const isRecurringCharge = topic === "subscription_authorized_payment";
    // Ojo: "subscription_authorized_payment" contiene "payment"; se rutea antes que los pagos comunes.
    if (!isSubscription && !isRecurringCharge && topic && !topic.includes("payment")) {
      return { status: 200 as const, payload: { received: true, ignored: true } };
    }

    const xSignature = req.headers.get("x-signature");
    const xRequestId = req.headers.get("x-request-id");

    const isValidSig = verifyMercadoPagoWebhookSignature({
      xSignature,
      xRequestId,
      dataId,
    });

    if (!isValidSig) {
      return {
        status: 401 as const,
        payload: { error: "Firma de webhook de Mercado Pago inválida." },
      };
    }

    if (isSubscription) {
      const result = await syncMercadoPagoPreapproval(dataId);
      return { status: 200 as const, payload: { received: true, ...result } };
    }
    if (isRecurringCharge) {
      const result = await processMercadoPagoAuthorizedPayment(dataId);
      return { status: 200 as const, payload: { received: true, ...result } };
    }
    const result = await verifyAndActivateMercadoPagoPayment(dataId);
    return { status: 200 as const, payload: { received: true, ...result } };
  } catch (err) {
    console.error("[Webhook MercadoPago] Error:", err);
    return {
      status: 500 as const,
      payload: { error: "Error procesando notificación de Mercado Pago." },
    };
  }
}

apiRoutesApp.post("/webhooks/mercadopago", async (c) => {
  const res = await handleMercadoPagoNotification(c.req.raw);
  return c.json(res.payload, res.status);
});

apiRoutesApp.get("/webhooks/mercadopago", async (c) => {
  const res = await handleMercadoPagoNotification(c.req.raw);
  return c.json(res.payload, res.status);
});

apiRoutesApp.post("/webhooks/stripe", async (c) => {
  try {
    const rawBody = await c.req.text();
    const signatureHeader = c.req.header("stripe-signature") ?? null;

    if (!verifyStripeWebhookSignature({ rawBody, signatureHeader })) {
      return c.json({ error: "Firma de webhook de Stripe inválida." }, 400);
    }

    const event = JSON.parse(rawBody) as {
      id: string;
      type: string;
      data: {
        object: {
          id?: string;
          client_reference_id?: string | null;
          customer?: string | null;
          subscription?: string | null;
          amount_total?: number | null;
          amount_paid?: number | null;
          currency?: string | null;
          payment_status?: string;
          metadata?: {
            groupId?: string;
            groupSlug?: string;
            playerId?: string;
            planId?: ProPlanId;
          };
        };
      };
    };

    const obj = event.data.object;

    if (
      event.type === "checkout.session.completed" ||
      event.type === "invoice.payment_succeeded"
    ) {
      const groupId = Number(obj.metadata?.groupId || obj.client_reference_id || 0);
      if (!groupId || Number.isNaN(groupId)) {
        return c.json({
          received: true,
          ignored: "No groupId in metadata/client_reference_id",
        });
      }

      const playerId = obj.metadata?.playerId ? Number(obj.metadata.playerId) : null;
      const planId: ProPlanId = obj.metadata?.planId || "pro_annual";
      const amountCents = obj.amount_total ?? obj.amount_paid ?? 0;

      const activation = await activateGroupPro({
        provider: "stripe",
        externalEventId: event.id,
        paymentId: obj.id,
        groupId,
        playerId,
        planId,
        amount: Math.round(amountCents / 100),
        currency: (obj.currency || "USD").toUpperCase(),
        stripeCustomerId: obj.customer ?? null,
        stripeSubscriptionId: obj.subscription ?? null,
        rawPayload: { eventId: event.id, type: event.type, sessionId: obj.id },
      });

      return c.json({
        received: true,
        activated: activation.ok,
        alreadyProcessed: activation.alreadyProcessed,
        expiresAt: activation.expiresAt,
      });
    }

    if (event.type === "customer.subscription.deleted" && obj.id) {
      await deactivateGroupProBySubscription({ stripeSubscriptionId: obj.id });
      return c.json({ received: true, deactivated: true });
    }

    return c.json({ received: true, unhandledType: event.type });
  } catch (err) {
    console.error("[POST /api/webhooks/stripe] Error:", err);
    return c.json({ error: "Error procesando webhook de Stripe." }, 500);
  }
});

// ─── Crons (HTTP + Scheduled Trigger Helpers) ───────────────────────────────
/**
 * Red de seguridad semanal: para cada grupo sin partido activo que jugó hace poco y no terminó el
 * torneo, abre el próximo partido en su día y hora. Nunca toca partidos existentes.
 */
export async function executeOpenSignupsCron() {
  const { shouldAutoOpenNextMatch, resolveNextMatchDate } = await import("@/lib/match-actions");
  const { isLastChampionshipMatch } = await import("@/lib/championship");
  const allGroups = await db.select().from(groups);
  const opened: { groupId: number; matchId: number; matchDate: Date }[] = [];

  for (const g of allGroups) {
    try {
      const [active] = await db
        .select({ id: matches.id })
        .from(matches)
        .where(and(eq(matches.groupId, g.id), sql`${matches.status} <> 'finished'`))
        .limit(1);
      const [last] = await db
        .select({ matchDate: matches.matchDate, capacity: matches.capacity, format: matches.format })
        .from(matches)
        .where(eq(matches.groupId, g.id))
        .orderBy(sql`${matches.matchDate} DESC`)
        .limit(1);
      const lastWasFinal = last
        ? isLastChampionshipMatch(last.matchDate, g.championshipEndDate, g.defaultDayOfWeek)
        : false;
      if (
        !shouldAutoOpenNextMatch({
          hasActiveMatch: Boolean(active),
          lastMatchDate: last?.matchDate ?? null,
          lastWasFinalChampionshipMatch: lastWasFinal,
        })
      ) {
        continue;
      }
      const match = await openNextMatch({
        groupId: g.id,
        matchDate: resolveNextMatchDate(g, last?.matchDate ?? null),
        capacity: g.defaultCapacity ?? last?.capacity ?? 10,
        format: g.format ?? last?.format ?? "F5",
        teamAName: g.teamAName ?? undefined,
        teamBName: g.teamBName ?? undefined,
        notify: true,
      });
      opened.push({ groupId: g.id, matchId: match.id, matchDate: match.matchDate });
    } catch (err) {
      console.error("[cron/open-signups] Error en grupo", g.id, err);
    }
  }
  return { ok: true, opened };
}

export async function executeCloseSignupsCron() {
  const match = await getCurrentMatch();
  if (!match || match.status === "finished") {
    return { ok: true, skipped: "sin partido abierto" };
  }
  const selection = await closeSignups(match, { notify: true });
  return {
    ok: true,
    matchId: match.id,
    playing: selection.filter((s) => s.status === "playing").length,
    substitutes: selection.filter((s) => s.status === "substitute").length,
  };
}

export async function executeMatchReminderCron() {
  const now = new Date();
  const in1Hour = new Date(now.getTime() + 1 * 60 * 60 * 1000);
  const in6Hours = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  const in20Hours = new Date(now.getTime() + 20 * 60 * 60 * 1000);
  const in28Hours = new Date(now.getTime() + 28 * 60 * 60 * 1000);
  const ago18Hours = new Date(now.getTime() - 18 * 60 * 60 * 1000);

  let sentPre24h = 0;
  let sentMatchDay = 0;
  let sentPostMatch = 0;
  let sentTrialWarnings = 0;

  // Avisos de vencimiento de PRO: trial (todos los días de los últimos 3) y planes pagos
  // (a los 7, 3 y 1 días, para no mandar una push diaria). El cron corre una vez por día.
  const in7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const expiringGroups = await db
    .select({
      id: groups.id,
      name: groups.name,
      slug: groups.slug,
      proExpiresAt: groups.proExpiresAt,
      proPlan: groups.proPlan,
      mpPreapprovalId: groups.mpPreapprovalId,
    })
    .from(groups)
    .where(
      and(
        eq(groups.isPro, true),
        gte(groups.proExpiresAt, now),
        lte(groups.proExpiresAt, in7Days)
      )
    );

  for (const g of expiringGroups) {
    if (!g.proExpiresAt) continue;
    const diffDays = Math.max(
      1,
      Math.ceil((new Date(g.proExpiresAt).getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
    );
    const isTrial = g.proPlan === "pro_trial_30d";
    // Con renovación automática no hay nada que avisar: Mercado Pago cobra solo.
    if (!isTrial && g.mpPreapprovalId) continue;
    if (isTrial ? diffDays > 3 : ![7, 3, 1].includes(diffDays)) continue;

    const when = diffDays === 1 ? "mañana" : `en ${diffDays} días`;
    await pushToGroupMembers(g.id, isTrial
      ? {
          title: `⚠️ ¡Quedan ${diffDays} días de tu Pase Capitán PRO en ${g.name}!`,
          body: `Tu temporada de prueba está por vencer. Cumplido el plazo pasarás al plan gratis. ¡Asegurá el pase para todo el equipo!`,
          url: `/grupos/${g.slug}/pro`,
          tag: `trial-expire-${g.id}`,
        }
      : {
          title: `⏳ El PRO de ${g.name} vence ${when}`,
          body: `Renovalo para no perder el historial completo, las estadísticas y las crónicas. No se cobra solo: entrá y elegí el plan.`,
          url: `/grupos/${g.slug}/pro`,
          tag: `pro-expire-${g.id}`,
        });
    sentTrialWarnings++;
  }

  const upcoming24h = await db
    .select({
      id: matches.id,
      groupId: matches.groupId,
      matchDate: matches.matchDate,
      capacity: matches.capacity,
      groupName: groups.name,
      groupSlug: groups.slug,
    })
    .from(matches)
    .innerJoin(groups, eq(groups.id, matches.groupId))
    .where(
      and(
        sql`${matches.status} <> 'finished'`,
        gte(matches.matchDate, in20Hours),
        lte(matches.matchDate, in28Hours)
      )
    );

  for (const m of upcoming24h) {
    if (!m.groupId) continue;
    const activeCountRows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(signups)
      .where(and(eq(signups.matchId, m.id), eq(signups.withdrawn, false)));
    const signedCount = Number(activeCountRows[0]?.count ?? 0);

    await pushToGroupMembers(m.groupId, {
      title: `⏰ ¡Faltan 24hs para jugar en ${m.groupName}!`,
      body: `Confirmá tu asistencia (${signedCount}/${m.capacity} anotados) para que no falte uno a último momento ⚽`,
      url: `/grupos/${m.groupSlug}`,
      tag: `pre-24h-${m.id}`,
    });
    sentPre24h++;
  }

  const upcomingToday = await db
    .select({
      id: matches.id,
      groupId: matches.groupId,
      matchDate: matches.matchDate,
      groupName: groups.name,
      groupSlug: groups.slug,
    })
    .from(matches)
    .innerJoin(groups, eq(groups.id, matches.groupId))
    .where(
      and(
        sql`${matches.status} <> 'finished'`,
        gte(matches.matchDate, in1Hour),
        lte(matches.matchDate, in6Hours)
      )
    );

  for (const m of upcomingToday) {
    if (!m.groupId) continue;
    await pushToGroupMembers(m.groupId, {
      title: `¡Hoy hay fútbol en ${m.groupName}! ⚽`,
      body: `Nos vemos a las ${formatArt(m.matchDate, "HH:mm")}. ¡Mirá la formación y no llegues tarde!`,
      url: `/grupos/${m.groupSlug}/equipos`,
      tag: `match-day-${m.id}`,
    });
    sentMatchDay++;
  }

  const recentlyFinished = await db
    .select({
      id: matches.id,
      groupId: matches.groupId,
      matchDate: matches.matchDate,
      groupName: groups.name,
      groupSlug: groups.slug,
    })
    .from(matches)
    .innerJoin(groups, eq(groups.id, matches.groupId))
    .where(
      and(
        eq(matches.status, "finished"),
        gte(matches.matchDate, ago18Hours),
        lte(matches.matchDate, now)
      )
    );

  for (const m of recentlyFinished) {
    if (!m.groupId) continue;
    const voteRows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(matchVotes)
      .where(eq(matchVotes.matchId, m.id));
    const votesCount = Number(voteRows[0]?.count ?? 0);

    if (votesCount < 6) {
      await pushToGroupMembers(m.groupId, {
        title: `🗳️ ¡Calificá a tus compañeros de ${m.groupName}!`,
        body: `Entrá a votar quién fue el MVP de la fecha ⭐ y el Burro de la fecha 🫏.`,
        url: `/partido/${m.id}`,
        tag: `post-vote-${m.id}`,
      });
      sentPostMatch++;
    }
  }

  return { ok: true, sentTrialWarnings, sentPre24h, sentMatchDay, sentPostMatch };
}

apiRoutesApp.get("/cron/open-signups", async (c) => {
  if (!isAuthorizedCron(c.req.raw)) return c.json({ error: "No autorizado" }, 401);
  try {
    return c.json(await executeOpenSignupsCron());
  } catch (e) {
    console.error("[cron/open-signups]", e);
    return c.json({ error: String(e) }, 500);
  }
});

apiRoutesApp.get("/cron/close-signups", async (c) => {
  if (!isAuthorizedCron(c.req.raw)) return c.json({ error: "No autorizado" }, 401);
  try {
    return c.json(await executeCloseSignupsCron());
  } catch (e) {
    console.error("[cron/close-signups]", e);
    return c.json({ error: String(e) }, 500);
  }
});

apiRoutesApp.get("/cron/match-reminder", async (c) => {
  if (!isAuthorizedCron(c.req.raw)) return c.json({ error: "No autorizado" }, 401);
  try {
    return c.json(await executeMatchReminderCron());
  } catch (e) {
    console.error("[cron/match-reminder]", e);
    return c.json({ error: String(e) }, 500);
  }
});

export async function runScheduledCron(cron: string) {
  if (cron === "0 2 * * 4") return executeOpenSignupsCron();
  if (cron === "0 15 * * 3") return executeCloseSignupsCron();
  if (cron === "0 21 * * 3" || cron === "0 21 * * *") return executeMatchReminderCron();
  return null;
}
