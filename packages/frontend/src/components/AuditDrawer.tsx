import { useEffect, useRef, useState } from "react";
import type { IncidentResult } from "@incidentlens/contracts";
import { Code2, FilePlus2, Image, ShieldAlert, ShieldCheck, X } from "lucide-react";
import {
  formatRejectedClaim,
  type GuardrailRuleBadge,
} from "../lib/rejectedClaimFormatter";

interface AuditDrawerProps {
  open: boolean;
  onClose: () => void;
  result: IncidentResult;
  /** A hand-written example rather than a run. */
  illustrative: boolean;
  alarmChartUrl?: string;
  onAddEvidenceAndReanalyze: () => void;
}

type AuditTab = "rejected" | "verified";

function ruleBadgeStyle(badge: GuardrailRuleBadge): string {
  switch (badge) {
    case "Comando destructivo bloqueado":
      return "bg-rose-500/20 text-rose-200 border-rose-500/50";
    case "Cita no coincide literal":
      return "bg-amber-500/20 text-amber-200 border-amber-500/50";
    case "Fuente malformada":
      return "bg-orange-500/20 text-orange-200 border-orange-500/50";
    case "Sin evidencia verificable":
      return "bg-slate-800 text-slate-200 border-slate-600";
  }
}

export function AuditDrawer({
  open,
  onClose,
  result,
  illustrative,
  alarmChartUrl,
  onAddEvidenceAndReanalyze,
}: AuditDrawerProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [activeTab, setActiveTab] = useState<AuditTab>("rejected");
  const [expandedTechIds, setExpandedTechIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!open) return;
    setActiveTab("rejected");
    setExpandedTechIds({});
  }, [open, result.incidentId]);

  useEffect(() => {
    if (!open) return;
    const prevFocused = document.activeElement;
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (prevFocused instanceof HTMLElement) {
        prevFocused.focus({ preventScroll: true });
      }
    };
  }, [open, onClose]);

  if (!open) return null;

  const logCitationsCount = result.citations.filter((c) => c.sourceType === "LOG").length;
  const pmCitationsCount = result.citations.filter((c) => c.sourceType === "POSTMORTEM").length;
  const runbookStepsCount = result.runbook?.steps.length ?? 0;
  const canReanalyze =
    result.rejectedClaims.length > 0 || result.status === "INSUFFICIENT_EVIDENCE";

  const toggleTechnical = (id: string) => {
    setExpandedTechIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-drawer-title"
        className="flex h-full w-full max-w-2xl flex-col border-l border-slate-800 bg-[#090d16] shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 bg-[#0b101b] px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/15 text-amber-300">
              <ShieldAlert className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 id="audit-drawer-title" className="text-sm font-bold text-slate-100">
                Audit &amp; Hallucination Guard
              </h2>
              <p className="truncate text-xs text-slate-400">
                Verificación determinística de citas y afirmaciones descartadas (Esc para cerrar)
              </p>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
            aria-label="Cerrar panel de auditoría"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {illustrative && (
            <p className="rounded-xl border border-violet-500/45 bg-violet-950/30 px-3.5 py-2 text-xs text-violet-100">
              <strong className="font-bold">Ejemplo ilustrativo:</strong> estas citas y descartes
              no salen de una ejecución en vivo.
            </p>
          )}

          {/* Verification Counts & Metrics */}
          <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-3">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                Estado
              </div>
              <div
                className={`mt-1 text-[11px] font-bold leading-snug break-words ${
                  result.status === "DIAGNOSED" ? "text-emerald-300" : "text-amber-300"
                }`}
              >
                {result.status === "INSUFFICIENT_EVIDENCE"
                  ? "INSUFFICIENT EVIDENCE"
                  : result.status}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-3">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                Citas verificadas
              </div>
              <div className="mt-1 text-sm font-bold text-cyan-300 font-mono">
                {result.citations.length}
                <span className="ml-1.5 text-[11px] font-normal text-slate-300">
                  ({logCitationsCount}L / {pmCitationsCount}P)
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-3">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                Descartadas
              </div>
              <div className="mt-1 text-sm font-bold text-amber-300 font-mono">
                {result.rejectedClaims.length}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-3">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                Pasos CLI
              </div>
              <div className="mt-1 text-sm font-bold text-emerald-300 font-mono">
                {runbookStepsCount}
              </div>
            </div>
          </section>

          {/* Re-analyze CTA when claims were stripped or diagnosis abstained */}
          {canReanalyze && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-500/35 bg-cyan-950/20 px-4 py-3">
              <p className="text-xs text-slate-200">
                ¿Faltan líneas de log o captura para respaldar lo descartado?
              </p>
              <button
                type="button"
                onClick={onAddEvidenceAndReanalyze}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-300 transition cursor-pointer"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                Agregar evidencia y re-analizar
              </button>
            </div>
          )}

          {/* Accessible 2-Tab Bar: Descartadas | Verificadas */}
          <div>
            <div
              role="tablist"
              aria-label="Secciones de auditoría del verificador"
              className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-[#0f1623] p-1"
            >
              <button
                role="tab"
                id="audit-tab-rejected"
                type="button"
                aria-selected={activeTab === "rejected"}
                aria-controls="audit-panel-rejected"
                onClick={() => setActiveTab("rejected")}
                className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                  activeTab === "rejected"
                    ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/45"
                    : "text-slate-300 hover:bg-slate-800/70 hover:text-slate-100"
                }`}
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>Descartadas ({result.rejectedClaims.length})</span>
              </button>
              <button
                role="tab"
                id="audit-tab-verified"
                type="button"
                aria-selected={activeTab === "verified"}
                aria-controls="audit-panel-verified"
                onClick={() => setActiveTab("verified")}
                className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                  activeTab === "verified"
                    ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/45"
                    : "text-slate-300 hover:bg-slate-800/70 hover:text-slate-100"
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Verificadas ({result.citations.length})</span>
              </button>
            </div>

            {/* Tab Panel 1: Descartadas */}
            {activeTab === "rejected" && (
              <section
                role="tabpanel"
                id="audit-panel-rejected"
                aria-labelledby="audit-tab-rejected"
                className="mt-4 space-y-3"
              >
                {result.rejectedClaims.length === 0 ? (
                  <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-3.5 text-xs text-emerald-200">
                    No se detectaron afirmaciones sin sustento ni comandos inseguros en esta ejecución.
                  </div>
                ) : (
                  result.rejectedClaims.map((rc) => {
                    const formatted = formatRejectedClaim(rc);
                    const isTechOpen = Boolean(expandedTechIds[rc.id]);
                    return (
                      <div
                        key={rc.id}
                        className="rounded-xl border border-rose-500/35 bg-[#0f1623] p-4 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-slate-200">
                            {formatted.entityLabel}
                          </span>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${ruleBadgeStyle(
                              formatted.ruleBadge,
                            )}`}
                          >
                            {formatted.ruleBadge}
                          </span>
                        </div>

                        <p className="text-xs font-semibold text-rose-100 leading-relaxed">
                          {formatted.cleanClaim}
                        </p>

                        <p className="text-xs text-slate-300 leading-relaxed">
                          {formatted.explanation}
                        </p>

                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() => toggleTechnical(rc.id)}
                            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400 hover:text-slate-200 cursor-pointer"
                          >
                            <Code2 className="h-3.5 w-3.5" />
                            {isTechOpen ? "Ocultar detalle técnico" : "Ver detalle técnico"}
                          </button>
                          {isTechOpen && (
                            <pre className="mt-2 overflow-x-auto rounded-lg border border-slate-800 bg-[#090d16] p-2.5 font-mono text-[11px] text-slate-300 whitespace-pre-wrap break-words">
                              {formatted.rawTechnicalDetail}
                            </pre>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </section>
            )}

            {/* Tab Panel 2: Verificadas */}
            {activeTab === "verified" && (
              <section
                role="tabpanel"
                id="audit-panel-verified"
                aria-labelledby="audit-tab-verified"
                className="mt-4 space-y-2.5"
              >
                {result.citations.length === 0 ? (
                  <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-3.5 text-xs text-slate-300">
                    Ninguna cita literal superó la verificación en este análisis.
                  </div>
                ) : (
                  result.citations.map((cit) => (
                    <div
                      key={cit.id}
                      className="rounded-xl border border-emerald-500/30 bg-[#0f1623] px-3.5 py-3 text-xs space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300 text-[11px]">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {cit.sourceType === "LOG"
                            ? `Cita a Log · Línea L${cit.lineNumber}`
                            : `Cita a Postmortem · #${cit.postmortemId}`}
                        </span>
                        <code className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-cyan-300">
                          {cit.id}
                        </code>
                      </div>
                      <div className="font-mono text-xs text-slate-100 break-words">
                        &ldquo;{cit.quote}&rdquo;
                      </div>
                    </div>
                  ))
                )}
              </section>
            )}
          </div>

          {/* Alarm / Screenshot Visual Evidence */}
          {alarmChartUrl && (
            <section>
              <div className="flex items-center gap-2 mb-2.5">
                <Image className="h-4 w-4 text-cyan-300" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                  {illustrative ? "Gráfico ilustrativo" : "Captura enviada"}
                </h3>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-2.5 overflow-hidden">
                <img
                  src={alarmChartUrl}
                  alt={illustrative ? "Gráfico de alarma de muestra" : "Captura de alarma enviada"}
                  className="w-full h-auto rounded-lg"
                />
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
