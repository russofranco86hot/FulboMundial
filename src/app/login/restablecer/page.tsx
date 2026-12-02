"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { KeyRound, Lock } from "lucide-react";
import { apiFetch, setAuthToken } from "@/lib/client-api";

function RestablecerForm() {
  const token = useSearchParams().get("token") || "";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    try {
      const res = await apiFetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          password: String(fd.get("password") || ""),
          confirmPassword: String(fd.get("confirmPassword") || ""),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; token?: string; error?: string };
      if (data.ok) {
        if (data.token) setAuthToken(data.token);
        window.location.replace("/grupos");
        return;
      }
      setError(data.error || "No se pudo restablecer la contraseña.");
    } catch {
      setError("No hay conexión. Probá de nuevo.");
    }
    setPending(false);
  }

  if (!/^[0-9a-f]{64}$/.test(token)) {
    return (
      <div className="card space-y-3 p-5 text-sm text-zinc-700 dark:text-zinc-300">
        <p>El link no es válido o está incompleto.</p>
        <Link href="/login/recuperar" className="btn-primary w-full">
          Pedir un link nuevo
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="card space-y-3.5 p-5">
      {error && (
        <div role="alert" className="space-y-1 rounded-lg bg-red-50 p-3 text-xs font-semibold text-red-700 dark:bg-red-900/20 dark:text-red-400">
          <p>{error}</p>
          <Link href="/login/recuperar" className="underline">
            Pedir un link nuevo
          </Link>
        </div>
      )}
      {(["password", "confirmPassword"] as const).map((name) => (
        <label key={name} className="block space-y-1">
          <span className="block text-xs font-bold text-pitch-800 dark:text-zinc-300">
            {name === "password" ? "Nueva contraseña" : "Repetí la contraseña"}
          </span>
          <span className="relative block">
            <Lock size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-pitch-900/40 dark:text-zinc-500" />
            <input
              type="password"
              name={name}
              autoComplete="new-password"
              minLength={8}
              maxLength={200}
              placeholder="Mínimo 8 caracteres"
              className="input w-full py-2 pl-9 text-sm"
              required
            />
          </span>
        </label>
      ))}
      <button type="submit" disabled={pending} className="btn-primary flex w-full items-center justify-center gap-2 py-2.5 text-sm">
        <KeyRound size={16} /> {pending ? "Guardando…" : "Guardar y entrar"}
      </button>
    </form>
  );
}

export default function RestablecerPage() {
  return (
    <div className="space-y-5 pt-6 animate-fade-in">
      <div>
        <h1 className="text-2xl font-extrabold text-pitch-800 dark:text-zinc-100">Elegí tu nueva contraseña</h1>
        <p className="text-sm text-pitch-900/70 dark:text-zinc-400">Después de guardarla entrás directo a tus grupos.</p>
      </div>
      <Suspense fallback={<div className="card p-5 text-sm">Cargando…</div>}>
        <RestablecerForm />
      </Suspense>
    </div>
  );
}
