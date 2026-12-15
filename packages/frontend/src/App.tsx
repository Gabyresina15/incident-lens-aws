import { useEffect, useMemo, useRef, useState } from "react";
import type { IncidentResult } from "@incidentlens/contracts";
import {
  AlertCircle,
  AlertTriangle,
  Cpu,
  Eye,
  Maximize2,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { AbstentionBanner } from "./components/AbstentionBanner";
import { AuditDrawer } from "./components/AuditDrawer";
import { CausalGraphCanvas } from "./components/CausalGraphCanvas";
import { VisionFindingsPanel } from "./components/VisionFindingsPanel";
import { InputBarModal, type ModalPrefill } from "./components/InputBarModal";
import { NodeInspector } from "./components/NodeInspector";
import { PipelineStepper } from "./components/PipelineStepper";
import { StartScreen } from "./components/StartScreen";
import { WarRoomHeader, type RuntimeMode } from "./components/WarRoomHeader";
import { DEMO_PRESETS, type DemoBundle } from "./data/demos";
import { SAMPLE_CASE } from "./data/sampleCase";
import { getConfiguredApiBaseUrl, runLiveAnalysis, type LiveProgress } from "./lib/api";
import { describeError } from "./lib/apiErrors";
import { visionNotice } from "./lib/visionNotice";

const pickDefaultNodeId = (res: IncidentResult): string | null =>
  res.causalGraph.rootCauseNodeId ?? res.causalGraph.nodes[0]?.id ?? null;

const deriveLogsText = (res: IncidentResult): string =>
  res.parsedLogs.map((l) => l.raw).join("\n");

const derivePrimaryService = (res: IncidentResult): string => {
  const root = res.causalGraph.nodes.find((n) => n.id === res.causalGraph.rootCauseNodeId);
  if (root?.service) return root.service;
  if (res.causalGraph.nodes[0]?.service) return res.causalGraph.nodes[0].service;
  const fromLog = res.parsedLogs.find((l) => l.service)?.service;
  return fromLog ?? "";
};

export function App() {
  const apiBaseUrl = useMemo(() => getConfiguredApiBaseUrl(), []);
  const [mode, setMode] = useState<RuntimeMode>("idle");
  const [activePresetId, setActivePresetId] = useState<string>("");
  // Nothing is shown until a run or an example is chosen, and an older diagnosis is never shown for a new run.
  const [result, setResult] = useState<IncidentResult | null>(null);
  const [sentScreenshot, setSentScreenshot] = useState(false);
  const [alarmChartUrl, setAlarmChartUrl] = useState<string | undefined>(undefined);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [demoLogCount, setDemoLogCount] = useState<number>(0);
  const [currentLogsText, setCurrentLogsText] = useState<string>("");
  const [currentService, setCurrentService] = useState<string>("");

  const [inputModalOpen, setInputModalOpen] = useState(false);
  const [modalPrefill, setModalPrefill] = useState<ModalPrefill | null>(null);
  const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
  const [visionLightboxOpen, setVisionLightboxOpen] = useState(false);

  const [isLiveRunning, setIsLiveRunning] = useState(false);
  const [liveProgress, setLiveProgress] = useState<LiveProgress | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!visionLightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setVisionLightboxOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visionLightboxOpen]);

  const selectedNode = useMemo(
    () => result?.causalGraph.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [result, selectedNodeId],
  );

  // Demo timings are made up, so they are not shown next to the screenshot.
  const visionDurationMs =
    mode === "live" ? result?.timings.find((t) => t.stage === "VISION")?.durationMs : undefined;

  const cancelLiveRun = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsLiveRunning(false);
  };

  const handleCancelByUser = () => {
    cancelLiveRun();
    setLiveError("Análisis en vivo cancelado.");
  };

  const handleSelectPreset = (bundle: DemoBundle) => {
    cancelLiveRun();
    setLiveError(null);
    setLiveProgress(null);
    setMode("demo");
    setActivePresetId(bundle.id);
    setResult(bundle.result);
    setAlarmChartUrl(bundle.alarmChartUrl);
    setDemoLogCount(bundle.logs.length);
    setCurrentLogsText(deriveLogsText(bundle.result));
    setCurrentService(derivePrimaryService(bundle.result));
    setSelectedNodeId(pickDefaultNodeId(bundle.result));
  };

  /** A fresh form, unless it holds what the user typed themselves. */
  const handleOpenEmptyForm = () => {
    setModalPrefill(null);
    setInputModalOpen(true);
  };

  const handleTrySample = () => {
    setModalPrefill({ nonce: Date.now(), ...SAMPLE_CASE });
    setInputModalOpen(true);
  };

  const handleAddEvidenceAndReanalyze = () => {
    if (!result) return;
    setAuditDrawerOpen(false);
    setModalPrefill({
      nonce: Date.now(),
      title: result.title,
      service: currentService || derivePrimaryService(result),
      inlineLogs: currentLogsText || deriveLogsText(result),
    });
    setInputModalOpen(true);
  };

  const handleSubmitLive = async (payload: {
    title: string;
    service: string;
    description: string;
    inlineLogs: string;
    logFile?: File;
    screenshotFile?: File;
  }) => {
    cancelLiveRun();
    const controller = new AbortController();
    abortRef.current = controller;
    // Only the newest run may write state; a replaced or cancelled one is ignored.
    const isCurrent = () => abortRef.current === controller;
    setMode("live");
    setActivePresetId("live");
    setIsLiveRunning(true);
    setLiveError(null);
    // Nothing from the previous case survives into this one, whether it succeeds or fails.
    setResult(null);
    setAlarmChartUrl(undefined);
    setSelectedNodeId(null);
    setDemoLogCount(0);
    setAuditDrawerOpen(false);
    setVisionLightboxOpen(false);
    setSentScreenshot(Boolean(payload.screenshotFile));
    setCurrentService(payload.service.trim());
    setCurrentLogsText(payload.inlineLogs.trim());
    setLiveProgress({
      phase: "SUBMITTING_INCIDENT",
      elapsedMs: 0,
      message: "Ejecutando pipeline Step Functions en AWS…",
    });

    try {
      const nextResult = await runLiveAnalysis({
        baseUrl: apiBaseUrl,
        title: payload.title,
        service: payload.service,
        description: payload.description,
        inlineLogs: payload.inlineLogs,
        logFile: payload.logFile,
        screenshotFile: payload.screenshotFile,
        onProgress: (progress) => {
          if (isCurrent()) setLiveProgress(progress);
        },
        signal: controller.signal,
      });
      if (!isCurrent()) return;
      setResult(nextResult);
      setAlarmChartUrl(
        payload.screenshotFile ? URL.createObjectURL(payload.screenshotFile) : undefined,
      );
      setDemoLogCount(nextResult.parsedLogs.length);
      if (!payload.inlineLogs.trim() && nextResult.parsedLogs.length > 0) {
        setCurrentLogsText(deriveLogsText(nextResult));
      }
      if (!payload.service.trim()) {
        setCurrentService(derivePrimaryService(nextResult));
      }
      setSelectedNodeId(pickDefaultNodeId(nextResult));
    } catch (err) {
      if (!isCurrent()) return;
      setLiveError(describeError(err));
    } finally {
      if (isCurrent()) {
        abortRef.current = null;
        setIsLiveRunning(false);
      }
    }
  };

  const isAbstained = result?.status === "INSUFFICIENT_EVIDENCE";
  const isDemo = mode === "demo";
  const showVisionBlock = Boolean(alarmChartUrl || result?.visionFindings);

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col">
      <WarRoomHeader
        mode={mode}
        activePresetId={activePresetId}
        isLiveRunning={isLiveRunning}
        apiBaseUrl={apiBaseUrl}
        onSelectPreset={handleSelectPreset}
        onOpenInputModal={handleOpenEmptyForm}
      />

      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 sm:px-6 space-y-4">
        {liveError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/45 bg-rose-950/30 px-4 py-3 text-xs text-rose-100"
          >
            <div className="flex items-center gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{liveError}</span>
            </div>
            <button
              type="button"
              onClick={() => setLiveError(null)}
              aria-label="Descartar aviso de error"
              className="rounded-md p-1 text-rose-200 hover:bg-rose-900/50 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {isDemo && (
          <p
            role="note"
            className="rounded-xl border border-violet-500/45 bg-violet-950/30 px-4 py-2.5 text-xs text-violet-100"
          >
            <strong className="font-bold">Ejemplo ilustrativo.</strong> Escrito a mano: no es una
            ejecución en vivo. Los tiempos y el runbook son de muestra.
          </p>
        )}

        <PipelineStepper
          result={result}
          mode={mode}
          sentScreenshot={sentScreenshot}
          isLiveRunning={isLiveRunning}
          liveProgress={liveProgress}
          onCancelLiveRun={handleCancelByUser}
        />

        {isLiveRunning ? (
          /* Clean Live Skeleton (progress message shown once inside PipelineStepper above) */
          <section aria-label="Análisis en progreso" className="space-y-4">
            <div className="rounded-2xl border border-slate-800 bg-[#0f1623] p-5 space-y-3 animate-pulse">
              <div className="h-4 w-48 rounded bg-slate-800" />
              <div className="h-3.5 w-full max-w-2xl rounded bg-slate-800/80" />
              <div className="h-3.5 w-2/3 rounded bg-slate-800/70" />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 h-[480px] lg:h-[620px] rounded-2xl border border-slate-800 bg-[#0f1623] p-5 animate-pulse flex flex-col justify-between">
                <div className="h-5 w-44 rounded bg-slate-800" />
                <div className="grid grid-cols-3 gap-6 my-auto">
                  <div className="h-28 rounded-xl bg-slate-800/70" />
                  <div className="h-28 rounded-xl bg-slate-800/70" />
                  <div className="h-28 rounded-xl bg-slate-800/70" />
                </div>
                <div className="h-4 w-32 rounded bg-slate-800/60" />
              </div>
              <div className="lg:col-span-5 h-[620px] rounded-2xl border border-slate-800 bg-[#0f1623] p-5 animate-pulse space-y-4">
                <div className="h-6 w-52 rounded bg-slate-800" />
                <div className="h-24 rounded-xl bg-slate-800/70" />
                <div className="h-24 rounded-xl bg-slate-800/70" />
                <div className="h-24 rounded-xl bg-slate-800/70" />
              </div>
            </div>
          </section>
        ) : mode === "idle" ? (
          <StartScreen
            hasLiveApi={Boolean(apiBaseUrl)}
            onTrySample={handleTrySample}
            onSelectPreset={handleSelectPreset}
          />
        ) : !result ? (
          <section
            aria-label="Sin diagnóstico"
            className="rounded-2xl border border-slate-800 bg-[#0f1623] p-8 text-center space-y-3"
          >
            <h1 className="text-base font-bold text-slate-100">No hay diagnóstico para mostrar</h1>
            <p className="text-xs sm:text-sm text-slate-300">
              El análisis en vivo no terminó. Se quitó el resultado anterior para no confundirlo con
              este incidente.
            </p>
            <div className="flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setInputModalOpen(true)}
                className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-300 cursor-pointer"
              >
                Revisar y reintentar
              </button>
              <button
                type="button"
                onClick={() => handleSelectPreset(DEMO_PRESETS[0]!)}
                className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                Ver un ejemplo ilustrativo
              </button>
            </div>
          </section>
        ) : (
          <>
            <AbstentionBanner
              result={result}
              onAddEvidenceAndReanalyze={handleAddEvidenceAndReanalyze}
            />

            {/* Contextual Incident Header + Summary + Multimodal Vision Block */}
            <section className="rounded-2xl border border-slate-800/90 bg-[#0f1623]/90 p-4 sm:p-5">
              <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {isDemo && (
                      <span className="rounded-full border border-violet-500/45 bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-violet-200">
                        Ejemplo ilustrativo
                      </span>
                    )}
                    {isAbstained ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/45 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        INSUFFICIENT EVIDENCE
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/45 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        DIAGNOSED · confianza declarada por el modelo: {Math.round(result.confidence * 100)}%
                      </span>
                    )}

                    <code className="rounded-md border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-200">
                      {result.incidentId}
                    </code>

                    {!isDemo && (
                      <>
                        <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900/90 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                          <Cpu className="h-3.5 w-3.5 text-cyan-300" />
                          {result.modelId}
                        </span>

                        <span className="font-mono text-[11px] text-slate-300">
                          {(result.usage.inputTokens + result.usage.outputTokens).toLocaleString()} tokens
                        </span>
                      </>
                    )}

                    {demoLogCount > 0 && (
                      <span className="font-mono text-[11px] text-slate-400">
                        · {demoLogCount} líneas en bundle
                      </span>
                    )}
                  </div>

                  <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-100">
                    {result.title}
                  </h1>

                  <p className="text-xs sm:text-sm text-slate-200 leading-relaxed max-w-4xl">
                    {isAbstained
                      ? "No se emitió diagnóstico causal. Agrega evidencia para re-analizar o inspecciona las reglas aplicadas en Audit & Hallucination Guard."
                      : result.summary}
                  </p>
                </div>

                {/* Contextual Secondary Controls: Vision Preview + Audit Guard */}
                <div className="flex flex-wrap xl:flex-col items-start xl:items-end gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setAuditDrawerOpen(true)}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:border-amber-500/50 hover:bg-slate-800 transition cursor-pointer"
                  >
                    <ShieldAlert className="h-4 w-4 text-amber-300" />
                    Audit &amp; Hallucination Guard
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        result.rejectedClaims.length > 0
                          ? "border border-amber-500/45 bg-amber-500/20 text-amber-200"
                          : "bg-slate-800 text-slate-300"
                      }`}
                    >
                      {result.rejectedClaims.length}
                    </span>
                  </button>

                  {showVisionBlock && (
                    <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-[#090d16] p-2.5 max-w-sm">
                      {alarmChartUrl && (
                        <button
                          type="button"
                          onClick={() => setVisionLightboxOpen(true)}
                          aria-label="Ampliar la captura de alarma"
                          className="group relative h-14 w-24 shrink-0 overflow-hidden rounded-lg border border-slate-700 bg-slate-950 cursor-pointer"
                        >
                          <img
                            src={alarmChartUrl}
                            alt="Miniatura de captura de alarma"
                            className="h-full w-full object-cover group-hover:scale-105 transition"
                          />
                          <span className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 group-hover:opacity-100 transition">
                            <Maximize2 className="h-4 w-4 text-white" />
                          </span>
                        </button>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-cyan-300">
                          <Eye className="h-3.5 w-3.5 shrink-0" />
                          <span>{isDemo ? "Gráfico ilustrativo" : "Captura"}</span>
                          {visionDurationMs !== undefined && (
                            <span className="font-mono text-slate-300">
                              · {visionDurationMs.toLocaleString()} ms
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-300 line-clamp-3">
                          {visionNotice(isDemo ? "demo" : "live", result.visionFindings?.summary)}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </section>

            {result.visionFindings && <VisionFindingsPanel findings={result.visionFindings} />}

            {/* Main Synchronized Split-Pane: Causal Graph + Node Inspector */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              <div className="lg:col-span-7">
                <CausalGraphCanvas
                  incidentId={result.incidentId}
                  status={result.status}
                  causalGraph={result.causalGraph}
                  selectedNodeId={selectedNodeId}
                  onSelectNode={setSelectedNodeId}
                />
              </div>
              <div className="lg:col-span-5">
                <NodeInspector
                  result={result}
                  selectedNode={selectedNode}
                  onSelectNode={setSelectedNodeId}
                  onOpenAuditDrawer={() => setAuditDrawerOpen(true)}
                />
              </div>
            </section>
          </>
        )}
      </main>

      <InputBarModal
        apiBaseUrl={apiBaseUrl}
        modalOpen={inputModalOpen}
        prefill={modalPrefill}
        onCloseModal={() => setInputModalOpen(false)}
        onSubmitLive={handleSubmitLive}
        onShowExample={handleSelectPreset}
      />

      {result && (
        <AuditDrawer
          open={auditDrawerOpen}
          onClose={() => setAuditDrawerOpen(false)}
          result={result}
          illustrative={isDemo}
          alarmChartUrl={alarmChartUrl}
          onAddEvidenceAndReanalyze={handleAddEvidenceAndReanalyze}
        />
      )}

      {/* Lightbox modal for Vision Analysis thumbnail */}
      {visionLightboxOpen && alarmChartUrl && result && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setVisionLightboxOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Vista ampliada de la captura de alarma"
            className="w-full max-w-4xl rounded-2xl border border-slate-800 bg-[#0b101b] p-4 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                <Eye className="h-4 w-4 text-cyan-300" />
                <span>{isDemo ? "Ejemplo ilustrativo · Gráfico" : "Captura de alarma"}</span>
                {visionDurationMs !== undefined && (
                  <span className="font-mono text-slate-300">
                    (etapa Vision {visionDurationMs.toLocaleString()} ms)
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setVisionLightboxOpen(false)}
                aria-label="Cerrar vista ampliada"
                className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={alarmChartUrl}
              alt="Vista ampliada de gráfico de alarma"
              className="w-full h-auto rounded-xl border border-slate-800"
            />
            <p className="text-xs text-slate-200 leading-relaxed">
              {visionNotice(isDemo ? "demo" : "live", result.visionFindings?.summary)}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
