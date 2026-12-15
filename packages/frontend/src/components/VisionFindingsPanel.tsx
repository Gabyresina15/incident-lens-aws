import type { IncidentResult } from "@incidentlens/contracts";
import { Eye } from "lucide-react";

export function VisionFindingsPanel({ findings }: { findings: NonNullable<IncidentResult["visionFindings"]> }) {
  return (
    <section
      aria-label="Lectura de la captura"
      className="rounded-2xl border border-slate-800/90 bg-[#0f1623]/90 p-4 space-y-2.5 text-xs"
    >
      <h2 className="flex flex-wrap items-center gap-2 font-bold uppercase tracking-wider text-slate-200">
        <Eye className="h-4 w-4 text-cyan-300" />
        Lo que Vision leyó en la captura
        <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 normal-case tracking-normal text-[11px] font-semibold text-amber-200">
          Lectura del modelo, sin verificar
        </span>
      </h2>
      {findings.summary && <p className="text-slate-200 leading-relaxed">{findings.summary}</p>}
      {findings.anomalies.length > 0 && (
        <ul className="list-disc pl-5 space-y-1 text-slate-300">
          {findings.anomalies.map((anomaly, i) => (
            <li key={i}>{anomaly}</li>
          ))}
        </ul>
      )}
      {findings.metrics.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {findings.metrics.map((metric, i) => (
            <span key={i} className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-slate-200">
              {metric.name}: {metric.value}
              {metric.unit ? ` ${metric.unit}` : ""}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
