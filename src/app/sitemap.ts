import type { MetadataRoute } from "next";

export const dynamic = "force-static";

const BASE = "https://fulbomundial.com.ar";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return [
    { url: `${BASE}/`, lastModified, changeFrequency: "weekly", priority: 1 },
    { url: `${BASE}/login`, lastModified, changeFrequency: "yearly", priority: 0.5 },
    { url: `${BASE}/terminos`, lastModified, changeFrequency: "yearly", priority: 0.3 },
    { url: `${BASE}/privacidad`, lastModified, changeFrequency: "yearly", priority: 0.3 },
  ];
}
