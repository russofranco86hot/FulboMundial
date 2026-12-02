import type { Metadata } from "next";
import Link from "next/link";
import {
  ClipboardList,
  Scale,
  Trophy,
  Vote,
  Mic,
  BellRing,
  Wallet,
  Smartphone,
  Check,
  ChevronDown,
} from "lucide-react";
import { GoogleSignInButton } from "@/components/auth-buttons";
import { PRO_PLANS, PRO_FEATURES_COMPARISON } from "@/lib/plans";
import { RedirectIfLoggedIn } from "./landing-client";

const SITE_URL = "https://fulbomundial.com.ar";

export const metadata: Metadata = {
  title: "FulboMundial — Organizá el fútbol con amigos: lista, equipos parejos y estadísticas",
  description:
    "La app para el fútbol 5 de los amigos: anotate, suplentes por prioridad, equipos balanceados, resultados, goleadores, MVP y recordatorios. Gratis, con 30 días de PRO al crear tu grupo.",
  alternates: { canonical: "/" },
};

const FEATURES = [
  {
    icon: ClipboardList,
    title: "Lista con prioridad",
    text: "Se anotan desde el celular. Titulares y suplentes salen solos según las reglas del grupo, sin discusiones en el chat.",
  },
  {
    icon: Scale,
    title: "Equipos parejos",
    text: "Armado balanceado por nivel, con un arquero por lado. Lo podés retocar arrastrando jugadores.",
  },
  {
    icon: Trophy,
    title: "Tabla y goleadores",
    text: "Resultados, puntos, goles y asistencias de toda la temporada, y un campeonato con cierre y resumen.",
  },
  {
    icon: Vote,
    title: "MVP, Tronco y Mejor Gol",
    text: "Después de cada partido el grupo vota. Los premios quedan en el historial de cada jugador.",
  },
  {
    icon: Mic,
    title: "Crónicas con relator",
    text: "Una crónica del partido escrita con IA, lista para mandar al grupo de WhatsApp, y con audio de relator.",
  },
  {
    icon: BellRing,
    title: "Recordatorios automáticos",
    text: "Avisos cuando abre la lista, el día del partido y cuando falta votar. Nadie se olvida.",
  },
  {
    icon: Wallet,
    title: "Pago de la cancha",
    text: "Cada uno marca cuando transfirió su parte y el admin ve quién falta pagar.",
  },
  {
    icon: Smartphone,
    title: "Se instala como app",
    text: "Funciona en Android y iPhone desde el navegador, sin pasar por la tienda.",
  },
];

const STEPS = [
  { n: 1, title: "Creá el grupo", text: "Elegí día, hora y cantidad de jugadores. Tarda un minuto." },
  { n: 2, title: "Compartí el código", text: "Mandá el link por WhatsApp; cada uno entra con Google o con su correo." },
  { n: 3, title: "A jugar", text: "La lista, los equipos y los recordatorios se manejan solos." },
];

const FAQ = [
  {
    q: "¿Cuánto cuesta?",
    a: "Usarlo es gratis: lista, equipos, resultados y tabla no tienen límite. Al crear un grupo tenés 30 días de PRO de regalo; después podés seguir gratis o pasar a PRO. El precio es por grupo, no por jugador.",
  },
  {
    q: "¿Qué suma el plan PRO?",
    a: "Historial completo sin límite, estadísticas avanzadas (amuleto, mufa, duplas, clásicos), crónicas con IA ilimitadas y placas en alta calidad para compartir.",
  },
  {
    q: "¿Los jugadores tienen que pagar o descargar algo?",
    a: "No. Cada jugador entra gratis desde el navegador y, si quiere, la instala en el celular como una app.",
  },
  {
    q: "¿Sirve para fútbol 7, 8 u 11?",
    a: "Sí. Configurás la cantidad de titulares por partido y la app arma los dos equipos con esa cantidad.",
  },
  {
    q: "¿Cómo se paga el PRO?",
    a: "Con Mercado Pago (tarjeta, débito o dinero en cuenta) desde la sección PRO del grupo. Lo puede pagar el admin o cualquiera del grupo.",
  },
  {
    q: "¿Qué pasa si se vence el PRO?",
    a: "El grupo vuelve al plan gratis sin perder ningún dato. Si renuevan, todo el historial vuelve a estar visible.",
  },
];

