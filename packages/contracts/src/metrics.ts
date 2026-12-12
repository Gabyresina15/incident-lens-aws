/** CloudWatch Embedded Metric Format. The dashboard in infra/ reads exactly these names. */
export const METRIC_NAMESPACE = "IncidentLens";
export const METRIC_DIMENSIONS = { Service: "pipeline" } as const;

export const METRIC_UNITS = {
  VisionMs: "Milliseconds",
  RagMs: "Milliseconds",
  ConverseMs: "Milliseconds",
  Tokens: "Count",
  RrfScore: "None",
  CitationsRejected: "Count",
} as const;

export type MetricName = keyof typeof METRIC_UNITS;

/** Returns the log record to print with `console.log(JSON.stringify(record))`. */
export function buildEmfRecord(metrics: Partial<Record<MetricName, number>>, timestamp = Date.now()) {
  return {
    _aws: {
      Timestamp: timestamp,
      CloudWatchMetrics: [
        {
          Namespace: METRIC_NAMESPACE,
          Dimensions: [Object.keys(METRIC_DIMENSIONS)],
          Metrics: (Object.keys(metrics) as MetricName[]).map((Name) => ({
            Name,
            Unit: METRIC_UNITS[Name],
          })),
        },
      ],
    },
    ...METRIC_DIMENSIONS,
    ...metrics,
  };
}
