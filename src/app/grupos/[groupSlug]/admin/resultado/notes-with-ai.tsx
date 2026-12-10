"use client";

import React, { useRef, useState } from "react";
import { AIChronicleCard } from "@/components/ai-chronicle-card";
import type { ChronicleInput } from "@/lib/ai-chronicle";

interface NotesWithAIProps {
  initialNotes?: string;
  inputData: ChronicleInput;
  /** Jugadores de cada equipo con su id, para leer en vivo los goles cargados en el formulario. */
  teamPlayers?: { playerId: number | null; name: string; team: "A" | "B" }[];
}

/** Lee del formulario el marcador y los goles que el admin está cargando ahora. */
export function readLiveChronicleInput(
  form: HTMLFormElement | null,
  base: ChronicleInput,
  teamPlayers: { playerId: number | null; name: string; team: "A" | "B" }[]
): ChronicleInput {
  if (!form) return base;
  const fd = new FormData(form);
  const num = (k: string, fallback: number) => {
    const v = fd.get(k);
    if (v === null || String(v).trim() === "") return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const scorers = teamPlayers
    .filter((p) => p.playerId != null)
    .map((p) => ({
      name: p.name,
      goals: num(`goals_${p.playerId}`, 0),
      assists: num(`assists_${p.playerId}`, 0),
      team: p.team,
    }))
    .filter((s) => s.goals > 0 || s.assists > 0);
  return {
    ...base,
    scoreA: num("scoreA", base.scoreA),
    scoreB: num("scoreB", base.scoreB),
    scorers: scorers.length ? scorers : base.scorers,
  };
}

export function NotesWithAI({ initialNotes = "", inputData, teamPlayers = [] }: NotesWithAIProps) {
  const [notes, setNotes] = useState(initialNotes);
  const [autoFilled, setAutoFilled] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [briefDescription, setBriefDescription] = useState(
    initialNotes && initialNotes.length <= 240 ? initialNotes : ""
  );

  return (
    <div ref={rootRef} className="space-y-4 pt-2">
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <label className="text-sm font-bold text-pitch-800 dark:text-zinc-300 ml-1">
            Breve descripción e hitos del partido (para el relator)
          </label>
          <span className="text-[11px] text-zinc-500">
            El relator combina equipos, marcador y esta nota breve
          </span>
        </div>
        <textarea
          value={briefDescription}
          onChange={(e) => {
            const val = e.target.value;
            setBriefDescription(val);
            if (!notes.trim() || notes === briefDescription) {
              setNotes(val);
            }
          }}
          placeholder="Ej: Arrancamos 0-2, lo dio vuelta Juan con dos golazos, atajada clave de Fran en el final y se fue Lucho lesionado..."
          className="input bg-amber-50/40 dark:bg-zinc-800/60 border-amber-200/70 dark:border-zinc-700 min-h-[70px]"
          rows={2}
        />
      </div>

      {/* Generador de Crónica y Bot de Audio con IA */}
      <AIChronicleCard
        inputData={{
          ...inputData,
          customNotes: briefDescription.trim() || notes.trim(),
        }}
        initialChronicle={initialNotes}
        onApplyToNotes={(generatedText) => setNotes(generatedText)}
        isAdminView={true}
        resolveInput={() =>
          readLiveChronicleInput(rootRef.current?.closest("form") ?? null, {
            ...inputData,
            // Si el texto de notas ya es un relato generado, no se re-usa como "hitos".
            customNotes: briefDescription.trim() || (autoFilled ? "" : notes.trim()),
          }, teamPlayers)
        }
        onGenerated={(r) => {
          // El relato pasa directo a la descripción oficial (editable) y se guarda con el resultado.
          setNotes(r.chronicle);
          setAutoFilled(true);
        }}
      />

      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <label className="text-sm font-bold text-pitch-800 dark:text-zinc-300 ml-1">
            Notas oficiales del partido
          </label>
          <span className="text-[11px] text-zinc-500">
            {autoFilled
              ? "✨ Relato generado: revisalo y se guarda con el resultado"
              : "Se guardan en el historial y alimentan el resumen del campeonato"}
          </span>
        </div>
        <textarea
          name="notes"
          placeholder="Ej: Triunfazo agónico con aroma a hazaña... o pegá acá el relato generado arriba."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="input bg-zinc-50 dark:bg-zinc-800/50 min-h-[90px]"
          rows={3}
        />
      </div>
    </div>
  );
}
