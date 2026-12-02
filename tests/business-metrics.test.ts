import "./setup-env";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeBusinessMetrics,
  artMonthStart,
  artWeekStart,
  type MetricsInput,
} from "../src/lib/business-metrics";

const NOW = new Date("2026-12-10T15:00:00Z"); // jueves 10/12 12:00 ART
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86400000);
const daysAhead = (d: number) => new Date(NOW.getTime() + d * 86400000);

function base(): MetricsInput {
  return {
    now: NOW,
    totalPlayers: 50,
    activePlayers30d: 20,
    groups: [
      // 1: mensual pago vigente, creado hace 60 días
      { id: 1, name: "Miércoles", slug: "mie", createdAt: daysAgo(60), isPro: true, proPlan: "pro_monthly", proExpiresAt: daysAhead(5) },
      // 2: anual pago vigente
      { id: 2, name: "Jueves", slug: "jue", createdAt: daysAgo(100), isPro: true, proPlan: "pro_annual", proExpiresAt: daysAhead(200) },
      // 3: en prueba
      { id: 3, name: "Nuevo", slug: "nue", createdAt: daysAgo(3), isPro: true, proPlan: "pro_trial_30d", proExpiresAt: daysAhead(27) },
      // 4: vitalicio regalado a mano (sin pago real)
      { id: 4, name: "Fundador", slug: "fun", createdAt: daysAgo(400), isPro: true, proPlan: "pro_lifetime", proExpiresAt: null },
      // 5: trial vencido hace 10 días, nunca pagó
      { id: 5, name: "Perdido", slug: "per", createdAt: daysAgo(40), isPro: true, proPlan: "pro_trial_30d", proExpiresAt: daysAgo(10) },
    ],
    transactions: [
      { groupId: 1, provider: "mercadopago", planId: "pro_monthly", amount: 4000, currency: "ARS", status: "approved", createdAt: daysAgo(25) },
      { groupId: 2, provider: "mercadopago", planId: "pro_annual", amount: 36000, currency: "ARS", status: "approved", createdAt: daysAgo(2) },
      { groupId: 4, provider: "manual", planId: "pro_lifetime", amount: 0, currency: "ARS", status: "approved", createdAt: daysAgo(30) },
      { groupId: 2, provider: "mercadopago", planId: "pro_annual", amount: 36000, currency: "ARS", status: "rejected", createdAt: daysAgo(1) },
    ],
    matches: [
      { groupId: 1, matchDate: daysAgo(2), status: "finished" },
      { groupId: 1, matchDate: daysAgo(9), status: "finished" },
      { groupId: 2, matchDate: daysAgo(20), status: "finished" },
      { groupId: 3, matchDate: daysAhead(2), status: "open" }, // futuro: no cuenta
    ],
  };
}

test("métricas: planes, bonificados y MRR con lo efectivamente pagado", () => {
  const m = computeBusinessMetrics(base());
  assert.equal(m.plans.paidActive, 2);
  assert.equal(m.plans.paidMonthly, 1);
  assert.equal(m.plans.paidAnnual, 1);
  assert.equal(m.plans.trialActive, 1);
  assert.equal(m.plans.gifted, 1, "el vitalicio manual es bonificado, no pago");
  assert.equal(m.plans.free, 1);
  assert.equal(m.revenue.mrrArs, 4000 + 3000);
});

test("métricas: ingresos ignoran manuales y rechazados; cortes por mes ART", () => {
  const m = computeBusinessMetrics(base());
  // Mes actual (desde 01/12 ART): solo el anual de hace 2 días. El mensual (hace 25 días) es de noviembre.
  assert.equal(m.revenue.thisMonthArs, 36000);
  assert.equal(m.revenue.lastMonthArs, 4000);
  assert.equal(m.revenue.last12mArs, 40000);
  assert.equal(m.revenue.paymentsThisMonth, 1);
  assert.equal(m.revenue.arpuArs, 20000);
});

test("métricas: conversión solo sobre grupos con la prueba terminada", () => {
  const m = computeBusinessMetrics(base());
  // Elegibles: creados hace > 30 días → 1, 2, 4, 5. Pagaron: 1 y 2.
  assert.equal(m.conversion.eligible, 4);
  assert.equal(m.conversion.converted, 2);
  assert.equal(m.conversion.rate, 0.5);
});

test("métricas: actividad, alertas y serie semanal", () => {
  const m = computeBusinessMetrics(base());
  assert.equal(m.groups.total, 5);
  assert.equal(m.groups.active14d, 1, "solo el grupo 1 jugó en 14 días");
  assert.equal(m.groups.new7d, 1);
  assert.equal(m.matches.last30d, 3);
  assert.equal(m.matches.last7d, 1);
  assert.deepEqual(m.expiringSoon.map((g) => g.id), [1]);
  assert.deepEqual(m.recentlyLost.map((g) => g.id), [5]);
  assert.equal(m.weekly.length, 8);
  assert.equal(m.weekly.reduce((s, w) => s + w.revenueArs, 0), 40000);
  assert.equal(m.weekly[m.weekly.length - 1].newGroups, 1);
});

test("métricas: sin datos no rompe (división por cero)", () => {
  const m = computeBusinessMetrics({ now: NOW, groups: [], transactions: [], matches: [], totalPlayers: 0, activePlayers30d: 0 });
  assert.equal(m.conversion.rate, null);
  assert.equal(m.revenue.arpuArs, null);
  assert.equal(m.groups.activeRate, 0);
});

test("fechas ART: inicio de mes y de semana", () => {
  // 01/12 00:30 ART = 01/12 03:30 UTC → mes de diciembre
  assert.equal(artMonthStart(new Date("2026-12-01T03:30:00Z")).toISOString(), "2026-12-01T03:00:00.000Z");
  // 01/12 00:30 UTC = 30/11 21:30 ART → todavía noviembre
  assert.equal(artMonthStart(new Date("2026-12-01T00:30:00Z")).toISOString(), "2026-11-01T03:00:00.000Z");
  // Jueves 10/12 → lunes 07/12 00:00 ART
  assert.equal(artWeekStart(NOW).toISOString(), "2026-12-07T03:00:00.000Z");
});
