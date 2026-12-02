"use client";

import { forwardRef, useRef, useState } from "react";
import { MessageCircle, Share2, Link2, Check } from "lucide-react";
import type { PlayerCardData } from "@/lib/player-card";

const TIERS: Record<
  PlayerCardData["tier"],
  { bg: string; ink: string; sub: string; line: string; label: string }
> = {
  icono: {
    bg: "linear-gradient(155deg,#1c1917 0%,#3f2d0c 45%,#b8860b 100%)",
    ink: "#fde68a",
    sub: "#fcd34d",
    line: "rgba(253,230,138,.35)",
    label: "ÍCONO",
  },
  oro: {
    bg: "linear-gradient(155deg,#fff7c2 0%,#f5d061 40%,#c9971c 100%)",
    ink: "#3b2a05",
    sub: "#5c4108",
    line: "rgba(59,42,5,.25)",
    label: "ORO",
  },
  plata: {
    bg: "linear-gradient(155deg,#f8fafc 0%,#cbd5e1 45%,#8592a3 100%)",
    ink: "#1e293b",
    sub: "#334155",
    line: "rgba(30,41,59,.22)",
    label: "PLATA",
  },
  bronce: {
    bg: "linear-gradient(155deg,#fde3c8 0%,#d4935b 45%,#8a4b22 100%)",
    ink: "#3a1d08",
    sub: "#5a2f10",
    line: "rgba(58,29,8,.25)",
    label: "BRONCE",
  },
  debut: {
    bg: "linear-gradient(155deg,#dcfce7 0%,#4ade80 45%,#15803d 100%)",
    ink: "#052e16",
    sub: "#14532d",
    line: "rgba(5,46,22,.25)",
    label: "DEBUT",
  },
};

const FORM_COLOR = { W: "#16a34a", D: "#a1a1aa", L: "#dc2626" } as const;
const FORM_LABEL = { W: "G", D: "E", L: "P" } as const;

