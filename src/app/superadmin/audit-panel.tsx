"use client";

import { useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import type { CredentialAuditRow } from "@/lib/security-audit";
import { actionSuperAdminDeleteCredential } from "./actions";

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

export function AuditPanel({ rows }: { rows: CredentialAuditRow[] }) {
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<number | null>(null);
  const visible = rows.filter((r) => !removed.has(r.playerId));
  const suspicious = visible.filter((r) => r.ownerEmail || r.createdAfterPlayer).length;

  async function remove(r: CredentialAuditRow) {
    if (
      !window.confirm(
        `¿Quitar la contraseña de ${r.name} (${r.email})?\n\nVa a tener que entrar con Google o recuperar la clave por email.`
      )
    )
      return;
    setBusy(r.playerId);
    try {
      const fd = new FormData();
      fd.set("playerId", String(r.playerId));
      await actionSuperAdminDeleteCredential(fd);
      setRemoved((s) => new Set(s).add(r.playerId));
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "No se pudo quitar la contraseña.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      aria-labelledby="auditoria"
      className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div>
        <h2 id="auditoria" className="flex items-center gap-2 text-base font-black text-zinc-900 dark:text-zinc-50">
          {suspicious > 0 ? (
            <ShieldAlert size={18} className="text-red-600" aria-hidden />
          ) : (
            <ShieldCheck size={18} className="text-pitch-600" aria-hidden />
          )}
          Auditoría de contraseñas
        </h2>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          Contraseñas puestas sobre cuentas de Google o emails de dueño. Antes del arreglo de seguridad cualquiera podía
          hacerlo. Las marcadas en rojo se crearon <strong>después</strong> de que la cuenta existía: revisalas. Si
          alguien se registró con contraseña y después entró con Google, es normal.
        </p>
      </div>

      {visible.length === 0 ? (
        <p className="rounded-xl bg-pitch-50 p-3 text-sm font-semibold text-pitch-800 dark:bg-pitch-900/20 dark:text-pitch-300">
          ✅ No hay contraseñas sobre cuentas de Google ni emails de dueño.
        </p>
      ) : (
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {visible.map((r) => {
            const alert = r.ownerEmail || r.createdAfterPlayer;
            return (
              <li key={r.playerId} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-bold text-zinc-900 dark:text-zinc-100">
                    {alert && <span className="mr-1 text-red-600">⚠</span>}
                    {r.name} <span className="font-normal text-zinc-500">· {r.email}</span>
                  </p>
                  <p className="text-zinc-500 dark:text-zinc-400">
                    Cuenta: {fmt(r.playerCreatedAt)} · Contraseña: {fmt(r.credentialCreatedAt)}
                  </p>
                  <p className={alert ? "font-semibold text-red-600" : "text-zinc-500"}>
                    {r.ownerEmail
                      ? "Email de dueño"
                      : r.createdAfterPlayer
                      ? "Contraseña agregada después de crear la cuenta"
                      : "Registrada con contraseña desde el inicio"}
                    {r.googleLinked ? " · vinculada a Google" : ""}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy === r.playerId}
                  onClick={() => remove(r)}
                  className="shrink-0 rounded-lg border border-red-300 px-2.5 py-1.5 font-bold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-900/20"
                >
                  {busy === r.playerId ? "Quitando…" : "Quitar"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
