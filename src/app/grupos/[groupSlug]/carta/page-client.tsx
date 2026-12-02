"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useApiData, useRouteParams } from "@/lib/client-api";
import { PlayerCardShare } from "@/components/player-card";
import type { PlayerCardData } from "@/lib/player-card";

type CardPageData = {
  blocked?: boolean;
  group: { id: number; name: string; slug: string };
  playerId: number;
  isMe: boolean;
  card: PlayerCardData | null;
  shareUrl: string | null;
  members: { id: number; name: string }[];
};

function Content() {
  const { groupSlug } = useRouteParams();
  const p = useSearchParams().get("p");
  const { data, loading } = useApiData<CardPageData>(
    groupSlug ? `/api/page-data/group/${encodeURIComponent(groupSlug)}/carta${p ? `?p=${encodeURIComponent(p)}` : ""}` : null
  );

  if (!groupSlug || (loading && !data)) {
    return <div className="pt-12 text-center text-sm text-zinc-500">Cargando carta…</div>;
  }
  if (!data || data.blocked) {
    return (
      <div className="card mt-8 p-5 text-center text-sm">
        No tenés acceso a este grupo.{" "}
        <Link href="/grupos" className="font-semibold text-pitch-600 hover:underline">
          Ir a mis grupos
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4 pt-2 animate-fade-in">
      <Link
        href={`/grupos/${data.group.slug}/estadisticas`}
        className="inline-flex items-center gap-1.5 text-xs font-bold text-pitch-600 hover:underline dark:text-pitch-400"
      >
        <ArrowLeft size={14} /> Estadísticas
      </Link>
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-xl font-extrabold text-pitch-800 dark:text-zinc-100">
          {data.isMe ? "Mi carta" : "Carta del jugador"}
        </h1>
        {data.members.length > 1 && (
          <label className="text-xs">
            <span className="sr-only">Ver la carta de</span>
            <select
              className="input py-1.5 text-xs"
              value={data.playerId}
              onChange={(e) => {
                const url = new URL(window.location.href);
                url.searchParams.set("p", e.target.value);
                window.location.assign(url.toString());
              }}
            >
              {data.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {data.card ? (
        <PlayerCardShare card={data.card} shareUrl={data.shareUrl} />
      ) : (
        <div className="card p-5 text-center text-sm text-pitch-900/70 dark:text-zinc-400">
          Todavía no hay carta para este jugador en el grupo. Aparece después de jugar el primer partido.
        </div>
      )}
    </div>
  );
}

export function GroupCardClient() {
  return (
    <Suspense fallback={<div className="pt-12 text-center text-sm text-zinc-500">Cargando carta…</div>}>
      <Content />
    </Suspense>
  );
}
