import "./setup-env";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  createMercadoPagoSubscription,
  processMercadoPagoAuthorizedPayment,
  syncMercadoPagoPreapproval,
  parseSubscriptionRef,
  isAmountValidForPlan,
} from "../src/lib/billing";
import worker from "../worker";

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let routes: Record<string, unknown> = {};
const realFetch = globalThis.fetch;

beforeEach(() => {
  calls = [];
  routes = {};
  process.env.MP_ACCESS_TOKEN = "TEST-token";
  delete process.env.MP_WEBHOOK_SECRET;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://api.mercadopago.com")) return realFetch(input as RequestInfo, init);
    const path = url.replace("https://api.mercadopago.com", "");
    calls.push({ url: path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    const key = Object.keys(routes).find((k) => path.startsWith(k));
    if (!key) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(routes[key]), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const subRef = (o: object = {}) => JSON.stringify({ groupId: 7, playerId: 3, planId: "pro_monthly", kind: "sub", ...o });

test("suscripción: el alta manda status pending, monto y frecuencia del plan", async () => {
  routes["/preapproval"] = { id: "pre_1", init_point: "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pre_1" };
  const r = await createMercadoPagoSubscription({
    groupId: 7, groupSlug: "mie", groupName: "Miércoles", playerId: 3, payerEmail: "a@b.com", planId: "pro_annual", origin: "https://fulbomundial.com.ar",
  });
  assert.equal(r.preapprovalId, "pre_1");
  assert.match(r.checkoutUrl, /preapproval_id=pre_1/);
  const body = calls[0].body as Record<string, any>;
  assert.equal(calls[0].method, "POST");
  assert.equal(body.status, "pending");
  assert.equal(body.payer_email, "a@b.com");
  assert.deepEqual(body.auto_recurring, { frequency: 12, frequency_type: "months", transaction_amount: 36000, currency_id: "ARS" });
  assert.deepEqual(parseSubscriptionRef(body.external_reference), { groupId: 7, playerId: 3, planId: "pro_annual", kind: "sub" });
  assert.match(body.back_url, /\/grupos\/mie\/pro\?status=subscribed/);
});

test("suscripción: el vitalicio y el trial no se pueden suscribir", async () => {
  await assert.rejects(
    createMercadoPagoSubscription({ groupId: 1, groupSlug: "x", groupName: "x", playerId: 1, payerEmail: "a@b.com", planId: "pro_lifetime", origin: "https://x" }),
    /mensual y anual/
  );
  assert.equal(calls.length, 0);
});

test("suscripción: referencias ajenas o inválidas se ignoran", async () => {
  assert.equal(parseSubscriptionRef('{"groupId":7,"planId":"pro_monthly"}'), null, "sin kind=sub (pago único)");
  assert.equal(parseSubscriptionRef(subRef({ planId: "pro_lifetime" })), null);
  assert.equal(parseSubscriptionRef("basura"), null);
  routes["/preapproval/pre_x"] = { id: "pre_x", status: "authorized", external_reference: "YG-1234" };
  assert.deepEqual(await syncMercadoPagoPreapproval("pre_x"), { status: "ignored", groupId: null });
});

test("cobro recurrente: si el pago no está aprobado no activa nada", async () => {
  routes["/authorized_payments/55"] = { id: 55, preapproval_id: "pre_1", transaction_amount: "4000", currency_id: "ARS", status: "scheduled", payment: { id: 999, status: "rejected" } };
  const r = await processMercadoPagoAuthorizedPayment("55");
  assert.equal(r.activated, false);
  assert.equal(r.status, "rejected");
  assert.equal(calls.length, 1, "ni siquiera consulta la suscripción");
});

test("cobro recurrente: monto que no coincide con el plan no activa", async () => {
  routes["/authorized_payments/56"] = { id: 56, preapproval_id: "pre_1", transaction_amount: "10", currency_id: "ARS", payment: { id: 1000, status: "approved" } };
  routes["/preapproval/pre_1"] = { id: "pre_1", status: "authorized", external_reference: subRef() };
  const r = await processMercadoPagoAuthorizedPayment("56");
  assert.equal(r.status, "amount_mismatch");
  assert.equal(r.activated, false);
});

test("montos: valida contra el precio del plan", () => {
  assert.equal(isAmountValidForPlan("pro_monthly", 4000, "ARS"), true);
  assert.equal(isAmountValidForPlan("pro_monthly", 3000, "ARS"), false);
  assert.equal(isAmountValidForPlan("pro_trial_30d", 0, "ARS"), false);
  assert.equal(isAmountValidForPlan("inventado", 999999, "ARS"), false);
});

async function webhook(body: object) {
  const res = await worker.fetch(
    new Request("http://localhost/api/webhooks/mercadopago", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    {},
    { waitUntil() {} }
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test("webhook: subscription_authorized_payment NO se trata como pago común (antes daba 500 y MP reintentaba)", async () => {
  routes["/authorized_payments/77"] = { id: 77, preapproval_id: "pre_1", payment: { id: 1, status: "pending" } };
  const r = await webhook({ type: "subscription_authorized_payment", action: "created", data: { id: "77" } });
  assert.equal(r.status, 200);
  assert.ok(calls.some((c) => c.url === "/authorized_payments/77"));
  assert.ok(!calls.some((c) => c.url.startsWith("/v1/payments")), "no consulta /v1/payments con el id del cobro");
});

test("webhook: subscription_preapproval sincroniza la suscripción", async () => {
  routes["/preapproval/pre_9"] = { id: "pre_9", status: "pending", external_reference: subRef() };
  const r = await webhook({ type: "subscription_preapproval", action: "updated", data: { id: "pre_9" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "pending");
  assert.ok(calls.some((c) => c.url === "/preapproval/pre_9"));
});

test("webhook: otros tópicos se ignoran sin llamar a MP", async () => {
  const r = await webhook({ type: "topic_claims_integration_wh", data: { id: "1" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.ignored, true);
  assert.equal(calls.length, 0);
});
