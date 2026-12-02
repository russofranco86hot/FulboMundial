"use client";

import { useEffect } from "react";
import { useApiData } from "@/lib/client-api";

/** Si el visitante ya tiene sesión, lo lleva directo a sus grupos. */
export function RedirectIfLoggedIn() {
  const { data } = useApiData<{ user: { email?: string | null } | null }>("/api/page-data/header");

  useEffect(() => {
    if (data?.user) {
      window.location.replace("/grupos");
    }
  }, [data?.user]);

  return null;
}
