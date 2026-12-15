import { Play } from "lucide-react";
import { EXAMPLES, type Example } from "../data/examples";

export function StartScreen({ onSelectExample }: { onSelectExample: (example: Example) => void }) {
  return (
    <section
      aria-label="Pantalla inicial"
      className="rounded-2xl border border-slate-800 bg-[#0f1623] px-5 py-10 text-center space-y-4"
    >
      <h1 className="text-lg sm:text-xl font-bold text-slate-100">
        Diagnosticá un incidente con citas que podés verificar
      </h1>
      <p className="mx-auto max-w-2xl text-xs sm:text-sm text-slate-300 leading-relaxed">
        Probá con logs reales. Cada ejemplo completa el formulario y el análisis corre en vivo en AWS:
        no hay resultados precargados.
      </p>
      <div className="mx-auto grid max-w-3xl gap-2.5 text-left">
        {EXAMPLES.map((example) => (
          <button
            key={example.id}
            type="button"
            onClick={() => onSelectExample(example)}
            className="flex items-start gap-3 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 hover:border-cyan-400/60 hover:bg-slate-800 cursor-pointer"
          >
            <Play className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-100">{example.label}</span>
              <span className="block text-[11px] text-slate-400">Fuente: {example.source}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
