#!/usr/bin/env bash
set -uo pipefail

mode=${1:-}
case "$mode" in
  preflight|full) [[ $# -eq 1 ]] || exit 2 ;;
  pr)
    shift
    [[ $# -gt 0 ]] || exit 2
    for lane in "$@"; do
      case "$lane" in
        docs|server|db|web|control|support|infra|dependencies|core-smoke|core-tests|beta-smoke|beta-tests|business-browser|control-browser|admin-browser|scene-browser|canvas-browser|compose-browser) ;;
        *) printf 'Unknown PR check lane: %s\n' "$lane" >&2; exit 2 ;;
      esac
    done ;;
  *) printf 'Usage: %s preflight|full|pr <lanes...>\n' "$0" >&2; exit 2 ;;
esac
lanes=("$@")

selected() {
  local lane
  for lane in "${lanes[@]}"; do
    [[ $lane == "$1" ]] && return 0
  done
  return 1
}

root=$(git rev-parse --show-toplevel) && cd "$root" || exit 2
checked_out_sha=$(git rev-parse HEAD) || exit 2
if [[ ${POLLINGPOPS_TESTED_SHA:-$checked_out_sha} != "$checked_out_sha" ]]; then
  printf 'Expected checkout %s, found %s\n' "$POLLINGPOPS_TESTED_SHA" "$checked_out_sha" >&2
  exit 2
fi

report_directory=${POLLINGPOPS_CI_REPORT_DIR:-"$root/jenkins-results"}
mkdir -p "$report_directory/logs" || exit 2
report_directory=$(cd "$report_directory" && pwd -P) || exit 2
summary="$report_directory/steps.tsv"
printf 'step\texit_code\n' > "$summary" || exit 2
printf 'Testing %s (%s)\n' "$checked_out_sha" "$mode"
if [[ $mode == pr ]]; then
  printf '%s\n' "${lanes[@]}" | tee "$report_directory/plan.txt" || exit 2
fi

export CI=true
node22_bin=${POLLINGPOPS_CI_NODE22_BIN:-/opt/node22/bin}
export PATH="${POLLINGPOPS_CI_NODE26_BIN:-/opt/node26/bin}:$PATH"
tools_bin=${POLLINGPOPS_CI_TOOLS_BIN:-/usr/local/bin}
promtool="$tools_bin/promtool"
amtool="$tools_bin/amtool"
otelcol="$tools_bin/otelcol-contrib"

failed=0
run_step() {
  local name=$1 status=0
  shift
  printf '\n--- %s ---\n' "$name"
  "$@" 2>&1 | tee "$report_directory/logs/$name.log" || status=$?
  printf '%s\t%s\n' "$name" "$status" >> "$summary" || status=1
  if ((status != 0)); then
    printf '%s failed (exit %s)\n' "$name" "$status" >&2
    failed=1
  fi
  return "$status"
}

node22() {
  PATH="$node22_bin:$PATH" "$@"
}

check_toolchain() {
  local version26 version22 pnpm26 pnpm22
  version26=$(node --version) && version22=$(node22 node --version) &&
    pnpm26=$(pnpm --version) && pnpm22=$(node22 pnpm --version) || return 1
  printf 'Node %s and %s, pnpm %s and %s\n' "$version26" "$version22" "$pnpm26" "$pnpm22"
  [[ $version26 == v26.* && $version22 == v22.* && $pnpm26 == 10.15.1 && $pnpm22 == 10.15.1 ]] || {
    printf 'Expected Node 26, Node 22 and pnpm 10.15.1\n' >&2
    return 1
  }
}

observability_source="$root/infra/observability"
observability_temp=$(mktemp -d) || exit 2
trap 'rm -rf -- "$observability_temp"' EXIT

prometheus_checks() {
  local config=$1
  shift
  sed 's|/etc/prometheus/alerts.yml|alerts.yml|g' "$observability_source/$config" \
    > "$observability_temp/$config" || return 1
  (cd "$observability_temp" && "$promtool" "$@" "$config")
}

