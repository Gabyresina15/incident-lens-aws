import type { IncidentResult } from "@incidentlens/contracts";
import type { GoldenCase } from "./golden";

export const RECALL_K = 4;

/** What one pipeline run produced for one golden case. */
export interface CaseOutcome {
  golden: GoldenCase;
  result: IncidentResult;
  /** Postmortem ids in ranked order, best first. */
  retrievedIds: string[];
  /** The exact log bundle analysed; citations are checked against it. */
  rawLogs: string | undefined;
  /** Citations in the model's draft and how many the verifier removed. */
  citationsProposed: number;
  citationsRejected: number;
}

export interface EvalMetrics {
  cases: number;
  recallAt4: number;
  mrr: number;
  rootCauseAccuracy: number;
  citationPrecision: number;
  abstentionPrecision: number;
  abstentionRecall: number;
  abstentionF1: number;
  /** Share of the model's draft citations that the verifier accepted. */
  draftCitationAcceptance: number;
  citationsChecked: number;
}

const mean = (values: number[]): number => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const sameService = (a: string | undefined, b: string | null) =>
  a !== undefined && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Fraction of the relevant postmortems found in the first `k` results. */
export function recallAtK(retrieved: string[], relevant: string[], k = RECALL_K): number {
  const top = new Set(retrieved.slice(0, k));
  return relevant.filter((id) => top.has(id)).length / relevant.length;
}

/** 1 / rank of the first relevant postmortem; 0 when none was retrieved. */
export function reciprocalRank(retrieved: string[], relevant: string[]): number {
  const position = retrieved.findIndex((id) => relevant.includes(id));
  return position < 0 ? 0 : 1 / (position + 1);
}

export function rootCauseService(result: IncidentResult): string | undefined {
  const { nodes, rootCauseNodeId } = result.causalGraph;
  return nodes.find((node) => node.id === rootCauseNodeId)?.service;
}

export function rootCauseCorrect(outcome: CaseOutcome): boolean {
  return (
    outcome.result.status === "DIAGNOSED" &&
    sameService(rootCauseService(outcome.result), outcome.golden.expected.rootCauseService)
  );
}

/** Citations of the final result whose quote is verbatim in the cited log line or postmortem. */
export function verbatimCitations(outcome: CaseOutcome): { verbatim: number; total: number } {
  const lines = outcome.rawLogs?.split(/\r?\n/) ?? [];
  const excerpts = new Map(outcome.result.retrievedPostmortems.map((pm) => [pm.id, pm.excerpt]));
  let verbatim = 0;
  for (const citation of outcome.result.citations) {
    const source =
      citation.sourceType === "LOG" ? lines[citation.lineNumber - 1] : excerpts.get(citation.postmortemId);
    if (source?.includes(citation.quote)) verbatim++;
  }
  return { verbatim, total: outcome.result.citations.length };
}

const ratio = (numerator: number, denominator: number, whenEmpty = 1) =>
  denominator === 0 ? whenEmpty : numerator / denominator;

export function computeMetrics(outcomes: CaseOutcome[]): EvalMetrics {
  const withRelevant = outcomes.filter((o) => o.golden.expected.relevantPostmortems.length > 0);
  const diagnosable = outcomes.filter((o) => o.golden.expected.status === "DIAGNOSED");

  const citations = outcomes.map(verbatimCitations);
  const verbatim = citations.reduce((sum, c) => sum + c.verbatim, 0);
  const total = citations.reduce((sum, c) => sum + c.total, 0);

  const abstained = (o: CaseOutcome) => o.result.status === "INSUFFICIENT_EVIDENCE";
  const shouldAbstain = (o: CaseOutcome) => o.golden.expected.status === "INSUFFICIENT_EVIDENCE";
  const truePositives = outcomes.filter((o) => abstained(o) && shouldAbstain(o)).length;
  const precision = ratio(truePositives, outcomes.filter(abstained).length, 0);
  const recall = ratio(truePositives, outcomes.filter(shouldAbstain).length, 0);

  const proposed = outcomes.reduce((sum, o) => sum + o.citationsProposed, 0);
  const rejected = outcomes.reduce((sum, o) => sum + o.citationsRejected, 0);

  return {
    cases: outcomes.length,
    recallAt4: mean(withRelevant.map((o) => recallAtK(o.retrievedIds, o.golden.expected.relevantPostmortems))),
    mrr: mean(withRelevant.map((o) => reciprocalRank(o.retrievedIds, o.golden.expected.relevantPostmortems))),
    rootCauseAccuracy: ratio(diagnosable.filter(rootCauseCorrect).length, diagnosable.length, 0),
    citationPrecision: ratio(verbatim, total),
    abstentionPrecision: precision,
    abstentionRecall: recall,
    abstentionF1: precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall),
    draftCitationAcceptance: ratio(proposed - rejected, proposed),
    citationsChecked: total,
  };
}
