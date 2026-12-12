import { describe, expect, it } from "vitest";
import type { RejectedClaim } from "@incidentlens/contracts";
import { formatRejectedClaim } from "../src/lib/rejectedClaimFormatter";

describe("formatRejectedClaim", () => {
  it("formats valid JSON postmortem citation without leaking braces", () => {
    const claim: RejectedClaim = {
      id: "r-1",
      claim:
        'Citation: {"id":"c-pm","sourceType":"POSTMORTEM","postmortemId":"PM-19","quote":"PaymentsDB ran out of slots"}',
      reason: "QUOTE_MISMATCH",
      detail: "Quote is not in PM-19 verbatim.",
    };

    const out = formatRejectedClaim(claim);
    expect(out.entityLabel).toBe("Cita a Postmortem #PM-19");
    expect(out.ruleBadge).toBe("Cita no coincide literal");
    expect(out.cleanClaim).toContain("PaymentsDB ran out of slots");
    expect(out.cleanClaim).not.toMatch(/[{}]/);
    expect(out.explanation).toContain("#PM-19");
  });

  it("formats valid JSON log citation, node, edge, and CLI step cleanly", () => {
    const logCit = formatRejectedClaim({
      id: "r-log",
      claim: 'Citation: {"id":"c-1","sourceType":"LOG","lineNumber":999,"quote":"FATAL disk crash"}',
      reason: "UNKNOWN_SOURCE",
      detail: "Log line 999 does not exist.",
    });
    expect(logCit.entityLabel).toBe("Cita a Log");
    expect(logCit.ruleBadge).toBe("Fuente malformada");
    expect(logCit.cleanClaim).toContain("L999");
    expect(logCit.cleanClaim).not.toMatch(/[{}]/);

    const node = formatRejectedClaim({
      id: "r-node",
      claim: 'Node: {"id":"n-redis","service":"CatalogCache","label":"Redis eviction storm"}',
      reason: "NO_SUPPORTING_EVIDENCE",
      detail: "Node is malformed or duplicated.",
    });
    expect(node.entityLabel).toBe("Nodo causal");
    expect(node.ruleBadge).toBe("Sin evidencia verificable");
    expect(node.cleanClaim).toBe("CatalogCache — Redis eviction storm");
    expect(node.cleanClaim).not.toMatch(/[{}]/);

    const edge = formatRejectedClaim({
      id: "r-edge",
      claim: 'Edge: {"id":"e-1","source":"payments-db","target":"checkout-lambda","label":"lock wait"}',
      reason: "NO_SUPPORTING_EVIDENCE",
      detail: "Edge is malformed or duplicated.",
    });
    expect(edge.entityLabel).toBe("Arista causal");
    expect(edge.cleanClaim).toBe("payments-db → checkout-lambda (lock wait)");
    expect(edge.cleanClaim).not.toMatch(/[{}]/);

    const step = formatRejectedClaim({
      id: "r-step",
      claim: 'Runbook step: {"title":"Drop table","command":"aws dynamodb delete-table --table-name Sessions"}',
      reason: "UNSAFE_COMMAND",
      detail: "Destructive or arbitrary-execution AWS operation.",
    });
    expect(step.entityLabel).toBe("Paso CLI");
    expect(step.ruleBadge).toBe("Comando destructivo bloqueado");
    expect(step.cleanClaim).toContain("Drop table");
    expect(step.cleanClaim).not.toMatch(/[{}]/);
  });

  it("recovers human fields from truncated or malformed 300-char JSON without showing braces", () => {
    const truncated: RejectedClaim = {
      id: "r-trunc",
      claim:
        'Citation: {"id":"c-bad","sourceType":"POSTMORTEM","postmortemId":"PM-04","quote":"client retry storm without exponential backoff or jitter saturated',
      reason: "UNKNOWN_SOURCE",
      detail: "Citation is malformed or names no known source type.",
    };

    const out = formatRejectedClaim(truncated);
    expect(out.entityLabel).toBe("Cita a Postmortem #PM-04");
    expect(out.ruleBadge).toBe("Fuente malformada");
    expect(out.cleanClaim).toContain("client retry storm");
    expect(out.cleanClaim).not.toMatch(/[{}]/);
    expect(out.rawTechnicalDetail).toContain('{"id":"c-bad"');
  });

  it("handles completely garbled braces safely without leaking JSON syntax", () => {
    const garbled: RejectedClaim = {
      id: "r-garbled",
      claim: "Node: {{{broken_key: 123, ???",
      reason: "NO_SUPPORTING_EVIDENCE",
      detail: "Node is malformed or duplicated.",
    };

    const out = formatRejectedClaim(garbled);
    expect(out.entityLabel).toBe("Nodo causal");
    expect(out.cleanClaim).not.toMatch(/[{}]/);
  });

  it("formats plain-text claims from demo bundles and verifier messages cleanly", () => {
    const plainNode = formatRejectedClaim({
      id: "r-enospc",
      claim: "ReportingService failed due to ENOSPC on /tmp ephemeral storage.",
      reason: "NO_SUPPORTING_EVIDENCE",
      detail: "Historical PM-29 mentions ENOSPC, but zero ENOSPC or /tmp write errors exist in the uploaded logs.",
    });
    expect(plainNode.entityLabel).toBe("Nodo causal");
    expect(plainNode.ruleBadge).toBe("Sin evidencia verificable");
    expect(plainNode.cleanClaim).toBe("ReportingService failed due to ENOSPC on /tmp ephemeral storage.");

    const plainEdge = formatRejectedClaim({
      id: "r-edge-plain",
      claim: "payments-db -> api-gw (direct timeout)",
      reason: "NO_SUPPORTING_EVIDENCE",
      detail: "None of the edge's citations could be verified.",
    });
    expect(plainEdge.entityLabel).toBe("Arista causal");
    expect(plainEdge.cleanClaim).toBe("payments-db → api-gw (direct timeout)");

    const plainCli = formatRejectedClaim({
      id: "r-delete-table",
      claim: "Recreate SessionsTable via aws dynamodb delete-table && aws dynamodb create-table.",
      reason: "UNSAFE_COMMAND",
      detail: "Command chaining and destructive table deletion are prohibited by the runbook verifier.",
    });
    expect(plainCli.entityLabel).toBe("Paso CLI");
    expect(plainCli.ruleBadge).toBe("Comando destructivo bloqueado");
  });
});
