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
import { findCorpusPostmortem } from "../lib/corpus";
import { copyText } from "../lib/clipboard";
import { parsePostmortemExcerpt } from "../lib/postmortemParser";

interface NodeInspectorProps {
  result: IncidentResult;
  selectedNode: CausalNode | null;
  onSelectNode: (nodeId: string) => void;
  onOpenAuditDrawer: () => void;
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
      <mark className="rounded bg-cyan-500/25 px-1 py-0.5 text-cyan-100 ring-1 ring-cyan-400/45">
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
      return "bg-rose-500/15 text-rose-300 border-rose-500/40";
    case "WARN":
      return "bg-amber-500/15 text-amber-200 border-amber-500/40";
    case "INFO":
      return "bg-sky-500/15 text-sky-200 border-sky-500/35";
    default:
      return "bg-slate-800 text-slate-200 border-slate-700";
  }
}

export function NodeInspector({
  result,
  selectedNode,
  onSelectNode,
  onOpenAuditDrawer,
}: NodeInspectorProps) {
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
    const activeSet = selectedNode
      ? nodeLogCitations
      : result.citations.filter(
          (c): c is Extract<VerifiedCitation, { sourceType: "LOG" }> => c.sourceType === "LOG",
        );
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

  // RRF scores only order the postmortems; they are not a probability or a percentage.
  const relevanceRank = useMemo(() => {
    const byScore = [...result.retrievedPostmortems].sort((a, b) => b.rrfScore - a.rrfScore);
    return new Map(byScore.map((pm, i) => [pm.id, i + 1]));
  }, [result.retrievedPostmortems]);

  const runbookSteps = useMemo(() => {
    if (!result.runbook) return [];
    const nodeCitSet = new Set(selectedNode?.citationIds ?? []);
    return result.runbook.steps.map((step) => ({
      step,
      isNodeLinked: selectedNode !== null && step.citationIds.some((id) => nodeCitSet.has(id)),
    }));
  }, [result.runbook, selectedNode]);

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const abstained = result.status === "INSUFFICIENT_EVIDENCE";

  const handleCopy = async (key: string, command: string) => {
    const ok = await copyText(command);
    window.clearTimeout(copyTimer.current);
    setCopyState({ key, ok });
    copyTimer.current = window.setTimeout(() => setCopyState(null), ok ? 2_000 : 4_000);
  };

  return (
    <aside className="flex flex-col rounded-2xl border border-slate-800/90 bg-[#0f1623]/90 overflow-hidden h-[620px]">
      {/* Fixed non-overlapping Node Header (outside scroll container) */}
      <div className="shrink-0 z-20 border-b border-slate-800 bg-[#0b101b] p-4">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                Inspector de Nodo
              </span>
              {selectedNode && (
                <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-200">
                  {selectedNode.service}
                </span>
              )}
            </div>
            <h2 className="text-sm font-semibold text-slate-100 truncate mt-1">
              {selectedNode ? selectedNode.label : "Evidencia general del incidente"}
            </h2>
          </div>

          {result.causalGraph.nodes.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {result.causalGraph.nodes.map((node) => (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => onSelectNode(node.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium border transition cursor-pointer ${
                    selectedNode?.id === node.id
                      ? node.role === "ROOT_CAUSE"
                        ? "border-rose-500/70 bg-rose-500/20 text-rose-200"
                        : "border-cyan-400/60 bg-cyan-500/20 text-cyan-200"
                      : "border-slate-700 bg-slate-900 text-slate-300 hover:text-slate-100"
                  }`}
                >
                  {node.service}
                </button>
              ))}
            </div>
          )}
        </div>

        {selectedNode?.summary && (
          <p className="mt-2.5 rounded-lg border border-slate-800 bg-[#090d16] px-3 py-2 text-xs text-slate-200 leading-relaxed">
            {selectedNode.summary}
          </p>
        )}
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-6">
        {/* 1. Highlighted Verbatim Log Lines */}
        <section>
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-cyan-300" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-100">
                1. Evidencia literal en logs ({visibleLogs.length})
              </h3>
            </div>
            {selectedNode && result.parsedLogs.length > visibleLogs.length && (
              <button
                type="button"
                onClick={() => setShowAllLogs((prev) => !prev)}
                className="text-xs font-medium text-cyan-300 hover:text-cyan-200 cursor-pointer"
              >
                {showAllLogs ? "Filtrar por nodo" : `Ver las ${result.parsedLogs.length} líneas`}
              </button>
            )}
            {showAllLogs && (
              <button
                type="button"
                onClick={() => setShowAllLogs(false)}
                className="text-xs font-medium text-cyan-300 hover:text-cyan-200 cursor-pointer"
              >
                Filtrar por nodo
              </button>
            )}
          </div>

          {visibleLogs.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-[#090d16] p-3 text-xs text-slate-300">
              No hay líneas de log vinculadas directamente a este nodo.
            </div>
          ) : (
            <div className="space-y-2">
              {visibleLogs.map((log) => {
                const quotes = quotesByLine.get(log.lineNumber) ?? [];
                const isCited = quotes.length > 0;
                return (
                  <div
                    key={log.lineNumber}
                    className={`rounded-xl border px-3 py-2.5 font-mono text-xs leading-relaxed ${
                      isCited
                        ? "border-cyan-500/40 bg-[#090d16]"
                        : "border-slate-800 bg-[#090d16]/75"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2 mb-1.5">
                      <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-cyan-300">
                        L{log.lineNumber}
                      </span>
                      <span className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${levelBadge(log.level)}`}>
                        {log.level}
                      </span>
                      {log.service && (
                        <span className="text-[11px] text-slate-300">{log.service}</span>
                      )}
                      {isCited && (
                        <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-sans font-medium text-emerald-300">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Citada
                        </span>
                      )}
                    </div>
                    <div className="text-slate-100 break-words">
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
          <div className="flex items-center gap-2 mb-2.5">
            <BookOpen className="h-4 w-4 text-violet-300" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-100">
              2. Postmortems históricos ({matchedPostmortems.length})
            </h3>
          </div>

          {matchedPostmortems.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-[#090d16] p-3 text-xs text-slate-300">
              No se recuperaron postmortems históricos en Hybrid RAG.
            </div>
          ) : (
            <div className="space-y-2.5">
              {matchedPostmortems.map(({ pm, isNodeLinked, quotes }: { pm: RetrievedPostmortem; isNodeLinked: boolean; quotes: string[] }) => {
                const corpusPm = findCorpusPostmortem(pm.id);
                const parsed = parsePostmortemExcerpt(pm.excerpt, corpusPm);
                const isExpanded = expandedPmId === pm.id;

                return (
                  <div
                    key={pm.id}
                    className={`rounded-xl border p-3.5 ${
                      isNodeLinked
                        ? "border-violet-500/45 bg-violet-950/15"
                        : "border-slate-800 bg-[#090d16]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md border border-violet-500/45 bg-violet-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-violet-200">
                          #{pm.id}
                        </span>
                        {parsed.service && (
                          <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-200">
                            {parsed.service}
                          </span>
                        )}
                        {isNodeLinked && !abstained && (
                          <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
                            Cita del nodo
                          </span>
                        )}
                      </div>
                      <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-cyan-300">
                        Relevancia relativa: #{relevanceRank.get(pm.id)} de {relevanceRank.size}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-md border border-slate-700 bg-slate-900/90 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                        Contexto histórico · no comandos verificados
                      </span>
                      {abstained && (
                        <span className="inline-flex items-center rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                          Solo candidato · no usado
                        </span>
                      )}
                    </div>

                    <h4 className="text-xs font-semibold text-slate-100 mt-2">{pm.title}</h4>
                    <p className="text-xs text-slate-300 mt-1 leading-relaxed line-clamp-3">
                      <HighlightedText text={parsed.summary} quotes={quotes} />
                    </p>

                    {parsed.hasExtraDetails && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          onClick={() => setExpandedPmId(isExpanded ? null : pm.id)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-300 hover:text-violet-200 cursor-pointer"
                        >
                          <Info className="h-3.5 w-3.5" />
                          {isExpanded ? "Ocultar referencia histórica" : "Ver referencia histórica completa"}
                        </button>
                        {isExpanded && (
                          <div className="mt-2.5 rounded-lg border border-slate-800 bg-[#0b101b] p-3 text-xs space-y-2">
                            {parsed.symptoms && (
                              <p className="text-slate-300 leading-relaxed">
                                <span className="font-semibold text-slate-100">Síntomas: </span>
                                {parsed.symptoms}
                              </p>
                            )}
                            {parsed.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {parsed.tags.map((tag) => (
                                  <span
                                    key={tag}
                                    className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-300"
                                  >
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            )}
                            <p className="text-[11px] text-slate-300 font-mono leading-relaxed break-words border-t border-slate-800 pt-2">
                              <HighlightedText text={pm.excerpt} quotes={quotes} />
                            </p>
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
          <div className="flex items-center gap-2 mb-2.5">
            <Terminal className="h-4 w-4 text-emerald-300" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-100">
              3. Runbook CLI Verificado
            </h3>
          </div>

          {!result.runbook ? (
            <div className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-3.5 text-xs text-amber-100 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="h-4 w-4 shrink-0 text-amber-300 mt-0.5" />
                <p className="leading-relaxed">
                  {result.status === "DIAGNOSED"
                    ? "Diagnóstico verificado, sin comandos CLI emitidos (el guardrail descartó pasos sin citas verificables o inseguros)."
                    : "Sin comandos CLI emitidos — evidencia insuficiente para proponer remediación segura."}
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenAuditDrawer}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/45 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 transition cursor-pointer"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                Abrir Audit Guard ({result.rejectedClaims.length} descartadas)
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="text-xs font-medium text-slate-200">{result.runbook.title}</div>
              {runbookSteps.map(({ step, isNodeLinked }: { step: RunbookStep; isNodeLinked: boolean }) => {
                const key = `step-${step.order}`;
                const copied = copyState?.key === key && copyState.ok;
                const copyFailed = copyState?.key === key && !copyState.ok;
                return (
                  <div
                    key={step.order}
                    className={`rounded-xl border p-3 ${
                      isNodeLinked
                        ? "border-emerald-500/45 bg-emerald-950/15"
                        : "border-slate-800 bg-[#090d16]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-800 text-[11px] font-bold text-slate-100">
                          {step.order}
                        </span>
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {step.title}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {isNodeLinked && (
                          <span className="rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[11px] font-semibold text-cyan-200">
                            Del nodo
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                            step.readOnly
                              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                              : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                          }`}
                        >
                          <Lock className="h-3 w-3" />
                          {step.readOnly ? "Read-Only" : "Mutating"}
                        </span>
                      </div>
                    </div>

                    {/* 1-line horizontal scroll CLI block with top-right Copy button */}
                    <div className="flex items-start gap-2 rounded-lg border border-slate-800 bg-[#0b101b] p-2.5">
                      <div className="flex-1 min-w-0 overflow-x-auto pb-1">
                        <code className="select-all whitespace-nowrap font-mono text-xs text-emerald-300">
                          {step.command}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopy(key, step.command)}
                        className="inline-flex shrink-0 self-start items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-100 hover:bg-slate-700 transition cursor-pointer"
                        title="Copiar comando AWS CLI"
                        aria-label={`Copiar comando del paso ${step.order}`}
                      >
                        {copied ? (
                          <span className="text-emerald-300">Copiado ✓</span>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Copy
                          </>
                        )}
                      </button>
                    </div>

                    {copyFailed && (
                      <p role="alert" className="mt-1.5 text-xs text-amber-300">
                        No se pudo copiar automáticamente. Haz clic en el comando para seleccionarlo.
                      </p>
                    )}

                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300">
                      {step.readOnly ? (
                        <span className="inline-flex items-center gap-1 text-emerald-300 font-medium">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Verificado
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          No verificado: modifica recursos
                        </span>
                      )}
                      <span>·</span>
                      {step.citationIds.map((cid) => (
                        <code
                          key={cid}
                          className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-slate-200"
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
