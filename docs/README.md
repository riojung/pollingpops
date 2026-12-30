# Polling Pops documentation

Polling Pops is a pre-release, independently branded comprehension recovery system for higher
education and workplace learning. Use this index to choose the shortest path for your role.

## Start here

The [Option B UX implementation record](option-b-ux-implementation.md) maps the customer
workflow refinements and the launch-facing work deferred to release readiness.

The public name is now Polling Pops. The [brand and interface guide](brand.md) includes
the new logo assets, palette, Candy Pop preset, and the technical names kept for compatibility.

| I want to…                                                           | Read                                                                                         |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Get guidance that matches my enabled workspace                       | Sign in and open the in-product `/help` page                                                 |
| Run Polling Pops locally and complete a first round                  | [Quick start](quick-start.md)                                                                |
| Create, host, join, recover, and review understanding                | [User guide](user-guide.md)                                                                  |
| Position and resize Presentation text, or use layout guides          | [Slide arrangement guide](user-guide.md#arrange-text-on-a-presentation-slide)                |
| Permanently remove archived work or retained session history         | [Deletion guide](user-guide.md#delete-archived-content-and-session-history)                  |
| Understand product behavior and interaction choices                  | [Product and experience design](design.md)                                                   |
| Review current capabilities, offers, and December market evidence    | [December product and market audit](product-market-audit-2026-12.md)                         |
| Select the next product increment and use issue-ready criteria       | [December implementation plan and backlog](product-market-delivery-plan-2026-12.md)          |
| Compare current Wayground and Mentimeter workflows and offers        | [November workspace experience benchmark](workspace-experience-benchmark-2026-11.md)         |
| Plan small workspace polish and compatible feature increments        | [Workspace experience delivery backlog](workspace-experience-backlog-2026-11.md)             |
| Check Team meetings content, provenance and pending language review  | [Team meetings editorial record](evidence/team-meetings-editorial-review-2026-11.md)         |
| Review the October competitor and customer-needs synthesis           | [October 27 competitor research](competitor-research-2026-10-27.md)                          |
| Benchmark broad presentation creation, especially Genially and Prezi | [November presentation benchmark](presentation-benchmark-2026-11.md)                         |
| Plan a low-priced presentation creator with Codex                    | [Presentation implementation plan](presentation-implementation-plan-2026-11.md)              |
| Compare and plan live charts, motion, and sound                      | [Live experience roadmap](live-experience-roadmap.md)                                        |
| Evaluate prioritized customer and differentiation increments         | [October 27 detailed backlog](competitor-backlog-2026-10-27.md)                              |
| Review the existing gated roadmap and selection rules                | [2026 market research and development plan](market-research-and-development-plan-2026-09.md) |
| Review the 2026 Kahoot-alternatives UX benchmark and plan            | [Kahoot-alternatives UX gap plan](kahoot-alternatives-2026-ux-gap-plan.md)                   |
| Review the competitive position and post-P0 roadmap                  | [Competitive strategy and roadmap](competitive-strategy-and-roadmap.md)                      |
| Capture or revisit future customer feature ideas                     | [Future product ideas backlog](future-product-ideas.md)                                      |
| Review live competition, the podium and final standings              | [Competition dashboard](idea-016-competition-dashboard-plan.md)                              |
| Follow IDEA 004 richer response format delivery                      | [Response formats implementation plan](idea-004-response-formats-plan.md)                    |
| Follow IDEA 005 summaries and sharing                                | [Session summaries implementation plan](idea-005-session-summaries-plan.md)                  |
| Follow IDEA 006 brainstorming and prioritization                     | [Brainstorming boards implementation plan](idea-006-brainstorming-boards-plan.md)            |
| Understand services, state, storage, and trust boundaries            | [Architecture and protocol](architecture.md)                                                 |
| Integrate with REST or realtime interfaces                           | [API and realtime reference](api.md)                                                         |
| Configure a gated institution pilot                                  | [Institution integration guide](institution-integrations.md)                                 |

The [Organization Library and Shared with me design](organization-shared-library.md) defines
published company content, direct distribution, access levels, independent copies and recipient
follow-up without widening private workspace access.
The [All content discovery reference](library-discovery.md) covers complete metadata search,
sort/filter counts, pagination and the boundary with specialized Library management views.
The [facilitator workflow backlog](facilitator-workflow-backlog-2026-12.md) plans the next
Library discovery, debrief and authoring improvements.

## Build and operate

- [Hosted business management](business-management.md) covers organization billing, workspace
  licenses, event credits, the operator console, dedicated jobs, and commercial launch gates.
- [Local operations quick guide](quick-start.md#day-to-day-commands) covers routine profile-aware
  restarts, logs, data-preserving stops, and the boundary between cleanup and an intentional reset.
- [Implementation status](implementation-status.md) describes what is implemented and what remains a release gate.
- [Presentation scene prototype](evidence/presentation-scene-prototype.md) covers the E00 development
  lab, local verification and remaining creator observations; [ADR 003](decisions/003-presentation-scene.md)
  records the native scene architecture and E01 integration boundary.
- [Content-only Presentation verification](evidence/presentation-content-only.md) covers the first
  E01 slice, real PostgreSQL/browser checks and the compatible-reader rollout requirement.
- [Native Presentation verification](evidence/presentation-native-scenes.md) covers version-4
  scenes, durable editing, authorized media retention and the first native delivery workflow.
- [Presentation direct-editing verification](evidence/presentation-direct-editing.md) covers
  pointer gestures, temporary multiselection and their history/autosave behavior.
- [Presentation rich-text verification](evidence/presentation-rich-text.md) covers opt-in
  formatted text, safe links, compatible artifact readers and shared delivery rendering.
- [Presentation E01 acceptance](evidence/presentation-e01-completion.md) covers slide visibility,
  linked-question filmstrip safeguards, durable save recovery and remaining release evidence.
- [Presentation design foundation](evidence/presentation-design-foundation.md) covers the first
  E02 themes/layouts, arrangement, image fit and compatible-reader requirements.
- [Presentation E02 acceptance](evidence/presentation-e02-completion.md) covers persistent groups,
  rotation, snap guides, editable information components, native scenario decks and video links.
- [Presentation E03 delivery](evidence/presentation-e03-delivery.md) covers the private presenter
  workspace, local timer, scoped audience stage and matching-reader rollout.
- [Recent contract and deletion upgrades](runbooks/upgrade.md#recent-content-report-and-deletion-upgrades)
  cover Presentation v2, Report V4, migration 048, and compatible rollback targets.
- [Release readiness ledger](release-readiness.json) is the machine-validated source of truth for
  single-VM beta and GA promotion gates; [evidence templates](evidence/README.md) cover human and
  provider verification.
- [Beta release preparation](runbooks/beta-release-preparation.md) lists the staging inputs,
  candidate binding, protected environment handoff, and execution order before gate acceptance.
- [Evidence command reference](evidence/README.md#repository-evidence-tools) lists the synthetic
  alert rehearsal, target-load bundler, backup/restore validator, research aggregate evaluator, and
  release-ledger checks. These tools validate structure and binding; they do not authenticate an
  external record or complete a gate.
- [Phase 0 evidence campaign](runbooks/phase0-evidence-campaign.md) sequences the interviews,
  observed sessions, usability study, independent review, and Phase 1 branch decision.
- [R2-04 delayed-probe pilot preflight](runbooks/r2-04-delayed-probe-pilot.md) covers one frozen Pack,
  separate live and delayed evidence, and the prerequisites for enrolling facilitators.
- [Production readiness](runbooks/production-readiness.md) is the promotion checklist for a public environment.
- [Build, service, and deployment](runbooks/deployment.md) is the command reference for product
  images, local service lifecycle, safe Docker cleanup and rebuilds, and digest-pinned remote
  single-VM promotion.
- [Local AWS staging and production promotion](runbooks/aws-staging-production.md) covers the
  isolated emulator rehearsal, exact-candidate evidence, real EC2/EBS/private-S3 foundation, and
  promotion through the existing release gates. [Emulator implementation notes](../infra/aws-emulator/README.md)
  record pinned upstream packages, licenses, TLS, and the local CORS workaround.
- [Single-VM staging readiness](runbooks/staging-readiness.md),
  [repository rename compatibility](runbooks/repository-rename.md),
  [Ubuntu 26 runner migration](runbooks/ubuntu-26-runner-migration.md),
  [repository governance](runbooks/repository-governance.md),
  [backup and restore](runbooks/backup-restore.md), [upgrade](runbooks/upgrade.md),
  [audience interaction moderation](runbooks/audience-moderation.md),
  [incident response](runbooks/incident-response.md), and
  [observability](runbooks/observability.md) cover release and routine operations.
- [Free-pilot Cloud Run guidance](../infra/cloudrun/README.md) is a separate pilot reference. The
  [Fly profile](../infra/fly/README.md) is legacy/reference material, not an active target.
- [Privacy data map](privacy-data-map.md) identifies stored data, purpose, and retention behavior.
- [Institution integrations](institution-integrations.md) documents creator OIDC, instructor LTI,
  audit export, residency evidence, and the capabilities that remain deliberately disabled.
- [Asset register](asset-register.md) records the origin and licensing of bundled product assets.
- [Creator authentication ADR](decisions/001-creator-authentication.md) records the deliberate P0
  choice and migration triggers.

## Release boundary

Development uses the local Compose stack. The disposable local AWS rehearsal uses a separate
Compose project and synthetic data; its evidence does not qualify IAM, AWS networking/hardware,
load, or hosted readiness. Hosted staging and production use a remote single-VM Compose
profile with digest-pinned images and separate runtime and migration credentials. The AWS
production overlay uses private S3 for live media and an EC2 instance role. This topology
has one failure domain and provides no high availability or SLA. It remains blocked for public
production until TLS, strict SSH host-key pinning, encrypted off-host backups, a clean
replacement-VM restore drill, target-host capacity evidence, and all other readiness gates pass.
The repository and deployment scripts do not establish that any environment has been provisioned
or deployed, nor do they establish legal approval, school-contract readiness, external security
assurance, or production capacity.

The signed-in `/help` page is available in the default Compose profile and adapts its written
steps and destinations to the active rollout. Its captioned quick-start video appears when the
professional Round builder is available. The longer user-guide video also requires themes,
Pulse, chat, Presentations and practice assignments for the workspace. Home, Library, Sessions
and Results navigation is available by default on every plan, subject to explicit Admin policy.
