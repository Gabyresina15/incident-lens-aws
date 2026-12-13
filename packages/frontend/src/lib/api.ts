import {
  CreateIncidentResponseSchema,
  GetIncidentResponseSchema,
  IncidentInputSchema,
  MAX_UPLOAD_BYTES,
  UploadRequestSchema,
  UploadResponseSchema,
  type GetIncidentResponse,
  type IncidentInput,
  type IncidentResult,
  type UploadRequest,
} from "@incidentlens/contracts";

const POLL_INTERVAL_MS = 2_000;
const POLL_TIMEOUT_MS = 6 * 60 * 1000;
/** Consecutive failed polls tolerated before giving up (waits of 2, 4, 8, 16 and 16 s between them). */
const MAX_POLL_FAILURES = 6;
const MAX_BACKOFF_MS = 16_000;

/** A run that was just created may not be readable yet, and throttling or a 5xx passes. */
const isTransientStatus = (status: number) => status === 404 || status === 408 || status === 429 || status >= 500;

export function getConfiguredApiBaseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL;
  return typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
}

export type LiveProgressPhase =
  | "UPLOADING_SCREENSHOT"
  | "UPLOADING_LOGS"
  | "SUBMITTING_INCIDENT"
  | "POLLING";

export interface LiveProgress {
  phase: LiveProgressPhase;
  incidentId?: string;
  elapsedMs: number;
  message: string;
}

const sanitizeFileName = (name: string, fallback: string): string => {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100);
  return cleaned.length > 0 ? cleaned : fallback;
};

async function presignedUpload(
  baseUrl: string,
  file: File,
  contentType: UploadRequest["contentType"],
  onStepMessage: (msg: string) => void,
  uploadLabel: string,
  signal?: AbortSignal,
): Promise<string> {
  if (file.size === 0) {
    throw new Error(`El archivo "${file.name}" está vacío.`);
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      `El archivo "${file.name}" supera el límite de ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB.`,
    );
  }

  const reqBody = UploadRequestSchema.parse({
    fileName: sanitizeFileName(file.name, contentType === "text/plain" ? "logs.txt" : "screenshot.png"),
    contentType,
  });

  onStepMessage("Solicitando URL firmada en S3…");

  const initRes = await fetch(`${baseUrl}/uploads`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(reqBody),
    signal,
  });

  if (!initRes.ok) {
    const errText = await initRes.text().catch(() => "");
    throw new Error(`Error en POST /uploads (${initRes.status}): ${errText || initRes.statusText}`);
  }

  const upload = UploadResponseSchema.parse(await initRes.json());

  onStepMessage(uploadLabel);

  const formData = new FormData();
  for (const [k, v] of Object.entries(upload.fields)) {
    formData.append(k, v);
  }
  formData.append("file", file);

  const s3Res = await fetch(upload.url, {
    method: "POST",
    body: formData,
    signal,
  });

  if (!s3Res.ok) {
    throw new Error(`Falló la carga presignada a S3 (${s3Res.status}) para ${file.name}`);
  }

  return upload.key;
}

export interface SubmitLiveOptions {
  baseUrl: string;
  title: string;
  service?: string;
  description?: string;
  inlineLogs?: string;
  logFile?: File;
  screenshotFile?: File;
  onProgress: (progress: LiveProgress) => void;
  signal?: AbortSignal;
}

