import { useEffect, useRef, useState, type FormEvent } from "react";
import { MAX_UPLOAD_BYTES } from "@incidentlens/contracts";
import { FileUp, ImagePlus, Sparkles, UploadCloud, X } from "lucide-react";
import { DEMO_PRESETS, type DemoBundle } from "../data/demos";

const QUICK_SAMPLE_LOGS = `2026-12-10T14:02:03.118Z INFO PaymentsDB [req-01] process 4121 still waiting for ShareLock on transaction 88213 after 1000.092 ms
2026-12-10T14:02:41.530Z INFO PaymentsDB [req-02] duration: 38214.771 ms  statement: UPDATE ledger_entries SET reconciled = true WHERE batch_date = '2026-12-09'
2026-12-10T14:03:05.902Z FATAL PaymentsDB [req-03] remaining connection slots are reserved for roles with the SUPERUSER attribute
2026-12-10T14:03:09.244Z ERROR CheckoutLambda [req-04] ConnectionAcquireTimeout: could not acquire a connection to payments-db after 5000ms (pool size=10, waiting=37)
2026-12-10T14:03:27.901Z ERROR CheckoutLambda [req-05] Task timed out after 29.00 seconds
2026-12-10T14:03:28.012Z ERROR API-GW [req-06] POST /checkout status=504 integrationLatencyMs=29001 responseLatencyMs=29012`;

export interface ModalPrefill {
  nonce: number;
  title: string;
  service: string;
  inlineLogs: string;
}

interface InputBarModalProps {
  apiBaseUrl: string;
  modalOpen: boolean;
  prefill: ModalPrefill | null;
  onCloseModal: () => void;
  onSubmitLive: (payload: {
    title: string;
    service: string;
    description: string;
    inlineLogs: string;
    logFile?: File;
    screenshotFile?: File;
  }) => void;
  /** Without a live API nothing is analysed: an example is shown, untouched by what was typed. */
  onShowExample: (bundle: DemoBundle) => void;
}

