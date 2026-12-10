import { formatArt } from "./time";

/**
 * Armadores de mensajes para compartir al grupo de WhatsApp.
 * Son funciones puras (texto plano) — se calculan en el server y se pasan al
 * botón cliente <WhatsAppShare/>, que abre WhatsApp para elegir el grupo.
 *
 * Nota: WhatsApp no permite postear automáticamente en un grupo desde una API
 * oficial. Este flujo arma el texto y el admin lo manda al grupo con un toque.
 */

type SelLike = { name: string; status: "playing" | "substitute"; isGoalkeeper?: boolean };

/** "¡Se abrió la lista!" para anotarse. */
export function waOpenMessage(matchDate: Date | string, appUrl?: string): string {
  const cuando = formatArt(matchDate, "EEEE dd/MM");
  const lines = [
    "⚽ *Fútbol de los Miércoles*",
    `Se abrió la lista para el ${cuando} a las 22:00.`,
    "Anotate así armamos los equipos 👇",
  ];
  if (appUrl) lines.push(appUrl);
  return lines.join("\n");
}

/** Lista actual de anotados: titulares + suplentes. */
export function waListMessage(
  matchDate: Date | string,
  selection: SelLike[],
  appUrl?: string
): string {
  const cuando = formatArt(matchDate, "EEEE dd/MM HH:mm");
  const playing = selection.filter((s) => s.status === "playing");
  const subs = selection.filter((s) => s.status === "substitute");

  const lines = [`⚽ *Lista — ${cuando}*`, ""];
  lines.push(`*Titulares (${playing.length})*`);
  if (playing.length) {
    playing.forEach((p, i) =>
      lines.push(`${i + 1}. ${p.isGoalkeeper ? "🧤 " : ""}${p.name}`)
    );
  } else {
    lines.push("—");
  }
  if (subs.length) {
    lines.push("", "*Suplentes*");
    subs.forEach((p, i) => lines.push(`S${i + 1}. ${p.name}`));
  }
  if (appUrl) lines.push("", appUrl);
  return lines.join("\n");
}

/** Equipos ya sorteados. */
export function waTeamsMessage(
  matchDate: Date | string,
  teamA: { name: string; isGoalkeeper?: boolean }[],
  teamB: { name: string; isGoalkeeper?: boolean }[],
  appUrl?: string,
  teamAName: string = "Equipo Claro",
  teamBName: string = "Equipo Oscuro"
): string {
  const cuando = formatArt(matchDate, "EEEE dd/MM HH:mm");
  const fmt = (list: { name: string; isGoalkeeper?: boolean }[]) =>
    list.length
      ? list.map((p) => `• ${p.isGoalkeeper ? "🧤 " : ""}${p.name}`).join("\n")
      : "—";

  const lines = [
    `⚽ *Equipos — ${cuando}*`,
    "",
    `⚪ *${teamAName}*`,
    fmt(teamA),
    "",
    `⚫ *${teamBName}*`,
    fmt(teamB),
  ];
  if (appUrl) lines.push("", appUrl);
  return lines.join("\n");
}

/** Recordatorio del día del partido. */
export function waReminderMessage(matchDate: Date | string): string {
  const cuando = formatArt(matchDate, "EEEE dd/MM HH:mm");
  return [
    "⚽ *Recordatorio*",
    `Hoy jugamos: ${cuando}.`,
    "¡No falten! 🙌",
  ].join("\n");
}

/** Mensaje para debatir las alternativas de equipos en el grupo de WhatsApp. */
export function waTeamPollMessage(
  matchDate: Date | string,
  options: { teamA: string[]; teamB: string[] }[],
  voteUrl: string,
  teamAName = "Claro",
  teamBName = "Oscuro"
): string {
  const nums = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣"];
  const lines = [`🗳️ *¿Qué equipos armamos? — ${formatArt(matchDate, "EEEE dd/MM")}*`, ""];
  options.forEach((o, i) => {
    lines.push(`${nums[i] ?? `${i + 1}.`} *Opción ${i + 1}*`);
    lines.push(`⚪ ${teamAName}: ${o.teamA.join(", ")}`);
    lines.push(`⚫ ${teamBName}: ${o.teamB.join(", ")}`);
    lines.push("");
  });
  lines.push("Votá tu favorita acá 👇", voteUrl);
  return lines.join("\n");
}
