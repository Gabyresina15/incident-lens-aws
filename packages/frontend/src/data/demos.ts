import { IncidentResultSchema, type IncidentResult } from "@incidentlens/contracts";
import { POSTMORTEMS, type CorpusPostmortem, type DemoLogRecord } from "@incidentlens/corpus";

import sampleFixtureJson from "../../../../fixtures/sample-result.json";
import checkoutLogsJson from "../../../../corpus/demos/checkout-db-outage/logs.json";
import checkoutResultJson from "../../../../corpus/demos/checkout-db-outage/result.json";
import checkoutChartUrl from "../../../../corpus/demos/checkout-db-outage/alarm-chart.svg?url";

import authLogsJson from "../../../../corpus/demos/auth-throttling-spike/logs.json";
import authResultJson from "../../../../corpus/demos/auth-throttling-spike/result.json";
import authChartUrl from "../../../../corpus/demos/auth-throttling-spike/alarm-chart.svg?url";

import abstentionLogsJson from "../../../../corpus/demos/insufficient-evidence-abstention/logs.json";
import abstentionResultJson from "../../../../corpus/demos/insufficient-evidence-abstention/result.json";
import abstentionChartUrl from "../../../../corpus/demos/insufficient-evidence-abstention/alarm-chart.svg?url";

export interface DemoBundle {
  id: string;
  shortLabel: string;
  title: string;
  description: string;
  kind: "fixture" | "preset";
  result: IncidentResult;
  logs: DemoLogRecord[];
  alarmChartUrl?: string;
}

export const SAMPLE_FIXTURE_RESULT: IncidentResult = IncidentResultSchema.parse(sampleFixtureJson);

export const DEMO_PRESETS: DemoBundle[] = [
  {
    id: "checkout-db-outage",
    shortLabel: "1. Checkout / DB 504",
    title: "Checkout & PaymentsDB Lock Outage",
    description: "38.2 s reconciliation UPDATE exhausted PaymentsDB connections -> CheckoutLambda 504s.",
    kind: "preset",
    result: IncidentResultSchema.parse(checkoutResultJson),
    logs: checkoutLogsJson as DemoLogRecord[],
    alarmChartUrl: checkoutChartUrl,
  },
  {
    id: "auth-throttling-spike",
    shortLabel: "2. Auth / 429 Spike",
    title: "AuthLambda & DynamoDB Throttling Spike",
    description: "Un-jittered client retry storm saturated SessionsTable WCU -> 429/503 cascade.",
    kind: "preset",
    result: IncidentResultSchema.parse(authResultJson),
    logs: authLogsJson as DemoLogRecord[],
    alarmChartUrl: authChartUrl,
  },
  {
    id: "insufficient-evidence-abstention",
    shortLabel: "3. Abstention Case",
    title: "Insufficient Evidence (Abstention)",
    description: "Truncated collector telemetry & ambiguous CPU blip — verifier refuses to guess.",
    kind: "preset",
    result: IncidentResultSchema.parse(abstentionResultJson),
    logs: abstentionLogsJson as DemoLogRecord[],
    alarmChartUrl: abstentionChartUrl,
  },
];

export const SAMPLE_FIXTURE_BUNDLE: DemoBundle = {
  id: "sample-fixture",
  shortLabel: "Fixture Baseline",
  title: "Sample Fixture (fixtures/sample-result.json)",
  description: "Canonical baseline IncidentResult fixture from fixtures/sample-result.json.",
  kind: "fixture",
  result: SAMPLE_FIXTURE_RESULT,
  logs: [],
  alarmChartUrl: checkoutChartUrl,
};

const postmortemIndex = new Map<string, CorpusPostmortem>(POSTMORTEMS.map((pm) => [pm.id, pm]));

export function findCorpusPostmortem(id: string): CorpusPostmortem | undefined {
  return postmortemIndex.get(id);
}
