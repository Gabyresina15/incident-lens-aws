import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CausalNode,
  IncidentResult,
  ParsedLogLine,
  RetrievedPostmortem,
  RunbookStep,
  VerifiedCitation,
} from "@incidentlens/contracts";
import {
  BookOpen,
  Copy,
  FileText,
  Info,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { findCorpusPostmortem } from "../data/demos";
import { copyText } from "../lib/clipboard";

interface NodeInspectorProps {
  result: IncidentResult;
  selectedNode: CausalNode | null;
  onSelectNode: (nodeId: string) => void;
}

function HighlightedText({ text, quotes }: { text: string; quotes: string[] }) {
  const activeQuote = quotes.find((q) => q.length > 0 && text.includes(q));
  if (!activeQuote) return <span>{text}</span>;

  const idx = text.indexOf(activeQuote);
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + activeQuote.length);
  const after = text.slice(idx + activeQuote.length);

  return (
    <span>
      {before}
      <mark className="rounded bg-cyan-500/25 px-1 py-0.5 text-cyan-200 ring-1 ring-cyan-400/40">
        {match}
      </mark>
      {after}
    </span>
  );
}

function levelBadge(level: ParsedLogLine["level"]) {
  switch (level) {
    case "FATAL":
      return "bg-rose-500/25 text-rose-200 border-rose-500/50";
    case "ERROR":
      return "bg-rose-500/15 text-rose-300 border-rose-500/35";
    case "WARN":
      return "bg-amber-500/15 text-amber-300 border-amber-500/35";
    case "INFO":
      return "bg-sky-500/15 text-sky-300 border-sky-500/30";
    default:
      return "bg-slate-800 text-slate-300 border-slate-700";
  }
}

