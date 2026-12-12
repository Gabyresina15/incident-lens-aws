import type { IncidentResult } from "@incidentlens/contracts";
import { AlertTriangle, ShieldAlert } from "lucide-react";

interface AbstentionBannerProps {
  result: IncidentResult;
  onOpenAuditDrawer: () => void;
}

export function AbstentionBanner({ result, onOpenAuditDrawer }: AbstentionBannerProps) {
  if (result.status !== "INSUFFICIENT_EVIDENCE") return null;

  return (
    <section
      role="status"
      aria-label="Aviso de abstención por evidencia insuficiente"
      className="rounded-2xl border border-amber-500/45 bg-gradient-to-r from-amber-950/45 via-[#131823] to-[#0f1623] p-4 shadow-lg shadow-amber-950/15"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/45 bg-amber-500/20 text-amber-300">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-amber-200">
                Evidencia insuficiente — Diagnóstico abstenido (sin causa raíz inventada)
              </h2>
              <span className="rounded-md border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-mono text-amber-200">
                rootCauseNodeId: null · runbook: null
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-200 mt-1 leading-relaxed">
              {result.summary}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenAuditDrawer}
          className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-amber-400/45 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/25 transition cursor-pointer"
        >
          <ShieldAlert className="h-4 w-4" />
          Inspeccionar Audit Guard ({result.rejectedClaims.length})
        </button>
      </div>
    </section>
  );
}
