import type { IncidentResult } from "@incidentlens/contracts";
import {
  Activity,
  AlertTriangle,
  Cpu,
  Plus,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

export type RuntimeMode = "demo" | "live";

interface WarRoomHeaderProps {
  result: IncidentResult;
  mode: RuntimeMode;
  apiBaseUrl: string;
  onModeChange: (mode: RuntimeMode) => void;
  onOpenInputModal: () => void;
  onOpenAuditDrawer: () => void;
}

export function WarRoomHeader({
  result,
  mode,
  apiBaseUrl,
  onModeChange,
  onOpenInputModal,
  onOpenAuditDrawer,
}: WarRoomHeaderProps) {
  const isAbstained = result.status === "INSUFFICIENT_EVIDENCE";
  const rejectedCount = result.rejectedClaims.length;
  const totalTokens = result.usage.inputTokens + result.usage.outputTokens;

  return (
    <header className="border-b border-slate-800 bg-slate-950/95 backdrop-blur sticky top-0 z-30">
      <div className="mx-auto max-w-[1600px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        {/* Left: Brand & Incident Title */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-400">
            <Activity className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                IncidentLens v2 · War-Room
              </span>
              <span className="text-slate-600">/</span>
              <code className="rounded bg-slate-900 px-1.5 py-0.5 text-[11px] font-mono text-slate-300 border border-slate-800">
                {result.incidentId}
              </code>
              {isAbstained ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/40 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                  <AlertTriangle className="h-3 w-3" />
                  INSUFFICIENT EVIDENCE
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/40 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                  <ShieldCheck className="h-3 w-3" />
                  DIAGNOSED · {Math.round(result.confidence * 100)}% CONF
                </span>
              )}
            </div>
            <h1 className="truncate text-sm sm:text-base font-semibold text-slate-100 mt-0.5">
              {result.title}
            </h1>
          </div>
        </div>

        {/* Right: Telemetry pills, Mode Switch, Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden xl:flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 text-cyan-400" />
              <span className="font-mono text-[11px]">{result.modelId}</span>
            </span>
            <span className="text-slate-700">|</span>
            <span className="font-mono text-[11px] text-slate-400">
              {totalTokens.toLocaleString()} tok
            </span>
          </div>

          {/* Runtime Mode Toggle */}
          <div
            className="inline-flex rounded-lg border border-slate-800 bg-slate-900 p-0.5"
            title={
              apiBaseUrl
                ? `Live API configured: ${apiBaseUrl}`
                : "VITE_API_BASE_URL is unset — Demo mode active with zero network calls"
            }
          >
            <button
              type="button"
              onClick={() => onModeChange("demo")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                mode === "demo"
                  ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/30"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Demo
            </button>
            <button
              type="button"
              onClick={() => onModeChange("live")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                mode === "live"
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              Live
              {!apiBaseUrl && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenInputModal}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 transition cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Upload Incident
          </button>

          <button
            type="button"
            onClick={onOpenAuditDrawer}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-amber-500/50 hover:bg-slate-800 transition cursor-pointer"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
            Audit &amp; Hallucination Guard
            <span
              className={`ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                rejectedCount > 0
                  ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              {rejectedCount}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
