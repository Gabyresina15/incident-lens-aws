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

export interface DemoLogRecord {
  timestamp: string;
  service: string;
  level: "DEBUG" | "INFO" | "WARN" | "ERROR" | "FATAL";
  message: string;
  requestId: string;
}

export const POSTMORTEMS: CorpusPostmortem[] = postmortemsData as CorpusPostmortem[];
