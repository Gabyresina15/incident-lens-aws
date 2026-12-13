/** Spanish text for what can go wrong with the live API. Raw response bodies are never shown. */

/** The messages `handlers/api.ts` sends, by their exact text. */
const KNOWN: Record<string, string> = {
  "Daily analysis limit reached. Try again tomorrow.":
    "Se alcanzó el límite diario de análisis. El cupo se renueva a las 00:00 UTC.",
  "Daily upload limit reached. Try again tomorrow.":
    "Se alcanzó el límite diario de archivos. El cupo se renueva a las 00:00 UTC; mientras tanto podés pegar los logs como texto, sin adjuntos.",
  "Invalid incident input": "La API rechazó los datos del incidente. Revisá el título y los logs.",
  "Invalid upload request": "La API rechazó el archivo. Revisá su nombre y formato.",
  "Referenced upload not found": "El archivo subido ya no está disponible. Volvé a adjuntarlo.",
  "Not found": "La API no encontró el análisis.",
  "Result expired": "El resultado venció: los datos se borran a los 7 días.",
  "Analysis failed": "El análisis falló en el pipeline. Probá de nuevo en unos minutos.",
  "Analysis failed: the model's answer was cut off at its output limit. Try again with fewer log lines.":
    "El análisis falló porque la respuesta del modelo se cortó por su límite de salida. Probá con menos líneas de log.",
};

function byStatus(status: number): string {
  if (status === 429) return "Demasiadas solicitudes seguidas. Esperá unos segundos y reintentá.";
  if (status >= 500) return "La API tuvo un error interno. Reintentá en unos segundos.";
  return "La API rechazó la solicitud.";
}

/** The `error` field of a response body, if it is one this app knows. */
function knownMessage(body: string): string | undefined {
  try {
    const { error } = JSON.parse(body) as { error?: unknown };
    return typeof error === "string" ? KNOWN[error] : undefined;
  } catch {
    return undefined;
  }
}

export const describeHttpError = (status: number, body: string): string =>
  `${knownMessage(body) ?? byStatus(status)} (HTTP ${status})`;

/** The `error` of an incident in state FAILED. */
export const describeFailedRun = (error: string | undefined): string =>
  KNOWN[error ?? ""] ?? KNOWN["Analysis failed"]!;

/** Turns what `runLiveAnalysis` threw into text: the browser's own errors are in English or JSON. */
export function describeError(error: unknown): string {
  if (error instanceof TypeError) return "No se pudo conectar con la API. Revisá tu conexión y reintentá.";
  if (error instanceof SyntaxError || (error instanceof Error && error.name === "ZodError")) {
    return "Los datos intercambiados con la API no tienen el formato esperado.";
  }
  return error instanceof Error ? error.message : "Error en la solicitud a la API Live.";
}
