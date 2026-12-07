const shaPattern = /^[0-9a-f]{40}$/;

export const standardPrLanes = Object.freeze([
  "beta-smoke",
  "control",
  "core-smoke",
  "db",
  "dependencies",
  "docs",
  "infra",
  "server",
  "support",
  "web",
]);

const browserPaths = [
  ["admin-browser", "tests/local-admin-e2e/", "playwright.local-admin.config.ts"],
  ["beta-tests", "tests/beta-e2e/", "playwright.beta.config.ts"],
  ["business-browser", "tests/business-e2e/", "playwright.business.config.ts"],
  ["canvas-browser", "tests/canvas-e2e/", "playwright.canvas.config.ts"],
  ["compose-browser", "tests/compose-e2e/", "playwright.compose.config.ts"],
  ["control-browser", "tests/control-e2e/", "playwright.control.config.ts"],
  ["core-tests", "tests/e2e/", "playwright.config.ts"],
  ["scene-browser", "tests/presentation-scene-e2e/", "playwright.presentation-scene.config.ts"],
];

export const prLanes = Object.freeze(
  [...standardPrLanes, "beta-specs", ...browserPaths.map(([lane]) => lane)].sort(),
);

const docsPaths = new Set(["CONTRIBUTING.md", "README.md", "SECURITY.md"]);
const supportPaths = new Set([
  "playwright.aws-staging.config.ts",
  "playwright.demo.config.ts",
  "playwright.guides.config.ts",
  "scripts/ci/setup-jenkins-local.sh",
]);
const integrationLanes = ["server", "db", "control"];
const webLanes = ["web", "beta-smoke"];
const sharedLanes = [...integrationLanes, ...webLanes, "core-smoke"];
const betaSpecPattern = /^tests\/beta-e2e\/[a-z][a-z0-9-]*\.spec\.ts$/u;
const unitTestPattern = /\.test\.[cm]?[jt]sx?$/;
const coreWebRoute =
  /^apps\/web\/app\/(?:page\.tsx$|(?:product|solutions|resources|examples|pricing|help|privacy|terms|join|signin|host|play|present|report)\/)/;
const publicWebComponent =
  /^apps\/web\/(?:components\/(?:public-|site-header\.|site-footer\.)|lib\/public-product-)/;
const sharedWebSources = new Set([
  "apps/web/app/layout.tsx",
  "apps/web/app/globals.css",
  "apps/web/components/join-access.tsx",
  "apps/web/components/qna-panel.tsx",
  "apps/web/components/round-live-theme.module.css",
  "apps/web/lib/join-preflight.ts",
  "apps/web/lib/join-url.ts",
  "apps/web/lib/participant-response.ts",
  "apps/web/lib/realtime.ts",
]);

