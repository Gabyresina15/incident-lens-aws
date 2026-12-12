// Bundles every Lambda handler the same way infra/ does (esbuild, CJS, Node 22).
import { build } from "esbuild";

const handlers = ["api", "vision", "retrieve", "diagnose", "verify"];
await build({
  entryPoints: handlers.map((name) => `src/handlers/${name}.ts`),
  outdir: "dist/handlers",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  minify: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  logLevel: "info",
});
