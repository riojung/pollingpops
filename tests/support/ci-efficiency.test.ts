import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = {
  id?: string;
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  "continue-on-error"?: boolean;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
};
type Job = {
  steps: Step[];
  env?: Record<string, string>;
  "runs-on": string;
  "timeout-minutes": number | string;
  "continue-on-error"?: boolean;
  needs?: string[];
  outputs?: Record<string, string>;
  if?: string;
  strategy?: { "fail-fast": boolean; matrix: { project: string[] } };
};
type Workflow = {
  on: Record<string, unknown>;
  concurrency: { group: string; "cancel-in-progress"?: string };
  jobs: Record<string, Job>;
};

async function workflow(name: string) {
  return parse(
    await readFile(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), "utf8"),
  ) as Workflow;
}

function browserMatrixBudget(job: Job, project: string) {
  const budget = job["timeout-minutes"];
  if (typeof budget === "number") return budget;
  // Accept only the literal project comparison used by this budget policy, never arbitrary code.
  const conditional =
    /^\$\{\{\s*matrix\.project\s*==\s*'([^']+)'\s*&&\s*([1-9]\d*)\s*\|\|\s*([1-9]\d*)\s*\}\}$/.exec(
      budget,
    );
  if (!conditional) throw new Error("Unsupported browser matrix timeout expression");
  return Number(project === conditional[1] ? conditional[2] : conditional[3]);
}

