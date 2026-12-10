"use client";

import { useState } from "react";
import { Vote, Check, Share2, Trash2, Sparkles, AlertTriangle } from "lucide-react";
import { callRpc } from "@/lib/client-api";
import { waTeamPollMessage } from "@/lib/whatsapp";
import type { TeamPollView } from "@/lib/team-polls";

function TeamsColumns({ a, b, nameA, nameB }: { a: string[]; b: string[]; nameA: string; nameB: string }) {
  return (
    <div className="grid grid-cols-2 gap-2 text-xs">
      {[
        { t: nameA, list: a, dot: "⚪" },
        { t: nameB, list: b, dot: "⚫" },
      ].map((col) => (
        <div key={col.t} className="rounded-xl bg-zinc-50 p-2 dark:bg-zinc-800/50">
          <p className="mb-1 truncate font-bold text-zinc-700 dark:text-zinc-200">
            {col.dot} {col.t}
          </p>
          <ul className="space-y-0.5 text-zinc-600 dark:text-zinc-300">
            {col.list.map((n) => (
              <li key={n} className="truncate">
                {n}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function VotesBar({ votes, total }: { votes: number; total: number }) {
  const pct = total ? Math.round((votes / total) * 100) : 0;
  return (
    <div className="flex items-center gap-2 text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-700">
        <div className="h-full rounded-full bg-pitch-600 dark:bg-pitch-400" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-16 text-right">
        {votes} {votes === 1 ? "voto" : "votos"}
      </span>
    </div>
  );
}

/** Votación para los miembros (página Equipos). */
export function TeamPollVote({
  poll,
  groupId,
  teamAName,
  teamBName,
}: {
  poll: TeamPollView;
  groupId: number;
  teamAName: string;
  teamBName: string;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = poll.status === "open";

  async function vote(i: number) {
    setBusy(i);
    setError(null);
    try {
      const r = await callRpc<{ ok: boolean; error?: string }>("app", "voteTeamPollAction", [groupId, i]);
      if (!r?.ok) setError(r?.error || "No se pudo registrar el voto.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo registrar el voto.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card space-y-3 p-4" aria-labelledby="encuesta-equipos">
      <div>
        <h2 id="encuesta-equipos" className="flex items-center gap-2 font-extrabold text-zinc-900 dark:text-zinc-100">
          <Vote size={18} className="text-pitch-600" aria-hidden /> ¿Qué equipos te gustan más?
        </h2>
        <p className="text-xs text-pitch-900/60 dark:text-zinc-400">
          {open
            ? `${poll.totalVotes} ${poll.totalVotes === 1 ? "voto" : "votos"} hasta ahora. Podés cambiar tu voto; el admin elige la final.`
            : "La votación cerró: el admin ya eligió los equipos."}
        </p>
      </div>
      {error && <p className="rounded-lg bg-red-50 p-2 text-xs font-semibold text-red-700 dark:bg-red-900/20 dark:text-red-400">{error}</p>}
      {poll.options.map((o, i) => {
        const mine = poll.myVote === i;
        const chosen = poll.chosenIndex === i;
        return (
          <div
            key={i}
            className={`space-y-2 rounded-2xl border p-3 ${
              chosen
                ? "border-gold-400 bg-gold-50/60 dark:bg-gold-500/10"
                : mine
                ? "border-pitch-500"
                : "border-zinc-200 dark:border-zinc-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-zinc-800 dark:text-zinc-100">
                Opción {i + 1} {chosen && <span className="text-gold-600">· Elegida ✅</span>}
              </span>
              {open && (
                <button
                  type="button"
                  onClick={() => vote(i)}
                  disabled={busy !== null}
                  aria-pressed={mine}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                    mine ? "bg-pitch-600 text-white" : "border border-pitch-500 text-pitch-700 dark:text-pitch-300"
                  }`}
                >
                  {busy === i ? "…" : mine ? (
                    <span className="inline-flex items-center gap-1">
                      <Check size={13} /> Tu voto
                    </span>
                  ) : (
                    "Votar"
                  )}
                </button>
              )}
            </div>
            <TeamsColumns a={o.teamA} b={o.teamB} nameA={teamAName} nameB={teamBName} />
            <VotesBar votes={o.votes} total={poll.totalVotes} />
          </div>
        );
      })}
    </section>
  );
}

/** Panel del admin: generar alternativas, compartir, ver votos y elegir. */
export function TeamPollAdmin({
  poll,
  groupId,
  groupSlug,
  matchDate,
  appUrl,
  teamAName,
  teamBName,
}: {
  poll: TeamPollView | null;
  groupId: number;
  groupSlug: string;
  matchDate: string | Date;
  appUrl: string;
  teamAName: string;
  teamBName: string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notify, setNotify] = useState(true);

  async function run(key: string, fn: string, extra: Record<string, string> = {}) {
    setBusy(key);
    setError(null);
    try {
      const fd = new FormData();
      fd.set("groupId", String(groupId));
      fd.set("groupSlug", groupSlug);
      for (const [k, v] of Object.entries(extra)) fd.set(k, v);
      await callRpc("group-admin", fn, [fd]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo completar la acción.");
    } finally {
      setBusy(null);
    }
  }

  const voteUrl = `${appUrl.replace(/\/$/, "")}/grupos/${groupSlug}/equipos`;
  const waText = poll ? waTeamPollMessage(matchDate, poll.options, voteUrl, teamAName, teamBName) : "";
  const leader = poll ? poll.options.reduce((best, o, i) => (o.votes > (poll.options[best]?.votes ?? -1) ? i : best), 0) : 0;

  return (
    <details className="rounded-2xl border border-pitch-200 bg-pitch-50/40 p-4 dark:border-zinc-700 dark:bg-zinc-800/30" open={Boolean(poll)}>
      <summary className="cursor-pointer text-sm font-bold text-zinc-800 dark:text-zinc-200">
        🗳️ Alternativas para votar {poll ? `(${poll.totalVotes} votos)` : ""}
      </summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-pitch-900/60 dark:text-zinc-400">
          Arma 4 distribuciones parejas y distintas entre sí. Las compartís por WhatsApp, el grupo vota en la app y vos
          elegís la que quieras (no tiene que ser la más votada).
        </p>
        {error && <p className="rounded-lg bg-red-50 p-2 text-xs font-semibold text-red-700 dark:bg-red-900/20 dark:text-red-400">{error}</p>}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => run("create", "adminGroupCreateTeamPoll", notify ? { notify: "1" } : {})}
            disabled={busy !== null}
            className="btn-primary flex items-center gap-1.5 px-3 py-2 text-xs"
          >
            <Sparkles size={14} /> {busy === "create" ? "Armando…" : poll ? "Armar otras 4" : "Armar 4 alternativas"}
          </button>
          <label className="flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300">
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="accent-pitch-600" />
            Avisar al grupo por notificación
          </label>
        </div>

        {poll && (
          <>
            <div className="flex flex-wrap gap-2">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(waText)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] px-3 py-2 text-xs font-bold text-white"
              >
                <Share2 size={14} /> Compartir por WhatsApp
              </a>
              <button
                type="button"
                onClick={() => run("delete", "adminGroupDeleteTeamPoll")}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 px-3 py-2 text-xs font-bold text-zinc-600 dark:border-zinc-600 dark:text-zinc-300"
              >
                <Trash2 size={14} /> Descartar votación
              </button>
            </div>

            {poll.options.map((o, i) => (
              <div
                key={i}
                className={`space-y-2 rounded-2xl border bg-white p-3 dark:bg-zinc-900 ${
                  poll.chosenIndex === i ? "border-gold-400" : "border-zinc-200 dark:border-zinc-700"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-bold text-zinc-800 dark:text-zinc-100">
                    Opción {i + 1}
                    {poll.totalVotes > 0 && i === leader && o.votes > 0 && <span className="ml-1 text-pitch-600">· la más votada</span>}
                    {poll.chosenIndex === i && <span className="ml-1 text-gold-600">· elegida ✅</span>}
                  </span>
                  <span className="text-[11px] text-zinc-500">Δ promedio {o.diff?.toFixed(2)}</span>
                </div>
                <TeamsColumns a={o.teamA} b={o.teamB} nameA={teamAName} nameB={teamBName} />
                <VotesBar votes={o.votes} total={poll.totalVotes} />
                {o.valid === false ? (
                  <p className="flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                    <AlertTriangle size={13} /> Cambió la lista de titulares: armá alternativas nuevas.
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={() => run(`apply-${i}`, "adminGroupApplyTeamOption", { optionIndex: String(i) })}
                    disabled={busy !== null}
                    className="w-full rounded-xl border border-pitch-500 py-1.5 text-xs font-bold text-pitch-700 hover:bg-pitch-50 dark:text-pitch-300 dark:hover:bg-pitch-900/20"
                  >
                    {busy === `apply-${i}` ? "Aplicando…" : poll.chosenIndex === i ? "Volver a aplicar" : "Usar esta distribución"}
                  </button>
                )}
              </div>
            ))}
          </>
        )}
      </div>
    </details>
  );
}
