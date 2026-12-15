import { Activity, Play, Radio, Sparkles, UploadCloud } from "lucide-react";
import { DEMO_PRESETS, type DemoBundle } from "../data/demos";

export type RuntimeMode = "idle" | "demo" | "live";

interface WarRoomHeaderProps {
  mode: RuntimeMode;
  activePresetId: string;
  isLiveRunning: boolean;
  apiBaseUrl: string;
  onSelectPreset: (bundle: DemoBundle) => void;
  onOpenInputModal: () => void;
}

export function WarRoomHeader({
  mode,
  activePresetId,
  isLiveRunning,
  apiBaseUrl,
  onSelectPreset,
  onOpenInputModal,
}: WarRoomHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#090d16]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 sm:px-6">
        {/* Identity + 1-line orientation subtitle */}
        <div className="flex flex-1 items-center gap-3 min-w-[240px]">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-cyan-500/35 bg-cyan-500/12 text-cyan-300 shadow-inner">
            <Activity className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold tracking-tight text-slate-100">
                IncidentLens v2
              </span>
              <span className="rounded-md border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 text-[11px] font-medium text-slate-300">
                War-Room
              </span>
            </div>
            <p className="truncate text-xs text-slate-400">
              Diagnóstico causal con citas verificadas y guardrail
            </p>
          </div>
        </div>

        {/* Demo Presets + Live Status Badge + Single Primary CTA */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* 3 Demo Presets Selector */}
          <nav
            aria-label="Demos: ejemplos ilustrativos"
            className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-800 bg-[#0f1623] p-1"
          >
            <span className="hidden sm:inline-flex items-center gap-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
              Ejemplo ilustrativo
            </span>
            {DEMO_PRESETS.map((preset) => {
              const active = mode === "demo" && activePresetId === preset.id;
              const isAbstention = preset.result.status === "INSUFFICIENT_EVIDENCE";
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectPreset(preset)}
                  title={`Ejemplo ilustrativo (no es una ejecución en vivo): ${preset.description}`}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                    active
                      ? isAbstention
                        ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/50"
                        : "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/50"
                      : "text-slate-300 hover:bg-slate-800/80 hover:text-slate-100"
                  }`}
                >
                  <Play className="h-3 w-3 shrink-0" />
                  <span>{preset.shortLabel}</span>
                </button>
              );
            })}
          </nav>

          {/* Honest Runtime Status Indicator (never a dead toggle) */}
          <span
            title={
              mode === "live"
                ? `Análisis contra la API Live (${apiBaseUrl})`
                : mode === "demo"
                  ? "Ejemplo ilustrativo escrito a mano, sin llamadas de red"
                  : "Todavía no se ejecutó ningún análisis"
            }
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
              isLiveRunning
                ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-200"
                : mode === "live"
                  ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-200"
                  : "border-slate-700 bg-slate-900 text-slate-300"
            }`}
          >
            <Radio
              className={`h-3.5 w-3.5 ${
                isLiveRunning
                  ? "animate-pulse text-cyan-300"
                  : mode === "live"
                    ? "text-emerald-400"
                    : "text-slate-400"
              }`}
            />
            {isLiveRunning ? "Live · Analizando" : mode === "live" ? "Modo Live" : mode === "demo" ? "Modo Demo" : "Sin análisis"}
          </span>

          {/* Single Primary CTA */}
          <button
            type="button"
            onClick={onOpenInputModal}
            disabled={isLiveRunning}
            className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-3.5 py-2 text-xs font-bold text-slate-950 shadow-sm shadow-cyan-500/20 hover:bg-cyan-300 disabled:opacity-50 transition cursor-pointer"
          >
            <UploadCloud className="h-4 w-4" />
            Analizar incidente en vivo
          </button>
        </div>
      </div>
    </header>
  );
}
