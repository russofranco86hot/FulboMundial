import type { Metadata } from "next";
import { PublicCardClient } from "./public-card-client";

// La vista previa personalizada (título con nombre y media) la inyecta el Worker en /c/<código>.
export const metadata: Metadata = {
  title: "Carta de jugador",
  description: "Mirá la carta de este jugador en FulboMundial y armá la de tu grupo gratis.",
  robots: { index: false, follow: true },
};

export default function PublicCardPage() {
  return <PublicCardClient />;
}
