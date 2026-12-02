import type { Metadata, Viewport } from "next";
import "./globals.css";
import { BottomNav } from "@/components/bottom-nav";
import { PushManager } from "@/components/push-manager";
import { InstallBanner } from "@/components/install-banner";
import { Arcade } from "@/components/arcade";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserHeader } from "@/components/user-header";

export const metadata: Metadata = {
  metadataBase: new URL("https://fulbomundial.com.ar"),
  title: {
    default: "FulboMundial — Organizá el fútbol con amigos",
    template: "%s · FulboMundial",
  },
  description:
    "Organizá tus partidos de fútbol con amigos: lista con prioridad, equipos parejos, resultados, estadísticas y votaciones.",
  applicationName: "FulboMundial",
  // Google Search Console (también está el archivo public/google5c97d2952d91c877.html: no borrar).
  verification: { google: "opR5tS1JGU7IPNWKZU8jNMkUY69c9iRFclaEWMHHg_E" },
  openGraph: {
    type: "website",
    locale: "es_AR",
    url: "/",
    siteName: "FulboMundial",
    title: "FulboMundial — El fútbol con amigos, organizado solo",
    description:
      "Lista de anotados, suplentes, equipos parejos, resultados y estadísticas. Gratis, con 30 días de PRO.",
    images: [{ url: "/og-image.jpg", width: 1200, height: 630, alt: "FulboMundial" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "FulboMundial — El fútbol con amigos, organizado solo",
    description: "Lista, equipos parejos, resultados y estadísticas para tu fútbol de amigos.",
    images: ["/og-image.jpg"],
  },
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.png", sizes: "32x32" },
      { url: "/icons/icon-192.png", sizes: "192x192" },
      { url: "/icons/icon-512.png", sizes: "512x512" },
    ],
    apple: [
      { url: "/icons/apple-touch-icon.png", sizes: "180x180" },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "FulboMundial",
  },
};

export const viewport: Viewport = {
  themeColor: "#0b7746",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

// Layout principal de la aplicación (estático)
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es-AR" suppressHydrationWarning>
      <body className="min-h-screen">
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
          <div className="fixed top-4 right-4 z-50 flex items-center gap-2">
            <UserHeader />
            <ThemeToggle />
          </div>
          <main className="mx-auto w-full max-w-md px-4 pb-28 pt-4">{children}</main>
          <InstallBanner />
          <PushManager />
          <Arcade />
          <BottomNav />
        </ThemeProvider>
      </body>
    </html>
  );
}
