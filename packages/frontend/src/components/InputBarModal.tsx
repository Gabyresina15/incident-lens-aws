import { useState, type FormEvent } from "react";
import { MAX_UPLOAD_BYTES } from "@incidentlens/contracts";
import { AlertCircle, FileUp, ImagePlus, Play, Sparkles, UploadCloud, X } from "lucide-react";
import { DEMO_PRESETS, SAMPLE_FIXTURE_BUNDLE, type DemoBundle } from "../data/demos";
import type { RuntimeMode } from "./WarRoomHeader";

interface InputBarModalProps {
  activePresetId: string;
  mode: RuntimeMode;
  apiBaseUrl: string;
  modalOpen: boolean;
  isLiveRunning: boolean;
  liveError: string | null;
  onSelectPreset: (bundle: DemoBundle) => void;
  onCloseModal: () => void;
  onOpenModal: () => void;
  onSubmitLive: (payload: {
    title: string;
    service: string;
    description: string;
    inlineLogs: string;
    logFile?: File;
    screenshotFile?: File;
  }) => void;
  onSimulateDemoUpload: (payload: {
    title: string;
    screenshotPreviewUrl?: string;
    matchingPreset: DemoBundle;
  }) => void;
}

export function InputBarModal({
  activePresetId,
  mode,
  apiBaseUrl,
  modalOpen,
  isLiveRunning,
  liveError,
  onSelectPreset,
  onCloseModal,
  onOpenModal,
  onSubmitLive,
  onSimulateDemoUpload,
}: InputBarModalProps) {
  const [title, setTitle] = useState("Checkout 504 latency spike");
  const [service, setService] = useState("CheckoutLambda");
  const [description, setDescription] = useState("");
  const [inlineLogs, setInlineLogs] = useState("");
  const [logFile, setLogFile] = useState<File | undefined>(undefined);
  const [screenshotFile, setScreenshotFile] = useState<File | undefined>(undefined);
  const [screenshotPreview, setScreenshotPreview] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);

  const maxMb = Math.round(MAX_UPLOAD_BYTES / 1024 / 1024);

  const handleFilePick = (file: File | undefined, kind: "log" | "screenshot") => {
    setFormError(null);
    if (!file) {
      if (kind === "log") setLogFile(undefined);
      else {
        setScreenshotFile(undefined);
        setScreenshotPreview(undefined);
      }
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setFormError(`"${file.name}" exceeds the ${maxMb} MB limit.`);
      return;
    }
    if (kind === "log") {
      setLogFile(file);
    } else {
      setScreenshotFile(file);
      const url = URL.createObjectURL(file);
      setScreenshotPreview(url);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!title.trim()) {
      setFormError("Incident title is required.");
      return;
    }
    if (!logFile && !screenshotFile && !inlineLogs.trim()) {
      setFormError("Provide at least one of: screenshot, log file, or inline log lines.");
      return;
    }

    if (mode === "live") {
      if (!apiBaseUrl) {
        setFormError("VITE_API_BASE_URL is not configured. Switch to Demo mode or set VITE_API_BASE_URL.");
        return;
      }
      onSubmitLive({
        title,
        service,
        description,
        inlineLogs,
        logFile,
        screenshotFile,
      });
      onCloseModal();
      return;
    }

    // Demo mode local preview: zero network errors
    const lower = `${title} ${service} ${inlineLogs}`.toLowerCase();
    const matched =
      lower.includes("auth") || lower.includes("429") || lower.includes("dynamo")
        ? DEMO_PRESETS[1]!
        : lower.includes("502") || lower.includes("truncat") || lower.includes("insufficient")
          ? DEMO_PRESETS[2]!
          : DEMO_PRESETS[0]!;
    onSimulateDemoUpload({
      title: title.trim(),
      screenshotPreviewUrl: screenshotPreview,
      matchingPreset: matched,
    });
    onCloseModal();
  };

  return (
    <>
      {/* Persistent One-Click Demo Presets & Upload Trigger Bar */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">
            <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
            Demo Presets:
          </span>

          {DEMO_PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            const isAbstention = preset.result.status === "INSUFFICIENT_EVIDENCE";
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onSelectPreset(preset)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  active
                    ? isAbstention
                      ? "border-amber-500/60 bg-amber-500/20 text-amber-200"
                      : "border-cyan-500/60 bg-cyan-500/20 text-cyan-200"
                    : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-600"
                }`}
                title={preset.description}
              >
                <Play className="h-3 w-3 shrink-0" />
                <span>{preset.shortLabel}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => onSelectPreset(SAMPLE_FIXTURE_BUNDLE)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
              activePresetId === SAMPLE_FIXTURE_BUNDLE.id
                ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-200"
                : "border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-600 hover:text-slate-200"
            }`}
            title={SAMPLE_FIXTURE_BUNDLE.description}
          >
            <span>{SAMPLE_FIXTURE_BUNDLE.shortLabel}</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenModal}
            disabled={isLiveRunning}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-cyan-500/50 disabled:opacity-50 transition cursor-pointer"
          >
            <UploadCloud className="h-3.5 w-3.5 text-cyan-400" />
            Logs &amp; Screenshot Modal
          </button>
        </div>
      </section>

      {liveError && (
        <div className="rounded-xl border border-rose-500/45 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{liveError}</span>
        </div>
      )}

      {/* Upload / Submit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Submit Incident Bundle"
            className="w-full max-w-xl rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-bold text-slate-100">
                  Submit Incident Bundle ({mode === "live" ? "Live API" : "Demo Mode"})
                </h2>
                <p className="text-[11px] text-slate-400">
                  {mode === "live"
                    ? `Presigned S3 upload + Step Functions run via ${apiBaseUrl || "unconfigured API"}`
                    : "Runs locally with zero network errors; switch to Live when VITE_API_BASE_URL is set."}
                </p>
              </div>
              <button
                type="button"
                onClick={onCloseModal}
                className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Incident Title *
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={200}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                    placeholder="e.g. Checkout 504 latency spike"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Primary Service (optional)
                  </label>
                  <input
                    type="text"
                    value={service}
                    onChange={(e) => setService(e.target.value)}
                    maxLength={100}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                    placeholder="e.g. CheckoutLambda"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Description (optional)
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={4000}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                  placeholder="Context observed by the on-call engineer..."
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-900/50 p-3 text-center hover:border-cyan-500/60 transition cursor-pointer">
                  <ImagePlus className="h-5 w-5 text-cyan-400 mb-1" />
                  <span className="text-xs font-medium text-slate-200">
                    {screenshotFile ? screenshotFile.name : "Upload Alarm Screenshot"}
                  </span>
                  <span className="text-[10px] text-slate-400 mt-0.5">
                    PNG / JPEG / WEBP · max {maxMb} MB
                  </span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => handleFilePick(e.target.files?.[0], "screenshot")}
                  />
                </label>

                <label className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-900/50 p-3 text-center hover:border-cyan-500/60 transition cursor-pointer">
                  <FileUp className="h-5 w-5 text-violet-400 mb-1" />
                  <span className="text-xs font-medium text-slate-200">
                    {logFile ? logFile.name : "Upload Log Bundle"}
                  </span>
                  <span className="text-[10px] text-slate-400 mt-0.5">
                    .json / .log / .txt · max {maxMb} MB
                  </span>
                  <input
                    type="file"
                    accept=".json,.log,.txt,text/plain,application/json"
                    className="hidden"
                    onChange={(e) => handleFilePick(e.target.files?.[0], "log")}
                  />
                </label>
              </div>

              {screenshotPreview && (
                <div className="rounded-lg border border-slate-800 bg-slate-900 p-2">
                  <img
                    src={screenshotPreview}
                    alt="Uploaded screenshot preview"
                    className="max-h-32 w-auto mx-auto rounded"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Or Paste Inline Logs (optional)
                </label>
                <textarea
                  rows={4}
                  value={inlineLogs}
                  onChange={(e) => setInlineLogs(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-[11px] text-slate-100 focus:border-cyan-500 focus:outline-none"
                  placeholder="2026-12-10T14:03:05.902Z FATAL PaymentsDB remaining connection slots are reserved..."
                />
              </div>

              {formError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={onCloseModal}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition cursor-pointer"
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  {mode === "live" ? "Run Live Analysis" : "Analyze in Demo Mode"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