/** La carta en sí. Usa estilos inline para que la exportación a imagen salga idéntica. */
export const PlayerCardFace = forwardRef<HTMLDivElement, { card: PlayerCardData }>(function PlayerCardFace(
  { card },
  ref
) {
  const t = TIERS[card.tier];
  const initials = card.playerName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

  return (
    <div
      ref={ref}
      role="img"
      aria-label={`Carta de ${card.playerName}: ${card.ovr ?? "debut"} ${card.position}. ${card.stats
        .map((s) => `${s.label} ${s.value}`)
        .join(", ")}`}
      style={{
        width: 300,
        height: 430,
        background: t.bg,
        color: t.ink,
        borderRadius: 28,
        clipPath: "polygon(0 6%, 12% 0, 88% 0, 100% 6%, 100% 92%, 50% 100%, 0 92%)",
        padding: "34px 26px 40px",
        boxSizing: "border-box",
        fontFamily: "Inter, system-ui, -apple-system, Segoe UI, sans-serif",
        position: "relative",
        boxShadow: "inset 0 0 0 3px rgba(255,255,255,.25)",
      }}
    >
      {/* OVR + posición */}
      <div style={{ position: "absolute", left: 28, top: 40, textAlign: "center", lineHeight: 1 }}>
        <div style={{ fontSize: card.ovr === null ? 22 : 46, fontWeight: 900, letterSpacing: -1 }}>
          {card.ovr ?? "DEB"}
        </div>
        <div style={{ fontSize: 16, fontWeight: 800, marginTop: 4 }}>{card.position}</div>
        {card.foot && (
          <div style={{ fontSize: 10, fontWeight: 700, marginTop: 6, color: t.sub }}>PIE {card.foot}</div>
        )}
        <div style={{ fontSize: 9, fontWeight: 800, marginTop: 8, color: t.sub, letterSpacing: 1 }}>{t.label}</div>
      </div>

      {/* "Foto": iniciales */}
      <div
        style={{
          margin: "6px auto 0",
          width: 124,
          height: 124,
          borderRadius: "50%",
          background: "rgba(255,255,255,.22)",
          border: `3px solid ${t.line}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: card.position === "ARQ" ? 56 : 50,
          fontWeight: 900,
          transform: "translateX(22px)",
        }}
      >
        {card.position === "ARQ" ? "🧤" : initials || "⚽"}
      </div>

      {/* Nombre */}
      <div
        style={{
          marginTop: 14,
          textAlign: "center",
          fontSize: card.playerName.length > 14 ? 19 : 24,
          fontWeight: 900,
          textTransform: "uppercase",
          letterSpacing: 0.5,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          borderBottom: `1.5px solid ${t.line}`,
          paddingBottom: 6,
        }}
      >
        {card.playerName}
      </div>

      {/* Stats 2x3 */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          columnGap: 18,
          rowGap: 4,
          marginTop: 10,
          fontSize: 15,
        }}
      >
        {card.stats.map((s) => (
          <div key={s.label} style={{ display: "flex", gap: 6, alignItems: "baseline", justifyContent: "center" }}>
            <span style={{ fontWeight: 900, minWidth: 44, textAlign: "right" }}>{s.value}</span>
            <span style={{ fontWeight: 600, color: t.sub, fontSize: 12, minWidth: 36 }}>{s.label}</span>
          </div>
        ))}
      </div>

      {/* Forma + premios */}
      <div style={{ display: "flex", justifyContent: "center", gap: 4, marginTop: 10 }}>
        {card.form.map((r, i) => (
          <span
            key={i}
            style={{
              width: 18,
              height: 18,
              borderRadius: 5,
              background: FORM_COLOR[r],
              color: "#fff",
              fontSize: 10,
              fontWeight: 900,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {FORM_LABEL[r]}
          </span>
        ))}
      </div>
      <div style={{ textAlign: "center", marginTop: 8, fontSize: 12, fontWeight: 700, color: t.sub }}>
        {card.awards.mvp > 0 && <span style={{ margin: "0 4px" }}>🏆 {card.awards.mvp}</span>}
        {card.awards.bestGoal > 0 && <span style={{ margin: "0 4px" }}>⚽ {card.awards.bestGoal}</span>}
        {card.awards.tronco > 0 && <span style={{ margin: "0 4px" }}>🪵 {card.awards.tronco}</span>}
      </div>

      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 30,
          textAlign: "center",
          fontSize: 10,
          fontWeight: 700,
          color: t.sub,
          letterSpacing: 0.3,
        }}
      >
        {card.groupName.slice(0, 32)} · fulbomundial.com.ar
      </div>
    </div>
  );
});

/** Carta + botones para compartir la imagen o el link. */
export function PlayerCardShare({ card, shareUrl }: { card: PlayerCardData; shareUrl: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileName = `carta-${card.playerName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
  const text = `🃏 Mi carta en ${card.groupName}: ${card.ovr ?? "debut"} ${card.position}${
    shareUrl ? `\n${shareUrl}` : ""
  }`;

  async function shareImage() {
    if (!ref.current) return;
    setBusy(true);
    try {
      const { toBlob, toPng } = await import("html-to-image");
      const blob = await toBlob(ref.current, { pixelRatio: 3, cacheBust: true });
      if (blob) {
        const file = new File([blob], fileName, { type: "image/png" });
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], text, title: `Carta de ${card.playerName}` });
          return;
        }
      }
      const url = await toPng(ref.current, { pixelRatio: 3, cacheBust: true });
      const a = document.createElement("a");
      a.download = fileName;
      a.href = url;
      a.click();
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") console.error("No se pudo exportar la carta", err);
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copiá el link:", shareUrl);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-center">
        <PlayerCardFace ref={ref} card={card} />
      </div>
      <div className="grid grid-cols-1 gap-2">
        <button type="button" onClick={shareImage} disabled={busy} className="btn-primary flex items-center justify-center gap-2">
          {busy ? "Generando…" : (
            <>
              <Share2 size={16} /> Compartir imagen
            </>
          )}
        </button>
        {shareUrl && (
          <div className="grid grid-cols-2 gap-2">
            <a
              href={`https://wa.me/?text=${encodeURIComponent(text)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-ghost flex items-center justify-center gap-1.5 text-sm"
            >
              <MessageCircle size={15} /> WhatsApp
            </a>
            <button type="button" onClick={copyLink} className="btn-ghost flex items-center justify-center gap-1.5 text-sm">
              {copied ? <Check size={15} /> : <Link2 size={15} />} {copied ? "¡Copiado!" : "Copiar link"}
            </button>
          </div>
        )}
      </div>
      <p className="text-center text-[11px] text-pitch-900/50 dark:text-zinc-500">
        La media sale de tu rendimiento en el grupo (victorias, goles, asistencias, MVPs y partidos). No usa las
        estrellas del admin.
      </p>
    </div>
  );
}