function JsonLd() {
  const data = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "FulboMundial",
    url: SITE_URL,
    applicationCategory: "SportsApplication",
    operatingSystem: "Android, iOS, Web",
    inLanguage: "es-AR",
    description:
      "App para organizar partidos de fútbol con amigos: lista con prioridad, equipos balanceados, resultados, estadísticas y votaciones.",
    offers: [
      { "@type": "Offer", name: "Gratis", price: "0", priceCurrency: "ARS" },
      ...[PRO_PLANS.pro_monthly, PRO_PLANS.pro_annual, PRO_PLANS.pro_lifetime].map((p) => ({
        "@type": "Offer",
        name: p.name,
        price: String(p.priceArs),
        priceCurrency: "ARS",
      })),
    ],
  };
  return (
    <script
      type="application/ld+json"
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  );
}

export default function HomePage() {
  const plans = [PRO_PLANS.pro_monthly, PRO_PLANS.pro_annual, PRO_PLANS.pro_lifetime];

  return (
    <div className="space-y-12 pt-6 animate-fade-in">
      <RedirectIfLoggedIn />
      <JsonLd />

      {/* ─── Hero ─────────────────────────────────────────────── */}
      <section className="text-center space-y-5">
        <div className="text-6xl animate-bounce-in" aria-hidden>
          ⚽
        </div>
        <h1 className="text-3xl font-extrabold leading-tight text-pitch-800 dark:text-zinc-100">
          El fútbol con amigos,{" "}
          <span className="bg-gradient-to-r from-pitch-500 to-pitch-700 bg-clip-text text-transparent">
            organizado solo
          </span>
        </h1>
        <p className="text-base text-pitch-900/70 dark:text-zinc-400 max-w-sm mx-auto">
          Lista de anotados, suplentes, equipos parejos, resultados y estadísticas. Sin planillas ni
          mensajes perdidos en el grupo.
        </p>
        <div className="space-y-3 pt-1">
          <Link
            href="/login?callbackUrl=%2Fgrupos%2Fnuevo"
            className="btn-primary w-full text-base py-3"
          >
            Crear mi grupo gratis
          </Link>
          <Link
            href="/grupos/unirse"
            className="btn-ghost w-full text-sm"
          >
            Tengo un código de invitación
          </Link>
        </div>
        <p className="text-xs text-pitch-900/50 dark:text-zinc-500">
          30 días de PRO de regalo al crear tu grupo · Sin tarjeta
        </p>
      </section>

      {/* ─── Cómo funciona ────────────────────────────────────── */}
      <section className="space-y-4" aria-labelledby="como-funciona">
        <h2 id="como-funciona" className="text-xl font-extrabold text-pitch-800 dark:text-zinc-100">
          Cómo funciona
        </h2>
        <ol className="space-y-3">
          {STEPS.map((s) => (
            <li key={s.n} className="card flex items-start gap-3 p-4">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-pitch-600 text-sm font-extrabold text-white">
                {s.n}
              </span>
              <div>
                <h3 className="font-bold text-zinc-900 dark:text-zinc-100">{s.title}</h3>
                <p className="text-sm text-pitch-900/70 dark:text-zinc-400">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* ─── Funciones ────────────────────────────────────────── */}
      <section className="space-y-4" aria-labelledby="funciones">
        <h2 id="funciones" className="text-xl font-extrabold text-pitch-800 dark:text-zinc-100">
          Todo lo que el grupo necesita
        </h2>
        <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
          {FEATURES.map((f) => (
            <div key={f.title} className="card space-y-1.5 p-4">
              <f.icon className="text-pitch-600 dark:text-pitch-400" size={22} aria-hidden />
              <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">{f.title}</h3>
              <p className="text-xs leading-relaxed text-pitch-900/70 dark:text-zinc-400">{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ─── Precios ──────────────────────────────────────────── */}
      <section className="space-y-4" aria-labelledby="precios">
        <div>
          <h2 id="precios" className="text-xl font-extrabold text-pitch-800 dark:text-zinc-100">
            Precios
          </h2>
          <p className="text-sm text-pitch-900/70 dark:text-zinc-400">
            Por grupo, no por jugador. Entre todos sale menos que una gaseosa por cabeza.
          </p>
        </div>

        <div className="card space-y-2 p-4">
          <div className="flex items-baseline justify-between">
            <h3 className="font-extrabold text-zinc-900 dark:text-zinc-100">Gratis</h3>
            <span className="text-lg font-extrabold text-pitch-700 dark:text-pitch-400">$0</span>
          </div>
          <p className="text-xs text-pitch-900/70 dark:text-zinc-400">
            Lista, equipos, resultados, tabla y goleadores, sin límite de partidos ni jugadores.
          </p>
        </div>

        {plans.map((p) => (
          <div
            key={p.id}
            className={`card space-y-2 p-4 ${p.id === "pro_annual" ? "ring-2 ring-gold-400" : ""}`}
          >
            {p.badge && (
              <span className="inline-block rounded-full bg-gold-100 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-gold-600 dark:bg-gold-500/20 dark:text-gold-300">
                {p.badge}
              </span>
            )}
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-extrabold text-zinc-900 dark:text-zinc-100">{p.name}</h3>
              <span className="whitespace-nowrap text-lg font-extrabold text-pitch-700 dark:text-pitch-400">
                {p.priceArsFormatted}
              </span>
            </div>
            <p className="text-xs text-pitch-900/70 dark:text-zinc-400">
              {p.description} <span className="font-semibold">{p.periodLabel}</span>
            </p>
          </div>
        ))}

        <div className="card p-4">
          <h3 className="mb-2 text-sm font-extrabold text-zinc-900 dark:text-zinc-100">
            Gratis vs. PRO
          </h3>
          <ul className="space-y-2.5">
            {PRO_FEATURES_COMPARISON.map((row) => (
              <li key={row.feature} className="text-xs">
                <p className="font-semibold text-zinc-800 dark:text-zinc-200">{row.feature}</p>
                <p className="text-pitch-900/60 dark:text-zinc-400">
                  Gratis: {row.free} ·{" "}
                  <span className="font-semibold text-pitch-700 dark:text-pitch-400">PRO: {row.pro}</span>
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ─── Preguntas frecuentes ─────────────────────────────── */}
      <section className="space-y-3" aria-labelledby="faq">
        <h2 id="faq" className="text-xl font-extrabold text-pitch-800 dark:text-zinc-100">
          Preguntas frecuentes
        </h2>
        {FAQ.map((f) => (
          <details key={f.q} className="card group p-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold text-zinc-900 dark:text-zinc-100">
              {f.q}
              <ChevronDown
                size={16}
                className="shrink-0 text-pitch-600 transition-transform group-open:rotate-180"
                aria-hidden
              />
            </summary>
            <p className="pt-2 text-sm text-pitch-900/70 dark:text-zinc-400">{f.a}</p>
          </details>
        ))}
      </section>

      {/* ─── CTA final ────────────────────────────────────────── */}
      <section className="card space-y-4 p-5 text-center">
        <h2 className="text-lg font-extrabold text-zinc-900 dark:text-zinc-100">
          ¿Arrancamos el próximo partido?
        </h2>
        <ul className="mx-auto max-w-xs space-y-1 text-left text-sm text-pitch-900/70 dark:text-zinc-400">
          {["Gratis para siempre en lo básico", "30 días de PRO para probar", "Tus datos son del grupo"].map(
            (t) => (
              <li key={t} className="flex items-center gap-2">
                <Check size={16} className="shrink-0 text-pitch-600" aria-hidden /> {t}
              </li>
            )
          )}
        </ul>
        <GoogleSignInButton callbackUrl="/grupos/nuevo" />
        <Link
          href="/login?callbackUrl=%2Fgrupos%2Fnuevo"
          className="block text-xs font-semibold text-pitch-600 hover:underline dark:text-pitch-400"
        >
          O registrarme con correo y contraseña →
        </Link>
      </section>

      <footer className="space-y-2 pb-4 text-center text-xs text-pitch-900/50 dark:text-zinc-500">
        <nav className="flex justify-center gap-4">
          <Link href="/terminos" className="hover:underline">
            Términos y condiciones
          </Link>
          <Link href="/privacidad" className="hover:underline">
            Privacidad
          </Link>
        </nav>
        <p>© {new Date().getFullYear()} FulboMundial · Hecho en Argentina</p>
      </footer>
    </div>
  );
}