export function InputBarModal({
  apiBaseUrl,
  modalOpen,
  prefill,
  onCloseModal,
  onSubmitLive,
  onShowExample,
}: InputBarModalProps) {
  const [title, setTitle] = useState("");
  const [service, setService] = useState("");
  const [description, setDescription] = useState("");
  const [inlineLogs, setInlineLogs] = useState("");
  const [logFile, setLogFile] = useState<File | undefined>(undefined);
  const [screenshotFile, setScreenshotFile] = useState<File | undefined>(undefined);
  const [screenshotPreview, setScreenshotPreview] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);

  const titleInputRef = useRef<HTMLInputElement>(null);
  const logsTextareaRef = useRef<HTMLTextAreaElement>(null);
  const hasLiveApi = Boolean(apiBaseUrl);
  const maxMb = Math.round(MAX_UPLOAD_BYTES / 1024 / 1024);

  useEffect(() => {
    // No prefill means a fresh form.
    setTitle(prefill?.title ?? "");
    setService(prefill?.service ?? "");
    setInlineLogs(prefill?.inlineLogs ?? "");
    setDescription("");
    setLogFile(undefined);
    setScreenshotFile(undefined);
    setScreenshotPreview(undefined);
    setFormError(null);
  }, [prefill]);

  useEffect(() => {
    if (!modalOpen) return;
    if (prefill && prefill.inlineLogs) {
      logsTextareaRef.current?.focus();
    } else {
      titleInputRef.current?.focus();
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen, onCloseModal, prefill]);

  if (!modalOpen) return null;

  const hasLogs = Boolean(inlineLogs.trim()) || Boolean(logFile && logFile.size > 0);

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
      setFormError(`"${file.name}" supera el límite de ${maxMb} MB.`);
      return;
    }
    if (kind === "log") {
      setLogFile(file);
    } else {
      setScreenshotFile(file);
      setScreenshotPreview(URL.createObjectURL(file));
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!title.trim()) {
      setFormError("El título del incidente es obligatorio.");
      return;
    }
    if (!hasLogs) {
      setFormError("Pegá o subí al menos una línea de log.");
      return;
    }

    if (hasLiveApi) {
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

    const lower = `${title} ${service} ${inlineLogs}`.toLowerCase();
    const matched =
      lower.includes("auth") || lower.includes("429") || lower.includes("dynamo")
        ? DEMO_PRESETS[1]!
        : lower.includes("502") || lower.includes("truncat") || lower.includes("insufficient")
          ? DEMO_PRESETS[2]!
          : DEMO_PRESETS[0]!;
    onShowExample(matched);
    onCloseModal();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCloseModal();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="upload-modal-title"
        className="w-full max-w-2xl rounded-2xl border border-slate-800 bg-[#0b101b] shadow-2xl overflow-hidden"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-5 py-4">
          <div>
            <h2 id="upload-modal-title" className="text-base font-bold text-slate-100">
              {hasLiveApi
                ? "Analizar incidente en vivo (Pipeline AWS)"
                : "Ver un ejemplo ilustrativo (sin API configurada)"}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {hasLiveApi
                ? "Carga directa segura vía S3 Presigned URL → AWS Step Functions (us-east-2)"
                : "Tus datos no se analizan: se muestra un ejemplo escrito a mano (configurá VITE_API_BASE_URL para usar AWS Live)."}
            </p>
          </div>
          <button
            type="button"
            onClick={onCloseModal}
            aria-label="Cerrar modal de carga de incidente"
            className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="inc-title" className="block text-xs font-semibold text-slate-200 mb-1.5">
                Título del incidente *
              </label>
              <input
                ref={titleInputRef}
                id="inc-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={200}
                className="w-full rounded-lg border border-slate-700 bg-slate-900/90 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                placeholder="Ej. Checkout 504 latency spike"
              />
            </div>
            <div>
              <label htmlFor="inc-service" className="block text-xs font-semibold text-slate-200 mb-1.5">
                Servicio principal (opcional)
              </label>
              <input
                id="inc-service"
                type="text"
                value={service}
                onChange={(e) => setService(e.target.value)}
                maxLength={100}
                className="w-full rounded-lg border border-slate-700 bg-slate-900/90 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                placeholder="Ej. CheckoutLambda"
              />
            </div>
          </div>

          <div>
            <label htmlFor="inc-description" className="block text-xs font-semibold text-slate-200 mb-1.5">
              Contexto / descripción (opcional)
            </label>
            <input
              id="inc-description"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={4000}
              className="w-full rounded-lg border border-slate-700 bg-slate-900/90 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              placeholder="Qué reportó el ingeniero on-call o la alarma..."
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="inc-screenshot"
                className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-900/50 p-3.5 text-center hover:border-cyan-400/60 transition cursor-pointer"
              >
                <ImagePlus className="h-5 w-5 text-cyan-400 mb-1.5" />
                <span className="text-xs font-medium text-slate-200 break-all">
                  {screenshotFile ? screenshotFile.name : "Subir captura de alarma (opcional, PNG/JPEG/WEBP)"}
                </span>
                <span className="text-[11px] text-slate-400 mt-0.5">Máx. {maxMb} MB</span>
              </label>
              <input
                id="inc-screenshot"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(e) => handleFilePick(e.target.files?.[0], "screenshot")}
              />
            </div>

            <div>
              <label
                htmlFor="inc-logfile"
                className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-900/50 p-3.5 text-center hover:border-violet-400/60 transition cursor-pointer"
              >
                <FileUp className="h-5 w-5 text-violet-400 mb-1.5" />
                <span className="text-xs font-medium text-slate-200 break-all">
                  {logFile ? logFile.name : "Subir archivo de logs (.json/.log/.txt)"}
                </span>
                <span className="text-[11px] text-slate-400 mt-0.5">Máx. {maxMb} MB</span>
              </label>
              <input
                id="inc-logfile"
                type="file"
                accept=".json,.log,.txt,text/plain,application/json"
                className="sr-only"
                onChange={(e) => handleFilePick(e.target.files?.[0], "log")}
              />
            </div>
          </div>

          {screenshotPreview && (
            <div className="rounded-lg border border-slate-800 bg-slate-900 p-2">
              <img
                src={screenshotPreview}
                alt="Vista previa de captura adjunta"
                className="max-h-32 w-auto mx-auto rounded"
              />
            </div>
          )}

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="inc-inline-logs" className="text-xs font-semibold text-slate-200">
                Líneas de log * (pegalas acá o subí un archivo)
              </label>
              <button
                type="button"
                onClick={() => setInlineLogs(QUICK_SAMPLE_LOGS)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-300 hover:text-cyan-200 cursor-pointer"
              >
                <Sparkles className="h-3 w-3" />
                Rellenar logs de ejemplo
              </button>
            </div>
            <textarea
              ref={logsTextareaRef}
              id="inc-inline-logs"
              rows={4}
              value={inlineLogs}
              onChange={(e) => setInlineLogs(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-900/90 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              placeholder="2026-12-10T14:03:05.902Z FATAL PaymentsDB remaining connection slots are reserved..."
            />
          </div>

          {formError && (
            <div role="alert" className="rounded-lg border border-rose-500/45 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              {formError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-800">
            <p id="inc-log-rule" className="mr-auto max-w-xs text-[11px] leading-snug text-slate-400">
              El guardrail requiere al menos una línea de log verificable: la captura sola no alcanza.
            </p>
            <button
              type="button"
              onClick={onCloseModal}
              className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!hasLogs}
              aria-describedby="inc-log-rule"
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-300 transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-cyan-400"
            >
              <UploadCloud className="h-4 w-4" />
              {hasLiveApi ? "Ejecutar análisis en vivo" : "Ver ejemplo ilustrativo"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
