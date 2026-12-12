import type { IncidentResult, StageName } from "@incidentlens/contracts";
import { CheckCircle2, Clock, Eye, FileSearch, GitMerge, Loader2, ShieldCheck, XCircle } from "lucide-react";
import type { LiveProgress } from "../lib/api";

interface PipelineStepperProps {
  result: IncidentResult;
  isLiveRunning: boolean;
  liveProgress: LiveProgress | null;
  liveError: string | null;
}

interface VisualStage {
  key: string;
  label: string;
  sublabel: string;
  durationLabel: string;
  status: "done" | "active" | "pending" | "error";
  icon: typeof Eye;
}

export function PipelineStepper({
  result,
  isLiveRunning,
  liveProgress,
  liveError,
}: PipelineStepperProps) {
  const timingMap = new Map<StageName, number>(result.timings.map((t) => [t.stage, t.durationMs]));

  const visionMs = timingMap.get("VISION");
  const ragMs = timingMap.get("RAG");
  const converseMs = timingMap.get("CONVERSE");
  const verifyMs = timingMap.get("VERIFY");
  const synthVerifyMs =
    converseMs !== undefined || verifyMs !== undefined
      ? (converseMs ?? 0) + (verifyMs ?? 0)
      : undefined;

  const formatMs = (ms: number | undefined) => (ms !== undefined ? `${ms.toLocaleString()} ms` : "—");

  const getStatus = (stageIdx: number): VisualStage["status"] => {
    if (liveError && isLiveRunning === false && liveProgress) {
      return stageIdx === 0 ? "error" : "pending";
    }
    if (!isLiveRunning) return "done";
    if (!liveProgress) return "active";
    if (liveProgress.phase === "UPLOADING_SCREENSHOT") return stageIdx === 0 ? "active" : "pending";
    if (liveProgress.phase === "UPLOADING_LOGS" || liveProgress.phase === "SUBMITTING_INCIDENT") {
      return stageIdx === 0 ? "done" : stageIdx === 1 ? "active" : "pending";
    }
    // POLLING: Step Functions runs stages 1..4 asynchronously
    return stageIdx <= 1 ? "done" : "active";
  };

  const stages: VisualStage[] = [
    {
      key: "extract-vision",
      label: "Extract Vision",
      sublabel: "Bedrock multimodal chart OCR",
      durationLabel: isLiveRunning ? "running" : formatMs(visionMs),
      status: getStatus(0),
      icon: Eye,
    },
    {
      key: "parse-logs",
      label: "Parse Logs",
      sublabel: `${result.parsedLogs.length} cited/context lines`,
      durationLabel: isLiveRunning ? "pending" : `${result.parsedLogs.length} lines`,
      status: getStatus(1),
      icon: FileSearch,
    },
    {
      key: "hybrid-rag",
      label: "Hybrid RAG",
      sublabel: `${result.retrievedPostmortems.length} RRF postmortem(s)`,
      durationLabel: isLiveRunning ? "pending" : formatMs(ragMs),
      status: getStatus(2),
      icon: GitMerge,
    },
    {
      key: "synthesize-verify",
      label: "Synthesize & Verify",
      sublabel: `${result.citations.length} verified · ${result.rejectedClaims.length} stripped`,
      durationLabel: isLiveRunning
        ? "pending"
        : synthVerifyMs !== undefined
          ? `${synthVerifyMs.toLocaleString()} ms (${converseMs ?? 0}+${verifyMs ?? 0})`
          : "—",
      status: getStatus(3),
      icon: ShieldCheck,
    },
  ];

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          <span>Step Functions Diagnosis Pipeline</span>
          {isLiveRunning && liveProgress && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-cyan-500/15 border border-cyan-500/30 px-2.5 py-0.5 text-[11px] font-medium normal-case text-cyan-300">
              <Loader2 className="h-3 w-3 animate-spin" />
              {liveProgress.message}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono">
          <Clock className="h-3.5 w-3.5 text-slate-500" />
          <span>
            Total pipeline:{" "}
            {result.timings.reduce((acc, t) => acc + t.durationMs, 0).toLocaleString()} ms
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {stages.map((stage, idx) => {
          const Icon = stage.icon;
          const borderClass =
            stage.status === "done"
              ? "border-emerald-500/30 bg-slate-950/70"
              : stage.status === "active"
                ? "border-cyan-500/50 bg-cyan-950/20"
                : stage.status === "error"
                  ? "border-rose-500/50 bg-rose-950/20"
                  : "border-slate-800 bg-slate-950/40 opacity-70";

          return (
            <div
              key={stage.key}
              className={`relative rounded-lg border px-3 py-2.5 transition ${borderClass}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-900 border border-slate-800 text-slate-300 text-xs font-bold">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Icon className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                      <span className="text-xs font-semibold text-slate-100 truncate">
                        {stage.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate mt-0.5">{stage.sublabel}</p>
                  </div>
                </div>
                <div className="shrink-0 flex flex-col items-end gap-1">
                  {stage.status === "done" && <CheckCircle2 className="h-4 w-4 text-emerald-400" />}
                  {stage.status === "active" && <Loader2 className="h-4 w-4 text-cyan-400 animate-spin" />}
                  {stage.status === "error" && <XCircle className="h-4 w-4 text-rose-400" />}
                  <span className="text-[10px] font-mono text-slate-400">{stage.durationLabel}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
