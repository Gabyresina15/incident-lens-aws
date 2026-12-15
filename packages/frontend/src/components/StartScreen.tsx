import { Play, UploadCloud } from "lucide-react";
import { DEMO_PRESETS, type DemoBundle } from "../data/demos";

interface StartScreenProps {
  hasLiveApi: boolean;
  onTrySample: () => void;
  onSelectPreset: (bundle: DemoBundle) => void;
}

export function StartScreen({ hasLiveApi, onTrySample, onSelectPreset }: StartScreenProps) {
  return (
    <section
      aria-label="Pantalla inicial"
      className="rounded-2xl border border-slate-800 bg-[#0f1623] px-5 py-12 text-center space-y-4"
    >
      <h1 className="text-lg sm:text-xl font-bold text-slate-100">
        Diagnosticá un incidente con citas que podés verificar
      </h1>
      <p className="mx-auto max-w-2xl text-xs sm:text-sm text-slate-300 leading-relaxed">
        Pegá líneas de log y obtené un grafo causal respaldado por citas literales, o una abstención
        si la evidencia no alcanza.
      </p>

      {hasLiveApi && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={onTrySample}
            className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-5 py-2.5 text-sm font-bold text-slate-950 hover:bg-cyan-300 cursor-pointer"
          >
            <UploadCloud className="h-4 w-4" />
            Probar con logs reales
          </button>
          <p className="text-[11px] text-slate-400">
            Abre el formulario con líneas de log de prueba. El análisis corre en vivo en AWS.
          </p>
        </div>
      )}

      <div className="pt-4 border-t border-slate-800 space-y-2">
        <p className="text-xs text-slate-400">
          O mirá un ejemplo ilustrativo, escrito a mano (no es una ejecución):
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {DEMO_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectPreset(preset)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
            >
              <Play className="h-3 w-3" />
              {preset.shortLabel}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
