import assert from "node:assert/strict";
import test from "node:test";

import { planPullRequest, prLanes, standardPrLanes } from "./jenkins-plan.mjs";

const base = "a".repeat(40);
const merge = "b".repeat(40);

function file(path, { sha = "c".repeat(40), mode = "100644", type = "blob" } = {}) {
  return { path, sha, mode, type };
}

function tree(...entries) {
  return {
    truncated: false,
    tree: entries.map((entry) => (typeof entry === "string" ? file(entry) : entry)),
  };
}

function plan(changed) {
  return planPullRequest({ base, merge }, (sha) => (sha === base ? tree() : tree(...changed)));
}

test("standard PR checks are sorted and exclude the full browser matrix", () => {
  assert.deepEqual(standardPrLanes, [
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
  assert.deepEqual(prLanes, [...new Set(prLanes)].sort());
  assert.ok(standardPrLanes.every((lane) => prLanes.includes(lane)));
});

test("only the leaves that change between the exact base and merge trees select checks", () => {
  const observed = [];
  const unchanged = file("apps/control/src/shared.ts");
  const directory = file("apps", { type: "tree", mode: "040000" });
  const server = file("apps/server/src/health.ts");
  const plan = planPullRequest({ base, merge }, (sha) => {
    observed.push(sha);
    return sha === base
      ? tree(directory, unchanged, server)
      : tree({ ...directory, sha: "d".repeat(40) }, { ...server, sha: "e".repeat(40) }, unchanged);
  });
  assert.deepEqual(observed, [base, merge]);
  assert.deepEqual(plan, ["server"]);
});

test("documentation and readiness inputs select lightweight validation", () => {
  assert.deepEqual(plan(["README.md", "docs/README.md"]), ["docs"]);
  assert.deepEqual(plan(["docs/evidence/report.md", "docs/runbooks/local-jenkins-ci.md"]), [
    "docs",
    "support",
  ]);
  assert.deepEqual(plan(["docs/release-readiness.json"]), ["docs", "support"]);
  assert.deepEqual(plan(["docs/evidence/new-input.json"]), standardPrLanes);
  assert.deepEqual(plan([]), ["docs"]);
});

test("runtime changes select the relevant unit, integration, and smoke checks", () => {
  assert.deepEqual(plan(["apps/server/src/redis.ts"]), ["server"]);
  assert.deepEqual(plan(["apps/server/test/multi-writer.test.ts"]), ["server"]);
  for (const path of [
    "packages/db/migrations/001_initial.sql",
    "packages/control-plane/src/main.ts",
    "infra/postgres/001-runtime-role.sql",
  ]) {
    assert.deepEqual(plan([path]), ["control", "db", "server"], path);
  }
  for (const packageName of ["contracts", "experience", "game-engine", "insights"]) {
    assert.deepEqual(plan([`packages/${packageName}/src/index.ts`]), [
      "beta-smoke",
      "control",
      "core-smoke",
      "db",
      "server",
      "web",
    ]);
  }
  assert.deepEqual(plan(["packages/rehearsal/src/index.ts"]), ["beta-smoke", "web"]);
  assert.deepEqual(plan(["apps/web/app/page.tsx"]), ["core-smoke", "web"]);
  assert.deepEqual(plan(["apps/web/app/product/[slug]/page.tsx"]), ["core-smoke", "web"]);
  assert.deepEqual(
    plan(["apps/web/components/public-home.tsx", "apps/web/lib/public-product-content.ts"]),
    ["core-smoke", "web"],
  );
  assert.deepEqual(plan(["apps/web/app/presentation/[id]/page.tsx"]), ["beta-smoke", "web"]);
  assert.deepEqual(plan(["apps/web/app/layout.tsx", "apps/web/app/globals.css"]), [
    "beta-smoke",
    "core-smoke",
    "web",
  ]);
  assert.deepEqual(plan(["apps/control/app/page.tsx"]), ["control", "control-browser"]);
  assert.deepEqual(plan(["apps/web/lib/round.test.ts", "apps/control/test/ready.test.tsx"]), [
    "control",
    "web",
  ]);
  assert.deepEqual(plan(["apps/web/test-utils/locales.ts"]), ["beta-smoke", "web"]);
});

test("live Round UI changes run core smoke without selecting Presentation routes", () => {
  for (const path of [
    "apps/web/app/host/setup/[quizId]/page.tsx",
    "apps/web/app/host/[sessionId]/page.tsx",
    "apps/web/app/play/[sessionId]/page.tsx",
    "apps/web/app/present/[sessionId]/page.tsx",
    "apps/web/app/report/[id]/page.tsx",
  ]) {
    assert.deepEqual(plan([path]), ["core-smoke", "web"], path);
  }
  for (const path of [
    "apps/web/components/join-access.tsx",
    "apps/web/components/qna-panel.tsx",
    "apps/web/lib/join-url.ts",
  ]) {
    assert.deepEqual(plan([path]), ["beta-smoke", "core-smoke", "web"], path);
  }
  assert.deepEqual(plan(["apps/web/app/presentation-session/[id]/page.tsx"]), [
    "beta-smoke",
    "web",
  ]);
});

test("browser test trees and Playwright configs select their corresponding lane", () => {
  const browserChanges = [
    ["core-tests", "tests/e2e", "playwright.config.ts"],
    ["business-browser", "tests/business-e2e", "playwright.business.config.ts"],
    ["control-browser", "tests/control-e2e", "playwright.control.config.ts"],
    ["admin-browser", "tests/local-admin-e2e", "playwright.local-admin.config.ts"],
    ["scene-browser", "tests/presentation-scene-e2e", "playwright.presentation-scene.config.ts"],
    ["canvas-browser", "tests/canvas-e2e", "playwright.canvas.config.ts"],
    ["compose-browser", "tests/compose-e2e", "playwright.compose.config.ts"],
  ];
  for (const [lane, directory, config] of browserChanges) {
    assert.deepEqual(plan([`${directory}/sample.spec.ts`]), [lane]);
    assert.deepEqual(plan([config]), [lane]);
  }
  assert.deepEqual(plan(["tests/aws-staging-e2e/smoke.spec.ts", "playwright.guides.config.ts"]), [
    "support",
  ]);
  assert.deepEqual(
    plan(["tests/support/ci-efficiency.test.ts", "infra/observability/prometheus.yml"]),
    ["infra", "support"],
  );
  assert.deepEqual(plan(["scripts/ci/jenkins-plan.mjs", "scripts/ci/setup-jenkins-local.sh"]), [
    "support",
  ]);
  assert.deepEqual(plan([".github/workflows/ci.yml", "scripts/ops/release-acceptance.mjs"]), [
    "support",
  ]);
  assert.deepEqual(plan(["apps/server/Dockerfile"]), ["infra", "server"]);
  assert.deepEqual(plan(["tests/support/creator-auth.ts"]), [
    "beta-smoke",
    "core-smoke",
    "support",
  ]);
});

test("added and modified beta specs select focused browser checks", () => {
  const path = "tests/beta-e2e/round-brief-generation.spec.ts";
  assert.ok(prLanes.includes("beta-specs"));
  assert.deepEqual(plan([path]), ["beta-specs"]);
  assert.deepEqual(
    planPullRequest({ base, merge }, (sha) =>
      sha === base ? tree(path) : tree(file(path, { sha: "d".repeat(40) })),
    ),
    ["beta-specs"],
  );
});

test("Round question revisions select focused beta and retain source-driven checks", () => {
  assert.deepEqual(
    plan([
      "apps/server/src/round-question-proposal.ts",
      "apps/server/test/round-brief-generation-routes.test.ts",
      "apps/web/app/create/ai/round-question-proposal.tsx",
      "docs/ai-product-backlog-2026-12.md",
      "packages/contracts/src/index.ts",
      "packages/contracts/test/round-brief-generation.test.ts",
      "tests/beta-e2e/round-brief-generation.spec.ts",
    ]),
    ["beta-smoke", "beta-specs", "control", "core-smoke", "db", "docs", "server", "web"],
  );
});

test("beta config, fixtures, and unclassifiable paths keep the full beta suite", () => {
  const spec = "tests/beta-e2e/round-brief-generation.spec.ts";
  for (const path of [
    "playwright.beta.config.ts",
    "tests/beta-e2e/auth-setup.ts",
    "tests/beta-e2e/sign-in.ts",
    "scripts/presentation-visual-import-fixture.ts",
    "tests/beta-e2e/fixtures/nested.spec.ts",
    "tests/beta-e2e/unsafe[1].spec.ts",
    "tests/beta-e2e/Round.spec.ts",
  ]) {
    assert.deepEqual(
      plan([spec, path, "apps/web/app/create/ai/page.tsx"]),
      ["beta-tests", "web"],
      path,
    );
  }
});

test("a deleted beta spec keeps the full beta suite when another spec is added", () => {
  assert.deepEqual(
    planPullRequest({ base, merge }, (sha) =>
      sha === base
        ? tree("tests/beta-e2e/removed.spec.ts")
        : tree("tests/beta-e2e/added.spec.ts", "apps/web/app/create/ai/page.tsx"),
    ),
    ["beta-tests", "web"],
  );
});

test("removed and added paths both count when a rename crosses lanes", () => {
  const plan = planPullRequest({ base, merge }, (sha) =>
    sha === base
      ? tree("apps/control/app/before.tsx")
      : tree("apps/web/app/after.tsx", "tests/beta-e2e/new.spec.ts"),
  );
  assert.deepEqual(plan, ["beta-smoke", "beta-specs", "control", "control-browser", "web"]);
});

test("an executable bit change is included even when file content is unchanged", () => {
  const path = "apps/server/src/entry.sh";
  const plan = planPullRequest({ base, merge }, (sha) =>
    sha === base ? tree(file(path)) : tree(file(path, { mode: "100755" })),
  );
  assert.deepEqual(plan, ["server"]);
});

test("global and unknown changes widen coverage without dropping direct browser checks", () => {
  for (const path of [
    "pnpm-lock.yaml",
    "package.json",
    "tsconfig.base.json",
    "scripts/build/browser.mjs",
    "scripts/test-browser.mjs",
    "new-root/input.ts",
  ]) {
    assert.deepEqual(plan([path]), standardPrLanes, path);
  }
  assert.deepEqual(
    plan(["pnpm-lock.yaml", "tests/canvas-e2e/sample.spec.ts"]),
    [...standardPrLanes, "canvas-browser"].sort(),
  );
  assert.deepEqual(
    plan(["pnpm-lock.yaml", "playwright.config.ts"]),
    [...standardPrLanes.filter((lane) => lane !== "core-smoke"), "core-tests"].sort(),
  );
});

test("retrying an unavailable merge tree still selects the changed specialist suite", () => {
  for (const unavailable of [new Error("API timeout"), { truncated: true, tree: [] }]) {
    const observed = [];
    const result = planPullRequest({ base, merge }, (sha) => {
      observed.push(sha);
      if (sha === base) return tree();
      if (observed.length === 2) {
        if (unavailable instanceof Error) throw unavailable;
        return unavailable;
      }
      return tree("tests/canvas-e2e/board.spec.ts");
    });
    assert.deepEqual(result, ["canvas-browser"]);
    assert.deepEqual(observed, [base, merge, merge]);
  }
});

test("permanently missing, truncated, or malformed tree metadata fails planning", () => {
  const invalidTrees = [
    undefined,
    { tree: [] },
    { truncated: true, tree: [file("README.md")] },
    { truncated: false, tree: null },
    tree(file("README.md", { sha: "invalid" })),
    tree(file("README.md", { mode: "040000" })),
    tree("README.md", "README.md"),
    tree("docs", "docs/release-readiness.json"),
  ];
  for (const invalid of invalidTrees) {
    assert.throws(
      () => planPullRequest({ base, merge }, (sha) => (sha === base ? tree() : invalid)),
      { message: /complete Git tree/ },
    );
  }
  let attempts = 0;
  assert.throws(
    () =>
      planPullRequest({ base, merge }, () => {
        attempts++;
        throw new Error("API timeout");
      }),
    { message: /complete Git tree/ },
  );
  assert.equal(attempts, 2);
  assert.throws(
    () => planPullRequest({ base: "main", merge }, () => assert.fail("a SHA is required")),
    { message: /commit SHAs/ },
  );
});

test("unsafe tree paths fail planning", () => {
  for (const path of [
    "",
    "/docs/x.md",
    "docs/../README.md",
    "docs//x.md",
    "docs/x.md/",
    "docs/.git/x.md",
    "docs\\x.md",
    "docs/line\nbreak.md",
  ]) {
    assert.throws(() => plan([path]), { message: /complete Git tree/ }, path);
  }
});

test("changing a symlink or submodule adds standard checks without losing specialist checks", () => {
  const symlink = file("docs/linked.md", { mode: "120000" });
  assert.deepEqual(plan([symlink]), standardPrLanes);
  assert.deepEqual(
    plan([file("tests/canvas-e2e/linked.spec.ts", { mode: "120000" })]),
    [...standardPrLanes, "canvas-browser"].sort(),
  );
  const betaSpec = "tests/beta-e2e/linked.spec.ts";
  const betaSymlink = file(betaSpec, { mode: "120000" });
  const fullBetaLanes = [...standardPrLanes.filter((lane) => lane !== "beta-smoke"), "beta-tests"];
  assert.deepEqual(plan([betaSymlink]), fullBetaLanes.sort());
  assert.deepEqual(
    planPullRequest({ base, merge }, (sha) => (sha === base ? tree(betaSymlink) : tree(betaSpec))),
    fullBetaLanes,
  );
  assert.deepEqual(
    plan([file("vendor/repo", { mode: "160000", type: "commit" })]),
    standardPrLanes,
  );
  assert.deepEqual(
    planPullRequest({ base, merge }, (sha) =>
      sha === base ? tree(symlink) : tree(symlink, "docs/updated.md"),
    ),
    ["docs"],
  );
});
