"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Camera, Share2, Trash2, Trophy } from "lucide-react";
import { apiFetch, callRpc, useApiData, useRouteParams } from "@/lib/client-api";
import type { TournamentStats, TournamentRow } from "@/lib/tournament";
import type { ChampionshipInfo } from "@/lib/championship";
import type { PhotoMeta } from "@/lib/championship-photos";

type TorneoData = {
  blocked?: boolean;
  group: { id: number; name: string; slug: string };
  championship: ChampionshipInfo | null;
  stats: TournamentStats;
  photos: PhotoMeta[];
  isAdmin: boolean;
  isMember: boolean;
  myPlayerId: number | null;
  shareText: string;
};

/** Achica y comprime la foto en el celular antes de subirla (JPEG, lado mayor 1600 px). */
async function compressImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const q of [0.82, 0.7, 0.55]) {
    const dataUrl = canvas.toDataURL("image/jpeg", q);
    if (dataUrl.length * 0.75 < 580 * 1024) return dataUrl;
  }
  return canvas.toDataURL("image/jpeg", 0.45);
}

function PodiumStep({ row, place }: { row?: TournamentRow; place: 1 | 2 | 3 }) {
  const cfg = {
    1: { medal: "🥇", h: "h-28", bg: "bg-gradient-to-t from-gold-500 to-gold-300", label: "Campeón" },
    2: { medal: "🥈", h: "h-20", bg: "bg-gradient-to-t from-zinc-400 to-zinc-200", label: "2º" },
    3: { medal: "🥉", h: "h-14", bg: "bg-gradient-to-t from-amber-700 to-amber-500", label: "3º" },
  }[place];
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1">
      <span className="text-3xl" aria-hidden>
        {cfg.medal}
      </span>
      <span className="w-full truncate text-center text-sm font-extrabold text-zinc-900 dark:text-zinc-100">
        {row?.name ?? "—"}
      </span>
      <span className="text-[11px] tabular-nums text-zinc-500">{row ? `${row.pts} pts · ${row.won}G ${row.drawn}E ${row.lost}P` : ""}</span>
      <div className={`${cfg.h} ${cfg.bg} flex w-full items-start justify-center rounded-t-xl pt-1 text-xs font-black text-black/70`}>
        {cfg.label}
      </div>
    </div>
  );
}