describe("CI efficiency without coverage bypasses", () => {
  it("retains hosted CI for main and manual runs and Security for PRs and main", async () => {
    const ci = await workflow("ci");
    const security = await workflow("security");
    expect(Object.keys(ci.jobs).sort()).toEqual([
      "browser-beta",
      "browser-build-beta",
      "browser-build-core",
      "browser-core",
      "browser-smoke",
      "check",
      "postgres-migration",
    ]);
    expect(Object.keys(security.jobs).sort()).toEqual([
      "codeql",
      "dependency-and-secret-review",
      "dependency-review",
      "sbom",
    ]);
    expect(ci.on).toEqual({ workflow_dispatch: null, push: { branches: ["main"] } });
    expect(ci.concurrency).toEqual({ group: "ci-${{ github.event_name }}-${{ github.ref }}" });
    expect(security.on).toHaveProperty("pull_request", null);
    expect(security.on.push).toEqual({ branches: ["main"] });
    expect(security.on).toHaveProperty("schedule");
    expect(security.concurrency.group).toContain("github.event.pull_request.number || github.ref");
    expect(security.concurrency["cancel-in-progress"]).toBe(
      "${{ github.event_name == 'pull_request' }}",
    );
  });

  it("reserves the full hosted checks and Compose qualification for manual runs", async () => {
    const ci = await workflow("ci");
    const productionSmoke = await workflow("production-smoke");
    const full = "github.event_name == 'workflow_dispatch'";
    expect(productionSmoke.on).toEqual({ workflow_dispatch: null });
    expect(ci.jobs.check.if).toBeUndefined();
    for (const job of ["postgres-migration", "browser-build-core", "browser-build-beta"]) {
      expect(ci.jobs[job].if).toBe(`\${{ ${full} }}`);
    }
    for (const job of ["browser-core", "browser-beta"]) {
      expect(ci.jobs[job].if).toBe(`\${{ always() && !cancelled() && ${full} }}`);
    }
    expect(ci.jobs["browser-smoke"].if).toBe(`\${{ always() && ${full} }}`);

    const checks = ci.jobs.check.steps;
    for (const run of [
      "pnpm install --frozen-lockfile",
      "pnpm format:check",
      "pnpm check:docker-context",
      "pnpm lint",
      "pnpm typecheck",
      "pnpm readiness:check",
    ]) {
      const step = checks.find((step) => step.run === run);
      expect(step).toBeDefined();
      expect(step?.if).toBeUndefined();
    }
    for (const command of [
      "Restore application compiler caches",
      "Run bounded package and smoke-support tests",
      "pnpm build",
      "Validate fail-fast hosted production configuration",
      "pnpm smoke:tracing:compiled",
      "Validate Prometheus configuration and alert rules",
      "Validate provisioned Grafana dashboard JSON",
    ]) {
      expect(checks.find((step) => step.name === command || step.run === command)?.if).toBe(
        `\${{ ${full} }}`,
      );
    }
  });

  it("schedules change-aware PR checks and retains the full Jenkins suites", async () => {
    const [controller, scanner, checks] = await Promise.all(
      ["jenkins-init.groovy", "jenkins-pr.mjs", "jenkins-checks.sh"].map((file) =>
        readFile(new URL(`../../scripts/ci/${file}`, import.meta.url), "utf8"),
      ),
    );
    expect(controller).toContain("configureJob('polling-pops-pr-scan', scanCommand");
    expect(controller).toContain("new TimerTrigger('* * * * *')");
    expect(
      controller.indexOf('rm -f -- "$WORKSPACE/ci-artifacts/worker-reports.tar"'),
    ).toBeGreaterThanOrEqual(0);
    expect(
      controller.indexOf('rm -f -- "$WORKSPACE/ci-artifacts/worker-reports.tar"'),
    ).toBeLessThan(controller.indexOf('docker --context "$POLLINGPOPS_DOCKER_CONTEXT" info'));
    expect(scanner).toContain('github("pulls?state=open&per_page=100", "--paginate", "--slurp")');
    expect(scanner).toContain('CI_MODE: "pr"');
    for (const command of [
      "pnpm exec turbo run test --concurrency=2",
      "pnpm test:smoke-support",
      "core_browsers tests chromium firefox chromium-mobile webkit-mobile",
      "beta_browsers tests chromium-beta firefox-beta chromium-beta-mobile webkit-beta-mobile",
    ]) {
      expect(checks).toContain(command);
    }
  });

  it("keeps all primary correctness/build checks after removing canary duplicates", async () => {
    const ci = await workflow("ci");
    const canary = await workflow("ubuntu-26-canary");
    expect(Object.keys(canary.jobs).sort()).toEqual([
      "ubuntu26-image-toolchain",
      "ubuntu26-production-compose",
    ]);
    expect(canary.on).toHaveProperty("pull_request");
    expect(canary.on).toHaveProperty("workflow_dispatch");
    expect(canary.on).toHaveProperty("schedule");
    for (const run of [
      "pnpm format:check",
      "pnpm check:docker-context",
      "pnpm lint",
      "pnpm typecheck",
      "pnpm build",
      "pnpm readiness:check",
      "pnpm smoke:tracing:compiled",
    ]) {
      expect(
        ci.jobs.check.steps.some((step) => step.run === run),
        run,
      ).toBe(true);
    }
    const tests = ci.jobs.check.steps.find((step) =>
      step.run?.includes("pnpm exec turbo run test"),
    );
    expect(tests?.run).toContain(
      "pnpm exec turbo run test --concurrency=2 --filter='!@openround/db' --filter='!@openround/server'",
    );
    expect(tests?.run).toMatch(/^pnpm test:smoke-support$/m);
    expect(tests?.env?.VITEST_MAX_WORKERS).toBe("1");
    const turbo = JSON.parse(
      await readFile(new URL("../../turbo.json", import.meta.url), "utf8"),
    ) as { tasks: { test: { env?: string[] } } };
    expect(turbo.tasks.test.env).toContain("VITEST_MAX_WORKERS");
    const startup = ci.jobs.check.steps.findIndex(
      (step) => step.run === "pnpm check:server-startup",
    );
    expect(startup).toBeGreaterThan(
      ci.jobs.check.steps.findIndex((step) => step.run === "pnpm build"),
    );
    const rootPackage = JSON.parse(
      await readFile(new URL("../../package.json", import.meta.url), "utf8"),
    ) as { scripts: Record<string, string> };
    expect(rootPackage.scripts.check).toMatch(/pnpm build && pnpm check:server-startup$/);
    expect(rootPackage.scripts["check:server-startup"]).toBe(
      "node scripts/build/server-startup.mjs",
    );
    expect(rootPackage.scripts["smoke:tracing:compiled"]).toBe("tsx tests/smoke/tracing.ts");
    expect(rootPackage.scripts["smoke:tracing"]).toBe(
      "pnpm --filter @openround/server build && tsx tests/smoke/tracing.ts",
    );
    expect(
      ci.jobs.check.steps.findIndex((step) => step.run === "pnpm smoke:tracing:compiled"),
    ).toBeGreaterThan(ci.jobs.check.steps.findIndex((step) => step.run === "pnpm build"));
    const postgres = ci.jobs["postgres-migration"].steps;
    expect(ci.jobs["postgres-migration"].env?.VITEST_MAX_WORKERS).toBe("1");
    expect(
      postgres.filter((step) => step.run === "pnpm --filter @openround/db migrate"),
    ).toHaveLength(2);
    expect(postgres.some((step) => step.run === "pnpm test:integration")).toBe(true);
    for (const job of Object.values(ci.jobs)) expect(job["runs-on"]).toBe("ubuntu-26.04");
  });

  it("runs all database and server tests with restricted PostgreSQL and Valkey in full CI", async () => {
    const postgres = (await workflow("ci")).jobs["postgres-migration"];
    const tests = postgres.steps.find((step) => step.run === "pnpm test:integration");
    expect(tests?.env?.TEST_DATABASE_ADMIN_URL).toEqual(expect.any(String));
    expect(tests?.env?.TEST_DATABASE_URL).toEqual(expect.any(String));
    expect(new URL(tests!.env!.TEST_DATABASE_URL!).username).not.toBe(
      new URL(tests!.env!.TEST_DATABASE_ADMIN_URL!).username,
    );
    expect(tests?.env?.TEST_REDIS_URL).toEqual(expect.any(String));
    const rootPackage = JSON.parse(
      await readFile(new URL("../../package.json", import.meta.url), "utf8"),
    ) as { scripts: Record<string, string> };
    expect(rootPackage.scripts["test:integration"]).toMatch(
      /&& pnpm --filter @openround\/db test && pnpm --filter @openround\/server test$/,
    );
  });

  it("does not let an audit failure suppress notices or secrets while retaining the threshold", async () => {
    const steps = (await workflow("security")).jobs["dependency-and-secret-review"].steps;
    expect(steps.find((step) => step.id === "install")?.run).toBe("pnpm install --frozen-lockfile");
    expect(steps.some((step) => step.run === "pnpm audit --audit-level low")).toBe(true);
    const notices = steps.find((step) => step.name === "Verify third-party notices");
    expect(notices?.if).toBe("${{ !cancelled() && steps.install.outcome == 'success' }}");
    expect(notices?.run).toBe(
      "pnpm licenses:report && git diff --exit-code -- THIRD_PARTY_NOTICES.md",
    );
    expect(steps.find((step) => step.uses?.startsWith("gitleaks/gitleaks-action@"))?.if).toBe(
      "${{ !cancelled() && steps.checkout.outcome == 'success' }}",
    );
  });

  it("scans JS/TS directly rather than repeating the application build in CodeQL", async () => {
    const steps = (await workflow("security")).jobs.codeql.steps;
    const init = steps.find((step) => step.uses?.startsWith("github/codeql-action/init@"));
    const analyze = steps.find((step) => step.uses?.startsWith("github/codeql-action/analyze@"));
    expect(init?.with).toMatchObject({ languages: "javascript-typescript", "build-mode": "none" });
    expect(analyze?.uses?.split("@")[1]).toBe(init?.uses?.split("@")[1]);
    expect(steps.some((step) => step.run || step.uses?.startsWith("pnpm/"))).toBe(false);
    expect(steps.some((step) => step.uses?.startsWith("github/codeql-action/analyze@"))).toBe(true);
  });

  it("isolates each browser profile and runs administration coverage once", async () => {
    const ci = await workflow("ci");
    const core = ci.jobs["browser-core"];
    const beta = ci.jobs["browser-beta"];
    const projects = [
      "chromium-beta",
      "firefox-beta",
      "chromium-beta-mobile",
      "webkit-beta-mobile",
    ];
    expect(beta.strategy).toEqual({ "fail-fast": false, matrix: { project: projects } });
    const config = (await import("../../playwright.beta.config")).default;
    expect(config.projects?.map((project) => project.name)).toEqual(projects);
    expect(config.workers).toBe(1);
    expect(config.fullyParallel).toBe(false);
    const coreProjects = ["chromium", "firefox", "chromium-mobile", "webkit-mobile"];
    expect(core.strategy).toEqual({ "fail-fast": false, matrix: { project: coreProjects } });
    const coreConfig = (await import("../../playwright.config")).default;
    expect(coreConfig.projects?.map((project) => project.name)).toEqual(coreProjects);
    expect(core["timeout-minutes"]).toBe(25);
    for (const project of projects)
      expect(browserMatrixBudget(beta, project), project).toBe(
        project === "webkit-beta-mobile" ? 45 : 30,
      );
    for (const browser of [core, beta]) {
      expect(browser.env?.PLAYWRIGHT_PRODUCTION).toBe("true");
      expect(browser.env?.PLAYWRIGHT_REUSE_BUILD).toBe("true");
      expect(browser["continue-on-error"]).toBeUndefined();
      expect(browser.steps.every((step) => step["continue-on-error"] === undefined)).toBe(true);
    }
    for (const [browser, role, node] of [
      [core, "core", 22],
      [beta, "beta", 26],
    ] as const) {
      const producer = ci.jobs[`browser-build-${role}`]!;
      expect(browser.needs).toEqual([`browser-build-${role}`]);
      expect(producer.outputs).toEqual({ node_version: "${{ steps.node.outputs.node-version }}" });
      const producerNode = producer.steps.find((step) => step.id === "node");
      expect(producerNode?.with?.["node-version"]).toBe(node);
      const consumerNode = browser.steps.find((step) =>
        step.uses?.startsWith("actions/setup-node@"),
      );
      expect(consumerNode?.uses).toBe(producerNode?.uses);
      expect(consumerNode?.with?.["node-version"]).toBe(
        `\${{ needs.browser-build-${role}.outputs.node_version }}`,
      );
      const prepares = producer.steps.filter((step) =>
        step.run?.includes("scripts/build/browser.mjs build"),
      );
      expect(prepares).toHaveLength(1);
      expect(prepares[0]?.run).toContain(`node scripts/build/browser.mjs build ${role}`);
      expect(
        browser.steps.some((step) => step.run?.includes("scripts/build/browser.mjs build")),
      ).toBe(false);
      const compilerCache = producer.steps.find((step) => step.uses?.startsWith("actions/cache@"));
      // Cache only compiler intermediates. Reusable output must be prepared and
      // provenance-checked within the job, independently of any cache hit.
      expect(compilerCache?.with?.path).toBe(`apps/web/.next-browser-${role}/cache`);
      expect(compilerCache?.with?.key).toContain(`node${node}`);
      expect(compilerCache?.with?.key).toContain("pnpm-lock.yaml");
      expect(compilerCache?.with?.key).toContain("github.sha");
      expect(prepares[0]?.if).toBeUndefined();
      expect(
        producer.steps.some(
          (step) =>
            step.run ===
            `node scripts/ci/browser-artifact.mjs pack ${role} "$RUNNER_TEMP/browser-artifact/browser-${role}.tar.gz"`,
        ),
      ).toBe(true);
      const archive = producer.steps.find((step) => step.with?.["compression-level"] === 0);
      expect(archive?.if).toBeUndefined();
      expect(archive?.with).toMatchObject({
        name: `browser-${role}-build-\${{ github.sha }}`,
        path: `\${{ runner.temp }}/browser-artifact/browser-${role}.tar.gz`,
        "if-no-files-found": "error",
        "retention-days": 30,
        overwrite: true,
      });
      const download = browser.steps.find((step) =>
        step.uses?.startsWith("actions/download-artifact@"),
      );
      expect(download?.with).toEqual({
        name: archive?.with?.name,
        path: "${{ runner.temp }}/browser-artifact",
      });
      expect(
        browser.steps.some(
          (step) =>
            step.run ===
            `node scripts/ci/browser-artifact.mjs restore ${role} "$RUNNER_TEMP/browser-artifact/browser-${role}.tar.gz"`,
        ),
      ).toBe(true);
      const diagnostics = producer.steps.find((step) => step.if === "${{ always() }}");
      expect(diagnostics?.with).toMatchObject({
        name: `browser-${role}-build-diagnostics-\${{ github.run_attempt }}`,
        path: `\${{ runner.temp }}/browser-${role}-build-diagnostics/`,
        "retention-days": 14,
      });
    }
    const coreRun = core.steps.find((step) => step.name === "Run feature-off browser suite");
    expect(coreRun?.run).toBe('pnpm test:e2e --project="${{ matrix.project }}"');
    expect(coreRun?.if).toBeUndefined();
    for (const run of [
      "pnpm test:e2e:business",
      "pnpm test:e2e:control",
      "pnpm test:e2e:local-admin",
    ]) {
      const coreRuns = core.steps.filter((step) => step.run === run);
      expect(coreRuns, run).toHaveLength(1);
      expect(coreRuns[0]?.if, run).toBe("${{ matrix.project == 'chromium' }}");
      expect(
        Object.values(ci.jobs).flatMap((job) => job.steps.filter((step) => step.run === run)),
        run,
      ).toHaveLength(1);
    }
    const betaRun = beta.steps.find((step) => step.name === "Run isolated UX beta browser project");
    expect(betaRun?.run).toBe(
      'node scripts/ci/browser-diagnostics.mjs --output "$RUNNER_TEMP/browser-beta-diagnostics/resources.jsonl" -- pnpm test:e2e:beta --project="${{ matrix.project }}" --grep-invert=\'presentation-(translation|question-suggestions|private-sharing|text-assistance)\\.spec\\.ts\' --reporter=github,line,html',
    );
    expect(betaRun?.if).toBeUndefined();
    expect(betaRun?.env).toEqual({
      PLAYWRIGHT_HTML_OUTPUT_DIR: "playwright-report-beta",
      PLAYWRIGHT_HTML_OPEN: "never",
      BETA_E2E_AUTHORING: "true",
      BETA_E2E_ROUND_PROTOCOL: "true",
      BETA_E2E_SESSION_SUMMARIES: "true",
      BETA_E2E_IDEA_BOARDS: "true",
    });
    const translationRun = beta.steps.find(
      (step) => step.name === "Run translation browser journeys with a fresh API",
    );
    expect(translationRun?.run).toBe(
      'node scripts/ci/browser-diagnostics.mjs --output "$RUNNER_TEMP/presentation-translation-diagnostics/resources.jsonl" -- pnpm test:e2e:beta tests/beta-e2e/presentation-translation.spec.ts --project="${{ matrix.project }}" --output=test-results-translation --reporter=github,line,html',
    );
    expect(translationRun?.if).toBeUndefined();
    expect(translationRun?.env).toEqual({
      ...betaRun?.env,
      PLAYWRIGHT_HTML_OUTPUT_DIR: "playwright-report-translation",
    });
    expect(beta.steps.indexOf(translationRun!)).toBeGreaterThan(beta.steps.indexOf(betaRun!));
    const suggestionsRun = beta.steps.find(
      (step) => step.name === "Run discussion-suggestion browser journeys with a fresh API",
    );
    expect(suggestionsRun?.run).toBe(
      'node scripts/ci/browser-diagnostics.mjs --output "$RUNNER_TEMP/presentation-question-suggestions-diagnostics/resources.jsonl" -- pnpm test:e2e:beta tests/beta-e2e/presentation-question-suggestions.spec.ts --project="${{ matrix.project }}" --output=test-results-question-suggestions --reporter=github,line,html',
    );
    expect(suggestionsRun?.if).toBe("${{ !cancelled() && steps.runtime.outcome == 'success' }}");
    expect(suggestionsRun?.env).toEqual({
      ...betaRun?.env,
      PLAYWRIGHT_HTML_OUTPUT_DIR: "playwright-report-question-suggestions",
    });
    expect(beta.steps.indexOf(suggestionsRun!)).toBeGreaterThan(
      beta.steps.indexOf(translationRun!),
    );
    const receiptRecovery = beta.steps.find(
      (step) => step.name === "Run text-assistance receipt recovery with a fresh API",
    );
    const remainingTextAssistance = beta.steps.find(
      (step) => step.name === "Run remaining text-assistance journeys with a fresh API",
    );
    const receiptTitle = "reviewed text edits recover exact acknowledgements and support safe Undo";
    for (const [step, name, selector] of [
      [receiptRecovery, "recovery", "--grep"],
      [remainingTextAssistance, "remaining", "--grep-invert"],
    ] as const) {
      expect(step?.run).toBe(
        `node scripts/ci/browser-diagnostics.mjs --output "$RUNNER_TEMP/text-assistance-${name}-diagnostics/resources.jsonl" -- pnpm test:e2e:beta tests/beta-e2e/presentation-text-assistance.spec.ts --project="\${{ matrix.project }}" --output=test-results-text-assistance-${name} ${selector}='${receiptTitle}' --reporter=github,line,html`,
      );
      expect(step?.if).toBe("${{ !cancelled() && steps.runtime.outcome == 'success' }}");
      expect(step?.env).toEqual({
        ...betaRun?.env,
        PLAYWRIGHT_HTML_OUTPUT_DIR: `playwright-report-text-assistance-${name}`,
      });
      expect(beta.steps.indexOf(step!)).toBeGreaterThan(beta.steps.indexOf(suggestionsRun!));
    }
    // Keep every case selected once while giving the receipt-heavy case its own actor window.
    const textAssistance = await readFile(
      new URL("../beta-e2e/presentation-text-assistance.spec.ts", import.meta.url),
      "utf8",
    );
    const textTitles = [...textAssistance.matchAll(/^ {2}test\(`([^`]+)\$\{suffix\}/gm)].map(
      (match) => match[1]!,
    );
    expect(textTitles.filter((title) => title.includes(receiptTitle))).toEqual([receiptTitle]);
    expect(textTitles.filter((title) => !title.includes(receiptTitle))).toEqual([
      "simplification previews one object and applies and undoes only after review",
      "changed exact text cannot be overwritten by an old proposal",
      "conclusive generation refusals release editing and remain discardable after reload",
      "invalid text recovery can be cleared after a verified saved-deck reload",
    ]);
    const mediaRun = beta.steps.find(
      (step) =>
        step.name ===
        "Verify visual import and presentation downloads with isolated synthetic media",
    );
    expect(mediaRun?.run).toContain("tests/beta-e2e/presentation-visual-import.spec.ts");
    expect(mediaRun?.run).toContain("tests/beta-e2e/presentation-static-export.spec.ts");
    expect(mediaRun?.run).toContain("tests/beta-e2e/presentation-private-sharing.spec.ts");
    expect(mediaRun?.env?.BETA_E2E_VISUAL_IMPORTS).toBe("true");
    expect(mediaRun?.if).toBe("${{ !cancelled() && steps.runtime.outcome == 'success' }}");
    expect(mediaRun?.["timeout-minutes"]).toBe(5);
    const webServers = Array.isArray(config.webServer) ? config.webServer : [config.webServer];
    expect(webServers[0]?.reuseExistingServer).toBe(false);
    const coreArtifacts = core.steps.find((step) =>
      step.uses?.startsWith("actions/upload-artifact@"),
    );
    const betaArtifacts = beta.steps.find((step) =>
      step.uses?.startsWith("actions/upload-artifact@"),
    );
    expect(coreArtifacts?.with?.name).toBe(
      "browser-core-${{ matrix.project }}-results-${{ github.run_attempt }}",
    );
    expect(betaArtifacts?.with?.name).toBe(
      "browser-beta-${{ matrix.project }}-results-${{ github.run_attempt }}",
    );
    expect(coreArtifacts?.with?.path).toBe(
      "playwright-report/\ntest-results/\ntest-results-business/\nplaywright-report-business/\n",
    );
    expect(betaArtifacts?.with?.path).toBe(
      "playwright-report-beta/\ntest-results-beta/\n${{ runner.temp }}/browser-beta-diagnostics/\ntest-results-translation/\nplaywright-report-translation/\n${{ runner.temp }}/presentation-translation-diagnostics/\ntest-results-question-suggestions/\nplaywright-report-question-suggestions/\n${{ runner.temp }}/presentation-question-suggestions-diagnostics/\ntest-results-text-assistance-recovery/\nplaywright-report-text-assistance-recovery/\n${{ runner.temp }}/text-assistance-recovery-diagnostics/\ntest-results-text-assistance-remaining/\nplaywright-report-text-assistance-remaining/\n${{ runner.temp }}/text-assistance-remaining-diagnostics/\ntest-results-visual-import/\nplaywright-report-visual-import/\n${{ runner.temp }}/visual-import-diagnostics/\n",
    );
    for (const artifacts of [coreArtifacts, betaArtifacts]) {
      // A passing retry must not discard the first attempt's failure evidence.
      expect(artifacts?.if).toBe("${{ always() }}");
      expect(artifacts?.with?.["retention-days"]).toBe(14);
      expect(artifacts?.with?.overwrite).toBeUndefined();
    }
  });

  it("keeps the required browser context fail-closed for every dependency outcome", async () => {
    const aggregate = (await workflow("ci")).jobs["browser-smoke"];
    expect(aggregate.needs).toEqual(["browser-core", "browser-beta"]);
    expect(aggregate.if).toBe("${{ always() && github.event_name == 'workflow_dispatch' }}");
    expect(aggregate["timeout-minutes"]).toBe(5);
    expect(aggregate["continue-on-error"]).toBeUndefined();
    expect(aggregate.steps).toHaveLength(1);
    const gate = aggregate.steps[0]!;
    expect(gate.if).toBeUndefined();
    expect(gate["continue-on-error"]).toBeUndefined();
    expect(gate.env).toEqual({
      CORE_RESULT: "${{ needs.browser-core.result }}",
      BETA_RESULT: "${{ needs.browser-beta.result }}",
    });
    expect(gate.run).toBeTruthy();
    for (const core of ["success", "failure", "cancelled", "skipped", ""]) {
      for (const beta of ["success", "failure", "cancelled", "skipped", ""]) {
        const result = spawnSync(
          "bash",
          ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", gate.run!],
          {
            env: { CORE_RESULT: core, BETA_RESULT: beta },
            encoding: "utf8",
            timeout: 5_000,
          },
        );
        expect(result.error).toBeUndefined();
        expect(result.signal).toBeNull();
        expect(result.status === 0, `core=${core}, beta=${beta}`).toBe(
          core === "success" && beta === "success",
        );
      }
    }
  });

  it("fails each original matrix context when its producer failed, skipped, or omitted its Node version", async () => {
    const ci = await workflow("ci");
    for (const role of ["core", "beta"]) {
      const consumer = ci.jobs[`browser-${role}`]!;
      const gate = consumer.steps[0]!;
      expect(gate.if).toBeUndefined();
      expect(gate.env).toEqual({
        BUILD_RESULT: `\${{ needs.browser-build-${role}.result }}`,
        BUILD_NODE_VERSION: `\${{ needs.browser-build-${role}.outputs.node_version }}`,
      });
      for (const result of ["success", "failure", "cancelled", "skipped", ""])
        for (const node of ["v26.0.0", ""]) {
          const executed = spawnSync("bash", ["-e", "-c", gate.run!], {
            env: { BUILD_RESULT: result, BUILD_NODE_VERSION: node },
            encoding: "utf8",
            timeout: 5_000,
          });
          expect(executed.error).toBeUndefined();
          expect(executed.status === 0).toBe(result === "success" && node !== "");
        }
    }
  });

  it("installs exactly the engine used by every retained matrix project", async () => {
    const ci = await workflow("ci");
    for (const role of ["core", "beta"]) {
      const consumer = ci.jobs[`browser-${role}`]!;
      const install = consumer.steps.find(
        (step) => step.name === "Install the browser engine for this project",
      )!;
      expect(install.env).toEqual({ PLAYWRIGHT_PROJECT: "${{ matrix.project }}" });
      for (const project of [...consumer.strategy!.matrix.project, "unexpected"]) {
        const executed = spawnSync(
          "bash",
          ["-e", "-c", `pnpm() { printf '%s\\n' "$*"; }\n${install.run}`],
          {
            env: { PLAYWRIGHT_PROJECT: project },
            encoding: "utf8",
            timeout: 5_000,
          },
        );
        expect(executed.error).toBeUndefined();
        if (project === "unexpected") expect(executed.status).not.toBe(0);
        else {
          expect(executed.status).toBe(0);
          expect(executed.stdout.trim()).toBe(
            `exec playwright install --with-deps ${project.split("-")[0]}`,
          );
        }
      }
    }
  });
});
