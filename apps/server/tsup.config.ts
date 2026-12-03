import { defineConfig } from "tsup";

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/jobs.ts",
    "src/migrate.ts",
    "src/config-check.ts",
    "src/authoring-ai-reconcile.ts",
    "src/staging-capacity-provision.ts",
    "src/source-extraction.ts",
    "src/source-extraction-worker.ts",
    "src/presentation-visual-converter.ts",
    "src/presentation-visual-converter-worker.ts",
    "src/session-summary-renderer.ts",
    "src/session-summary-export-worker.ts",
    "src/presentation-static-renderer.ts",
    "src/presentation-static-renderer-core.ts",
    "src/presentation-static-renderer-worker.ts",
  ],
  format: ["esm"],
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: true,
  noExternal: [
    "@openround/contracts",
    "@openround/control-plane",
    "@openround/db",
    "@openround/experience",
    "@openround/game-engine",
    "@openround/insights",
  ],
  // The database package is bundled into the server, but node-postgres must stay
  // external because its CommonJS runtime performs legitimate dynamic requires.
  external: ["pg"],
});
