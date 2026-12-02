"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useApiData } from "@/lib/client-api";
import { PlayerCardShare } from "@/components/player-card";
import type { PlayerCardData } from "@/lib/player-card";

/** Página pública /c/<código>: muestra la carta y lleva a crear un grupo (ciclo de crecimiento). */
export function PublicCardClient() {
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    const seg = window.location.pathname.split("/").filter(Boolean);
    setCode(seg[0] === "c" && seg[1] ? decodeURIComponent(seg[1]) : "");
  }, []);

  const { data, loading } = useApiData<{ card?: PlayerCardData; error?: string }>(
    code ? `/api/public/carta?c=${encodeURIComponent(code)}` : null
  );

  const shareUrl = typeof window !== "undefined" && code ? window.location.href.split("?")[0] : null;

  return (
    <div className="space-y-6 pt-4 animate-fade-in">
      {code === null || (code && loading && !data) ? (
        <div className="pt-12 text-center text-sm text-zinc-500">Cargando carta…</div>
      ) : data?.card ? (
        <PlayerCardShare card={data.card} shareUrl={shareUrl} />
      ) : (
        <div className="card p-5 text-center text-sm text-pitch-900/70 dark:text-zinc-400">
          No encontramos esta carta. Puede que el link esté incompleto.
        </div>
      )}

      <section className="card space-y-3 p-5 text-center">
        <h2 className="text-lg font-extrabold text-zinc-900 dark:text-zinc-100">¿Querés la carta de tu grupo?</h2>
        <p className="text-sm text-pitch-900/70 dark:text-zinc-400">
          FulboMundial organiza el fútbol con amigos: lista, equipos parejos, resultados y estadísticas. Cada jugador
          tiene su carta.
        </p>
        <Link href="/login?callbackUrl=%2Fgrupos%2Fnuevo" className="btn-primary w-full">
          Crear mi grupo gratis
        </Link>
        <Link href="/" className="block text-xs font-semibold text-pitch-600 hover:underline dark:text-pitch-400">
          Conocer FulboMundial →
        </Link>
      </section>
    </div>
  );
}
