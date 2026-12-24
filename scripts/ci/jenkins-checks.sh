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
        docs|server|db|web|control|support|infra|dependencies|core-smoke|core-tests|beta-smoke|beta-specs|beta-tests|business-browser|control-browser|admin-browser|scene-browser|canvas-browser|compose-browser) ;;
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

trusted_ci_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P) || exit 2
root=$(git rev-parse --show-toplevel) && cd "$root" || exit 2
checked_out_sha=$(git rev-parse HEAD) || exit 2
if [[ ${POLLINGPOPS_TESTED_SHA:-$checked_out_sha} != "$checked_out_sha" ]]; then
  printf 'Expected checkout %s, found %s\n' "$POLLINGPOPS_TESTED_SHA" "$checked_out_sha" >&2
  exit 2
fi

report_directory=${POLLINGPOPS_CI_REPORT_DIR:-"$root/jenkins-results"}
mkdir -p "$report_directory/logs" || exit 2
report_directory=$(cd "$report_directory" && pwd -P) || exit 2
junit_directory="$report_directory/junit"
if [[ -L $junit_directory ]]; then
  printf 'The JUnit report directory must not be a symbolic link.\n' >&2
  exit 2
fi
if [[ -d $junit_directory ]]; then
  # Direct invocations can reuse the report directory with a different lane selection.
  find -P "$junit_directory" -mindepth 2 -maxdepth 2 -name '*.xml' \
    \( -type f -o -type l \) -delete || exit 2
fi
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
  local name=$1 status=0 started=$SECONDS
  shift
  printf '\n--- %s ---\n' "$name"
  "$@" 2>&1 | tee "$report_directory/logs/$name.log" || status=$?
  printf '%s\t%s\n' "$name" "$status" >> "$summary" || status=1
  printf '\n%s completed in %ss (exit %s)\n' "$name" "$((SECONDS - started))" "$status"
  if ((status != 0)); then
    printf '%s failed (exit %s)\n' "$name" "$status" >&2
    failed=1
    if [[ $mode == pr ]]; then
      printf 'Stopping selected PR checks after %s failed.\n' "$name" >&2
      exit 1
    fi
  fi
  return "$status"
}

prepare_junit_directory() {
  local directory="$junit_directory/$1"
  [[ ! -L $junit_directory && ! -L $directory ]] && mkdir -p "$directory"
}

write_test_report() {
  local step=$1 format=$2
  local report="$junit_directory/$step/$format.xml"
  local runner=$3
  shift 3
  prepare_junit_directory "$step" || return 1
  "$runner" "$report" "$@" || return "$?"
  if [[ ! -f $report || -L $report || ! -s $report ]]; then
    printf 'Missing or empty JUnit report: %s/%s.xml\n' "$step" "$format" >&2
    return 1
  fi
}

run_test_step() {
  run_step "$1" write_test_report "$@"
}

vitest_report() {
  local report=$1
  shift
  "$@" --reporter=default --reporter=junit "--outputFile=$report"
}

ci_runtime_tests() {
  local report=$1
  node --test --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit "--test-reporter-destination=$report" scripts/ci/jenkins-*.test.mjs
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

prometheus_alert_tests() {
  prometheus_checks alerts.test.yml test "--junit=$1" rules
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
  local report=$1 config=$2 severity receiver status=0
  local -a cases=()
  "$amtool" check-config "$config" || exit 1
  for severity in page warning ticket; do
    case "$severity" in
      page) receiver=paging ;;
      warning) receiver=warnings ;;
      ticket) receiver=tickets ;;
    esac
    if "$amtool" config routes test "--config.file=$config" "--verify.receivers=$receiver" \
      "severity=$severity"; then
      cases+=("<testcase name=\"severity=$severity routes to $receiver\"/>")
    else
      cases+=("<testcase name=\"severity=$severity routes to $receiver\"><failure message=\"Receiver verification failed\"/></testcase>")
      status=1
      break
    fi
  done
  {
    printf '<testsuite name="Alertmanager routes" tests="%s" failures="%s">\n' "${#cases[@]}" "$status" &&
      printf '  %s\n' "${cases[@]}" &&
      printf '</testsuite>\n'
  } > "$report" || exit 1
  exit "$status"
)