export function NodeInspector({ result, selectedNode, onSelectNode }: NodeInspectorProps) {
  const [showAllLogs, setShowAllLogs] = useState(false);
  const [copyState, setCopyState] = useState<{ key: string; ok: boolean } | null>(null);
  const copyTimer = useRef<number | undefined>(undefined);
  const [expandedPmId, setExpandedPmId] = useState<string | null>(null);

  const citationMap = useMemo(
    () => new Map<string, VerifiedCitation>(result.citations.map((c) => [c.id, c])),
    [result.citations],
  );

  const nodeCitations = useMemo(() => {
    if (!selectedNode) return result.citations;
    return selectedNode.citationIds
      .map((id) => citationMap.get(id))
      .filter((c): c is VerifiedCitation => c !== undefined);
  }, [citationMap, result.citations, selectedNode]);

  const nodeLogCitations = useMemo(
    () =>
      nodeCitations.filter(
        (c): c is Extract<VerifiedCitation, { sourceType: "LOG" }> => c.sourceType === "LOG",
      ),
    [nodeCitations],
  );

  const nodePostmortemCitations = useMemo(
    () =>
      nodeCitations.filter(
        (c): c is Extract<VerifiedCitation, { sourceType: "POSTMORTEM" }> =>
          c.sourceType === "POSTMORTEM",
      ),
    [nodeCitations],
  );

  const visibleLogs = useMemo(() => {
    if (showAllLogs || !selectedNode) return result.parsedLogs;
    const citedLineNumbers = new Set(nodeLogCitations.map((c) => c.lineNumber));
    const filtered = result.parsedLogs.filter((l) => citedLineNumbers.has(l.lineNumber));
    return filtered.length > 0 ? filtered : result.parsedLogs;
  }, [nodeLogCitations, result.parsedLogs, selectedNode, showAllLogs]);

  const quotesByLine = useMemo(() => {
    const map = new Map<number, string[]>();
    const activeSet = selectedNode ? nodeLogCitations : result.citations.filter((c): c is Extract<VerifiedCitation, { sourceType: "LOG" }> => c.sourceType === "LOG");
    for (const cit of activeSet) {
      const list = map.get(cit.lineNumber) ?? [];
      list.push(cit.quote);
      map.set(cit.lineNumber, list);
    }
    return map;
  }, [nodeLogCitations, result.citations, selectedNode]);

  const matchedPostmortems = useMemo(() => {
    const nodePmIds = new Set(nodePostmortemCitations.map((c) => c.postmortemId));
    const sorted = [...result.retrievedPostmortems].sort((a, b) => {
      const aMatch = nodePmIds.has(a.id) ? 1 : 0;
      const bMatch = nodePmIds.has(b.id) ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
      return b.rrfScore - a.rrfScore;
    });
    return sorted.map((pm) => ({
      pm,
      isNodeLinked: nodePmIds.has(pm.id),
      quotes: nodePostmortemCitations.filter((c) => c.postmortemId === pm.id).map((c) => c.quote),
    }));
  }, [nodePostmortemCitations, result.retrievedPostmortems]);

  const runbookSteps = useMemo(() => {
    if (!result.runbook) return [];
    const nodeCitSet = new Set(selectedNode?.citationIds ?? []);
    return result.runbook.steps.map((step) => ({
      step,
      isNodeLinked:
        selectedNode !== null && step.citationIds.some((id) => nodeCitSet.has(id)),
    }));
  }, [result.runbook, selectedNode]);

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const abstained = result.status === "INSUFFICIENT_EVIDENCE";

  const handleCopy = async (key: string, command: string) => {
    const ok = await copyText(command);
    window.clearTimeout(copyTimer.current);
    setCopyState({ key, ok });
    // The failure notice stays longer so there is time to read it.
    copyTimer.current = window.setTimeout(() => setCopyState(null), ok ? 2_000 : 4_000);
  };

  return (
    <aside className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden h-[600px]">
      {/* Node Header & Quick Selector */}
      <div className="border-b border-slate-800 bg-slate-950/80 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-400">
                Synchronized Node Inspector
              </span>
              {selectedNode && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 border border-slate-700">
                  {selectedNode.service}
                </span>
              )}
            </div>
            <h2 className="text-sm font-semibold text-slate-100 truncate mt-0.5">
              {selectedNode ? selectedNode.label : "All Incident Evidence"}
            </h2>
          </div>

          {result.causalGraph.nodes.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {result.causalGraph.nodes.map((node) => (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => onSelectNode(node.id)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium border transition cursor-pointer ${
                    selectedNode?.id === node.id
                      ? node.role === "ROOT_CAUSE"
                        ? "border-rose-500/70 bg-rose-500/20 text-rose-200"
                        : "border-cyan-500/60 bg-cyan-500/20 text-cyan-200"
                      : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {node.service}
                </button>
              ))}
            </div>
          )}
        </div>

        {selectedNode?.summary && (
          <p className="mt-2 text-xs text-slate-300 leading-relaxed bg-slate-900/80 rounded-lg border border-slate-800/80 px-2.5 py-2">
            {selectedNode.summary}
          </p>
        )}
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-5">
        {/* 1. Highlighted Verbatim Log Lines */}
        <section>
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-1.5">
              <FileText className="h-4 w-4 text-cyan-400" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                1. Verbatim Log Evidence ({visibleLogs.length})
              </h3>
            </div>
            {selectedNode && result.parsedLogs.length > visibleLogs.length && (
              <button
                type="button"
                onClick={() => setShowAllLogs((prev) => !prev)}
                className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                {showAllLogs ? "Filter to node citations" : `Show all ${result.parsedLogs.length} lines`}
              </button>
            )}
            {showAllLogs && (
              <button
                type="button"
                onClick={() => setShowAllLogs(false)}
                className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                Filter to node citations
              </button>
            )}
          </div>

          {visibleLogs.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
              No verbatim log lines tied directly to this node.
            </div>
          ) : (
            <div className="space-y-1.5">
              {visibleLogs.map((log) => {
                const quotes = quotesByLine.get(log.lineNumber) ?? [];
                const isCited = quotes.length > 0;
                return (
                  <div
                    key={log.lineNumber}
                    className={`rounded-lg border px-2.5 py-2 font-mono text-[11px] leading-relaxed ${
                      isCited
                        ? "border-cyan-500/40 bg-slate-950"
                        : "border-slate-800/80 bg-slate-950/60 opacity-85"
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-cyan-300 border border-slate-700">
                        L{log.lineNumber}
                      </span>
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${levelBadge(log.level)}`}>
                        {log.level}
                      </span>
                      {log.service && (
                        <span className="text-[10px] text-slate-400">{log.service}</span>
                      )}
                      {isCited && (
                        <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-emerald-400">
                          <ShieldCheck className="h-3 w-3" />
                          Cited
                        </span>
                      )}
                    </div>
                    <div className="text-slate-200 break-all">
                      <HighlightedText text={log.raw} quotes={quotes} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 2. Matched Historical Postmortem(s) */}
        <section>
          <div className="flex items-center gap-1.5 mb-2">
            <BookOpen className="h-4 w-4 text-violet-400" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              2. Matched Historical Postmortems ({matchedPostmortems.length})
            </h3>
          </div>

          {matchedPostmortems.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
              No historical postmortems matched in Hybrid RAG.
            </div>
          ) : (
            <div className="space-y-2">
              {matchedPostmortems.map(({ pm, isNodeLinked, quotes }: { pm: RetrievedPostmortem; isNodeLinked: boolean; quotes: string[] }) => {
                const corpusPm = findCorpusPostmortem(pm.id);
                const isExpanded = expandedPmId === pm.id;
                return (
                  <div
                    key={pm.id}
                    className={`rounded-lg border p-3 ${
                      isNodeLinked
                        ? "border-violet-500/45 bg-violet-950/15"
                        : "border-slate-800 bg-slate-950/60"
                    }`}
                  >
                    {abstained && (
                      <div className="mb-2 inline-block rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                        Candidate only · Not used (abstained)
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-violet-500/20 border border-violet-500/40 px-2 py-0.5 font-mono text-[11px] font-bold text-violet-200">
                          #{pm.id}
                        </span>
                        {isNodeLinked && !abstained && (
                          <span className="rounded bg-emerald-500/15 border border-emerald-500/35 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                            Node Citation
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[11px]">
                        <span className="rounded bg-slate-900 border border-slate-700 px-2 py-0.5 text-cyan-300">
                          RRF {pm.rrfScore.toFixed(2)} ({Math.round(pm.rrfScore * 100)}%)
                        </span>
                        {pm.denseRank !== undefined && pm.lexicalRank !== undefined && (
                          <span className="text-slate-400">
                            dense #{pm.denseRank} · lex #{pm.lexicalRank}
                          </span>
                        )}
                      </div>
                    </div>

                    <h4 className="text-xs font-semibold text-slate-100 mt-1.5">{pm.title}</h4>
                    <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                      <HighlightedText text={pm.excerpt} quotes={quotes} />
                    </p>

                    {corpusPm && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={() => setExpandedPmId(isExpanded ? null : pm.id)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-300 hover:text-violet-200 cursor-pointer"
                        >
                          <Info className="h-3 w-3" />
                          {isExpanded ? "Hide corpus postmortem details" : "View corpus tags & symptoms"}
                        </button>
                        {isExpanded && (
                          <div className="mt-2 rounded-md border border-slate-800 bg-slate-950/90 p-2.5 text-[11px] space-y-1.5">
                            <div className="flex flex-wrap gap-1">
                              {corpusPm.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                                >
                                  {tag}
                                </span>
                              ))}
                            </div>
                            <ul className="list-disc pl-4 text-slate-300 space-y-0.5">
                              {corpusPm.symptoms.map((sym) => (
                                <li key={sym}>{sym}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 3. Verified CLI Runbook Commands */}
        <section>
          <div className="flex items-center gap-1.5 mb-2">
            <Terminal className="h-4 w-4 text-emerald-400" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              3. Verified CLI Runbook Commands
            </h3>
          </div>

          {!result.runbook ? (
            <div className="rounded-lg border border-amber-500/35 bg-amber-950/15 p-3 text-xs text-amber-200 flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />
              <span>
                No CLI runbook emitted — verification abstained due to insufficient grounded evidence.
              </span>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-300">{result.runbook.title}</div>
              {runbookSteps.map(({ step, isNodeLinked }: { step: RunbookStep; isNodeLinked: boolean }) => {
                const key = `step-${step.order}`;
                const copied = copyState?.key === key && copyState.ok;
                const copyFailed = copyState?.key === key && !copyState.ok;
                return (
                  <div
                    key={step.order}
                    className={`rounded-lg border p-2.5 ${
                      isNodeLinked
                        ? "border-emerald-500/45 bg-emerald-950/15"
                        : "border-slate-800 bg-slate-950/70"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-800 text-[10px] font-bold text-slate-200">
                          {step.order}
                        </span>
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {step.title}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {isNodeLinked && (
                          <span className="rounded bg-cyan-500/20 border border-cyan-500/40 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200">
                            Matches Node
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                            step.readOnly
                              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                              : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                          }`}
                        >
                          <Lock className="h-2.5 w-2.5" />
                          {step.readOnly ? "Read-Only" : "Mutating"}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-start justify-between gap-2 rounded-md border border-slate-800 bg-slate-900/90 p-2">
                      <code className="select-all font-mono text-[11px] text-emerald-300 break-all">
                        {step.command}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopy(key, step.command)}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-200 hover:bg-slate-700 transition cursor-pointer"
                        title="Copy AWS CLI command"
                      >
                        {copied ? (
                          <span className="text-emerald-300">Copied ✓</span>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copy
                          </>
                        )}
                      </button>
                    </div>
                    {copyFailed && (
                      <p role="alert" className="mt-1.5 text-[11px] text-amber-300">
                        Copy failed. Click the command to select it, then copy it manually.
                      </p>
                    )}

                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                      <span className="inline-flex items-center gap-1 text-emerald-400">
                        <ShieldCheck className="h-3 w-3" />
                        Verified
                      </span>
                      <span>·</span>
                      {step.citationIds.map((cid) => (
                        <code
                          key={cid}
                          className="rounded bg-slate-900 border border-slate-800 px-1.5 py-0.5 text-slate-300"
                        >
                          {cid}
                        </code>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
