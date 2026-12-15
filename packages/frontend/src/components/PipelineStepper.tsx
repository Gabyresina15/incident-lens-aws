import type { IncidentResult, StageName } from "@incidentlens/contracts";
import { CheckCircle2, Clock, Eye, FileSearch, GitMerge, Loader2, ShieldCheck, XCircle } from "lucide-react";
import type { RuntimeMode } from "./WarRoomHeader";
import type { LiveProgress } from "../lib/api";
import { PIPELINE_STAGES } from "../lib/pipelineStages";

type StageState = (typeof PIPELINE_STAGES)[number]["state"];

const ICONS: Record<StageState, typeof Eye> = {
  Vision: Eye,
  Retrieve: GitMerge,
  Diagnose: FileSearch,
  Verify: ShieldCheck,
};

interface PipelineStepperProps {
  result: IncidentResult | null;
  mode: RuntimeMode;
  sentScreenshot: boolean;
  isLiveRunning: boolean;
  liveProgress: LiveProgress | null;
  onCancelLiveRun?: () => void;
}

interface VisualStage {
  key: string;
  label: string;
  sublabel: string;
  durationLabel: string;
  status: "done" | "active" | "pending";
  icon: typeof Eye;
}

export function PipelineStepper({
  result,
  mode,
  sentScreenshot,
  isLiveRunning,
  liveProgress,
  onCancelLiveRun,
}: PipelineStepperProps) {
  const timingMap = new Map<StageName, number>((result?.timings ?? []).map((t) => [t.stage, t.durationMs]));

  const formatMs = (ms: number | undefined) => (ms !== undefined ? `${ms.toLocaleString()} ms` : "—");

  // The client cannot tell which state is running: nothing is marked done until the result arrives.
  const getStatus = (): VisualStage["status"] => {
    if (!isLiveRunning) return result ? "done" : "pending";
    return !liveProgress || liveProgress.phase === "POLLING" ? "active" : "pending";
  };

  const sublabels: Record<StageState, string> = {
    Vision:
      mode === "demo"
        ? "Datos de muestra"
        : !isLiveRunning && !result
          ? "Sin resultado"
          : !sentScreenshot
            ? "Sin captura adjunta"
            : "Lectura sin confirmar",
    Retrieve: isLiveRunning
      ? "Logs + BM25 y embeddings (RRF)"
      : result
        ? `${result.retrievedPostmortems.length} postmortem(s) RRF`
        : "Sin resultado",
    Diagnose: isLiveRunning || result ? "Borrador del modelo" : "Sin resultado",
    Verify: isLiveRunning
      ? "Guardrail de citas"
      : result
        ? `${result.citations.length} citas · ${result.rejectedClaims.length} descartadas`
        : "Sin resultado",
  };

  const stages: VisualStage[] = PIPELINE_STAGES.map(({ state, timing }) => ({
    key: state,
    label: state,
    sublabel: sublabels[state],
    durationLabel: isLiveRunning ? "en curso" : formatMs(timingMap.get(timing)),
    status: getStatus(),
    icon: ICONS[state],
  }));

  const totalMs = (result?.timings ?? []).reduce((acc, t) => acc + t.durationMs, 0);

  return (
    <section
      aria-label="Etapas del pipeline Step Functions"
      className="rounded-2xl border border-slate-800/90 bg-[#0f1623]/90 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Pipeline Step Functions
          </span>
          {isLiveRunning && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-0.5 text-xs font-medium text-cyan-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {liveProgress?.message ?? "Ejecutando pipeline Step Functions en AWS…"}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2.5 text-xs text-slate-300 font-mono">
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            {isLiveRunning
              ? `${Math.round((liveProgress?.elapsedMs ?? 0) / 1000)}s`
              : !result
                ? "Sin resultado"
                : `${mode === "demo" ? "Total ilustrativo" : "Total"}: ${totalMs.toLocaleString()} ms`}
          </span>
          {isLiveRunning && onCancelLiveRun && (
            <button
              type="button"
              onClick={onCancelLiveRun}
              className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-slate-900 px-2.5 py-1 font-sans text-xs font-semibold text-cyan-200 hover:bg-cyan-500/15 cursor-pointer"
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancelar
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {stages.map((stage, idx) => {
          const Icon = stage.icon;
          const borderClass =
            stage.status === "done"
              ? "border-emerald-500/30 bg-[#090d16]/85"
              : stage.status === "active"
                ? "border-cyan-400/60 bg-cyan-950/25"
                : "border-slate-800 bg-[#090d16]/50 opacity-75";

          return (
            <div
              key={stage.key}
              className={`rounded-xl border px-3.5 py-2.5 transition ${borderClass}`}
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-slate-700 bg-slate-900 text-xs font-bold text-slate-200">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Icon className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                      <span className="text-xs font-semibold text-slate-100 truncate">
                        {stage.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 truncate mt-0.5">{stage.sublabel}</p>
                  </div>
                </div>
                <div className="shrink-0 flex flex-col items-end gap-1">
                  {stage.status === "done" && <CheckCircle2 className="h-4 w-4 text-emerald-400" />}
                  {stage.status === "active" && <Loader2 className="h-4 w-4 text-cyan-300 animate-spin" />}
                  <span className="text-[11px] font-mono text-slate-300">{stage.durationLabel}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
