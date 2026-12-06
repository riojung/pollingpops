# Test coverage

The repository has 938 workspace Vitest files and 49 smoke-support files. There are 209
Playwright spec files across 11 configurations, including 13 core and 149 beta specs. These are
file counts. Browser projects can run a spec on multiple devices, and service-backed cases need
their fixture environment to run.

## When checks run

- **Pull requests.** Jenkins selects workspace checks, focused Chromium journeys, and PostgreSQL
  or Valkey checks according to the change. API and service-backed tests cover access control,
  persistence, migrations, and distributed writes. Browser smoke covers user actions, navigation,
  and rendering. [Jenkins runbook](local-jenkins-ci.md)
- **Pushes to `main`.** Hosted CI runs formatting, Docker context, lint, type checks, and readiness
  validation. Hosted Security runs independently. [CI workflow](../../.github/workflows/ci.yml) ·
  [Security workflow](../../.github/workflows/security.yml)
- **Release qualification.** Dispatch full CI and Production-path smoke for the exact release
  commit. Full CI builds the applications and runs the configured PostgreSQL and Valkey suites,
  four core and four beta browser projects, and the business, operator, and local-admin journeys.
  Production-path smoke exercises the Compose images, media pipeline, multi-process behavior,
  restore, and load. Release preflight checks the CI, Security, and Production-path smoke results
  for that commit. [Release preparation](beta-release-preparation.md) ·
  [Release workflow](../../.github/workflows/release.yml)
- **Specialist suites.** Run Canvas and the Presentation scene harness for work in those areas.
  AWS staging and Ubuntu compatibility have their own workflows. Demo and guide capture produce
  walkthroughs using synthetic data. [Test commands](../../package.json) ·
  [AWS staging](../../.github/workflows/aws-staging.yml) ·
  [Ubuntu compatibility](../../.github/workflows/ubuntu-26-canary.yml)

## Overlap and coverage gaps

- The brand spec owns the homepage CSP, Axe, and light and dark viewport checks. The
  accessibility spec covers CSP and Axe on Join, Sign in, and Pricing. The public product spec
  covers theme and accessibility on product, use-case, example, and guide pages.
  [Brand spec](../../tests/e2e/polling-pops.spec.ts) · [Accessibility spec](../../tests/e2e/accessibility.spec.ts) · [Public product spec](../../tests/e2e/public-product-experience.spec.ts)
- The six beta phases use fresh API fixtures for authoring rate limits and the synthetic media
  pipeline. The second migration run checks idempotency. Memory, restricted PostgreSQL, and Valkey
  runs cover different adapters even where they share conformance assertions.
  [CI workflow](../../.github/workflows/ci.yml)
- Release qualification runs the DB and server package tests once with disposable PostgreSQL and
  Valkey. This covers cases outside the legacy focused PostgreSQL command, including the
  PostgreSQL email PIN API and Valkey cache variants. [DB test commands](../../packages/db/package.json) · [Integration command](../../package.json)
- The two specialist Canvas and Idea Board media suites require a separate loopback MinIO and
  ClamAV fixture. Production-path smoke exercises its own Compose media pipeline during release
  qualification. [Canvas media integration](../../apps/server/test/canvas-media.integration.test.ts) ·
  [Idea Board media integration](../../apps/server/test/idea-board-media.integration.test.ts) ·
  [Production-path smoke](../../.github/workflows/production-smoke.yml)
