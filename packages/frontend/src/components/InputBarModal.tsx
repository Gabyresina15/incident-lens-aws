import { useEffect, useRef, useState, type FormEvent } from "react";
import { MAX_UPLOAD_BYTES } from "@incidentlens/contracts";
import { FileUp, ImagePlus, UploadCloud, X } from "lucide-react";

export interface ModalPrefill {
  nonce: number;
  title: string;
  service: string;
  inlineLogs: string;
  /** Where the prefilled lines come from, shown while they are unedited. */
  source?: string;
  screenshotUrl?: string;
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
}

export function InputBarModal({
  apiBaseUrl,
  modalOpen,
  prefill,
  onCloseModal,
  onSubmitLive,
}: InputBarModalProps) {
  const [title, setTitle] = useState("");
  const [service, setService] = useState("");
  const [description, setDescription] = useState("");
  const [inlineLogs, setInlineLogs] = useState("");
  const [logFile, setLogFile] = useState<File | undefined>(undefined);
  const [screenshotFile, setScreenshotFile] = useState<File | undefined>(undefined);
  const [screenshotPreview, setScreenshotPreview] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);

  const [loadingScreenshot, setLoadingScreenshot] = useState(false);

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
    setLoadingScreenshot(false);

    const url = prefill?.screenshotUrl;
    if (!url) return;
    let stale = false;
    setLoadingScreenshot(true);
    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.blob();
      })
      .then((blob) => {
        if (stale) return;
        setScreenshotFile(new File([blob], "cloudwatch-emf.png", { type: "image/png" }));
        setScreenshotPreview(URL.createObjectURL(blob));
      })
      .catch(() => {
        if (!stale) setFormError("No se pudo cargar la captura del ejemplo; podés analizar solo los logs.");
      })
      .finally(() => {
        if (!stale) setLoadingScreenshot(false);
      });
    return () => {
      stale = true;
    };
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

    if (!hasLiveApi) {
      setFormError("No hay API configurada (VITE_API_BASE_URL): no se puede analizar.");
      return;
    }
    onSubmitLive({ title, service, description, inlineLogs, logFile, screenshotFile });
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
              Analizar incidente en vivo (Pipeline AWS)
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Carga directa segura vía S3 Presigned URL → AWS Step Functions (us-east-2)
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
            <div className="rounded-lg border border-slate-800 bg-slate-900 p-2 text-center">
              <img
                src={screenshotPreview}
                alt="Vista previa de captura adjunta"
                className="max-h-32 w-auto mx-auto rounded"
              />
              <button
                type="button"
                onClick={() => handleFilePick(undefined, "screenshot")}
                className="mt-1 text-[11px] text-cyan-300 hover:text-cyan-200 cursor-pointer"
              >
                Quitar captura
              </button>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="inc-inline-logs" className="text-xs font-semibold text-slate-200">
                Líneas de log * (pegalas acá o subí un archivo)
              </label>
            </div>
            {prefill?.source && inlineLogs === prefill.inlineLogs && (
              <p className="mb-1.5 text-[11px] text-cyan-200">Fuente: {prefill.source}</p>
            )}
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
              disabled={!hasLogs || loadingScreenshot}
              aria-describedby="inc-log-rule"
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-300 transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-cyan-400"
            >
              <UploadCloud className="h-4 w-4" />
              Ejecutar análisis en vivo
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
