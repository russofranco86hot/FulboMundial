import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/terminos", "/privacidad"],
        // Contenido privado de los grupos, paneles y API: no indexar.
        disallow: ["/api/", "/grupos/", "/admin", "/superadmin", "/perfil", "/partido/", "/historial", "/login/restablecer"],
      },
    ],
    sitemap: "https://fulbomundial.com.ar/sitemap.xml",
    host: "https://fulbomundial.com.ar",
  };
}