function lanesForPath(path, previous, current) {
  if (
    path === "docs/release-readiness.json" ||
    path === "docs/implementation-status.md" ||
    /^docs\/(?:evidence|runbooks)\/.+\.md$/.test(path)
  ) {
    return ["docs", "support"];
  }
  if (docsPaths.has(path) || /^docs\/.+\.md$/.test(path)) return ["docs"];

  if (betaSpecPattern.test(path) && current && regular(previous) && regular(current)) {
    return ["beta-specs"];
  }
  const browser = browserPaths.find(
    ([, directory, config]) => path.startsWith(directory) || path === config,
  );
  if (browser) return [browser[0]];
  if (path === "tests/support/creator-auth.ts") return ["support", "core-smoke", "beta-smoke"];
  if (path === "scripts/presentation-visual-import-fixture.ts") return ["beta-tests"];
  if (path === "scripts/test-presentation-scene.mjs") return ["scene-browser"];

  if (path === "apps/server/Dockerfile") return ["infra", "server"];
  if (path === "apps/server/test/fixtures/business-browser-server.ts") {
    return ["server", "business-browser", "control-browser", "admin-browser", "canvas-browser"];
  }
  if (path.startsWith("apps/server/")) return ["server"];
  if (path.startsWith("apps/web/")) {
    if (unitTestPattern.test(path)) return ["web"];
    if (sharedWebSources.has(path)) return [...webLanes, "core-smoke"];
    return coreWebRoute.test(path) || publicWebComponent.test(path)
      ? ["web", "core-smoke"]
      : webLanes;
  }
  if (path.startsWith("apps/control/")) {
    return unitTestPattern.test(path) ? ["control"] : ["control", "control-browser"];
  }

  if (
    /^packages\/(?:db|control-plane)\//.test(path) ||
    path.startsWith("infra/postgres/") ||
    path === "infra/single-vm/postgres-init.sh"
  ) {
    return integrationLanes;
  }
  if (/^packages\/(?:contracts|experience|game-engine|insights)\//.test(path)) return sharedLanes;
  if (path.startsWith("packages/rehearsal/")) return webLanes;

  if (path === "THIRD_PARTY_NOTICES.md" || path === "scripts/generate-third-party-notices.mjs") {
    return ["dependencies"];
  }
  if (path.startsWith("infra/") || /^compose(?:\.[^/]+)?\.ya?ml$/.test(path)) return ["infra"];
  if (
    supportPaths.has(path) ||
    path.startsWith(".github/") ||
    path.startsWith("scripts/ops/") ||
    /^tests\/(?:aws-staging-e2e|demo|load|smoke|support)\//.test(path) ||
    /^scripts\/(?:demo\/|ci\/jenkins-)/.test(path) ||
    path.startsWith("output/")
  ) {
    return ["support"];
  }

  return standardPrLanes;
}

function safePath(path) {
  return (
    typeof path === "string" &&
    !/[\\\p{Cc}]/u.test(path) &&
    path
      .split("/")
      .every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git")
  );
}

const entryTypes = new Map([
  ["040000", "tree"],
  ["100644", "blob"],
  ["100755", "blob"],
  ["120000", "blob"],
  ["160000", "commit"],
]);

function readLeaves(result) {
  if (result?.truncated !== false || !Array.isArray(result.tree)) return null;

  const entries = new Map();
  for (const entry of result.tree) {
    if (
      !safePath(entry?.path) ||
      typeof entry.sha !== "string" ||
      !shaPattern.test(entry.sha) ||
      !entryTypes.has(entry.mode) ||
      entryTypes.get(entry.mode) !== entry.type ||
      entries.has(entry.path)
    ) {
      return null;
    }
    entries.set(entry.path, entry);
  }

  const leaves = new Map();
  for (const [path, entry] of entries) {
    for (
      let slash = path.lastIndexOf("/");
      slash !== -1;
      slash = path.lastIndexOf("/", slash - 1)
    ) {
      const parent = entries.get(path.slice(0, slash));
      if (parent && parent.type !== "tree") return null;
    }
    if (entry.type !== "tree") leaves.set(path, entry);
  }
  return leaves;
}

function regular(entry) {
  return !entry || entry.mode === "100644" || entry.mode === "100755";
}

function requiredLeaves(sha, readTree) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const leaves = readLeaves(readTree(sha));
      if (leaves) return leaves;
    } catch {
      // Retry a transient metadata error once before failing the plan.
    }
  }
  throw new Error(`Could not read a complete Git tree for ${sha} after two attempts.`);
}

export function planPullRequest({ base, merge }, readTree) {
  if (
    typeof base !== "string" ||
    typeof merge !== "string" ||
    !shaPattern.test(base) ||
    !shaPattern.test(merge)
  ) {
    throw new Error("Planning PR checks requires the exact base and merge commit SHAs.");
  }

  const before = requiredLeaves(base, readTree);
  const after = requiredLeaves(merge, readTree);

  const lanes = new Set();
  // Deletions remain in the base tree so a cross-directory rename checks both sides.
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    const previous = before.get(path);
    const current = after.get(path);
    if (previous?.sha === current?.sha && previous?.mode === current?.mode) continue;

    for (const lane of lanesForPath(path, previous, current)) lanes.add(lane);
    if (!regular(previous) || !regular(current)) {
      for (const lane of standardPrLanes) lanes.add(lane);
    }
  }

  if (lanes.has("core-tests")) lanes.delete("core-smoke");
  if (lanes.has("beta-tests")) {
    lanes.delete("beta-smoke");
    lanes.delete("beta-specs");
  }
  return lanes.size ? [...lanes].sort() : ["docs"];
}
