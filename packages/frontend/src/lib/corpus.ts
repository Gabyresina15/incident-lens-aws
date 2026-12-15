import { POSTMORTEMS, type CorpusPostmortem } from "@incidentlens/corpus";

const postmortemIndex = new Map<string, CorpusPostmortem>(POSTMORTEMS.map((pm) => [pm.id, pm]));

export function findCorpusPostmortem(id: string): CorpusPostmortem | undefined {
  return postmortemIndex.get(id);
}
