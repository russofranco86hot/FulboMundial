"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Mail, Send } from "lucide-react";
import { apiFetch } from "@/lib/client-api";

export default function RecuperarPage() {
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const email = String(new FormData(e.currentTarget).get("email") || "");
    try {
      const res = await apiFetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (data.ok) setDone(data.message || "Revisá tu correo.");
      else setError(data.error || "No se pudo procesar el pedido.");
    } catch {
      setError("No hay conexión. Probá de nuevo.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-5 pt-6 animate-fade-in">
      <Link
        href="/login"
        className="inline-flex items-center gap-1.5 text-xs font-bold text-pitch-600 hover:underline dark:text-pitch-400"
      >
        <ArrowLeft size={14} /> Volver al login
      </Link>
      <div>
        <h1 className="text-2xl font-extrabold text-pitch-800 dark:text-zinc-100">Recuperar contraseña</h1>
        <p className="text-sm text-pitch-900/70 dark:text-zinc-400">
          Te mandamos un link para elegir una nueva. Si entrás con Google no necesitás contraseña.
        </p>
      </div>

      {done ? (
        <div className="card space-y-2 p-5 text-sm text-zinc-700 dark:text-zinc-300">
          <p className="font-bold text-pitch-700 dark:text-pitch-400">📬 Listo</p>
          <p>{done}</p>
          <p className="text-xs text-pitch-900/60 dark:text-zinc-400">
            El link vence en 1 hora. Si no aparece, revisá la carpeta de spam.
          </p>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="card space-y-3.5 p-5">
          {error && (
            <p role="alert" className="rounded-lg bg-red-50 p-3 text-xs font-semibold text-red-700 dark:bg-red-900/20 dark:text-red-400">
              {error}
            </p>
          )}
          <label className="block space-y-1">
            <span className="block text-xs font-bold text-pitch-800 dark:text-zinc-300">Correo electrónico</span>
            <span className="relative block">
              <Mail size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-pitch-900/40 dark:text-zinc-500" />
              <input
                type="email"
                name="email"
                autoComplete="email"
                placeholder="ejemplo@correo.com"
                className="input w-full py-2 pl-9 text-sm"
                required
              />
            </span>
          </label>
          <button type="submit" disabled={pending} className="btn-primary flex w-full items-center justify-center gap-2 py-2.5 text-sm">
            <Send size={16} /> {pending ? "Enviando…" : "Enviarme el link"}
          </button>
        </form>
      )}
    </div>
  );
}