single_vm_prometheus() {
  printf '%s' token > "$observability_temp/metrics-token" &&
    sed -e 's|/etc/prometheus/alerts.yml|alerts.yml|g' -e 's|/run/pollingpops/metrics-token|metrics-token|g' \
      -e 's/__OPENROUND_DEPLOYMENT__/staging/g' "$observability_source/prometheus.single-vm.yml" \
      > "$observability_temp/prometheus.single-vm.yml" &&
    grep -q 'deployment: staging' "$observability_temp/prometheus.single-vm.yml" &&
    (cd "$observability_temp" && "$promtool" check config prometheus.single-vm.yml)
}

alert_routes() (
  cd "$observability_temp" || exit 1
  local config=$1 severity receiver
  "$amtool" check-config "$config" || exit 1
  for severity in page warning ticket; do
    case "$severity" in
      page) receiver=paging ;;
      warning) receiver=warnings ;;
      ticket) receiver=tickets ;;
    esac
    "$amtool" config routes test "--config.file=$config" "--verify.receivers=$receiver" \
      "severity=$severity" || exit 1
  done
)

single_vm_alert_routes() {
  printf '%s' https://paging.example.invalid/page > "$observability_temp/paging-url" &&
    printf '%s' https://warning.example.invalid/warning > "$observability_temp/warning-url" &&
    printf '%s' https://ticket.example.invalid/ticket > "$observability_temp/ticket-url" &&
    sed 's|/run/pollingpops/||g' "$observability_source/alertmanager.single-vm.yml" \
      > "$observability_temp/alertmanager.single-vm.yml" &&
    alert_routes alertmanager.single-vm.yml
}

collector_checks() {
  local -x OPENROUND_METRICS_TOKEN=example-metrics-token-at-least-24-characters
  local -x OPENROUND_DEPLOYMENT=single-vm-staging
  local -x OPENROUND_OTLP_BACKEND_ENDPOINT=https://telemetry.example.invalid
  local -x OPENROUND_OTLP_BACKEND_TOKEN=example-backend-token

  run_step collector-example env OPENROUND_METRICS_TARGET=api.example.ca \
    "$otelcol" validate "--config=$observability_source/otel-collector.example.yml"
  run_step collector-single-vm "$otelcol" validate \
    "--config=$observability_source/otel-collector.single-vm.yml"
}

application_checks() {
  run_step format pnpm format:check
  run_step docker-context pnpm check:docker-context
  run_step lint pnpm lint
  run_step typecheck pnpm typecheck
  run_step package-tests env VITEST_MAX_WORKERS=1 pnpm exec turbo run test --concurrency=2 \
    --filter='!@openround/db' --filter='!@openround/server'
  run_step smoke-support env VITEST_MAX_WORKERS=1 pnpm test:smoke-support
  if run_step application-build pnpm build; then
    run_step server-startup pnpm check:server-startup
    run_step tracing pnpm smoke:tracing:compiled
  fi
  run_step readiness pnpm readiness:check
}