export function GroupTournamentClient() {
  const { groupSlug } = useRouteParams();
  const { data, loading, reload } = useApiData<TorneoData>(
    groupSlug ? `/api/page-data/group/${encodeURIComponent(groupSlug)}/torneo` : null
  );
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [caption, setCaption] = useState("");

  if (!groupSlug || (loading && !data)) {
    return <div className="pt-12 text-center text-sm text-zinc-500">Cargando torneo…</div>;
  }
  if (!data || data.blocked || !data.group) {
    return (
      <div className="card mt-8 p-5 text-center text-sm">
        No tenés acceso a este grupo.{" "}
        <Link href="/grupos" className="font-semibold text-pitch-600 hover:underline">
          Ir a mis grupos
        </Link>
      </div>
    );
  }

  const { group, championship, stats, photos } = data;
  const finished = Boolean(championship?.isFinishedChampionship);
  const remaining = championship?.remainingMatchesCount ?? null;

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    setPhotoError(null);
    try {
      const dataUrl = await compressImage(file);
      const res = await apiFetch(`/api/group/${encodeURIComponent(group.slug)}/torneo/fotos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: dataUrl, caption }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!json.ok) setPhotoError(json.error || "No se pudo subir la foto.");
      else {
        setCaption("");
        reload();
      }
    } catch {
      setPhotoError("No se pudo procesar la foto. Probá con otra.");
    } finally {
      setUploading(false);
    }
  }

  async function removePhoto(id: number) {
    if (!window.confirm("¿Borrar esta foto?")) return;
    const fd = new FormData();
    fd.set("photoId", String(id));
    fd.set("groupSlug", group.slug);
    try {
      await callRpc("grupos", "actionDeleteChampionshipPhoto", [fd]);
      reload();
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "No se pudo borrar.");
    }
  }

  return (
    <div className="space-y-5 pt-2 animate-fade-in">
      <Link
        href={`/grupos/${group.slug}/historial`}
        className="inline-flex items-center gap-1.5 text-xs font-bold text-pitch-600 hover:underline dark:text-pitch-400"
      >
        <ArrowLeft size={14} /> Historial
      </Link>

      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-2xl font-extrabold text-pitch-800 dark:text-zinc-100">
          <Trophy className="text-gold-500" size={24} /> {championship?.name || "Torneo"}
        </h1>
        <p className="text-sm text-pitch-900/60 dark:text-zinc-400">
          {stats.matchesPlayed} partidos jugados · {stats.totalGoals} goles
          {championship?.endDateFormatted ? ` · cierra ${championship.endDateFormatted}` : ""}
        </p>
        {finished ? (
          <p className="inline-block rounded-full bg-gold-100 px-3 py-1 text-xs font-extrabold text-gold-600 dark:bg-gold-500/20 dark:text-gold-300">
            🏁 Torneo terminado
          </p>
        ) : remaining !== null && remaining > 0 && championship?.endDate ? (
          <p className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
            ⏳ {remaining === 1 ? "¡Queda la última fecha!" : `Quedan ${remaining} fechas`}
          </p>
        ) : null}
      </header>

      {stats.podium.length === 0 ? (
        <div className="card p-5 text-center text-sm text-pitch-900/60 dark:text-zinc-400">
          Todavía no hay partidos con resultado en este torneo.
        </div>
      ) : (
        <section className="card space-y-3 p-4" aria-label="Podio">
          {!finished && <p className="text-center text-xs font-bold text-pitch-900/50 dark:text-zinc-500">Si terminara hoy…</p>}
          <div className="flex items-end gap-2">
            <PodiumStep row={stats.podium[1]} place={2} />
            <PodiumStep row={stats.podium[0]} place={1} />
            <PodiumStep row={stats.podium[2]} place={3} />
          </div>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(data.shareText)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] py-2.5 text-sm font-bold text-white"
          >
            <Share2 size={16} /> Compartir podio por WhatsApp
          </a>
        </section>
      )}

      {stats.highlights.length > 0 && (
        <section className="space-y-2" aria-labelledby="destacados">
          <h2 id="destacados" className="text-lg font-extrabold text-pitch-800 dark:text-zinc-100">
            Destacados
          </h2>
          <div className="grid grid-cols-2 gap-2">
            {stats.highlights.map((h) => (
              <div key={h.key} className="card space-y-0.5 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-pitch-900/50 dark:text-zinc-500">
                  {h.emoji} {h.title}
                </p>
                <p className="truncate text-sm font-extrabold text-zinc-900 dark:text-zinc-100">{h.name}</p>
                <p className="text-xs text-pitch-900/60 dark:text-zinc-400">{h.value}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-2" aria-labelledby="fotos">
        <h2 id="fotos" className="text-lg font-extrabold text-pitch-800 dark:text-zinc-100">
          Fotos del torneo
        </h2>
        {photos.length === 0 && (
          <p className="text-sm text-pitch-900/60 dark:text-zinc-400">Todavía no hay fotos. ¡Subí la del campeón!</p>
        )}
        <div className="grid grid-cols-2 gap-2">
          {photos.map((p) => (
            <figure key={p.id} className="card overflow-hidden p-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/group-photo/${p.id}`} alt={p.caption || "Foto del torneo"} className="aspect-square w-full object-cover" loading="lazy" />
              <figcaption className="flex items-start justify-between gap-1 p-2 text-[11px] text-pitch-900/70 dark:text-zinc-400">
                <span className="min-w-0">
                  {p.caption && <span className="block truncate font-semibold text-zinc-800 dark:text-zinc-200">{p.caption}</span>}
                  {p.uploaderName && <span className="block truncate">por {p.uploaderName}</span>}
                </span>
                {(data.isAdmin || p.uploadedBy === data.myPlayerId) && (
                  <button type="button" onClick={() => removePhoto(p.id)} className="shrink-0 p-1 text-red-500" aria-label="Borrar foto">
                    <Trash2 size={14} />
                  </button>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
        {data.isMember && (
          <div className="card space-y-2 p-3">
            <input
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              maxLength={140}
              placeholder="Epígrafe (opcional): ej. Los campeones del Apertura"
              className="input w-full py-2 text-sm"
            />
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onPick} />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="btn-primary flex w-full items-center justify-center gap-2"
            >
              <Camera size={16} /> {uploading ? "Subiendo…" : "Subir foto"}
            </button>
            {photoError && <p className="text-xs font-semibold text-red-600">{photoError}</p>}
          </div>
        )}
      </section>

      {stats.table.length > 0 && (
        <section className="card overflow-x-auto p-3" aria-labelledby="tabla">
          <h2 id="tabla" className="mb-2 text-base font-extrabold text-zinc-900 dark:text-zinc-100">
            Tabla completa
          </h2>
          <table className="w-full text-xs tabular-nums">
            <thead className="text-left text-pitch-900/50 dark:text-zinc-500">
              <tr>
                <th className="py-1 pr-1">#</th>
                <th className="py-1">Jugador</th>
                <th className="py-1 text-right">Pts</th>
                <th className="py-1 text-right">PJ</th>
                <th className="py-1 text-right">G-E-P</th>
                <th className="py-1 text-right">Goles</th>
              </tr>
            </thead>
            <tbody className="text-zinc-800 dark:text-zinc-200">
              {stats.table.map((r, i) => (
                <tr key={r.playerId} className="border-t border-zinc-100 dark:border-zinc-800">
                  <td className="py-1.5 pr-1 font-bold">{i + 1}</td>
                  <td className="max-w-[120px] truncate py-1.5 font-semibold">{r.name}</td>
                  <td className="py-1.5 text-right font-extrabold">{r.pts}</td>
                  <td className="py-1.5 text-right">{r.played}</td>
                  <td className="py-1.5 text-right">
                    {r.won}-{r.drawn}-{r.lost}
                  </td>
                  <td className="py-1.5 text-right">{r.goals}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {championship?.summary && (
        <section className="card space-y-2 p-4">
          <h2 className="text-base font-extrabold text-zinc-900 dark:text-zinc-100">Resumen oficial</h2>
          <p className="whitespace-pre-line text-sm text-zinc-700 dark:text-zinc-300">{championship.summary}</p>
        </section>
      )}
    </div>
  );
}
