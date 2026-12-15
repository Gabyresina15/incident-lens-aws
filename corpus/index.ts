import postmortemsData from "./postmortems/postmortems.json";

export interface CorpusPostmortem {
  id: string;
  title: string;
  service: string;
  symptoms: string[];
  root_cause: string;
  runbook_cli: string[];
  tags: string[];
}

export const POSTMORTEMS: CorpusPostmortem[] = postmortemsData as CorpusPostmortem[];
