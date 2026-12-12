import type { CorpusPostmortem } from "@incidentlens/corpus";

export interface ParsedPostmortemExcerpt {
  service?: string;
  symptoms?: string;
  summary: string;
  rawRunbook?: string;
  tags: string[];
  hasExtraDetails: boolean;
}

/**
 * Live RAG concatenates `Service: ... Symptoms: ... Root cause: ... Runbook: ... Tags: ...`
 * into `excerpt`. Parse those sections cleanly so cards never dump unverified `Runbook: aws ...`
 * inline unless the user explicitly expands the full historical reference.
 */
export function parsePostmortemExcerpt(
  excerpt: string,
  corpusPm?: CorpusPostmortem,
): ParsedPostmortemExcerpt {
  const cleaned = excerpt.replace(/\s+/g, " ").trim();

  const serviceMatch = /\bService:\s*([^.]+)\./i.exec(cleaned);
  const symptomsMatch = /\bSymptoms:\s*([\s\S]*?)(?=\s*\bRoot cause:|\s*\bRunbook:|\s*\bTags:|$)/i.exec(cleaned);
  const rootCauseMatch = /\bRoot cause:\s*([\s\S]*?)(?=\s*\bRunbook:|\s*\bTags:|$)/i.exec(cleaned);
  const runbookMatch = /\bRunbook:\s*([\s\S]*?)(?=\s*\bTags:|$)/i.exec(cleaned);
  const tagsMatch = /\bTags:\s*([\s\S]*?)$/i.exec(cleaned);

  const service = serviceMatch?.[1]?.trim() || corpusPm?.service;
  const symptoms = symptomsMatch?.[1]?.replace(/\.$/, "").trim();
  const rootCause = rootCauseMatch?.[1]?.trim();
  const rawRunbook = runbookMatch?.[1]?.trim();
  const parsedTags = tagsMatch?.[1]
    ? tagsMatch[1]
        .replace(/\.$/, "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  const tags = parsedTags.length > 0 ? parsedTags : (corpusPm?.tags ?? []);

  const summary = rootCause || symptoms || cleaned.replace(/\s*\bRunbook:[\s\S]*$/i, "").trim() || cleaned;

  const hasExtraDetails = Boolean(
    rawRunbook ||
      tags.length > 0 ||
      (symptoms && rootCause) ||
      (corpusPm && corpusPm.symptoms.length > 0) ||
      cleaned.length > 180,
  );

  return {
    service,
    symptoms,
    summary,
    rawRunbook,
    tags,
    hasExtraDetails,
  };
}
