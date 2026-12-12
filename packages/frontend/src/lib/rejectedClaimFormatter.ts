import type { RejectedClaim } from "@incidentlens/contracts";

export type RejectedEntityLabel =
  | `Cita a Postmortem #${string}`
  | "Cita a Log"
  | "Nodo causal"
  | "Arista causal"
  | "Paso CLI";

export type GuardrailRuleBadge =
  | "Fuente malformada"
  | "Sin evidencia verificable"
  | "Cita no coincide literal"
  | "Comando destructivo bloqueado";

export interface FormattedRejectedClaim {
  entityLabel: RejectedEntityLabel;
  cleanClaim: string;
  ruleBadge: GuardrailRuleBadge;
  explanation: string;
  rawTechnicalDetail: string;
}

const PREFIX_RE = /^(Citation|Node|Edge|Runbook step):\s*/i;

function unescapeJsonFragment(val: string): string {
  return val
    .replace(/\\"/g, '"')
    .replace(/\\n/g, " ")
    .replace(/\\t/g, " ")
    .replace(/\\\\/g, "\\")
    .trim();
}

function extractField(raw: string, key: string): string | undefined {
  const re = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"?`, "i");
  const m = re.exec(raw);
  if (!m || !m[1]) return undefined;
  const cleaned = unescapeJsonFragment(m[1]);
  return cleaned.length > 0 ? cleaned : undefined;
}

function extractNumberField(raw: string, key: string): number | undefined {
  const re = new RegExp(`"${key}"\\s*:\\s*(\\d+)`, "i");
  const m = re.exec(raw);
  return m?.[1] ? Number(m[1]) : undefined;
}

function tryParseRecord(text: string): Record<string, unknown> | null {
  if (!text.startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

function stripRawBraces(text: string): string {
  return text
    .replace(/[{}\[\]]+/g, " ")
    .replace(/"([A-Za-z0-9_]+)"\s*:/g, "$1: ")
    .replace(/\s+/g, " ")
    .trim();
}

export function mapReasonToBadge(reason: RejectedClaim["reason"]): GuardrailRuleBadge {
  switch (reason) {
    case "UNKNOWN_SOURCE":
      return "Fuente malformada";
    case "NO_SUPPORTING_EVIDENCE":
      return "Sin evidencia verificable";
    case "QUOTE_MISMATCH":
      return "Cita no coincide literal";
    case "UNSAFE_COMMAND":
      return "Comando destructivo bloqueado";
  }
}

function translateDetail(reason: RejectedClaim["reason"], detail: string): string {
  const d = detail.trim();

  if (/Citation is malformed or names no known source type/i.test(d)) {
    return "La cita propuesta por el modelo tenía estructura incompleta o un tipo de fuente inválido.";
  }
  const dupMatch = /Duplicate citation id ([^.]+)/i.exec(d);
  if (dupMatch?.[1]) {
    return `El identificador de cita "${dupMatch[1]}" estaba duplicado y fue descartado.`;
  }
  const shortMatch = /Quote is shorter than (\d+) characters/i.exec(d);
  if (shortMatch?.[1]) {
    return `El fragmento citado tiene menos de ${shortMatch[1]} caracteres y no constituye evidencia específica.`;
  }
  const missingLine = /Log line (\d+) does not exist/i.exec(d);
  if (missingLine?.[1]) {
    return `La línea L${missingLine[1]} citada no existe en el bundle de logs cargado.`;
  }
  const mismatchLine = /Quote is not in log line (\d+) verbatim/i.exec(d);
  if (mismatchLine?.[1]) {
    return `El texto citado no coincide de forma literal con el contenido real de la línea L${mismatchLine[1]}.`;
  }
  const pmNotRetrieved = /(PM-\d+) was not retrieved/i.exec(d);
  if (pmNotRetrieved?.[1]) {
    return `El postmortem #${pmNotRetrieved[1].toUpperCase()} no forma parte de los documentos recuperados por Hybrid RAG.`;
  }
  const pmMismatch = /Quote is not in (PM-\d+) verbatim/i.exec(d);
  if (pmMismatch?.[1]) {
    return `La cita atribuida a #${pmMismatch[1].toUpperCase()} no aparece literalmente en el extracto recuperado.`;
  }
  if (/Node is malformed or duplicated/i.test(d)) {
    return "El nodo causal propuesto tenía campos inválidos o un identificador repetido.";
  }
  if (/None of the node's citations could be verified/i.test(d)) {
    return "Se descartó este nodo porque ninguna de sus citas de respaldo superó la verificación literal.";
  }
  if (/Root cause withdrawn/i.test(d)) {
    return `Causa raíz retirada por evidencia insuficiente (${d.replace(/^Root cause withdrawn:\s*/i, "")})`;
  }
  if (/Edge is malformed or duplicated/i.test(d)) {
    return "La relación causal propuesta estaba malformada o duplicada.";
  }
  if (/Edge connects a node that was not verified/i.test(d)) {
    return "La arista conectaba con un nodo que fue descartado por falta de evidencia verificada.";
  }
  if (/None of the edge's citations could be verified/i.test(d)) {
    return "La relación causal no contaba con ninguna cita literal verificada.";
  }
  if (/Runbook step is malformed/i.test(d)) {
    return "El paso de remediación tenía formato inválido y fue bloqueado antes de emitirse.";
  }
  if (/None of the step's citations could be verified/i.test(d)) {
    return "El comando CLI fue descartado porque ninguna de sus citas asociadas pudo verificarse.";
  }
  if (/Not a single plain AWS CLI command/i.test(d)) {
    return "Se bloqueó el comando por usar encadenamiento de shell, tuberías o sintaxis fuera de un único comando AWS CLI.";
  }
  if (/Destructive or arbitrary-execution AWS operation/i.test(d)) {
    return "Operación AWS potencialmente destructiva o de ejecución arbitraria bloqueada por la política de seguridad.";
  }

  // Human prose details (e.g. demo presets) — clean any stray JSON braces if present
  const cleaned = d.includes("{") || d.includes("}") ? stripRawBraces(d) : d;
  if (cleaned) return cleaned;

  switch (reason) {
    case "UNKNOWN_SOURCE":
      return "La fuente referenciada no existe o no tiene formato válido.";
    case "NO_SUPPORTING_EVIDENCE":
      return "No se encontró evidencia verificable que respalde esta afirmación.";
    case "QUOTE_MISMATCH":
      return "El fragmento citado no coincide literalmente con la fuente original.";
    case "UNSAFE_COMMAND":
      return "Comando bloqueado por la política de seguridad de remediación CLI.";
  }
}

export function formatRejectedClaim(rc: RejectedClaim): FormattedRejectedClaim {
  const rawClaim = rc.claim.trim();
  const prefixMatch = PREFIX_RE.exec(rawClaim);
  const prefix = prefixMatch?.[1]?.toLowerCase();
  const body = prefixMatch ? rawClaim.slice(prefixMatch[0].length).trim() : rawClaim;

  const parsed = tryParseRecord(body);
  const looksJsonish = body.startsWith("{") || body.includes('":');

  const getStr = (key: string): string | undefined => {
    const val = parsed?.[key];
    if (typeof val === "string" && val.trim()) return val.trim();
    return looksJsonish ? extractField(body, key) : undefined;
  };

  const getNum = (key: string): number | undefined => {
    const val = parsed?.[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
    return looksJsonish ? extractNumberField(body, key) : undefined;
  };

  const sourceType = getStr("sourceType")?.toUpperCase();
  const pmFromBody = getStr("postmortemId") ?? /\b(PM-\d+)\b/i.exec(body)?.[1];
  const pmFromDetail = /\b(PM-\d+)\b/i.exec(rc.detail)?.[1];
  const lineNumber = getNum("lineNumber") ?? (/\blog line (\d+)\b/i.exec(rc.detail)?.[1] ? Number(/\blog line (\d+)\b/i.exec(rc.detail)?.[1]) : undefined);
  const quote = getStr("quote");
  const label = getStr("label");
  const service = getStr("service");
  const summary = getStr("summary");
  const source = getStr("source");
  const target = getStr("target");
  const title = getStr("title");
  const command = getStr("command");

  let entityLabel: RejectedEntityLabel;
  let cleanClaim = "";

  const isRunbookStep =
    prefix === "runbook step" ||
    rc.reason === "UNSAFE_COMMAND" ||
    Boolean(command) ||
    /\baws\s+[a-z0-9-]+\s+[a-z0-9-]+/i.test(body) ||
    /Runbook step|step's citations/i.test(rc.detail);

  const isEdge =
    !isRunbookStep &&
    (prefix === "edge" ||
      Boolean(source && target) ||
      /^[A-Za-z0-9._-]+\s*->\s*[A-Za-z0-9._-]+/.test(body) ||
      /\bEdge\b|edge's citations/i.test(rc.detail));

  const isCitation =
    !isRunbookStep &&
    !isEdge &&
    (prefix === "citation" ||
      sourceType === "POSTMORTEM" ||
      sourceType === "LOG" ||
      Boolean(quote) ||
      rc.reason === "QUOTE_MISMATCH" ||
      (rc.reason === "UNKNOWN_SOURCE" && /Citation|postmortem|PM-\d+|Log line/i.test(`${rawClaim} ${rc.detail}`)));

  if (isRunbookStep) {
    entityLabel = "Paso CLI";
    if (title && command) {
      cleanClaim = `${title} — ${command}`;
    } else if (command) {
      cleanClaim = command;
    } else if (title) {
      cleanClaim = title;
    } else if (!looksJsonish) {
      cleanClaim = body;
    } else {
      cleanClaim = "Paso de runbook CLI descartado por estructura incompleta";
    }
  } else if (isEdge) {
    entityLabel = "Arista causal";
    if (source && target) {
      cleanClaim = `${source} → ${target}${label ? ` (${label})` : ""}`;
    } else if (!looksJsonish) {
      cleanClaim = body.replace(/\s*->\s*/g, " → ");
    } else {
      cleanClaim = label ? `Vínculo causal: ${label}` : "Relación causal propuesta sin nodos verificados";
    }
  } else if (isCitation) {
    const pmId = (pmFromBody ?? (sourceType !== "LOG" ? pmFromDetail : undefined))?.toUpperCase();
    if (pmId || sourceType === "POSTMORTEM") {
      entityLabel = `Cita a Postmortem #${pmId ?? "PM-?"}`;
      const cleanQuote = quote ?? (!looksJsonish ? body.replace(/^"|"$/g, "") : undefined);
      cleanClaim = cleanQuote
        ? ` Intentó citar: "${cleanQuote}"`.trim()
        : `Referencia a #${pmId ?? "PM-?"} sin cita literal verificable`;
    } else {
      entityLabel = "Cita a Log";
      const cleanQuote = quote ?? (!looksJsonish ? body.replace(/^"|"$/g, "") : undefined);
      const lineTag = lineNumber !== undefined ? ` en línea L${lineNumber}` : "";
      cleanClaim = cleanQuote
        ? `Intentó citar${lineTag}: "${cleanQuote}"`
        : `Referencia a log${lineTag} con formato incompleto`;
    }
  } else {
    entityLabel = "Nodo causal";
    if (service && label) {
      cleanClaim = `${service} — ${label}`;
    } else if (label) {
      cleanClaim = label;
    } else if (summary) {
      cleanClaim = summary;
    } else if (!looksJsonish) {
      cleanClaim = body;
    } else {
      const id = getStr("id");
      cleanClaim = id ? `Nodo propuesto (${id}) sin citas válidas` : "Nodo causal descartado por estructura inválida";
    }
  }

  // Final safety net: guarantee zero `{` or `}` characters ever leak to the primary claim text
  if (cleanClaim.includes("{") || cleanClaim.includes("}")) {
    cleanClaim = stripRawBraces(cleanClaim) || "Afirmación descartada por formato inválido";
  }

  return {
    entityLabel,
    cleanClaim,
    ruleBadge: mapReasonToBadge(rc.reason),
    explanation: translateDetail(rc.reason, rc.detail),
    rawTechnicalDetail: `[${rc.id}] reason=${rc.reason}\nclaim: ${rc.claim}\ndetail: ${rc.detail}`,
  };
}
