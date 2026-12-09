const stepNames = new Set([
  "alert-routes-example",
  "alert-routes-single-vm",
  "application-build",
  "beta-build",
  "beta-spec-coverage",
  "canvas-chromium",
  "chromium-beta-mobile-survey-source",
  "ci-runtime-tests",
  "collector-example",
  "collector-single-vm",
  "core-build",
  "dependency-audit",
  "docker-context",
  "format",
  "grafana-dashboard",
  "install",
  "lint",
  "lint-build",
  "migrate",
  "migrate-repeat",
  "package-tests",
  "postgres-tests",
  "prometheus-alerts",
  "prometheus-config",
  "prometheus-rules-input",
  "prometheus-single-vm",
  "readiness",
  "scene-chromium",
  "server-build",
  "server-startup",
  "server-tests",
  "smoke-support",
  "third-party-notices",
  "toolchain",
  "tracing",
  "typecheck",
  "webkit-beta-mobile-survey-source",
  "whitespace",
  "workspace-static",
]);
const coreBrowser =
  /^core-(?:chromium|firefox|chromium-mobile|webkit-mobile|business|control|local-admin)$/u;
const betaBrowser =
  /^(?:chromium-beta|firefox-beta|chromium-beta-mobile|webkit-beta-mobile)-(?:smoke|main|translation|suggestions|text-recovery|text-remaining|visual-import)$/u;
const stepStart = /^--- ([a-z][a-z-]{0,63}) ---$/u;
const stepFinish = /^([a-z][a-z-]{0,63}) completed in (\d{1,6})s \(exit (\d{1,3})\)$/u;
const maxMarkerLength = 160;

// Worker output supplies bounded display metadata only. The host worker exit determines CI status.
export function observeWorkerStages(update) {
  const steps = new Map();
  let active;
  let line = "";
  let oversized = false;

  function accept(raw) {
    const text = raw.replace(/\r$/u, "");
    const begin = stepStart.exec(text)?.[1];
    if (begin && !steps.has(begin)) {
      if (!stepNames.has(begin) && !coreBrowser.test(begin) && !betaBrowser.test(begin)) return;
      active = { name: begin, seconds: null, status: null };
      steps.set(begin, active);
      update([...steps.values()]);
      return;
    }
    const finish = stepFinish.exec(text);
    if (!finish || !active || finish[1] !== active.name || Number(finish[3]) > 255) return;
    active.seconds = Number(finish[2]);
    active.status = Number(finish[3]);
    active = undefined;
    update([...steps.values()]);
  }

  return (chunk) => {
    const parts = chunk.toString("utf8").split("\n");
    for (const [index, part] of parts.entries()) {
      if (line.length + part.length > maxMarkerLength) oversized = true;
      if (!oversized) line += part;
      if (index < parts.length - 1) {
        if (!oversized) accept(line);
        line = "";
        oversized = false;
      }
    }
  };
}
