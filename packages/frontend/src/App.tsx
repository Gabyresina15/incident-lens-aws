import { useMemo, useRef, useState } from "react";
import type { IncidentResult } from "@incidentlens/contracts";
import { BarChart3, ChevronDown, ChevronUp, XCircle } from "lucide-react";
import { AbstentionBanner } from "./components/AbstentionBanner";
import { AuditDrawer } from "./components/AuditDrawer";
import { CausalGraphCanvas } from "./components/CausalGraphCanvas";
import { InputBarModal } from "./components/InputBarModal";
import { NodeInspector } from "./components/NodeInspector";
import { PipelineStepper } from "./components/PipelineStepper";
import { WarRoomHeader, type RuntimeMode } from "./components/WarRoomHeader";
import { SAMPLE_FIXTURE_BUNDLE, type DemoBundle } from "./data/demos";
import { getConfiguredApiBaseUrl, runLiveAnalysis, type LiveProgress } from "./lib/api";

const pickDefaultNodeId = (res: IncidentResult): string | null =>
  res.causalGraph.rootCauseNodeId ?? res.causalGraph.nodes[0]?.id ?? null;

export function App() {
  const apiBaseUrl = useMemo(() => getConfiguredApiBaseUrl(), []);
  const [mode, setMode] = useState<RuntimeMode>(() => (apiBaseUrl ? "live" : "demo"));
  const [activePresetId, setActivePresetId] = useState<string>(SAMPLE_FIXTURE_BUNDLE.id);
  const [result, setResult] = useState<IncidentResult>(SAMPLE_FIXTURE_BUNDLE.result);
  const [alarmChartUrl, setAlarmChartUrl] = useState<string | undefined>(
    SAMPLE_FIXTURE_BUNDLE.alarmChartUrl,
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(() =>
    pickDefaultNodeId(SAMPLE_FIXTURE_BUNDLE.result),
  );
  const [demoLogCount, setDemoLogCount] = useState<number>(SAMPLE_FIXTURE_BUNDLE.logs.length);

  const [inputModalOpen, setInputModalOpen] = useState(false);
  const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
  const [showAlarmChart, setShowAlarmChart] = useState(false);

  const [isLiveRunning, setIsLiveRunning] = useState(false);
  const [liveProgress, setLiveProgress] = useState<LiveProgress | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const selectedNode = useMemo(
    () => result.causalGraph.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [result.causalGraph.nodes, selectedNodeId],
  );

  const cancelLiveRun = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsLiveRunning(false);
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
    setSelectedNodeId(pickDefaultNodeId(bundle.result));
  };

  const handleModeChange = (nextMode: RuntimeMode) => {
    setMode(nextMode);
    if (nextMode === "demo") {
      setLiveError(null);
    }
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
    setIsLiveRunning(true);
    setLiveError(null);
    setLiveProgress({
      phase: "SUBMITTING_INCIDENT",
      elapsedMs: 0,
      message: "Preparing incident upload...",
    });

    if (payload.screenshotFile) {
      setAlarmChartUrl(URL.createObjectURL(payload.screenshotFile));
    }

    try {
      const nextResult = await runLiveAnalysis({
        baseUrl: apiBaseUrl,
        title: payload.title,
        service: payload.service,
        description: payload.description,
        inlineLogs: payload.inlineLogs,
        logFile: payload.logFile,
        screenshotFile: payload.screenshotFile,
        onProgress: setLiveProgress,
        signal: controller.signal,
      });
      setActivePresetId("live");
      setResult(nextResult);
      setDemoLogCount(nextResult.parsedLogs.length);
      setSelectedNodeId(pickDefaultNodeId(nextResult));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setLiveError("Live analysis cancelled.");
      } else {
        setLiveError(err instanceof Error ? err.message : "Live API request failed.");
      }
    } finally {
      setIsLiveRunning(false);
      abortRef.current = null;
    }
  };

  const handleSimulateDemoUpload = (payload: {
    title: string;
    screenshotPreviewUrl?: string;
    matchingPreset: DemoBundle;
  }) => {
    setLiveError(null);
    setActivePresetId(payload.matchingPreset.id);
    setResult({
      ...payload.matchingPreset.result,
      title: payload.title,
    });
    setAlarmChartUrl(payload.screenshotPreviewUrl ?? payload.matchingPreset.alarmChartUrl);
    setDemoLogCount(payload.matchingPreset.logs.length);
    setSelectedNodeId(pickDefaultNodeId(payload.matchingPreset.result));
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <WarRoomHeader
        result={result}
        mode={mode}
        apiBaseUrl={apiBaseUrl}
        onModeChange={handleModeChange}
        onOpenInputModal={() => setInputModalOpen(true)}
        onOpenAuditDrawer={() => setAuditDrawerOpen(true)}
      />

      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-4 space-y-4">
        <InputBarModal
          activePresetId={activePresetId}
          mode={mode}
          apiBaseUrl={apiBaseUrl}
          modalOpen={inputModalOpen}
          isLiveRunning={isLiveRunning}
          liveError={liveError}
          onSelectPreset={handleSelectPreset}
          onCloseModal={() => setInputModalOpen(false)}
          onOpenModal={() => setInputModalOpen(true)}
          onSubmitLive={handleSubmitLive}
          onSimulateDemoUpload={handleSimulateDemoUpload}
        />

        {isLiveRunning && (
          <div className="flex items-center justify-between rounded-xl border border-cyan-500/40 bg-cyan-950/25 px-4 py-2 text-xs text-cyan-200">
            <span>{liveProgress?.message ?? "Running live pipeline..."}</span>
            <button
              type="button"
              onClick={cancelLiveRun}
              className="inline-flex items-center gap-1 rounded border border-cyan-500/40 px-2 py-1 text-[11px] font-semibold hover:bg-cyan-500/20 cursor-pointer"
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancel
            </button>
          </div>
        )}

        <PipelineStepper
          result={result}
          isLiveRunning={isLiveRunning}
          liveProgress={liveProgress}
          liveError={liveError}
        />

        <AbstentionBanner
          result={result}
          onOpenAuditDrawer={() => setAuditDrawerOpen(true)}
        />

        {/* Incident Summary + Optional Alarm Chart Strip */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3 space-y-2.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-4xl">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Grounded Diagnosis Summary
                {demoLogCount > 0 && (
                  <span className="ml-2 font-mono text-slate-500">
                    ({demoLogCount} bundle lines)
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs sm:text-sm text-slate-200 leading-relaxed">
                {result.status === "INSUFFICIENT_EVIDENCE"
                  ? "No diagnosis was emitted. See the abstention notice above for the reason."
                  : result.summary}
              </p>
            </div>

            {alarmChartUrl && (
              <button
                type="button"
                onClick={() => setShowAlarmChart((prev) => !prev)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 transition cursor-pointer"
              >
                <BarChart3 className="h-3.5 w-3.5 text-cyan-400" />
                {showAlarmChart ? "Hide Alarm Chart" : "View Alarm Chart"}
                {showAlarmChart ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>

          {showAlarmChart && alarmChartUrl && (
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-2 max-w-3xl">
              <img
                src={alarmChartUrl}
                alt="CloudWatch alarm chart for active incident"
                className="w-full h-auto rounded"
              />
            </div>
          )}
        </section>

        {/* Main Synchronized Split-Pane: Causal Graph + Node Inspector */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div className="lg:col-span-7">
            <CausalGraphCanvas
              incidentId={result.incidentId}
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
            />
          </div>
        </section>
      </main>

      <AuditDrawer
        open={auditDrawerOpen}
        onClose={() => setAuditDrawerOpen(false)}
        result={result}
        alarmChartUrl={alarmChartUrl}
      />
    </div>
  );
}
