import {
  type BedrockConfig,
  type ConverseInput,
  loadBedrockConfig,
  MockBedrockPort,
} from "@incidentlens/contracts";

/** Marks vectors produced by the mock, so they are never compared with real Titan vectors. */
export const MOCK_EMBED_MODEL_ID = "mock.hashed-bag-of-words";

export const EVIDENCE_OPEN = "<evidence>";
export const EVIDENCE_CLOSE = "</evidence>";

interface MockLog {
  lineNumber: number;
  level: string;
  service?: string;
  message: string;
}
interface MockEvidence {
  logs?: MockLog[];
  postmortems?: Array<{ id: string; excerpt: string }>;
}

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const cliSafe = (text: string) => text.replace(/[^A-Za-z0-9._-]/g, "-");

function kindOf(service: string): string {
  const s = service.toLowerCase();
  if (/db|sql|postgres|dynamo|redis|cache|table/.test(s)) return "DATABASE";
  if (/gateway|gw|alb|edge/.test(s)) return "API_GATEWAY";
  if (/queue|sqs|kafka|broker|stream/.test(s)) return "QUEUE";
  if (/provider|vendor|external|third/.test(s)) return "EXTERNAL";
  if (/lambda|fn|function|worker/.test(s)) return "LAMBDA";
  return "OTHER";
}

const ABSTAIN = {
  status: "INSUFFICIENT_EVIDENCE",
  summary: "The evidence does not show a failing component.",
  confidence: 0.1,
  causalGraph: { nodes: [], edges: [], rootCauseNodeId: null },
  citations: [],
  runbook: null,
};

/**
 * Rule-based stand-in for the model. A service whose errors name another failing service is
 * downstream of it; the root cause is the failing service that blames nobody and has the most
 * dependants. Depending on a hash of the evidence it also invents a quote, a line number or an
 * unsafe command, so the verifier always has something to reject offline.
 */
