"use client";

import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { SuperAdminClient } from "./superadmin-client";
import { useApiData } from "@/lib/client-api";
import type { SuperAdminDashboardData } from "@/lib/superadmin";
import type { BusinessMetrics } from "@/lib/business-metrics";
import { BusinessPanel } from "./business-panel";
import { AuditPanel } from "./audit-panel";
import type { CredentialAuditRow } from "@/lib/security-audit";

function SuperAdminContent() {
  const searchParams = useSearchParams();
  const updated = searchParams.get("updated") ?? undefined;
  const mode = searchParams.get("mode") ?? undefined;
  const deleted = searchParams.get("deleted") ?? undefined;
  const deletedName = searchParams.get("deletedName") ?? undefined;

  const { data, loading } = useApiData<{
    allowed: boolean;
    data?: SuperAdminDashboardData;
    business?: BusinessMetrics | null;
    audit?: CredentialAuditRow[] | null;
  }>("/api/page-data/superadmin");

  useEffect(() => {
    if (data && !data.allowed) {
      window.location.replace("/grupos");
    }
  }, [data]);

  if ((loading && !data) || !data?.allowed || !data.data) {
    return <div className="pt-12 text-center text-sm text-zinc-500">Cargando Panel de Dueño...</div>;
  }

  return (
    <div className="space-y-6">
      {data.business && <BusinessPanel metrics={data.business} />}
      {data.audit && <AuditPanel rows={data.audit} />}
      <SuperAdminClient
      data={data.data}
      updated={updated}
      mode={mode}
      deleted={deleted}
      deletedName={deletedName}
      />
    </div>
  );
}

export default function SuperAdminPage() {
  return (
    <Suspense fallback={<div className="pt-12 text-center text-sm text-zinc-500">Cargando...</div>}>
      <SuperAdminContent />
    </Suspense>
  );
}
