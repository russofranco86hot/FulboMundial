/**
 * Métricas de negocio para el panel del dueño (/superadmin).
 *
 * `computeBusinessMetrics` es una función pura (sin DB) para poder testearla; `loadBusinessMetrics`
 * hace las consultas. Criterios:
 *  - Pago real = transacción aprobada de Mercado Pago o Stripe con monto > 0. Las activaciones
 *    manuales del superadmin (monto 0) cuentan como "bonificados", nunca como ingreso.
 *  - MRR = ingreso mensual normalizado de los grupos con plan pago vigente, usando lo que
 *    efectivamente pagaron (mensual = monto, anual = monto / 12). El vitalicio no suma MRR.
 *  - Conversión = de los grupos con el trial ya terminado (creados hace más de 30 días),
 *    cuántos pagaron alguna vez.
 *  - Los meses y semanas se cortan en hora argentina (UTC−3 fijo).
 */
import { and, gte, sql } from "drizzle-orm";
import { db, groups, matches, subscriptionTransactions, players, signups } from "@/db";

const DAY = 24 * 60 * 60 * 1000;
const ART_OFFSET_MS = 3 * 60 * 60 * 1000;
const TRIAL_DAYS = 30;
const PAID_PLANS = new Set(["pro_monthly", "pro_annual", "pro_lifetime"]);

export interface MetricsGroup {
  id: number;
  name: string;
  slug: string;
  createdAt: Date | string;
  isPro: boolean;
  proPlan: string | null;
  proExpiresAt: Date | string | null;
}

export interface MetricsTransaction {
  groupId: number | null;
  provider: string;
  planId: string;
  amount: number;
  currency: string;
  status: string;
  createdAt: Date | string;
}

export interface MetricsMatch {
  groupId: number | null;
  matchDate: Date | string;
  status: string;
}

export interface MetricsInput {
  now: Date;
  groups: MetricsGroup[];
  transactions: MetricsTransaction[];
  matches: MetricsMatch[];
  totalPlayers: number;
  activePlayers30d: number;
}

export interface WeeklyPoint {
  weekStart: string; // YYYY-MM-DD (lunes, hora ART)
  newGroups: number;
  matchesPlayed: number;
  revenueArs: number;
  payments: number;
}

export interface GroupAlert {
  id: number;
  name: string;
  slug: string;
  plan: string | null;
  date: string; // ISO
  days: number;
}

export interface BusinessMetrics {
  generatedAt: string;
  groups: { total: number; new7d: number; new30d: number; active14d: number; activeRate: number };
  plans: {
    paidActive: number;
    paidMonthly: number;
    paidAnnual: number;
    lifetime: number;
    trialActive: number;
    gifted: number;
    free: number;
  };
  revenue: {
    mrrArs: number;
    thisMonthArs: number;
    lastMonthArs: number;
    last12mArs: number;
    thisMonthUsd: number;
    last12mUsd: number;
    paymentsThisMonth: number;
    arpuArs: number | null; // ingreso promedio por pago en los últimos 12 meses
  };
  conversion: { eligible: number; converted: number; rate: number | null };
  players: { total: number; active30d: number };
  matches: { last30d: number; last7d: number };
  weekly: WeeklyPoint[];
  expiringSoon: GroupAlert[];
  recentlyLost: GroupAlert[];
}

const toDate = (d: Date | string) => (d instanceof Date ? d : new Date(d));

/** Inicio del mes en hora argentina, devuelto como instante UTC. `offset` mueve meses. */
export function artMonthStart(now: Date, offset = 0): Date {
  const art = new Date(now.getTime() - ART_OFFSET_MS);
  return new Date(Date.UTC(art.getUTCFullYear(), art.getUTCMonth() + offset, 1) + ART_OFFSET_MS);
}

/** Lunes 00:00 ART de la semana de `d`, como instante UTC. */
export function artWeekStart(d: Date): Date {
  const art = new Date(d.getTime() - ART_OFFSET_MS);
  const dow = (art.getUTCDay() + 6) % 7; // 0 = lunes
  return new Date(
    Date.UTC(art.getUTCFullYear(), art.getUTCMonth(), art.getUTCDate() - dow) + ART_OFFSET_MS
  );
}

function isRealPayment(t: MetricsTransaction): boolean {
  return t.status === "approved" && t.provider !== "manual" && Number(t.amount) > 0;
}

function round(n: number): number {
  return Math.round(n);
}