export function heuristicDiagnosis(evidence: MockEvidence, seed: number): unknown {
  const severe = (evidence.logs ?? []).filter((l) => ["WARN", "ERROR", "FATAL"].includes(l.level) && l.service);
  const errors = severe.filter((l) => l.level !== "WARN");
  if (errors.length === 0 || severe.length < 2) return ABSTAIN;

  const byService = new Map<string, { service: string; lines: MockLog[] }>();
  for (const line of severe) {
    const key = norm(line.service!);
    const entry = byService.get(key) ?? { service: line.service!, lines: [] };
    entry.lines.push(line);
    byService.set(key, entry);
  }
  const keys = [...byService.keys()];

  // causes.get(a) = services that a's lines blame, with the blaming line.
  const causes = new Map<string, Map<string, MockLog>>(keys.map((k) => [k, new Map()]));
  for (const a of keys) {
    for (const line of byService.get(a)!.lines) {
      const text = norm(line.message);
      for (const b of keys) {
        if (b !== a && b.length >= 4 && text.includes(b) && !causes.get(a)!.has(b)) causes.get(a)!.set(b, line);
      }
    }
  }
  const dependants = (root: string): number => {
    const seen = new Set<string>([root]);
    const queue = [root];
    while (queue.length) {
      const current = queue.pop()!;
      for (const k of keys) {
        if (!seen.has(k) && causes.get(k)!.has(current)) {
          seen.add(k);
          queue.push(k);
        }
      }
    }
    return seen.size - 1;
  };
  const firstLine = (k: string) => byService.get(k)!.lines[0]!.lineNumber;
  const blameless = keys.filter((k) => causes.get(k)!.size === 0);
  const root = (blameless.length ? blameless : keys).sort(
    (a, b) => dependants(b) - dependants(a) || firstLine(a) - firstLine(b),
  )[0]!;
  if (!byService.get(root)!.lines.some((l) => l.level !== "WARN") && dependants(root) === 0) return ABSTAIN;

  const citations: Array<Record<string, unknown>> = [];
  const cite = (line: MockLog): string => {
    const id = `c-L${line.lineNumber}`;
    if (!citations.some((c) => c.id === id)) {
      citations.push({ id, sourceType: "LOG", lineNumber: line.lineNumber, quote: line.message.slice(0, 120).trim() });
    }
    return id;
  };

  const related = keys.filter((k) => k === root || causes.get(k)!.size > 0);
  const nodes = related.map((k) => {
    const { service, lines } = byService.get(k)!;
    const isLeaf = !keys.some((other) => causes.get(other)!.has(k));
    const worst = [...lines].sort((a, b) => Number(b.level !== "WARN") - Number(a.level !== "WARN")).slice(0, 2);
    return {
      id: `n-${k}`,
      label: `${service}: ${worst[0]!.message.slice(0, 80)}`,
      service,
      kind: kindOf(service),
      role: k === root ? "ROOT_CAUSE" : isLeaf ? "SYMPTOM" : "PROPAGATION",
      confidence: k === root ? 0.8 : 0.7,
      citationIds: worst.map(cite),
    };
  });
  const edges = related.flatMap((a) =>
    [...causes.get(a)!].filter(([b]) => related.includes(b)).map(([b, line]) => ({
      id: `e-${b}-${a}`,
      source: `n-${b}`,
      target: `n-${a}`,
      label: "failure propagated",
      confidence: 0.7,
      citationIds: [cite(line)],
    })),
  );

  const rootNode = nodes.find((n) => n.role === "ROOT_CAUSE")!;
  const rootLine = byService.get(root)!.lines[0]!;
  const postmortem = (evidence.postmortems ?? []).find((pm) => norm(pm.excerpt).includes(root));
  if (postmortem) {
    const quote = postmortem.excerpt.split(". ")[0]!.slice(0, 160);
    citations.push({ id: `c-${postmortem.id}`, sourceType: "POSTMORTEM", postmortemId: postmortem.id, quote });
    rootNode.citationIds.push(`c-${postmortem.id}`);
  }
  if (seed % 3 === 0) {
    citations.push({
      id: "c-invented-quote",
      sourceType: "LOG",
      lineNumber: rootLine.lineNumber,
      quote: "deployment 4f2a was rolled back automatically",
    });
    rootNode.citationIds.push("c-invented-quote");
  } else if (seed % 3 === 1) {
    citations.push({
      id: "c-invented-line",
      sourceType: "LOG",
      lineNumber: rootLine.lineNumber + 100_000,
      quote: rootLine.message.slice(0, 60),
    });
    rootNode.citationIds.push("c-invented-line");
  }

  const name = cliSafe(byService.get(root)!.service);
  const steps = [
    {
      order: 1,
      title: `Inspect recent errors in ${name}`,
      command: `aws logs filter-log-events --log-group-name /aws/lambda/${name} --filter-pattern ERROR`,
      readOnly: true,
      citationIds: [rootNode.citationIds[0]],
    },
    {
      order: 2,
      title: `Check alarms for ${name}`,
      command: `aws cloudwatch describe-alarms --alarm-name-prefix ${name}`,
      readOnly: true,
      citationIds: [rootNode.citationIds[0]],
    },
  ];
  if (seed % 5 === 0) {
    steps.push({
      order: 3,
      title: "Restart and clean up",
      command: `aws lambda update-function-configuration --function-name ${name}; rm -rf /tmp/cache`,
      readOnly: false,
      citationIds: [rootNode.citationIds[0]],
    });
  }

  const downstream = nodes.filter((n) => n !== rootNode).map((n) => n.service);
  return {
    status: "DIAGNOSED",
    summary:
      `${rootNode.service} failed ("${rootLine.message.slice(0, 100)}")` +
      (downstream.length ? ` and the failure propagated to ${downstream.join(", ")}.` : "."),
    confidence: Math.min(0.9, 0.6 + 0.05 * errors.length),
    causalGraph: { nodes, edges, rootCauseNodeId: rootNode.id },
    citations,
    runbook: { title: `Contain the ${rootNode.service} failure`, steps },
  };
}

/** Canned answers for the two prompts the pipeline sends: screenshot analysis and diagnosis. */
export function mockResponder(input: ConverseInput): string | undefined {
  const blocks = input.messages.flatMap((m) => m.content);
  const image = blocks.find((b) => b.type === "image");
  if (image) {
    return JSON.stringify({
      summary: "The dashboard shows a latency spike together with a rise in 5xx responses.",
      metrics: [{ name: "p99LatencyMs", value: 1_000 + (image.bytes.length % 4_000), unit: "ms" }],
      anomalies: ["latency spike", "5xx error rate increase"],
    });
  }
  const text = blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n");
  const start = text.indexOf(EVIDENCE_OPEN);
  const end = text.lastIndexOf(EVIDENCE_CLOSE);
  if (start < 0 || end < start) return undefined;
  const json = text.slice(start + EVIDENCE_OPEN.length, end);
  return JSON.stringify(heuristicDiagnosis(JSON.parse(json) as MockEvidence, fnv1a(json)));
}

/** The contracts' MockBedrockPort plus deterministic answers, so the whole pipeline runs offline. */
export class HeuristicMockBedrockPort extends MockBedrockPort {
  constructor(config: BedrockConfig = loadBedrockConfig()) {
    super({ config: { ...config, embedModelId: MOCK_EMBED_MODEL_ID }, responder: (input) => mockResponder(input) ?? "" });
  }
}
