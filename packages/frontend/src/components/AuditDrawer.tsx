import { useEffect, useRef } from "react";
import type { IncidentResult, RejectedClaim } from "@incidentlens/contracts";
import { Image, ShieldAlert, ShieldCheck, X } from "lucide-react";

interface AuditDrawerProps {
  open: boolean;
  onClose: () => void;
  result: IncidentResult;
  alarmChartUrl?: string;
}

function reasonStyle(reason: RejectedClaim["reason"]) {
  switch (reason) {
    case "UNSAFE_COMMAND":
      return "bg-rose-500/20 text-rose-200 border-rose-500/50";
    case "QUOTE_MISMATCH":
      return "bg-amber-500/20 text-amber-200 border-amber-500/50";
    case "UNKNOWN_SOURCE":
      return "bg-orange-500/20 text-orange-200 border-orange-500/50";
    case "NO_SUPPORTING_EVIDENCE":
      return "bg-slate-800 text-slate-200 border-slate-600";
  }
}

export function AuditDrawer({ open, onClose, result, alarmChartUrl }: AuditDrawerProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);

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
        <div className="flex items-center justify-between border-b border-slate-800 bg-[#0b101b] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/15 text-amber-300">
              <ShieldAlert className="h-4 w-4" />
            </div>
            <div>
              <h2 id="audit-drawer-title" className="text-sm font-bold text-slate-100">
                Audit &amp; Hallucination Guard
              </h2>
              <p className="text-xs text-slate-400">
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

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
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

          {/* Alarm / Screenshot Visual Evidence */}
          {alarmChartUrl && (
            <section>
              <div className="flex items-center gap-2 mb-2.5">
                <Image className="h-4 w-4 text-cyan-300" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                  Gráfico / Captura de Alarma
                </h3>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-2.5 overflow-hidden">
                <img
                  src={alarmChartUrl}
                  alt="Gráfico de alarma CloudWatch del incidente"
                  className="w-full h-auto rounded-lg"
                />
              </div>
            </section>
          )}

          {/* Rejected / Stripped Claims */}
          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 mb-2.5">
              Afirmaciones rechazadas por el verificador ({result.rejectedClaims.length})
            </h3>
            {result.rejectedClaims.length === 0 ? (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-3.5 text-xs text-emerald-200">
                No se detectaron afirmaciones sin sustento ni comandos inseguros en esta ejecución.
              </div>
            ) : (
              <div className="space-y-2.5">
                {result.rejectedClaims.map((rc) => (
                  <div
                    key={rc.id}
                    className="rounded-xl border border-rose-500/35 bg-[#0f1623] p-3.5 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code className="text-[11px] font-mono text-slate-300">{rc.id}</code>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-bold uppercase ${reasonStyle(rc.reason)}`}
                      >
                        {rc.reason}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-rose-200 line-through decoration-rose-400/70">
                      {rc.claim}
                    </p>
                    <p className="text-xs text-slate-300 leading-relaxed">{rc.detail}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* All Verified Citations */}
          <section>
            <div className="flex items-center gap-2 mb-2.5">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                Registro de citas verificadas ({result.citations.length})
              </h3>
            </div>
            <div className="space-y-2">
              {result.citations.map((cit) => (
                <div
                  key={cit.id}
                  className="rounded-xl border border-slate-800 bg-[#0f1623] px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <code className="font-mono text-[11px] text-cyan-300">{cit.id}</code>
                    <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-200">
                      {cit.sourceType === "LOG"
                        ? `LOG · L${cit.lineNumber}`
                        : `POSTMORTEM · #${cit.postmortemId}`}
                    </span>
                  </div>
                  <div className="font-mono text-xs text-slate-200 break-words">
                    &ldquo;{cit.quote}&rdquo;
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
