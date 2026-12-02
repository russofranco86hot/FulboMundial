"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * Clave pública VAPID. Se pide al servidor en tiempo de ejecución: el build estático no
 * siempre tiene NEXT_PUBLIC_VAPID_PUBLIC_KEY (en producción faltaba y nadie podía suscribirse).
 */
async function getVapidPublicKey(): Promise<string | null> {
  const fromBuild = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (fromBuild) return fromBuild;
  try {
    const res = await apiFetch("/api/push/vapid-public-key");
    if (!res.ok) return null;
    const json = (await res.json()) as { key?: string | null };
    return json.key || null;
  } catch {
    return null;
  }
}

/** Crea (o reutiliza) la suscripción push del navegador y la guarda en el servidor. */
async function ensureSubscription(reg: ServiceWorkerRegistration): Promise<boolean> {
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const vapid = await getVapidPublicKey();
    if (!vapid) {
      console.warn("No hay clave pública VAPID configurada en el servidor.");
      return false;
    }
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapid),
    });
  }
  const res = await apiFetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: sub }),
  });
  return res.ok;
}

/**
 * Registra el service worker y, si el usuario lo acepta, crea la suscripción
 * push y la guarda en el servidor. Muestra un botón discreto para activar.
 * Si el permiso ya estaba concedido, asegura la suscripción en silencio (y la re-vincula
 * al jugador logueado), así quienes aceptaron cuando faltaba la clave quedan suscriptos.
 */
export function PushManager() {
  const [supported, setSupported] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ok = "serviceWorker" in navigator && "PushManager" in window;
    setSupported(ok);
    if (ok) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
      setPermission(Notification.permission);
      if (Notification.permission === "granted") {
        navigator.serviceWorker.ready
          .then((reg) => ensureSubscription(reg))
          .catch((e) => console.warn("No se pudo asegurar la suscripción push", e));
      }
    }
  }, []);

  async function enable() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== "granted") return;
      await ensureSubscription(reg);
    } catch (e) {
      console.error("No se pudo activar las notificaciones", e);
    } finally {
      setBusy(false);
    }
  }

  if (!supported || permission === "granted") return null;

  return (
    <div className="fixed inset-x-0 bottom-16 z-30 mx-auto max-w-md px-4">
      <button
        onClick={enable}
        disabled={busy}
        className="btn-primary w-full text-sm shadow-lg"
      >
        🔔 {busy ? "Activando…" : "Activar notificaciones"}
      </button>
    </div>
  );
}