export function computeBusinessMetrics(input: MetricsInput, weeks = 8): BusinessMetrics {
  const { now } = input;
  const t = now.getTime();

  // ─── Grupos ────────────────────────────────────────────────────────────────
  const activeGroupIds = new Set<number>();
  let matches30 = 0;
  let matches7 = 0;
  for (const m of input.matches) {
    if (m.groupId == null) continue;
    const mt = toDate(m.matchDate).getTime();
    if (mt > t) continue; // futuros no cuentan como jugados
    const played = m.status === "finished" || m.status === "closed";
    if (mt >= t - 14 * DAY) activeGroupIds.add(m.groupId);
    if (played && mt >= t - 30 * DAY) matches30++;
    if (played && mt >= t - 7 * DAY) matches7++;
  }
  const total = input.groups.length;
  const created = (g: MetricsGroup) => toDate(g.createdAt).getTime();
  const groupStats = {
    total,
    new7d: input.groups.filter((g) => created(g) >= t - 7 * DAY).length,
    new30d: input.groups.filter((g) => created(g) >= t - 30 * DAY).length,
    active14d: input.groups.filter((g) => activeGroupIds.has(g.id)).length,
    activeRate: 0,
  };
  groupStats.activeRate = total ? groupStats.active14d / total : 0;

  // ─── Pagos por grupo ───────────────────────────────────────────────────────
  const paymentsByGroup = new Map<number, MetricsTransaction[]>();
  for (const tx of input.transactions) {
    if (tx.groupId == null || !isRealPayment(tx)) continue;
    const list = paymentsByGroup.get(tx.groupId) ?? [];
    list.push(tx);
    paymentsByGroup.set(tx.groupId, list);
  }
  for (const list of paymentsByGroup.values()) {
    list.sort((a, b) => toDate(b.createdAt).getTime() - toDate(a.createdAt).getTime());
  }

  // ─── Planes vigentes y MRR ─────────────────────────────────────────────────
  const plans = { paidActive: 0, paidMonthly: 0, paidAnnual: 0, lifetime: 0, trialActive: 0, gifted: 0, free: 0 };
  let mrr = 0;
  const expiringSoon: GroupAlert[] = [];
  const recentlyLost: GroupAlert[] = [];

  for (const g of input.groups) {
    const exp = g.proExpiresAt ? toDate(g.proExpiresAt).getTime() : null;
    const vigente = g.isPro && (exp === null || exp > t);

    if (!vigente) {
      plans.free++;
      // Perdidos en los últimos 30 días: vencieron y no renovaron.
      if (exp !== null && exp <= t && exp >= t - 30 * DAY) {
        recentlyLost.push({
          id: g.id,
          name: g.name,
          slug: g.slug,
          plan: g.proPlan,
          date: new Date(exp).toISOString(),
          days: Math.floor((t - exp) / DAY),
        });
      }
      continue;
    }

    if (g.proPlan === "pro_trial_30d") {
      plans.trialActive++;
    } else if (g.proPlan && PAID_PLANS.has(g.proPlan)) {
      const lastPaid = (paymentsByGroup.get(g.id) ?? []).find((p) => p.planId === g.proPlan);
      if (!lastPaid) {
        plans.gifted++; // PRO dado a mano por el superadmin (o whitelist)
      } else {
        plans.paidActive++;
        if (g.proPlan === "pro_lifetime") plans.lifetime++;
        if (g.proPlan === "pro_monthly") plans.paidMonthly++;
        if (g.proPlan === "pro_annual") plans.paidAnnual++;
        if (lastPaid.currency.toUpperCase() === "ARS") {
          if (g.proPlan === "pro_monthly") mrr += Number(lastPaid.amount);
          if (g.proPlan === "pro_annual") mrr += Number(lastPaid.amount) / 12;
        }
      }
    } else {
      plans.gifted++;
    }

    if (exp !== null && exp - t <= 14 * DAY) {
      expiringSoon.push({
        id: g.id,
        name: g.name,
        slug: g.slug,
        plan: g.proPlan,
        date: new Date(exp).toISOString(),
        days: Math.max(0, Math.ceil((exp - t) / DAY)),
      });
    }
  }
  expiringSoon.sort((a, b) => a.days - b.days);
  recentlyLost.sort((a, b) => a.days - b.days);

  // ─── Ingresos ──────────────────────────────────────────────────────────────
  const thisMonth = artMonthStart(now).getTime();
  const lastMonth = artMonthStart(now, -1).getTime();
  const yearAgo = t - 365 * DAY;
  const revenue = {
    mrrArs: round(mrr),
    thisMonthArs: 0,
    lastMonthArs: 0,
    last12mArs: 0,
    thisMonthUsd: 0,
    last12mUsd: 0,
    paymentsThisMonth: 0,
    arpuArs: null as number | null,
  };
  let payments12mArs = 0;
  for (const tx of input.transactions) {
    if (!isRealPayment(tx)) continue;
    const ts = toDate(tx.createdAt).getTime();
    const amount = Number(tx.amount);
    const ars = tx.currency.toUpperCase() === "ARS";
    if (ts >= thisMonth) {
      revenue.paymentsThisMonth++;
      if (ars) revenue.thisMonthArs += amount;
      else revenue.thisMonthUsd += amount;
    } else if (ts >= lastMonth && ars) {
      revenue.lastMonthArs += amount;
    }
    if (ts >= yearAgo) {
      if (ars) {
        revenue.last12mArs += amount;
        payments12mArs++;
      } else revenue.last12mUsd += amount;
    }
  }
  revenue.arpuArs = payments12mArs ? round(revenue.last12mArs / payments12mArs) : null;

  // ─── Conversión trial → pago ───────────────────────────────────────────────
  const eligible = input.groups.filter((g) => created(g) <= t - TRIAL_DAYS * DAY);
  const converted = eligible.filter((g) => (paymentsByGroup.get(g.id) ?? []).length > 0).length;
  const conversion = {
    eligible: eligible.length,
    converted,
    rate: eligible.length ? converted / eligible.length : null,
  };

  // ─── Serie semanal ─────────────────────────────────────────────────────────
  const currentWeek = artWeekStart(now).getTime();
  const weekly: WeeklyPoint[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = currentWeek - i * 7 * DAY;
    const end = start + 7 * DAY;
    const inWeek = (d: Date | string) => {
      const x = toDate(d).getTime();
      return x >= start && x < end && x <= t;
    };
    const realTx = input.transactions.filter((tx) => isRealPayment(tx) && inWeek(tx.createdAt));
    weekly.push({
      weekStart: new Date(start - ART_OFFSET_MS).toISOString().slice(0, 10),
      newGroups: input.groups.filter((g) => inWeek(g.createdAt)).length,
      matchesPlayed: input.matches.filter(
        (m) => m.groupId != null && (m.status === "finished" || m.status === "closed") && inWeek(m.matchDate)
      ).length,
      revenueArs: realTx
        .filter((tx) => tx.currency.toUpperCase() === "ARS")
        .reduce((s, tx) => s + Number(tx.amount), 0),
      payments: realTx.length,
    });
  }

  return {
    generatedAt: now.toISOString(),
    groups: groupStats,
    plans,
    revenue,
    conversion,
    players: { total: input.totalPlayers, active30d: input.activePlayers30d },
    matches: { last30d: matches30, last7d: matches7 },
    weekly,
    expiringSoon,
    recentlyLost: recentlyLost.slice(0, 20),
  };
}

