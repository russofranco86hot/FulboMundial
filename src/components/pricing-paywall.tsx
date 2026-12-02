"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Crown,
  Check,
  Sparkles,
  ShieldCheck,
  CreditCard,
  Loader2,
  Zap,
  MessageCircle,
} from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import {
  PRO_PLANS,
  PRO_FEATURES_COMPARISON,
  type ProPlanId,
} from "@/lib/plans";

interface PricingPaywallProps {
  groupId?: number;
  groupSlug: string;
  /** El grupo tiene una suscripción de Mercado Pago activa. */
  autoRenew?: boolean;
  /** El usuario es admin del grupo (puede cancelar la renovación). */
  canManageSubscription?: boolean;
  /** Email del usuario logueado, para precargar el de Mercado Pago. */
  defaultPayerEmail?: string | null;
  groupName: string;
  isPro: boolean;
  proPlan?: string | null;
  proExpiresAt?: string | null;
  isSuperAdmin?: boolean;
}

export function PricingPaywall({
  groupId,
  autoRenew = false,
  canManageSubscription = false,
  defaultPayerEmail,
  groupSlug,
  groupName,
  isPro,
  proPlan,
  proExpiresAt,
  isSuperAdmin,
}: PricingPaywallProps) {
  const [selectedPlan, setSelectedPlan] = useState<ProPlanId>("pro_annual");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activePlan = PRO_PLANS[selectedPlan];
  const subscribable = selectedPlan === "pro_monthly" || selectedPlan === "pro_annual";
  const [wantsAutoRenew, setWantsAutoRenew] = useState(false);
  const [payerEmail, setPayerEmail] = useState(defaultPayerEmail ?? "");
  const [cancelling, setCancelling] = useState(false);
  const [autoRenewActive, setAutoRenewActive] = useState(autoRenew);
  const useAutoRenew = subscribable && wantsAutoRenew;

  async function handleCancelAutoRenew() {
    if (!groupId) return;
    if (!window.confirm("¿Cancelar la renovación automática? El PRO sigue activo hasta su vencimiento y no se vuelve a cobrar.")) return;
    setCancelling(true);
    setErrorMsg(null);
    try {
      const { callRpc } = await import("@/lib/client-api");
      const fd = new FormData();
      fd.set("groupId", String(groupId));
      fd.set("groupSlug", groupSlug);
      await callRpc("group-admin", "adminGroupCancelAutoRenew", [fd]);
      setAutoRenewActive(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo cancelar la renovación automática.");
    } finally {
      setCancelling(false);
    }
  }

  async function handleCheckout() {
    setErrorMsg(null);
    setLoading(true);
    try {
      const res = await apiFetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          groupSlug,
          planId: selectedPlan,
          provider: "mercadopago",
          autoRenew: useAutoRenew,
          ...(useAutoRenew && payerEmail.trim() ? { payerEmail: payerEmail.trim() } : {}),
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        checkoutUrl?: string;
        error?: string;
      };

      if (!res.ok || !data.checkoutUrl) {
        throw new Error(data.error || "No se pudo iniciar el pago con Mercado Pago.");
      }

      window.location.href = data.checkoutUrl;
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Ocurrió un error al conectar con Mercado Pago."
      );
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Banner superior si el grupo ya es PRO */}
      {isPro && (
        <div className="rounded-3xl border-2 border-emerald-400/50 bg-gradient-to-r from-emerald-950 via-zinc-900 to-emerald-950 text-white p-5 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-amber-400 to-yellow-300 text-zinc-950 flex items-center justify-center shrink-0 shadow-lg">
              <Crown size={24} />
            </div>
            <div>
              <span className="text-[11px] font-black uppercase tracking-widest text-emerald-300">
                Suscripción Activa
              </span>
              <h2 className="text-lg font-black">
                {groupName} tiene FulboMundial PRO habilitado
              </h2>
              <p className="text-xs text-zinc-300">
                Plan actual:{" "}
                <strong>
                  {proPlan && PRO_PLANS[proPlan as ProPlanId]
                    ? PRO_PLANS[proPlan as ProPlanId].name
                    : "Campeón PRO"}
                </strong>
                {proExpiresAt
                  ? ` · Vigente hasta el ${new Date(proExpiresAt).toLocaleDateString("es-AR")}`
                  : " · Acceso Vitalicio"}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Selector de Planes PRO */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {(Object.keys(PRO_PLANS) as ProPlanId[]).map((planKey) => {
          const plan = PRO_PLANS[planKey];
          const isSelected = selectedPlan === planKey;
          return (
            <button
              key={plan.id}
              type="button"
              onClick={() => setSelectedPlan(plan.id)}
              className={`relative text-left rounded-3xl p-5 transition-all border-2 flex flex-col justify-between ${
                isSelected
                  ? "border-amber-400 bg-gradient-to-br from-zinc-950 via-emerald-950 to-zinc-900 text-white shadow-2xl scale-[1.01]"
                  : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 text-zinc-900 dark:text-zinc-100 hover:border-amber-400/50"
              }`}
            >
              {plan.badge && (
                <span className="absolute -top-3 right-4 px-3 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-gradient-to-r from-amber-400 to-yellow-300 text-zinc-950 shadow-md">
                  {plan.badge}
                </span>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span
                    className={`text-xs font-extrabold uppercase tracking-wider ${
                      isSelected ? "text-amber-300" : "text-pitch-600 dark:text-pitch-400"
                    }`}
                  >
                    {plan.name}
                  </span>
                  <span
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                      isSelected
                        ? "border-amber-400 bg-amber-400 text-zinc-950"
                        : "border-zinc-300 dark:border-zinc-700"
                    }`}
                  >
                    {isSelected && <Check size={12} strokeWidth={3} />}
                  </span>
                </div>

                <div className="pt-1">
                  <div className="text-2xl font-black leading-none">{plan.priceArsFormatted}</div>
                  <div
                    className={`text-xs mt-1 font-semibold ${
                      isSelected ? "text-emerald-300" : "text-zinc-500 dark:text-zinc-400"
                    }`}
                  >
                    {plan.periodLabel} · Pesos Argentinos
                  </div>
                </div>

                <p
                  className={`text-xs pt-2 ${
                    isSelected ? "text-zinc-300" : "text-zinc-600 dark:text-zinc-400"
                  }`}
                >
                  {plan.description}
                </p>
              </div>

              <div
                className={`mt-4 pt-3 border-t text-[11px] font-bold flex items-center gap-1.5 ${
                  isSelected
                    ? "border-white/10 text-emerald-300"
                    : "border-zinc-100 dark:border-zinc-800 text-pitch-600 dark:text-pitch-400"
                }`}
              >
                <Zap size={13} /> Cubre a todos los miembros de {groupName}
              </div>
            </button>
          );
        })}
      </div>

      {/* Caja de Checkout con Mercado Pago */}
      <div className="rounded-3xl border-2 border-amber-400/50 bg-gradient-to-br from-zinc-950 via-emerald-950 to-zinc-900 text-white p-6 shadow-2xl space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-amber-300">
              <Sparkles size={14} /> Activación Instantánea con Mercado Pago
            </span>
            <h3 className="text-xl font-black mt-0.5">
              {activePlan.name} para “{groupName}”
            </h3>
            <p className="text-xs text-zinc-300">
              Un solo miembro realiza el pago y se desbloquean todas las funciones PRO para el grupo entero.
            </p>
          </div>
          <div className="text-left sm:text-right shrink-0">
            <div className="text-2xl font-black text-amber-300">
              {activePlan.priceArsFormatted}
            </div>
            <div className="text-xs text-zinc-400">{activePlan.periodLabel}</div>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-2xl bg-amber-500/20 border border-amber-400/50 p-4 text-xs space-y-2.5 text-amber-100">
            <p className="font-bold">⚠️ {errorMsg}</p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(
                  `¡Hola! Quiero activar el plan ${activePlan.name} (${activePlan.priceArsFormatted}) para nuestro grupo "${groupName}" (${groupSlug}) en FulboMundial.com.ar`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 py-2 px-3.5 rounded-xl bg-[#25D366] hover:bg-[#1ebe5a] text-white font-black text-xs shadow-sm"
              >
                <MessageCircle size={14} /> Solicitar activación por WhatsApp
              </a>
            </div>
          </div>
        )}

        {isSuperAdmin && (
          <div className="rounded-2xl bg-amber-400/15 border border-amber-400/40 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-amber-200 font-bold">
              👑 Sos el dueño de la aplicación: también podés habilitar o quitar PRO manualmente desde tu panel.
            </span>
            <Link
              href="/superadmin"
              className="py-1.5 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black text-xs shrink-0"
            >
              Ir al Panel Dueño →
            </Link>
          </div>
        )}

        {autoRenewActive && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-400/40 bg-emerald-400/10 p-3.5 text-xs">
            <span className="font-bold text-emerald-200">
              🔁 Renovación automática activa: Mercado Pago cobra solo al vencer cada período.
            </span>
            {canManageSubscription && (
              <button
                type="button"
                onClick={handleCancelAutoRenew}
                disabled={cancelling}
                className="shrink-0 rounded-xl border border-white/30 px-3 py-1.5 font-bold text-white hover:bg-white/10 disabled:opacity-60"
              >
                {cancelling ? "Cancelando…" : "Cancelar renovación"}
              </button>
            )}
          </div>
        )}

        {subscribable && !autoRenewActive && (
          <div className="space-y-2.5 rounded-2xl border border-white/15 bg-white/5 p-3.5">
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={wantsAutoRenew}
                onChange={(e) => setWantsAutoRenew(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-500"
              />
              <span className="text-sm">
                <span className="block font-black">Renovación automática</span>
                <span className="block text-xs text-zinc-300">
                  Mercado Pago cobra {activePlan.priceArsFormatted} {selectedPlan === "pro_annual" ? "cada año" : "cada mes"} y el
                  PRO nunca se corta. La cancelás cuando quieras desde acá.
                </span>
              </span>
            </label>
            {wantsAutoRenew && (
              <label className="block space-y-1 text-xs">
                <span className="font-bold text-zinc-200">Email de tu cuenta de Mercado Pago</span>
                <input
                  type="email"
                  value={payerEmail}
                  onChange={(e) => setPayerEmail(e.target.value)}
                  placeholder="el que usás para entrar a Mercado Pago"
                  className="w-full rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-sm text-white placeholder:text-zinc-400"
                  autoComplete="email"
                />
                <span className="block text-zinc-400">Tiene que ser el mismo con el que vas a pagar.</span>
              </label>
            )}
          </div>
        )}

        <button
          type="button"
          disabled={loading}
          onClick={handleCheckout}
          className="w-full py-4 px-6 rounded-2xl bg-[#009EE3] hover:bg-[#0088c7] disabled:opacity-60 text-white font-black text-sm sm:text-base flex items-center justify-center gap-2.5 shadow-xl shadow-[#009EE3]/30 transition-all hover:scale-[1.005]"
        >
          {loading ? (
            <>
              <Loader2 size={20} className="animate-spin" /> Redirigiendo a Mercado Pago...
            </>
          ) : (
            <>
              <CreditCard size={20} />{" "}
              {useAutoRenew
                ? `Suscribirme con Mercado Pago (${activePlan.priceArsFormatted})`
                : `Pagar con Mercado Pago (${activePlan.priceArsFormatted})`}
            </>
          )}
        </button>

        <div className="flex flex-wrap items-center justify-center gap-4 text-[11px] text-zinc-400 pt-1">
          <span className="inline-flex items-center gap-1">
            <ShieldCheck size={14} className="text-emerald-400" /> Dinero en cuenta, Débito o Crédito
          </span>
          <span>•</span>
          <span>Activación automática al acreditarse el pago</span>
          <span>•</span>
          <span>Checkout Oficial Mercado Pago</span>
        </div>
        <p className="text-center text-[11px] text-zinc-400">
          Al pagar aceptás los{" "}
          <Link href="/terminos" className="underline hover:text-white">
            Términos y Condiciones
          </Link>
          . {useAutoRenew ? "Se renueva solo hasta que la canceles." : "No se renueva solo."} Tenés 10 días para
          arrepentirte con reintegro total.
        </p>
      </div>

      {/* Tabla Comparativa Free vs PRO */}
      <div className="card overflow-hidden p-0 border border-zinc-200 dark:border-zinc-800">
        <div className="p-4 sm:p-5 border-b border-zinc-100 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60">
          <h3 className="font-black text-base text-zinc-900 dark:text-zinc-100">
            Comparativa de Planes: Potrero (Gratis) vs Campeón PRO
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            La gestión del partido de la semana es gratis para siempre; el Plan PRO destraba todo el folclore e inteligencia artificial.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-zinc-200 dark:border-zinc-800 text-left bg-white dark:bg-zinc-950">
                <th className="p-3.5 font-bold text-zinc-600 dark:text-zinc-400">Funcionalidad</th>
                <th className="p-3.5 text-center font-bold text-zinc-600 dark:text-zinc-400">
                  Plan Potrero (Gratis)
                </th>
                <th className="p-3.5 text-center font-black text-amber-600 dark:text-amber-400 bg-amber-50/50 dark:bg-amber-950/20">
                  ⭐ Plan Campeón PRO
                </th>
              </tr>
            </thead>
            <tbody>
              {PRO_FEATURES_COMPARISON.map((row) => (
                <tr
                  key={row.feature}
                  className="border-b border-zinc-100 dark:border-zinc-800/60 last:border-0"
                >
                  <td className="p-3.5 font-medium text-zinc-900 dark:text-zinc-100">
                    {row.feature}
                  </td>
                  <td className="p-3.5 text-center text-zinc-500 dark:text-zinc-400">
                    {row.free}
                  </td>
                  <td className="p-3.5 text-center font-extrabold text-emerald-700 dark:text-emerald-300 bg-amber-50/30 dark:bg-amber-950/10">
                    {row.pro}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