single_vm_alert_routes() {
  printf '%s' https://paging.example.invalid/page > "$observability_temp/paging-url" &&
    printf '%s' https://warning.example.invalid/warning > "$observability_temp/warning-url" &&
    printf '%s' https://ticket.example.invalid/ticket > "$observability_temp/ticket-url" &&
    sed 's|/run/pollingpops/||g' "$observability_source/alertmanager.single-vm.yml" \
      > "$observability_temp/alertmanager.single-vm.yml" &&
    alert_routes "$1" alertmanager.single-vm.yml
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

package_tests() {
  local status=0 manifest="$observability_temp/package-tests.json"
  local relative_report="node_modules/.cache/jenkins-junit-${observability_temp##*.}.xml"
  local -a command=(env VITEST_MAX_WORKERS=1 pnpm exec turbo run test --concurrency=2
    "$@" --filter='!@openround/db' --filter='!@openround/server')
  prepare_junit_directory package-tests || return 1
  "${command[@]}" --dry=json > "$manifest" || return "$?"
  # Turbo's ordinary cache doesn't restore these per-invocation report files.
  "${command[@]}" --cache=local:,remote: -- --reporter=default --reporter=junit \
    "--outputFile=$relative_report" || status=$?
  node --input-type=module - "$manifest" "$relative_report" "$junit_directory/package-tests" "$status" <<'COLLECT_JUNIT' || {
import { constants, copyFileSync, lstatSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

const [manifest, relativeReport, destination, status] = process.argv.slice(2);
const root = realpathSync(process.cwd());
const { tasks } = JSON.parse(readFileSync(manifest, "utf8"));
for (const { task, command, directory } of tasks) {
  if (task !== "test" || command === "<NONEXISTENT>") continue;
  if (!/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(directory)) {
    console.error("Invalid package directory in the Turbo test plan.");
    process.exitCode = 1;
    continue;
  }
  const source = join(root, directory, relativeReport);
  const report = lstatSync(source, { throwIfNoEntry: false });
  if (!report?.isFile() || report.size === 0 || realpathSync(source) !== source) {
    if (status === "0") {
      console.error("Missing or invalid JUnit report for", directory);
      process.exitCode = 1;
    }
    continue;
  }
  const filename = directory.replaceAll("/", "_") + ".xml";
  copyFileSync(source, join(destination, filename), constants.COPYFILE_EXCL);
  unlinkSync(source);
}
COLLECT_JUNIT
    if ((status == 0)); then status=1; fi
  }
  return "$status"
}

application_checks() {
  run_step format pnpm format:check
  run_step docker-context pnpm check:docker-context
  run_step lint pnpm lint
  run_step typecheck pnpm typecheck
  run_step package-tests package_tests
  run_test_step smoke-support vitest vitest_report env VITEST_MAX_WORKERS=1 pnpm test:smoke-support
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
      run_test_step postgres-tests vitest vitest_report \
        node22 pnpm --filter @openround/db test "${timeouts[@]}"
    fi
  else
    run_test_step server-tests vitest vitest_report \
      node22 pnpm --filter @openround/server test "${timeouts[@]}"
  fi
}

record_beta_coverage=false
playwright_report() {
  local report=$1
  shift
  env PLAYWRIGHT_JUNIT_OUTPUT_FILE="$report" PLAYWRIGHT_JUNIT_STRIP_ANSI=true \
    PLAYWRIGHT_JUNIT_INCLUDE_PROJECT_IN_TEST_NAME=true "$@"
}

run_browser() {
  local name=$1
  local output="$report_directory/browser/$name"
  local reporter=line,html,junit
  local -a report_env=(PLAYWRIGHT_HTML_OUTPUT_DIR="$output/html" PLAYWRIGHT_HTML_OPEN=never)
  shift
  if [[ $record_beta_coverage == true ]]; then
    # Record only focused invocations. Smoke and unrelated reports cannot satisfy the gate.
    local json_path="$output/coverage.json"
    if ! rm -f -- "$json_path"; then
      failed=1
      return 1
    fi
    beta_coverage_reports+=("$json_path")
    report_env+=(PLAYWRIGHT_JSON_OUTPUT_FILE="$json_path")
    reporter+=,json
  fi
  run_test_step "$name" playwright playwright_report env "${report_env[@]}" \
    node scripts/ci/browser-diagnostics.mjs --output "$output/resources.jsonl" -- \
    "$@" "--output=$output/results" "--reporter=$reporter"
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
  shift
  local receipt_title='reviewed text edits recover exact acknowledgements and support safe Undo'
  local translation='tests/beta-e2e/presentation-translation.spec.ts'
  local suggestions='tests/beta-e2e/presentation-question-suggestions.spec.ts'
  local text='tests/beta-e2e/presentation-text-assistance.spec.ts'
  local visual_import='tests/beta-e2e/presentation-visual-import.spec.ts'
  local static_export='tests/beta-e2e/presentation-static-export.spec.ts'
  local sharing='tests/beta-e2e/presentation-private-sharing.spec.ts'
  local private_presentation_templates='tests/beta-e2e/private-presentation-templates.spec.ts'
  local localized_visual='tests/beta-e2e/option-b-localized-visual-import.spec.ts'
  local advanced_interactions='tests/beta-e2e/presentation-advanced-interactions.spec.ts'
  local interaction_map='tests/beta-e2e/presentation-interaction-map.spec.ts'
  local survey_source='tests/beta-e2e/survey-source-brief.spec.ts'
  local board_source='tests/beta-e2e/idea-board-source-brief.spec.ts'
  local -a authoring=(
    env BETA_E2E_AUTHORING=true BETA_E2E_ROUND_PROTOCOL=true
    BETA_E2E_SESSION_SUMMARIES=true BETA_E2E_IDEA_BOARDS=true
    pnpm test:e2e:beta "--project=$project"
  )
  local -a visuals=(
    timeout --kill-after=10s 5m env BETA_E2E_VISUAL_IMPORTS=true
    pnpm test:e2e:beta "--project=$project"
  )
  local -a main_specs=() visual_specs=()
  local translation_spec='' suggestions_spec='' text_spec='' survey_source_spec='' board_source_spec=''
  local file exact record_beta_coverage=false
  if (($# == 0)); then
    main_specs=(--grep-invert='(?:presentation-(translation|question-suggestions|private-sharing|text-assistance)|private-presentation-templates|survey-source-brief|idea-board-source-brief)\.spec\.ts')
    visual_specs=("$visual_import" "$static_export" "$sharing" "$private_presentation_templates")
    translation_spec=$translation
    suggestions_spec=$suggestions
    text_spec=$text
    if [[ -f $survey_source && ! -L $survey_source ]]; then
      survey_source_spec="${survey_source%.spec.ts}[.]spec[.]ts$"
    fi
    if [[ -f $board_source && ! -L $board_source ]]; then
      board_source_spec="${board_source%.spec.ts}[.]spec[.]ts$"
    fi
  else
    record_beta_coverage=true
    # A changed file may have cases for only one of the projects or text profiles.
    authoring+=(--pass-with-no-tests)
    visuals+=(--pass-with-no-tests)
    for file in "$@"; do
      exact="${file%.spec.ts}[.]spec[.]ts$"
      case "$file" in
        "$translation") translation_spec=$exact ;;
        "$suggestions") suggestions_spec=$exact ;;
        "$text") text_spec=$exact ;;
        "$survey_source") survey_source_spec=$exact ;;
        "$board_source") board_source_spec=$exact ;;
        "$visual_import"|"$static_export"|"$sharing"|"$private_presentation_templates"|"$localized_visual"|"$advanced_interactions"|"$interaction_map")
          visual_specs+=("$exact") ;;
        *) main_specs+=("$exact") ;;
      esac
    done
  fi

  # Each invocation starts a new API to reset workspace fixtures and rate budgets.
  if ((${#main_specs[@]})); then
    run_browser "$project-main" "${authoring[@]}" "${main_specs[@]}"
  fi
  if [[ -n $translation_spec ]]; then
    run_browser "$project-translation" "${authoring[@]}" "$translation_spec"
  fi
  if [[ -n $suggestions_spec ]]; then
    run_browser "$project-suggestions" "${authoring[@]}" "$suggestions_spec"
  fi
  if [[ -n $text_spec ]]; then
    run_browser "$project-text-recovery" "${authoring[@]}" "$text_spec" "--grep=$receipt_title"
    run_browser "$project-text-remaining" "${authoring[@]}" "$text_spec" "--grep-invert=$receipt_title"
  fi
  if ((${#visual_specs[@]})); then
    run_browser "$project-visual-import" "${visuals[@]}" "${visual_specs[@]}"
  fi
  # Cited artifact specs run only on mobile and use isolated in-memory provider fixtures.
  if [[ -n $survey_source_spec && $project == *-mobile ]]; then
    run_browser "$project-survey-source" env -u DATABASE_URL -u REDIS_URL \
      BETA_E2E_SURVEY_SOURCE=true pnpm test:e2e:beta "--project=$project" "$survey_source_spec"
  fi
  if [[ -n $board_source_spec && $project == *-mobile ]]; then
    run_browser "$project-board-source" env -u DATABASE_URL -u REDIS_URL \
      BETA_E2E_IDEA_BOARD_SOURCE=true pnpm test:e2e:beta "--project=$project" "$board_source_spec"
  fi
}

beta_browsers() {
  local selection=$1
  shift
  local project file
  local -x BETA_E2E_SURVEY_SOURCE=false
  local -x BETA_E2E_IDEA_BOARD_SOURCE=false
  local -a specs=()
  # run_browser collects focused reports from the nested beta_profile calls.
  local -a beta_coverage_reports=()
  if [[ $selection == specs ]]; then
    local paths="$report_directory/beta-changed-paths"
    if ! git diff --name-only -z --no-renames --no-ext-diff --diff-filter=ACMRT \
      HEAD^ HEAD -- tests/beta-e2e/ > "$paths"; then
      printf 'Could not determine the changed beta specs.\n' >&2
      failed=1
      return
    fi
    while IFS= read -r -d '' file; do
      if [[ $file =~ ^tests/beta-e2e/[a-z][a-z0-9-]*\.spec\.ts$ && -f $file && ! -L $file ]]; then
        specs+=("$file")
      fi
    done < "$paths"
    if ((${#specs[@]} == 0)); then
      printf 'No changed beta specs in the verified checkout.\n' >&2
      failed=1
      return
    fi
    printf 'Focused beta spec: %s\n' "${specs[@]}"
  fi
  if run_step beta-build node scripts/ci/browser-diagnostics.mjs \
    --output "$report_directory/browser/beta-build/resources.jsonl" -- \
    node scripts/build/browser.mjs build beta; then
    local -x PLAYWRIGHT_PRODUCTION=true PLAYWRIGHT_REUSE_BUILD=true
    for project in "$@"; do
      if [[ $selection == smoke ]] ||
        { [[ $selection == specs && $project == chromium-beta ]] && selected beta-smoke; }; then
        run_browser "$project-smoke" env BETA_E2E_ROUND_PROTOCOL=true \
          pnpm test:e2e:beta "--project=$project" tests/beta-e2e/workspace-navigation.spec.ts \
          tests/beta-e2e/presentation-content-only.spec.ts tests/beta-e2e/survey-results.spec.ts
      fi
      if [[ $selection == specs ]]; then
        beta_profile "$project" "${specs[@]}"
      elif [[ $selection == tests ]]; then
        beta_profile "$project"
      fi
    done
    if [[ $selection == specs ]]; then
      if ((${#beta_coverage_reports[@]} == 0)); then
        printf 'No focused beta browser reports were requested.\n' >&2
        failed=1
        return
      fi
      run_step beta-spec-coverage node "$trusted_ci_dir/jenkins-beta-coverage.mjs" \
        "${beta_coverage_reports[@]}" -- "${specs[@]}"
    fi
  fi
}

third_party_notices() {
  node22 pnpm licenses:report && git diff --exit-code -- THIRD_PARTY_NOTICES.md
}

observability_checks() {
  run_step prometheus-rules-input cp "$observability_source/alerts.yml" "$observability_temp/alerts.yml"
  run_step prometheus-config prometheus_checks prometheus.yml check config
  if [[ $mode == preflight ]]; then return; fi
  run_test_step prometheus-alerts promtool prometheus_alert_tests
  run_step prometheus-single-vm single_vm_prometheus
  run_test_step alert-routes-example amtool alert_routes "$observability_source/alertmanager.example.yml"
  run_test_step alert-routes-single-vm amtool single_vm_alert_routes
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
    run_step package-tests package_tests "${filters[@]}"
  fi
  if selected support; then
    run_step lint-build pnpm lint:build
    run_test_step ci-runtime-tests node ci_runtime_tests
    run_test_step smoke-support vitest vitest_report env VITEST_MAX_WORKERS=1 pnpm test:smoke-support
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
  elif selected beta-specs; then
    beta_browsers specs chromium-beta chromium-beta-mobile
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
    run_test_step ci-runtime-tests node ci_runtime_tests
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