/** Carga los datos necesarios y calcula las métricas. Solo para superadmin (lo valida quien llama). */
export async function loadBusinessMetrics(now = new Date()): Promise<BusinessMetrics> {
  const yearAgo = new Date(now.getTime() - 400 * DAY);
  const ninetyDaysAgo = new Date(now.getTime() - 90 * DAY);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * DAY);

  const [groupRows, txRows, matchRows, playerCount, activeCount] = await Promise.all([
    db
      .select({
        id: groups.id,
        name: groups.name,
        slug: groups.slug,
        createdAt: groups.createdAt,
        isPro: groups.isPro,
        proPlan: groups.proPlan,
        proExpiresAt: groups.proExpiresAt,
      })
      .from(groups),
    db
      .select({
        groupId: subscriptionTransactions.groupId,
        provider: subscriptionTransactions.provider,
        planId: subscriptionTransactions.planId,
        amount: subscriptionTransactions.amount,
        currency: subscriptionTransactions.currency,
        status: subscriptionTransactions.status,
        createdAt: subscriptionTransactions.createdAt,
      })
      .from(subscriptionTransactions)
      .where(gte(subscriptionTransactions.createdAt, yearAgo)),
    db
      .select({ groupId: matches.groupId, matchDate: matches.matchDate, status: matches.status })
      .from(matches)
      .where(gte(matches.matchDate, ninetyDaysAgo)),
    db.select({ n: sql<number>`count(*)::int` }).from(players).where(sql`${players.isGuest} = false`),
    db
      .select({ n: sql<number>`count(distinct ${signups.playerId})::int` })
      .from(signups)
      .where(and(gte(signups.signupAt, thirtyDaysAgo))),
  ]);

  // Pagos de más de un año atrás no cambian ingresos ni MRR, pero sí la conversión histórica.
  const olderPaid = await db
    .select({ groupId: subscriptionTransactions.groupId, createdAt: subscriptionTransactions.createdAt })
    .from(subscriptionTransactions)
    .where(
      sql`${subscriptionTransactions.createdAt} < ${yearAgo.toISOString()} AND ${subscriptionTransactions.provider} <> 'manual' AND ${subscriptionTransactions.amount} > 0 AND ${subscriptionTransactions.status} = 'approved'`
    );

  return computeBusinessMetrics({
    now,
    groups: groupRows,
    transactions: [
      ...txRows,
      // Solo sirven para la conversión: monto simbólico, fuera de las ventanas de ingresos.
      ...olderPaid.map((p) => ({
        groupId: p.groupId,
        provider: "historic",
        planId: "historic",
        amount: 1,
        currency: "HIST",
        status: "approved",
        createdAt: p.createdAt,
      })),
    ],
    matches: matchRows,
    totalPlayers: Number(playerCount[0]?.n ?? 0),
    activePlayers30d: Number(activeCount[0]?.n ?? 0),
  });
}