const mapImageMimeType = (file: File): UploadRequest["contentType"] => {
  if (file.type === "image/jpeg" || file.name.toLowerCase().endsWith(".jpg") || file.name.toLowerCase().endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (file.type === "image/webp" || file.name.toLowerCase().endsWith(".webp")) {
    return "image/webp";
  }
  return "image/png";
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export async function runLiveAnalysis(opts: SubmitLiveOptions): Promise<IncidentResult> {
  const startedAt = Date.now();
  const { baseUrl, signal, onProgress } = opts;

  let screenshotKey: string | undefined;
  let logsKey: string | undefined;
  let inlineLogs = opts.inlineLogs?.trim() ? opts.inlineLogs.trim() : undefined;

  if (opts.screenshotFile) {
    screenshotKey = await presignedUpload(
      baseUrl,
      opts.screenshotFile,
      mapImageMimeType(opts.screenshotFile),
      (message) =>
        onProgress({
          phase: "UPLOADING_SCREENSHOT",
          elapsedMs: Date.now() - startedAt,
          message,
        }),
      "Subiendo captura a S3…",
      signal,
    );
  }

  if (opts.logFile) {
    logsKey = await presignedUpload(
      baseUrl,
      opts.logFile,
      "text/plain",
      (message) =>
        onProgress({
          phase: "UPLOADING_LOGS",
          elapsedMs: Date.now() - startedAt,
          message,
        }),
      "Subiendo bundle de logs a S3…",
      signal,
    );
    inlineLogs = undefined;
  } else if (inlineLogs && inlineLogs.length > 100_000) {
    const blobFile = new File([inlineLogs], "inline-logs.txt", { type: "text/plain" });
    logsKey = await presignedUpload(
      baseUrl,
      blobFile,
      "text/plain",
      (message) =>
        onProgress({
          phase: "UPLOADING_LOGS",
          elapsedMs: Date.now() - startedAt,
          message,
        }),
      "Subiendo bundle de logs a S3…",
      signal,
    );
    inlineLogs = undefined;
  }

  const inputPayload: IncidentInput = IncidentInputSchema.parse({
    title: opts.title.trim(),
    service: opts.service?.trim() || undefined,
    description: opts.description?.trim() || undefined,
    occurredAt: new Date().toISOString(),
    logs: inlineLogs,
    logsKey,
    screenshotKey,
  });

  onProgress({
    phase: "SUBMITTING_INCIDENT",
    elapsedMs: Date.now() - startedAt,
    message: "Ejecutando pipeline Step Functions en AWS…",
  });

  const createRes = await fetch(`${baseUrl}/incidents`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(inputPayload),
    signal,
  });

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => "");
    throw new Error(`Error en POST /incidents (${createRes.status}): ${errText || createRes.statusText}`);
  }

  const created = CreateIncidentResponseSchema.parse(await createRes.json());
  if (created.state === "FAILED") {
    throw new Error(`El pipeline falló al iniciar (${created.incidentId}).`);
  }

  let failures = 0;
  while (true) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs > POLL_TIMEOUT_MS) {
      throw new Error(`Tiempo de espera agotado (6 min) para ${created.incidentId}.`);
    }

    onProgress({
      phase: "POLLING",
      incidentId: created.incidentId,
      elapsedMs,
      message:
        failures === 0
          ? "Consultando diagnóstico verificado…"
          : `Reintentando la consulta del diagnóstico (${failures}/${MAX_POLL_FAILURES - 1})…`,
    });

    let getRes: Response | undefined;
    try {
      getRes = await fetch(`${baseUrl}/incidents/${created.incidentId}`, { signal });
    } catch (err) {
      // fetch rejects with TypeError on network failures; anything else (an abort) is final.
      if (signal?.aborted || !(err instanceof TypeError)) throw err;
    }
    if (!getRes || isTransientStatus(getRes.status)) {
      failures += 1;
      if (failures >= MAX_POLL_FAILURES) {
        const cause = getRes ? `HTTP ${getRes.status}` : "error de red";
        throw new Error(
          `No se pudo consultar ${created.incidentId} tras ${failures} intentos (${cause}).`,
        );
      }
      await sleep(Math.min(POLL_INTERVAL_MS * 2 ** (failures - 1), MAX_BACKOFF_MS), signal);
      continue;
    }
    failures = 0;
    if (!getRes.ok) {
      const errText = await getRes.text().catch(() => "");
      throw new Error(`Error en GET /incidents/${created.incidentId} (${getRes.status}): ${errText || getRes.statusText}`);
    }

    const body: GetIncidentResponse = GetIncidentResponseSchema.parse(await getRes.json());
    if (body.state === "COMPLETED") {
      return body.result;
    }
    if (body.state === "FAILED") {
      throw new Error(body.error || `El análisis del incidente ${created.incidentId} falló.`);
    }

    await sleep(POLL_INTERVAL_MS, signal);
  }
}
