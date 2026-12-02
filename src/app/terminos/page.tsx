import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, FileText, Undo2 } from "lucide-react";
import { PRO_PLANS } from "@/lib/plans";

export const metadata: Metadata = {
  title: "Términos y Condiciones — FulboMundial",
  description:
    "Términos y condiciones de uso de FulboMundial, planes PRO, pagos, política de reembolso y botón de arrepentimiento.",
  alternates: { canonical: "/terminos" },
};

const CONTACT = "russofranco86@gmail.com";
const ARREPENTIMIENTO_MAILTO = `mailto:${CONTACT}?subject=${encodeURIComponent(
  "Botón de arrepentimiento - FulboMundial"
)}&body=${encodeURIComponent(
  "Quiero revocar mi compra del plan PRO.\n\nNombre del grupo:\nFecha del pago:\nNúmero de operación de Mercado Pago:\nCorreo con el que pagué:\n"
)}`;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-extrabold text-zinc-900 dark:text-zinc-100">{title}</h2>
      {children}
    </section>
  );
}

export default function TerminosPage() {
  const { pro_monthly, pro_annual, pro_lifetime } = PRO_PLANS;

  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-14 animate-fade-in">
      <div>
        <Link
          href="/"
          className="mb-3 inline-flex items-center gap-1.5 text-xs font-bold text-pitch-600 hover:underline dark:text-pitch-400"
        >
          <ArrowLeft size={14} /> Volver al inicio
        </Link>
        <h1 className="flex items-center gap-2.5 text-2xl font-extrabold text-pitch-800 dark:text-zinc-100">
          <FileText className="shrink-0 text-pitch-600 dark:text-pitch-400" size={26} />
          Términos y Condiciones
        </h1>
        <p className="mt-1 text-xs text-pitch-900/60 dark:text-zinc-400">
          Última actualización: diciembre 2026 — FulboMundial (fulbomundial.com.ar)
        </p>
      </div>

      {/* Botón de arrepentimiento (Res. 424/2020 Secretaría de Comercio Interior) */}
      <div className="card space-y-3 border-2 border-pitch-500 p-4">
        <h2 className="flex items-center gap-2 text-base font-extrabold text-zinc-900 dark:text-zinc-100">
          <Undo2 size={18} className="text-pitch-600" /> Botón de arrepentimiento
        </h2>
        <p className="text-sm text-zinc-700 dark:text-zinc-300">
          Si pagaste un plan PRO podés revocar la compra dentro de los <strong>10 días corridos</strong>{" "}
          desde el pago, sin dar explicaciones y sin costo. Te devolvemos el total por el mismo medio de
          pago.
        </p>
        <a href={ARREPENTIMIENTO_MAILTO} className="btn-primary w-full">
          Quiero arrepentirme de mi compra
        </a>
        <p className="text-xs text-pitch-900/60 dark:text-zinc-400">
          Se abre un correo a <span className="break-all">{CONTACT}</span>. Te respondemos dentro de las 24 horas con un código de
          seguimiento de tu solicitud.
        </p>
      </div>

      <div className="card space-y-5 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
        <Section title="1. Qué es FulboMundial">
          <p>
            FulboMundial es una aplicación web para organizar partidos de fútbol entre conocidos: lista
            de anotados, armado de equipos, resultados, estadísticas, votaciones y recordatorios. Al
            usarla aceptás estos términos y la{" "}
            <Link href="/privacidad" className="font-semibold text-pitch-600 hover:underline">
              Política de Privacidad
            </Link>
            .
          </p>
        </Section>

        <Section title="2. Cuentas y grupos">
          <ul className="list-disc space-y-1 pl-5">
            <li>Podés entrar con Google o con correo y contraseña. Sos responsable de cuidar tu acceso.</li>
            <li>
              Quien crea un grupo es su administrador y decide quién entra, las reglas de prioridad y los
              datos que se cargan (resultados, estrellas, comentarios).
            </li>
            <li>
              No está permitido cargar contenido ofensivo, discriminatorio o datos de terceros sin su
              consentimiento. Podemos suspender cuentas o grupos que lo hagan.
            </li>
          </ul>
        </Section>

        <Section title="3. Plan gratis y planes PRO">
          <p>
            Las funciones básicas son gratuitas. El plan PRO se contrata <strong>por grupo</strong> y
            habilita funciones adicionales para todos sus miembros. Al crear un grupo se otorgan 30 días de
            PRO sin cargo; al vencer, el grupo vuelve al plan gratis sin perder datos.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              {pro_monthly.name}: {pro_monthly.priceArsFormatted}, {pro_monthly.durationDays} días.
            </li>
            <li>
              {pro_annual.name}: {pro_annual.priceArsFormatted}, {pro_annual.durationDays} días.
            </li>
            <li>
              {pro_lifetime.name}: {pro_lifetime.priceArsFormatted}, pago único mientras el servicio
              exista.
            </li>
          </ul>
          <p>
            Los precios incluyen impuestos y pueden cambiar; un cambio nunca afecta un período ya pagado.
            Por defecto los planes <strong>no se renuevan solos</strong>: antes del vencimiento te avisamos
            para que decidas. Si al pagar elegís la <strong>renovación automática</strong> (mensual o anual),
            Mercado Pago cobra el mismo plan al terminar cada período hasta que la canceles. La podés cancelar
            en cualquier momento desde la sección PRO del grupo (la ve el administrador) o desde tu cuenta de
            Mercado Pago; el período ya pagado se mantiene hasta su vencimiento.
          </p>
        </Section>

        <Section title="4. Pagos">
          <p>
            Los pagos se procesan con Mercado Pago (y, para pagos internacionales, Stripe). FulboMundial no
            ve ni guarda los datos de tu tarjeta. El PRO se activa automáticamente cuando el procesador
            confirma el pago.
          </p>
        </Section>

        <Section title="5. Reembolsos">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Arrepentimiento:</strong> dentro de los 10 días corridos desde el pago, reintegro total
              (art. 34 de la Ley 24.240). Usá el botón de arriba. Vale también para cada renovación automática.
            </li>
            <li>
              <strong>Cobros duplicados o errores:</strong> si se te cobró dos veces o el PRO no se activó, te
              devolvemos lo cobrado de más en cualquier momento.
            </li>
            <li>
              Fuera de esos casos, los períodos ya iniciados no se reembolsan de forma proporcional.
            </li>
          </ul>
        </Section>

        <Section title="6. Disponibilidad y responsabilidad">
          <p>
            Hacemos lo posible para que el servicio funcione sin interrupciones, pero puede haber cortes
            por mantenimiento o fallas de terceros. FulboMundial es una herramienta de organización: no
            organiza los partidos ni es responsable por lo que ocurra en la cancha, por los pagos de
            alquiler entre jugadores ni por lesiones.
          </p>
        </Section>

        <Section title="7. Baja">
          <p>
            Podés dejar de usar la app cuando quieras y pedir la eliminación de tu cuenta como se explica
            en la Política de Privacidad. Si se da de baja un grupo con PRO vigente, no corresponde
            reembolso salvo lo indicado en la sección 5.
          </p>
        </Section>

        <Section title="8. Contacto y jurisdicción">
          <p>
            Consultas y reclamos:{" "}
            <a href={`mailto:${CONTACT}`} className="font-semibold text-pitch-600 hover:underline">
              {CONTACT}
            </a>
            . Estos términos se rigen por las leyes de la República Argentina. Como consumidor también podés
            reclamar ante la{" "}
            <a
              href="https://www.argentina.gob.ar/produccion/defensadelconsumidor"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-pitch-600 hover:underline"
            >
              autoridad de Defensa del Consumidor
            </a>
            .
          </p>
        </Section>
      </div>
    </div>
  );
}
