"use client";

import { useState } from "react";
import { TrendingUp, Users, Wallet, Repeat, AlertTriangle, Clock } from "lucide-react";
import type { BusinessMetrics, WeeklyPoint } from "@/lib/business-metrics";

const ars = (n: number) =>
  new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(n);
const usd = (n: number) =>
  new Intl.NumberFormat("es-AR", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)}%`);
const shortDate = (iso: string) => {
  const [, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}`;
};

const PLAN_LABEL: Record<string, string> = {
  pro_monthly: "Mensual",
  pro_annual: "Anual",
  pro_lifetime: "Vitalicio",
  pro_trial_30d: "Prueba",
};

function Tile({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: string;
  hint?: string;
  icon: typeof TrendingUp;
}) {
  return (
    <div className="rounded-2xl border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        <Icon size={13} aria-hidden /> {label}
      </div>
      <div className="mt-1 text-2xl font-black tabular-nums text-zinc-900 dark:text-zinc-50">{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">{hint}</div>}
    </div>
  );
}

/** Barras de una sola serie. Cada barra tiene hover/tap con el valor; el área de toque es la columna entera. */
function WeeklyBars({
  title,
  points,
  value,
  format,
}: {
  title: string;
  points: WeeklyPoint[];
  value: (p: WeeklyPoint) => number;
  format: (n: number) => string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const values = points.map(value);
  const max = Math.max(1, ...values);
  const total = values.reduce((a, b) => a + b, 0);
  const shown = active === null ? null : points[active];

  return (
    <figure className="rounded-2xl border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-900">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-bold text-zinc-700 dark:text-zinc-300">{title}</span>
        <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
          {shown ? `Semana del ${shortDate(shown.weekStart)}: ${format(value(shown))}` : `${points.length} sem: ${format(total)}`}
        </span>
      </figcaption>
      <div
        className="mt-3 flex h-24 items-end gap-[2px] border-b border-zinc-200 dark:border-zinc-700"
        role="img"
        aria-label={`${title}. ${points.map((p) => `Semana del ${shortDate(p.weekStart)}: ${format(value(p))}`).join(". ")}`}
        onMouseLeave={() => setActive(null)}
      >
        {points.map((p, i) => {
          const v = values[i];
          const h = v === 0 ? 0 : Math.max(4, (v / max) * 96);
          return (
            <button
              key={p.weekStart}
              type="button"
              className="flex h-full flex-1 items-end focus:outline-none"
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onClick={() => setActive(active === i ? null : i)}
              aria-label={`Semana del ${shortDate(p.weekStart)}: ${format(v)}`}
            >
              <span
                className={`block w-full rounded-t-[4px] transition-colors ${
                  active === i
                    ? "bg-pitch-800 dark:bg-pitch-200"
                    : "bg-pitch-600 dark:bg-pitch-400"
                }`}
                style={{ height: `${h}px` }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-zinc-500 dark:text-zinc-500">
        <span>{shortDate(points[0]?.weekStart ?? "")}</span>
        <span>{shortDate(points[points.length - 1]?.weekStart ?? "")}</span>
      </div>
    </figure>
  );
}

function AlertList({
  title,
  icon: Icon,
  rows,
  empty,
  describe,
}: {
  title: string;
  icon: typeof Clock;
  rows: BusinessMetrics["expiringSoon"];
  empty: string;
  describe: (days: number) => string;
}) {
  return (
    <div className="rounded-2xl border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-900">
      <h3 className="flex items-center gap-1.5 text-xs font-bold text-zinc-700 dark:text-zinc-300">
        <Icon size={14} aria-hidden /> {title} ({rows.length})
      </h3>
      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-zinc-500">{empty}</p>
      ) : (
        <ul className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 py-1.5 text-xs">
              <a href={`/grupos/${r.slug}`} className="truncate font-semibold text-zinc-800 hover:underline dark:text-zinc-200">
                {r.name}
              </a>
              <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">
                {PLAN_LABEL[r.plan ?? ""] ?? r.plan ?? "—"} · {describe(r.days)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BusinessPanel({ metrics }: { metrics: BusinessMetrics }) {
  const { groups, plans, revenue, conversion, players, matches, weekly } = metrics;
  const monthDelta =
    revenue.lastMonthArs > 0 ? (revenue.thisMonthArs - revenue.lastMonthArs) / revenue.lastMonthArs : null;

  return (
    <section className="space-y-3" aria-labelledby="negocio">
      <div>
        <h2 id="negocio" className="text-lg font-black text-zinc-900 dark:text-zinc-50">
          📈 Negocio
        </h2>
        <span className="block text-[11px] text-zinc-500">
          Actualizado {new Date(metrics.generatedAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <Tile
          icon={Wallet}
          label="MRR"
          value={ars(revenue.mrrArs)}
          hint={`${plans.paidMonthly} mensual · ${plans.paidAnnual} anual`}
        />
        <Tile
          icon={TrendingUp}
          label="Ingresos del mes"
          value={ars(revenue.thisMonthArs)}
          hint={
            monthDelta === null
              ? `${revenue.paymentsThisMonth} pagos · mes anterior ${ars(revenue.lastMonthArs)}`
              : `${monthDelta >= 0 ? "▲" : "▼"} ${pct(Math.abs(monthDelta))} vs. mes anterior`
          }
        />
        <Tile
          icon={Repeat}
          label="Conversión"
          value={pct(conversion.rate)}
          hint={`${conversion.converted} de ${conversion.eligible} grupos con prueba terminada`}
        />
        <Tile
          icon={Users}
          label="Grupos activos"
          value={`${groups.active14d}/${groups.total}`}
          hint={`Jugaron en 14 días · +${groups.new7d} nuevos esta semana`}
        />
      </div>

      <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
        {[
          { k: "Pagos vigentes", v: plans.paidActive },
          { k: "En prueba", v: plans.trialActive },
          { k: "Bonificados", v: plans.gifted },
          { k: "Gratis", v: plans.free },
          { k: "Jugadores activos", v: `${players.active30d}/${players.total}` },
          { k: "Partidos 30 d", v: matches.last30d },
        ].map((x) => (
          <div key={x.k} className="rounded-xl bg-zinc-100 px-2 py-2 dark:bg-zinc-800/70">
            <div className="text-base font-black tabular-nums text-zinc-900 dark:text-zinc-50">{x.v}</div>
            <div className="text-zinc-500 dark:text-zinc-400">{x.k}</div>
          </div>
        ))}
      </div>

      <WeeklyBars title="Ingresos por semana (ARS)" points={weekly} value={(p) => p.revenueArs} format={ars} />
      <WeeklyBars title="Grupos nuevos por semana" points={weekly} value={(p) => p.newGroups} format={(n) => String(n)} />
      <WeeklyBars title="Partidos jugados por semana" points={weekly} value={(p) => p.matchesPlayed} format={(n) => String(n)} />

      <details className="rounded-2xl border border-zinc-200 bg-white p-3.5 text-xs dark:border-zinc-800 dark:bg-zinc-900">
        <summary className="cursor-pointer font-bold text-zinc-700 dark:text-zinc-300">Ver tabla semanal</summary>
        <table className="mt-2 w-full tabular-nums">
          <thead className="text-left text-zinc-500">
            <tr>
              <th className="py-1 font-semibold">Semana</th>
              <th className="py-1 text-right font-semibold">Grupos</th>
              <th className="py-1 text-right font-semibold">Partidos</th>
              <th className="py-1 text-right font-semibold">Pagos</th>
              <th className="py-1 text-right font-semibold">Ingresos</th>
            </tr>
          </thead>
          <tbody className="text-zinc-800 dark:text-zinc-200">
            {weekly.map((w) => (
              <tr key={w.weekStart} className="border-t border-zinc-100 dark:border-zinc-800">
                <td className="py-1">{shortDate(w.weekStart)}</td>
                <td className="py-1 text-right">{w.newGroups}</td>
                <td className="py-1 text-right">{w.matchesPlayed}</td>
                <td className="py-1 text-right">{w.payments}</td>
                <td className="py-1 text-right">{ars(w.revenueArs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-zinc-500">
          Últimos 12 meses: {ars(revenue.last12mArs)}
          {revenue.last12mUsd > 0 ? ` + ${usd(revenue.last12mUsd)}` : ""}
          {revenue.arpuArs !== null ? ` · ticket promedio ${ars(revenue.arpuArs)}` : ""}.
        </p>
      </details>

      <AlertList
        title="Vencen en 14 días"
        icon={Clock}
        rows={metrics.expiringSoon}
        empty="Ningún PRO vence en las próximas dos semanas."
        describe={(d) => (d === 0 ? "hoy" : d === 1 ? "mañana" : `en ${d} días`)}
      />
      <AlertList
        title="Vencieron sin renovar (30 días)"
        icon={AlertTriangle}
        rows={metrics.recentlyLost}
        empty="Nadie dejó de ser PRO en el último mes."
        describe={(d) => (d === 0 ? "hoy" : `hace ${d} días`)}
      />
    </section>
  );
}
