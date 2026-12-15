export interface Example {
  id: string;
  label: string;
  title: string;
  service: string;
  logs: string;
  /** Where the lines come from; shown in the UI and in the README. */
  source: string;
  screenshotUrl?: string;
}

/** Real log lines only. An example fills the form; its diagnosis comes from a live run. */
export const EXAMPLES: Example[] = [];