integration_checks() {
  local selection=$1
  local -x DATABASE_URL=${DATABASE_URL:-postgresql://openround:test-only@postgres:5432/openround}
  local -x TEST_DATABASE_ADMIN_URL=${TEST_DATABASE_ADMIN_URL:-$DATABASE_URL}
  local -x TEST_DATABASE_URL=${TEST_DATABASE_URL:-postgresql://openround_test_app:test-only-runtime@postgres:5432/openround}
  local -x TEST_REDIS_URL=${TEST_REDIS_URL:-redis://valkey:6379}
  local -x VITEST_MAX_WORKERS=1
  local -a timeouts=(--testTimeout=30000 --hookTimeout=60000)

  # Run each service-backed package once so unit cases are not repeated with another environment.
  if [[ $selection == db ]]; then
    if run_step migrate node22 pnpm --filter @openround/db migrate; then
      run_step migrate-repeat node22 pnpm --filter @openround/db migrate
      run_step postgres-tests node22 pnpm --filter @openround/db test "${timeouts[@]}"
    fi
  else
    run_step server-tests node22 pnpm --filter @openround/server test "${timeouts[@]}"
  fi
}

run_browser() {
  local name=$1
  local output="$report_directory/browser/$name"
  shift
  run_step "$name" env PLAYWRIGHT_HTML_OUTPUT_DIR="$output/html" PLAYWRIGHT_HTML_OPEN=never \
    node scripts/ci/browser-diagnostics.mjs --output "$output/resources.jsonl" -- \
    "$@" "--output=$output/results" --reporter=line,html
}

run_admin_browser() {
  local -x PATH="$node22_bin:$PATH"
  run_browser "$@"
}

core_browsers() {
  local selection=$1
  shift
  local PATH="$node22_bin:$PATH"
  local project
  export PATH

  if run_step core-build node scripts/ci/browser-diagnostics.mjs \
    --output "$report_directory/browser/core-build/resources.jsonl" -- \
    node scripts/build/browser.mjs build core; then
    local -a arguments
    for project in "$@"; do
      arguments=("--project=$project")
      if [[ $selection == smoke ]]; then
        arguments+=(
          tests/e2e/polling-pops.spec.ts tests/e2e/public-product-experience.spec.ts tests/e2e/live-round.spec.ts
        )
      fi
      run_browser "core-$project" env PLAYWRIGHT_PRODUCTION=true PLAYWRIGHT_REUSE_BUILD=true \
        pnpm test:e2e "${arguments[@]}"
    done
  fi
}

beta_profile() {
  local project=$1
  local receipt_title='reviewed text edits recover exact acknowledgements and support safe Undo'
  local -a authoring=(
    env BETA_E2E_AUTHORING=true BETA_E2E_ROUND_PROTOCOL=true
    BETA_E2E_SESSION_SUMMARIES=true BETA_E2E_IDEA_BOARDS=true
    pnpm test:e2e:beta "--project=$project"
  )

  # Each invocation starts a new API to reset workspace fixtures and rate budgets.
  run_browser "$project-main" "${authoring[@]}" \
    --grep-invert='presentation-(translation|question-suggestions|private-sharing|text-assistance)\.spec\.ts'
  run_browser "$project-translation" "${authoring[@]}" tests/beta-e2e/presentation-translation.spec.ts
  run_browser "$project-suggestions" "${authoring[@]}" tests/beta-e2e/presentation-question-suggestions.spec.ts
  run_browser "$project-text-recovery" "${authoring[@]}" tests/beta-e2e/presentation-text-assistance.spec.ts \
    "--grep=$receipt_title"
  run_browser "$project-text-remaining" "${authoring[@]}" tests/beta-e2e/presentation-text-assistance.spec.ts \
    "--grep-invert=$receipt_title"
  run_browser "$project-visual-import" timeout --kill-after=10s 5m env BETA_E2E_VISUAL_IMPORTS=true \
    pnpm test:e2e:beta "--project=$project" tests/beta-e2e/presentation-visual-import.spec.ts \
    tests/beta-e2e/presentation-static-export.spec.ts tests/beta-e2e/presentation-private-sharing.spec.ts
}

beta_browsers() {
  local selection=$1
  shift
  local project
  if run_step beta-build node scripts/ci/browser-diagnostics.mjs \
    --output "$report_directory/browser/beta-build/resources.jsonl" -- \
    node scripts/build/browser.mjs build beta; then
    local -x PLAYWRIGHT_PRODUCTION=true PLAYWRIGHT_REUSE_BUILD=true
    for project in "$@"; do
      if [[ $selection == smoke ]]; then
        run_browser "$project-smoke" env BETA_E2E_ROUND_PROTOCOL=true \
          pnpm test:e2e:beta "--project=$project" tests/beta-e2e/workspace-navigation.spec.ts \
          tests/beta-e2e/presentation-content-only.spec.ts tests/beta-e2e/survey-results.spec.ts
      else
        beta_profile "$project"
      fi
    done
  fi
}

third_party_notices() {
  node22 pnpm licenses:report && git diff --exit-code -- THIRD_PARTY_NOTICES.md
}

observability_checks() {
  run_step prometheus-rules-input cp "$observability_source/alerts.yml" "$observability_temp/alerts.yml"
  run_step prometheus-config prometheus_checks prometheus.yml check config
  if [[ $mode == preflight ]]; then return; fi
  run_step prometheus-alerts prometheus_checks alerts.test.yml test rules
  run_step prometheus-single-vm single_vm_prometheus
  run_step alert-routes-example alert_routes "$observability_source/alertmanager.example.yml"
  run_step alert-routes-single-vm single_vm_alert_routes
  collector_checks
  run_step grafana-dashboard node -e \
    "JSON.parse(require('node:fs').readFileSync('infra/observability/grafana/dashboards/pollingpops-overview.json', 'utf8'))"
}

format_changed() {
  local file
  local -a files=()
  git diff --name-only -z --no-renames --diff-filter=ACMRT HEAD^ HEAD -- \
    > "$report_directory/changed-paths" || return 1
  while IFS= read -r -d '' file; do
    if [[ -f $file && ! -L $file ]]; then files+=("./$file"); fi
  done < "$report_directory/changed-paths"
  if ((${#files[@]})); then
    pnpm exec prettier --ignore-unknown --check -- "${files[@]}"
  fi
}

pr_checks() {
  local lane
  local -a filters=()
  run_step whitespace git diff --check --no-ext-diff HEAD^ HEAD --
  if selected docs || selected support; then
    run_step readiness node scripts/check-release-readiness.mjs
  fi
  if ((${#lanes[@]} == 1)) && selected docs; then return; fi

  if selected infra; then
    run_step docker-context node scripts/check-docker-workspace-deps.mjs
    observability_checks
  fi
  if selected dependencies; then run_step dependency-audit node22 pnpm audit --audit-level low; fi
  run_step install pnpm install --frozen-lockfile --prefer-offline || return
  if selected dependencies; then
    run_step format pnpm format:check
    run_step third-party-notices third_party_notices
  else
    run_step format format_changed
  fi
  for lane in server db web control; do
    if selected "$lane"; then filters+=("--filter=@openround/$lane..."); fi
  done
  if ((${#filters[@]})); then
    # A workspace-wide change should also exercise newly added packages without consumers.
    if ((${#filters[@]} == 4)); then filters=(--filter='*'); fi
    run_step workspace-static pnpm exec turbo run lint typecheck --concurrency=2 "${filters[@]}"
    run_step package-tests env VITEST_MAX_WORKERS=1 pnpm exec turbo run test --concurrency=2 \
      "${filters[@]}" --filter='!@openround/db' --filter='!@openround/server'
  fi
  if selected support; then
    run_step lint-build pnpm lint:build
    run_step ci-runtime-tests node --test scripts/ci/jenkins-*.test.mjs
    run_step smoke-support env VITEST_MAX_WORKERS=1 pnpm test:smoke-support
  fi
  if selected db; then integration_checks db; fi
  if selected server; then
    integration_checks server
    if run_step server-build pnpm build:server; then
      run_step server-startup pnpm check:server-startup
      run_step tracing pnpm smoke:tracing:compiled
    fi
  fi

  if selected core-tests; then
    core_browsers tests chromium
  elif selected core-smoke; then
    core_browsers smoke chromium
  fi
  if selected beta-tests; then
    beta_browsers tests chromium-beta chromium-beta-mobile
  elif selected beta-smoke; then
    beta_browsers smoke chromium-beta
  fi
  if selected business-browser; then run_admin_browser core-business pnpm test:e2e:business; fi
  if selected control-browser; then run_admin_browser core-control pnpm test:e2e:control; fi
  if selected admin-browser; then run_admin_browser core-local-admin pnpm test:e2e:local-admin; fi
  if selected scene-browser; then
    run_browser scene-chromium pnpm test:e2e:presentation-scene --project=scene-chromium
  fi
  if selected canvas-browser; then
    run_browser canvas-chromium pnpm test:e2e:canvas --project=chromium-canvas --project=chromium-canvas-mobile
  fi
  if selected compose-browser; then
    printf 'Production Compose browser checks run in the hosted Ubuntu compatibility canary.\n'
  fi
}

run_step toolchain check_toolchain || exit 1
case "$mode" in
  preflight)
    observability_checks
    run_step docker-context node scripts/check-docker-workspace-deps.mjs
    exit "$failed" ;;
  pr)
    pr_checks
    exit "$failed" ;;
esac

observability_checks
run_step dependency-audit node22 pnpm audit --audit-level low
if run_step install pnpm install --frozen-lockfile; then
  application_checks
  integration_checks db
  integration_checks server
  core_browsers tests chromium firefox chromium-mobile webkit-mobile
  run_admin_browser core-business pnpm test:e2e:business
  run_admin_browser core-control pnpm test:e2e:control
  run_admin_browser core-local-admin pnpm test:e2e:local-admin
  beta_browsers tests chromium-beta firefox-beta chromium-beta-mobile webkit-beta-mobile
  run_step third-party-notices third_party_notices
fi
exit "$failed"
