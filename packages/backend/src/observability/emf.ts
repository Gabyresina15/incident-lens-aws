import { buildEmfRecord, type MetricName } from "@incidentlens/contracts";

export type LogSink = (line: string) => void;

const stdout: LogSink = (line) => console.log(line);

/** One CloudWatch Embedded Metric Format record per call. */
export function emitMetrics(metrics: Partial<Record<MetricName, number>>, sink: LogSink = stdout): void {
  if (Object.keys(metrics).length === 0) return;
  sink(JSON.stringify(buildEmfRecord(metrics)));
}

export function logEvent(
  level: "INFO" | "WARN" | "ERROR",
  message: string,
  fields: Record<string, unknown> = {},
  sink: LogSink = stdout,
): void {
  sink(JSON.stringify({ level, message, ...fields }));
}
