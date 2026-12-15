/**
 * What may be said about the screenshot. The result contract has no field telling whether the
 * Vision stage could read it, so without a summary nothing here claims that it did.
 */
export function visionNotice(visionSummary?: string): string {
  return visionSummary || "Captura enviada. La API no confirma si Vision pudo leerla: no la tomes como evidencia verificada.";
}
