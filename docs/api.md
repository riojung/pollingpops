# API and realtime reference

REST endpoints are versioned under `/v1`. Shared Zod schemas validate HTTP, realtime,
environment, persisted-version, and webhook boundaries. Errors use:

```json
{ "error": { "code": "STABLE_CODE", "message": "Actionable explanation", "requestId": "..." } }
```

Creator routes use the secure HttpOnly creator cookie. Session, staff, presenter, participant,
embed, and follow-up routes use their own scoped credentials as documented by the returned flow.

## Round client compatibility

Round create, join, answer, command, and sync requests accept optional `clientCapabilities`:

```json
{
  "protocolVersion": 3,
  "capabilities": [
    "poll.multiselect",
    "response.ranking",
    "response.open_text",
    "response.word_cloud"
  ]
}
```

This is the current browser profile. Omitted profiles retain implicit legacy version-2 support.
Capabilities cover live multiple-selection polls, ranking, open text, and word clouds. Rooms
require only the capabilities derived from their immutable published content.
Unknown versions/capabilities, duplicate capabilities, and capabilities attached to version 2
are rejected at request validation.

For `GET /v1/sessions/:id/snapshot`, pass the same profile as URL-encoded JSON in the
`clientCapabilities` query parameter (maximum 256 characters before URL encoding). Credentials
remain in Authorization, never the query string. Legacy requests may omit the parameter.

Allowlisted sessions created with `FEATURE_ROUND_CLIENT_PROTOCOL=true` use state schema 7, 8
(ranking), or 9 (text) and
expose `snapshot.roundProtocol`:

```json
{ "schemaVersion": 1, "minimumClientVersion": 2, "requiredCapabilities": [] }
```

Requirements come from the server and remain fixed for the session. Compatibility checks apply
to admission, resume, authenticated snapshots/sync, host commands and accepted-answer retries.
Insufficient support returns HTTP 409 with `CLIENT_UPDATE_REQUIRED` and instructions to refresh
and rejoin; existing accepted answers remain durable. Invalid credentials return authorization
errors before compatibility details. Realtime fanout additionally emits `client.update.required`
and disconnects an incompatible socket without sending a game snapshot. Compatible game and
audience event envelopes keep their existing versions and independent sequences.

For an immutable Round containing a poll with `maxSelections > 1`, the server freezes
`minimumClientVersion:3` and `requiredCapabilities:["poll.multiselect"]`. New extended drafts,
publication/import/duplication/restoration, and room creation require
`FEATURE_ROUND_CLIENT_PROTOCOL=true` plus the workspace UUID in `CORE_PARITY_WORKSPACE_ALLOWLIST`.
`GET /v1/auth/me` exposes `productFeatures.multiSelectPolls`, `rankingPolls`, `openTextPolls`, and
`wordCloudPolls` for authoring availability. All four formats use the same writer gate.

Poll questions may set `maxSelections` from one to the number of options, up to six; omission
retains exactly-one behavior. Submit `{kind:"poll",choiceIds:[...]}` with one or more distinct
permitted UUIDs, within the authored limit. Choice order is normalized for idempotent retries.
Opinions remain unscored and confidence-free. Report V5 uses null opinion correctness and
respondent-based option percentages; a poll-only report has null learning accuracy. Aggregate
distributions retain the five-respondent minimum and stay hidden before lock/reveal.

Ranking questions contain two to six options and optional `rankCount` from one to the option count;
omission requires the full list. Submit `{kind:"ranking",choiceIds:[...]}` in rank order with exactly
the authored count. Reordering changes retry intent. Results weight each rank by the total option
count minus its zero-based position, with unranked options worth zero and ties in authored order.

Open text and word clouds submit `{kind:"text",value:"..."}` once per participant/checkpoint.
NFC-normalized, trimmed responses are limited to 1,000 and 80 UTF-16 code units respectively.
Controls are rejected except open-text tabs/newlines. Clouds collapse whitespace and lowercase
Unicode for grouping. Text rooms are limited to ten text checkpoints and 250 participants, with
at most 250 accepted text responses per round, including audience turnover.

Text starts pending. Hosts/cohosts use `GET /v1/sessions/:id/response-moderation` with
`status=pending|approved|removed`, optional `roundId`, `limit` (1–50), and `cursor` to review.
Presenters and participants cannot read this queue. Host commands accept
`{action:"response.moderate",answerId,responseStatus:"approved"|"removed",commandId,expectedVersion}`;
the server supplies moderator identity. Approval/removal is revision-fenced and idempotent;
removal is terminal. New moderation stops after session finish; exact accepted retries remain valid.

Authorized session roles read `GET /v1/sessions/:id/response-results?roundId=...` with optional
`limit` and `cursor`. Results appear only after reveal and at least five approved respondents.
Cursors are version-fenced; refresh after a state change. Ordinary snapshots/realtime never carry
text bodies; participants recover `myResponseAccepted` and `myResponseModerationStatus` while
`myResponse` stays null. Pending/removed bodies are absent from public results, reports and standard
account exports. Moderation metadata survives round advancement; finished reports are immutable.

| Richest format          | Artifact | Answer response | Native JSON | Report | Game state |
| ----------------------- | -------- | --------------- | ----------- | ------ | ---------- |
| Multiple-selection poll | 2        | 3               | 5           | 5      | 7          |
| Ranking                 | 3        | 4               | 6           | 6      | 8          |
| Open text / word cloud  | 4        | 5               | 7           | 7      | 9          |

Legacy readers reject newer meanings in older versions; unknown future versions fail closed.
CSV carries optional `max_selections` and `rank_count`; older polls default to one selection.
QTI, practice and Recovery Packs explicitly reject these new live formats. Presentations and
their published-question Companion insertion support multiple-selection opinion polls and rankings
through the separate [Presentation document-v9 boundary](#presentation-opinion-formats); moderated
open text and word clouds require the [document-v10 boundary](#presentation-moderated-text). Surveys retain their independent version-2
multiple-selection support. Round protocol/state numbers in this table do not identify Presentation
document, response-row or report versions.

Flag-off new sessions retain state schema 5 or 6 without protocol metadata. Readers preserve
existing schema-7/8/9 sessions even after the writer flag is disabled. Legacy scoring and deadlines
are preserved; opinion formats remain outside learning accuracy and recovery denominators.

## Round starter-copy recovery

`GET /v1/starters?locale=...` and `GET /v1/starters/:id?locale=...` remain read-only and return
the current string `contentVersion`. `POST /v1/starters/:id/use` retains its legacy empty or
locale-only request and 201 `{quiz}` response. The additive durable request is:

```json
{
  "locale": "en-CA",
  "idempotencyKey": "UUID",
  "creationContext": { "actorId": "UUID", "workspaceId": "UUID" },
  "contentVersion": "VERSION_FROM_CATALOG",
  "expiresAt": "ISO_UTC_TIMESTAMP"
}
```

Preview actions pin the version returned with the inspected draft. Direct catalog-card actions
use the list response's version. Refresh a changed preview before explicitly renewing a request.

The current owner/editor authenticates with the creator cookie. First creation returns 201
`{quiz,replayed:false}`; an exact accepted retry returns 200 `{quiz,replayed:true}` with the
original Round's current record, without overwriting later edits or published versions.
Actor/workspace, template path, locale, pinned content version and expiry form the request
identity. Reusing an accepted key with different content returns 409 `IDEMPOTENCY_CONFLICT`;
a mismatched signed-in actor/workspace returns 409 `STARTER_COPY_CONTEXT_CHANGED`.

New intents have a 24-hour creation window; expiry beyond 24 hours plus five minutes of clock
tolerance returns 400 `INVALID_INTENT`. Accepted replay precedes current source-version,
expiry and response-writer feature checks while preserving current authentication and access
checks. Unaccepted expired attempts return 410 `STARTER_COPY_EXPIRED`; a changed catalog version
returns 409 `STARTER_CONTENT_CHANGED`. Archived/deleted targets return 410
`STARTER_COPY_TARGET_UNAVAILABLE`; an old key never recreates them. Receipts retain hashes and
target identity without template source content, follow workspace isolation, and are erased
with the workspace. The browser persists the exact bounded pending request before submitting it;
ordinary retries and reloads reuse it. Neither browsing nor preview creates a receipt or draft.
After a definitive uncommitted expiry or catalog-version rejection, explicit renewal updates the
pinned version/expiry under the same UUID and retains the previous request for recovery. If an
older in-flight request wins, the renewed body conflicts rather than creating another draft.
Only acknowledged success or a consumed unavailable target permits a new UUID for a new copy.

## Library metadata discovery

Creator-cookie `GET /v1/library/items` returns a bounded mixed workspace page and exact authorized
facets. It accepts `q`, `kind`, `status`, `sort`, `favorites`, `folder`, `from`, `to`, `limit` and a
query/context-bound `cursor`. For a nonempty search, `includeSlideMatches=true` also matches plain
text on visible slides in current published Presentations. A matching deck can include one
`slideMatch` with `versionId`, `slideId` and a bounded `excerpt`. Omit the opt-in to keep the
metadata-only response and search behavior.

Creator-cookie `GET /v1/library/presentations/:presentationId/versions/:versionId/slides/:slideId`
rechecks workspace access and resolves the exact slide in the current publication. It returns
`presentationId`, `versionId`, `slideId`, `presentationTitle` and `texts` containing title and
body text in reading order, with `lang` when the author set a text language. Keep the exact
`slideId` from the match, including its case. The response uses private, no-store caching. A missing or
unavailable slide returns 404, including after republishing, archiving or losing source access.

The authenticated `GET /v1/library/shares` accepts optional `q`, `kind`, `sort`, `progress`,
`permission` and opt-in facets (`includeFacets=true`; omitted keeps the legacy response shape).
Search retains its organization, direct-recipient and managed-sharing authorization.

See [Library discovery](library-discovery.md) for allowed values, cursor/count semantics and
compatibility. These read-only queries preserve existing editing, copying and publication permissions.

## Audience-scope foundation (partial M1)

### Survey Library metadata and product feedback

`PATCH /v1/surveys/:id/organization` accepts
`{folderId: UUID | null, expectedRevision, idempotencyKey}`. Owners/editors may move existing items;
foreign/missing folders return `NOT_FOUND` and stale revisions return `STALE_DRAFT`. Metadata-only
moves do not invalidate an already-published content revision. Survey readers expose `folderId`
and `updatedAt`; published content and frozen runs are unchanged. Survey favorites use the existing
`PUT /v1/library/favorites/survey/:artifactId` route and remain private to the signed-in creator.

`POST /v1/feedback` requires a creator cookie, including for viewers. The strict request contains
`{idempotencyKey, category: bug | idea | usability | other, message, page, allowContact?}`.
Message length is 10–4,000 characters; contact permission defaults false. The server strips page
queries, fragments and unknown path identifiers. Response is `{feedbackId, receivedAt}` after
durable commit. Exact retries return that receipt, changed payloads with the same key return
`IDEMPOTENCY_CONFLICT`. A distributed per-user budget allows five new submissions per ten minutes;
atomic intent markers charge each workspace-scoped retry key at most once, including simultaneous
new-key retries on different API processes. Previously admitted and durable exact retries remain
available after the budget is exhausted. Invalid payloads return 422
`VALIDATION_ERROR`; `RATE_LIMITED` returns 429. No public listing or external issue creation occurs.

`GET /v1/admin/feedback?limit=50&cursor=OPAQUE` requires the configured administrator Bearer token.
It returns a bounded private queue ordered by `createdAt DESC, id DESC`. Use the returned opaque
`nextCursor` unchanged. Versioned cursors carry both ordering fields and remain valid when the
anchor report is deleted. Legacy UUID cursors remain accepted while their anchor exists; invalid,
future-version or missing legacy anchors return 422 `INVALID_CURSOR` with a refresh instruction.
Contact email appears only when the
submitter opted in; user IDs and retry keys are omitted. Feedback follows a 90-day retention window,
is included only in the submitting creator's account export and is deleted with that account or
workspace. Keep administrator credentials out of URLs, browser storage, and issue attachments.

### Ordered Survey pages

Survey document v3 adds `pages:[{id,title,description,questionIds}]` to the existing flat `items`.
There must be 1–20 uniquely identified pages. Their question references form an exact ordered
partition of `items`; published pages cannot be empty. V1/v2 reject page fields and retain their
existing shape. The ordinary writer/legacy upgrade target remains v2; v3 readers preserve pages.

Page-aware guest requests send `x-pollingpops-survey-schema: 3` for join-by-code, direct join,
attempt recovery and progress/final mutations. A v3 room requires that declaration before
admission or content/receipt delivery; missing or unsupported readers get 409
`SURVEY_CLIENT_UPDATE_REQUIRED`. Existing v1/v2 rooms remain compatible without the header.
The normal guest token/password and admission policies continue to apply.

Fresh v3 saves, publishing, independent copying and launches require the current workspace's
`surveyPages` product capability and the existing edit role. This separate capability defaults off,
depends on `surveys` and is enabled only through the existing operator product policy for eligible
plans. `/v1/auth/me.productFeatures.surveyPages` exposes the effective boolean. Missing grants
return 409 `SURVEY_PAGES_NOT_ENABLED`; Library copying applies the destination workspace's grant.
An implicit v3→v2 save is rejected. Repository maximum-schema policy defaults to 2 and is checked
after exact accepted-receipt recovery, including when `surveyPages` is later paused. Existing parent
Survey creation gates and authorization still apply. Blank/template and legacy source-copy
generation retain their existing v2 behavior and retry hashes. Version3 creator views become
read-only when page editing is unavailable; retained guest readers do not depend on this grant.

Guest mutation bodies, response maps and final required-field validation are unchanged. The
client validates the current page before Next and waits for the full-map progress acknowledgement
before changing pages; only the final page submits. Resume uses saved responses rather than
stored page visits. Aggregate schema2 remains flat and preserves closure, minimum samples and
respondent denominators. See the [contract, lifecycle and rollout decisions](survey-pages.md).

For an authorized v3 Survey, `GET /v1/library/shares/:id` adds
`surveyPages:[{id,title,description,questionIds}]` alongside the existing whitelisted `questions`.
These participant-facing instructions come from the pinned published snapshot. The shared
reader validates the page partition and renders each heading/description before its questions.
V1/v2 Surveys and Rounds keep their flat response shape; Presentation review stays unchanged.
No answer keys, explanations, private metadata or unpublished draft edits enter this projection.

The separate `@openround/contracts/survey-branching` readable schemas accept frozen v4 conditional
pages. Migration 118 expands stored versions to 1–4; mutation schemas and `surveyPages` remain
v1–3. A browser declares reader maximum4 using the exact `x-pollingpops-survey-schema: 4` header;
supported declarations 3 and 4 can read older versions, while unknown/malformed headers fall back
to legacy maximum2. V4 public metadata, creator list/detail, admission, attempt recovery and
response acknowledgements require reader4; existing authorization/password rules still apply.

V4 guest mutations retain `{idempotencyKey,expectedRevision,responses}`. The complete response map
replaces saved answers; hidden or unknown question IDs are rejected, and required checks consider
only eligible questions. Accepted historical receipts never overwrite newer saved answers. No
page visit history or per-participant branch trace is exposed. Fresh v4 writes, publication,
launch and copies return `SURVEY_BRANCHING_NOT_ENABLED`; Library share/copy/projection paths also
remain unavailable. V4 results return `SURVEY_BRANCHING_RESULTS_NOT_AVAILABLE` before aggregation,
and summary/derived export creation remains unavailable pending branch-aware privacy qualification.
Account exports preserve authored conditions and continue omitting guest answers/credentials.
See the [selected visibility rules and remaining gates](survey-branching.md).

### Self-paced Survey beta

Creator-cookie routes: `GET/POST /v1/surveys`, `GET/PUT /v1/surveys/:id`, `POST /publish`, `/archive`,
`/rooms` under that Survey, and `GET /v1/surveys/templates`. Create takes
`{idempotencyKey,title?,templateId?,sourceId?}` (one source maximum). PUT takes
`{idempotencyKey,expectedRevision,draft}`; publish/archive require key and revision. Room creation
adds `windowDays?` (1–30, default seven) and freezes the published version. For new runs,
`closesAt = creation time + windowDays` and `expiresAt = closesAt + reportRetentionDays`
(Free: 30 days; Pro: 365; Community: operator configuration). Early manual closure does not change
either stored deadline. Existing frozen runs keep their original deadlines. Workspace routes `GET /v1/survey-rooms`,
`GET /v1/survey-rooms/:id`, `/results`, `POST /close` (key), and `DELETE` provide sharing, aggregate
evidence and lifecycle controls. Lists use UUID cursors and a maximum page size of 50. Viewer writes
are denied; permanent room deletion requires the workspace owner, while editors may close a run.
New writers require all Survey flags and the core-parity allowlist.

The Survey editor debounces draft PUTs, serializes them, and coalesces newer edits while a request
is in flight. Transient failures retry the identical serialized body, including its key and
expected revision, up to three automatic attempts. Exhausted retries retain that intent for
explicit retry; they never substitute a newer draft under an old key. `STALE_DRAFT` stops autosave
without adopting or overwriting another editor's content. Publication/duplication/archive use the
acknowledged revision after draining pending saves. Sharing also requires that revision to be
published. This uses the existing API and schemas; no new migration is required.

New Survey documents/drafts use `schemaVersion:2`; readers also accept version 1 and reject future
versions. A v2 `poll` question may set `maxSelections` from 1 to the number of options (maximum six).
Omission means one. Limits above one are invalid in v1; ratings cannot set this field. This setting
also applies to gated live Round opinion polls. Polls remain unscored opinions.
Migration 063 expands storage checks without rewriting old rows.
Compatible web/API readers must remain deployed after any v2 writes.

Results use `schemaVersion:2` and include `resultsStatus: collecting | insufficient_sample | available`. While a run is open,
all distributions are empty and question `answeredCount` values are null, even above five submissions.
Manual closure or the server deadline releases final distributions only. Each question also has a
`suppressed` flag: fewer than five answers (including optional questions) keeps its counts hidden.
Room deletion/retention removes creation receipts as well as attempts, so retries cannot return a
deleted room. Archived Surveys remain valid duplication sources, not editable originals.
Poll question aggregates include `maxSelections` and `percentBasis:"respondents"`. Each option's
count is the number of finalized respondents who selected it; counts may sum above the answered
count. Only question-level aggregates are returned, never a respondent's selection set.

Guest endpoints use a room-only 32-byte hex bearer in Authorization, never URLs or creator cookies:
`POST /v1/survey-rooms/join` takes `{code}`; `GET /v1/survey-rooms/:id/attempt` resumes progress;
`POST /draft` and `/submit` take `{idempotencyKey,expectedRevision,responses}`. Responses map question
UUIDs to `{kind:"poll",choiceIds:[one or more unique choice UUIDs]}` or `{kind:"rating",value:integer}`.
Poll IDs must exist in the frozen question and respect its selection limit. Sets are sorted before
storage/idempotency hashing; reversed order is the same response. Attempt views include the room
`schemaVersion` and guest `responseSchemaVersion` (1 or 2). Finalization
validates required items atomically. Same-key retries return the original receipt; differing payloads
return `IDEMPOTENCY_CONFLICT`. Server deadlines override client clocks. Organizer endpoints do not
return respondent-linked rows, and creator cookies cannot authorize guest attempt reads.

Universal preflight adds `artifactType:"feedback_room"` and a resource-only `/survey/:id` destination;
code/link/QR still use the same registry. `WorkspaceProductFeatures.surveys` controls creation, not
accepted read/resume/submission paths. Stable errors include `ROOM_CLOSED`, `STALE_DRAFT`,
`VALIDATION_ERROR`, `PARTICIPANT_LIMIT`, `IDEMPOTENCY_CONFLICT`, `RATE_LIMITED`, `NOT_FOUND`,
`UNAUTHORIZED` and `ENTITLEMENT_LIMIT`.

These additive interfaces do not replace legacy `/v1/sessions/:id/...` routes or game events.
Use `Authorization: Bearer <room credential>`; credentials are never accepted in URLs. Responses
are `private, no-store`. The explicit `kind` selector prevents cross-engine ID ambiguity.

| Interface                                                          | Implemented behavior                                                                                                                                                             |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/audience-scopes`                                         | Body `{kind:"presentation",sessionId,idempotencyKey}` (UUIDs). Native host pass only. Returns 201 on first activation, 200 on retry; scope/event commit atomically.              |
| `GET /v1/audience-scopes/:scopeId?kind=round\|presentation`        | Authorized version-1 metadata, identity disclosure, audience sequence, permissions, and enabled interaction features.                                                            |
| `GET /v1/audience-scopes/:scopeId/availability?kind=presentation`  | Native host/participant/Companion credential. Read-only `{schemaVersion:1,available,activated,canActivate}` discovery; creates no scope. Only a host can activate.               |
| `POST /v1/audience-scopes/:scopeId/sync`                           | Body `{kind,limit?}`; limit 1–50, default 50. Round returns `{scope,round:{interactions,qna}}`; disabled Round Q&A is `null`. Presentation returns `{scope,presentation:{qna}}`. |
| `GET /v1/audience-scopes/:scopeId/qna/questions?kind=presentation` | Authorized version-1 Q&A page; optional cursor and limit 1–50 (default 50).                                                                                                      |
| `POST /v1/audience-scopes/:scopeId/qna/commands`                   | Body `{kind:"presentation",command}`; atomic Q&A mutation. Returns `{receipt,duplicate}` after commit.                                                                           |

Presentation hosts can request `spotlight=1` on the Q&A page to receive `spotlightQuestionId`
alongside the list, including when the selected question falls outside that page. The field is
available when the room is active and Q&A is enabled. `PATCH /v1/audience-scopes/:scopeId/qna/spotlight?kind=presentation`
accepts `{questionId, expectedQuestionId}` from a native host pass and returns `{spotlightQuestionId}`.
Send `questionId: null` to hide the observed selection. A stale selection returns `409 CONFLICT`.
The Stage and open host Q&A panels pick up spotlight writes through polling. Participant Q&A
uses its own event sequence.

Activation requires `FEATURE_AUDIENCE_SCOPES=true` and the workspace in
`CORE_PARITY_WORKSPACE_ALLOWLIST`; its distributed per-credential budget is 20 requests/minute,
in addition to the normal per-IP limiter. The native Presentation host pass is not interchangeable
with a creator cookie or Companion pass. Reads, sync, and accepted activation retries remain
available during writer rollback, but expired/revoked credentials do not.

Audience reads use individual room/credential-hash buckets rather than the generic 300/minute IP
budget. Every read first consumes an independent 10,000/minute IP ceiling, shared across discovery,
scope metadata, Q&A pages and sync, regardless of caller-supplied tokens or scope IDs. Both local
and shared-cache guards run before credential-bucket allocation and repository authentication.
Discovery allows 120 requests/minute; scope metadata, Q&A pages and sync share a separate
720/minute state-read budget. Local and shared-cache limits enforce the same budgets across API
processes. No raw pass or alias appears in a limiter key. Temporary 429/server/network read failures
retry with bounded backoff; authorization and schema failures require a fresh credential or client.

The Presentation scope shares its source session ID, freezes facilitator-visible alias policy and
source retention. Activated scopes now advertise Q&A availability; chat and Pulse remain false.
Presentation host/participant/Companion Q&A panels use native passes and omit creator cookies.
Replies remain pending. Existing Round aliases remain moderator-visible, including
when their public Q&A display is anonymous. Organizer-blind feedback is not implemented yet.

Additive Socket.IO messages:

- `audience.scope.subscribe`: `{kind,scopeId,token}`; acknowledges `{data:{scope}}`.
- `audience.scope.sync.request`: same plus `limit?`; returns the REST sync shape.
- `audience.scope.activated`: `{schemaVersion:1,eventId,scopeId,audienceSeq,serverTime,
type:"audience.scope.activated",payload:{kind:"presentation"}}`.
- `audience.qna.updated`: the same metadata envelope with this type, no question ID/body/author.
  Fetch current authorized Q&A state; removed bodies are never replayed.

Bindings and sequence cursors are separate from game/Presentation control subscriptions. Revalidate
credentials on sync and before delivery. Duplicate outbox deliveries retain `eventId`; consumers
must deduplicate. A reconnect/gap requests current state rather than assuming exactly-once delivery.
Sockets allow at most five scoped subscriptions and twenty scope requests per ten seconds. Only
metadata-only activation and Q&A invalidations are supported; arbitrary/private outbox payloads are
not broadcast. Legacy Round `audience.sync.request`, `qna.*`, and interaction events are unchanged.
Scoped subscription does not yet replace the legacy Round live-event subscription; Round clients
continue using existing session bindings for ongoing Q&A/chat/Pulse updates.

Scope errors include `UNAUTHORIZED` (401), `NOT_FOUND` (404), `ROOM_CLOSED` and idempotency
`CONFLICT` (409), `VALIDATION_ERROR` (400), and `RATE_LIMITED` (429). Messages identify the
credential/rollout/lifecycle problem and a retry or rejoin action. Apply migrations 059–060 and
compatible readers before activation. Surveys, feedback-room admission/settings, scoped chat/Pulse,
Q&A replies and export/share routes are deliberately not registered by this increment.

### Presentation Q&A commands (gated preview)

Every command requires a UUID `idempotencyKey`. Retry the same command/key after network loss.
The receipt is `{schemaVersion:1,idempotencyKey,resourceId,audienceSeq}`. Reusing a key for different
content returns `CONFLICT`. Accepted retries do not increment sequences, votes or action budgets
and never return historical question bodies.

- `question.create`: `{type,idempotencyKey,body}`; participants only; 1–1,000 characters.
  Text is normalized; HTML/invisible controls are removed. Education defaults to premoderation
  and anonymous-public display; workplace to postmoderation and alias-public display. Hosts can
  see aliases in both modes. Replies are disabled in this preview.
- `vote.set`: `{type,idempotencyKey,questionId,voted}`; participants only, public questions only.
  One vote per participant/question; `voted:false` removes it.
- `settings.update`: `{type,idempotencyKey,expectedAudienceSeq,settings}`; host only. Supply
  `{enabled,displayMode,moderationMode,participantReplies:false}`.
- `question.moderate`: `{type,idempotencyKey,expectedAudienceSeq,questionId,status,label,banAuthor}`;
  host only. `label` is null or 1–80 characters. Banning targets the author internally without
  exposing an author identifier. Removed questions cannot be republished.

Use the latest page's sequence for host changes; on conflict refetch and give the revised command
a new key. Pages include `schemaVersion:1`, `lifecycle`, `audienceSeq`, `settings`, `questions`,
and `nextCursor`. Hosts see the moderation queue, participants public/own questions, Companion
public questions only. Removed bodies are blank for everyone. Reads allocate no settings/event.
Finished rooms are read-only while credentials remain valid; accepted receipts remain retryable.
Companion credentials cannot submit, vote, change settings or moderate.

Additional errors: `QNA_DISABLED`, `MODERATION_REQUIRED` (409) and `QNA_RATE_LIMITED` (429).

### Private Presentation Q&A transcript

`GET /v1/presentation-sessions/:id/qna-transcript` reads up to 30 rows from a retained, finished
Presentation with a ready report. Current workspace owners and editors authenticate with their
creator session. Keep the same `audienceSeq` when appending pages and pass `nextCursor` as `cursor`
until it is null. A fresh read starts from the newest question.

Version 1 returns `sessionId`, `status`, `audienceSeq`, `questions`, `nextCursor`, and `canExport`.
Available rows contain the question ID, text, published or answered status, vote count and
submission time. The state is `not_enabled` when Q&A was never activated or is disabled and
`suppressed` for one to four public questions. Both return an empty list with no cursor or export. An enabled empty Q&A is
available with zero rows. Author aliases/IDs, moderation labels and nonpublic text are excluded.

`GET /v1/presentation-sessions/:id/qna-transcript.csv` downloads the complete eligible transcript
with formula-safe UTF-8 cells when workspace CSV export is allowed. The export supports up to
2,000 questions. Both reads are private and
uncached and recheck report authority and Q&A state before returning content. The transcript has
its own read path. Aggregate insights, public summary links and summary exports keep their existing
projections.
Durable accepted-action limits are five questions or thirty vote actions per actor/minute;
moderator actions allow 120/minute. Capacity is 200 questions per participant and 2,000 per scope.
A separate shared request limit allows 120 mutation requests per credential/scope/minute,
including retries. These interaction budgets do not increase participant caps or add edition gates.

## Service and feature APIs

- `GET /health/live` — process liveness and the build-time `buildId` used to bind readiness
  evidence to the deployed candidate.
- `GET /health/ready` — active PostgreSQL and Redis-compatible checks; returns 503 without secret
  connection detail when either is unavailable.
- `GET /v1/features` — public URL, edition mode, effective
  signup/session/media/experience/Pulse/chat switches, and deployment-level `uxBeta` and
  `recoveryRehearsal` availability.
- `POST /v1/product-events` — creator-authenticated batch of 1–20 schema-allowlisted beta events;
  accepted names are `creation_started`, `creation_completed`, `round_published`,
  `first_block_created`, `draft_save_failed`, `draft_conflict`, `publish_blocked`,
  `creation_abandoned`, `presentation_host_started`, `presentation_reconnected`,
  `setup_recipe_selected`, `host_setup_completed`, `participant_joined`,
  `first_answer_submitted`, `response_saved_acknowledged`, `question_locked`, `insight_shown`,
  `intervention_started`, `recheck_opened`, `linked_recheck_opened`, `report_reconciled`,
  `report_viewed`, `followup_shared`,
  `practice_assignment_created`, `practice_assignment_shared`, `rehearsal_started`, and
  `rehearsal_completed`. Feature-on plus explicit workspace allowlist
  membership is required; excluded workspaces receive `{ "accepted": 0 }`. `accepted` means the
  events entered the bounded best-effort persistence queue; the request does not wait for storage.
- `GET /metrics` — private Prometheus output when enabled and authorized.

`workspaceShell` is enabled by default for Free, Pro, and Team workspaces, independently of
`uxBeta`, deployment flags, and pilot allowlists. A saved Admin feature rule remains authoritative
for its enabled state and included plans. Home, Library, Sessions, and Results use that resolved
workspace policy. `FEATURE_WORKSPACE_SHELL` remains accepted for configuration compatibility but
no longer gates the baseline workspace.

For features without a saved Admin rule, `FEATURE_UX_BETA`, `FEATURE_RECOVERY_REHEARSAL`,
`FEATURE_PRACTICE_ASSIGNMENTS`, `FEATURE_BUILDER_V2`, `FEATURE_PRESENTATIONS`,
`FEATURE_PRESENTATION_REALTIME`, `FEATURE_PRESENTATION_COMPANION`, `FEATURE_LIVE_FLEX_MODE`, `FEATURE_QUESTION_HEALTH`,
`FEATURE_DECISION_REPLAY`, `FEATURE_GROUPS`, and `FEATURE_DISCOVER` default off. These
opt-in switches control their inherited rollout. Disabling Presentations blocks
new Presentation authoring; disabling Presentation realtime, or removing its workspace allowlist,
blocks new live-session creation. Existing live sessions, scoped credentials, reports, joins,
commands, responses, and recovery reads remain registered and usable so a rollback cannot strand
an active room or make its evidence unreadable. Disabling Groups removes its collaboration routes.
`FEATURE_PRESENTATION_REALTIME`, `FEATURE_PRESENTATION_COMPANION`, `FEATURE_LIVE_FLEX_MODE`, `FEATURE_QUESTION_HEALTH`, and
`FEATURE_DECISION_REPLAY` require explicit `EVIDENCE_FEATURES_WORKSPACE_ALLOWLIST` membership.
Disabling `FEATURE_LIVE_FLEX_MODE` prevents new flex Rounds or Presentations, but never disables
control, joining, answering, or reporting for an existing flex room. Decision replay eligibility
is resolved by the server and frozen on each new Round session; disabling its creation gate preserves captured evidence and existing reports.
Question Health has separate rollback behavior described below.
Inherited professional beta features require explicit membership in `UX_BETA_WORKSPACE_ALLOWLIST`;
an empty allowlist enables none of those beta features. This does not restrict baseline workspace
navigation. Presentation authoring, new Presentation-session creation, and Groups enforce their
applicable workspace eligibility; a deployment flag alone cannot make new gated content available
to an unlisted workspace. Explicit Admin rules override the inherited feature flags and allowlists
while preserving prerequisite and plan checks. Public Presentation join and participant routes
authenticate against the existing session rather than
re-evaluating creation eligibility. Rehearsal requires both flags and allowlist membership.
Standalone practice creation similarly requires the UX beta, its
independent practice flag, and allowlist membership; already-issued participant links and creator
close/revoke controls remain available when creation is disabled.
Because guests do not call `/v1/auth/me`, every role-filtered session snapshot carries the
workspace-resolved `uxBeta` value. The public feature view is deployment availability, not evidence
that a particular workspace is allowlisted.

Product events accept only `creationPath`, `artifactType`, `recipe`, `scenario`, `segment`,
`betaVersion`, and `durationBucket` categorical dimensions. The server replaces `segment` and
`betaVersion` with trusted workspace/release values. Actor/object IDs, content, answers, aliases,
source text, and free-form metadata are rejected. Creation events require `creationPath`; creation
and authoring events require the bounded `artifactType` value (`round` or `presentation`); setup
selection requires `recipe`; both rehearsal events require `scenario`; and rehearsal completion
also requires `durationBucket`. Raw rows expire after 30 days and the same bounded labels feed the
Prometheus counter.
Browser-submitted events remain useful product telemetry but are excluded from the
`openround_recovery_funnel_stages_total` server-recorded gate metric.
Authoritative server transitions emit publish, room-created, join, first-answer, durable-save,
lock/insight, intervention, recheck, ready-report-view, and committed practice-assignment creation
milestones. `followup_shared` and `practice_assignment_shared` are emitted only from an explicit
Copy or link-download action, never merely because a practice link was created.
All product-event writes run through a bounded serial dispatcher, are drained before repository
shutdown, and log failures without delaying or failing the originating product flow.
The retention result/log and `openround_retention_records_total` expose deleted product-event
counts under the bounded `product_event` resource label.

## Authentication, workspaces, and account

- `POST /v1/auth/email-verification` — `{email, segment, acceptPolicies: true, returnTo?}`;
  sends a single-use 15-minute verification link for an unverified address. Already verified
  addresses receive the same hosted 202 response without another verification email, token, PIN,
  or account change. No account or session is created on request.
- `POST /v1/auth/magic-link` — compatibility alias for email verification; never signs in.
- `GET /v1/auth/verify?token=...` — verifies/provisions the free identity, then redirects to
  `/signin?verified=1&returnTo=...` without setting a session cookie. Invalid, expired, and reused
  verification links return 400. A different outstanding link for an already verified identity
  acknowledges verification without changing its profile, workspace, plan, segment, or consent.
- `POST /v1/auth/pin/request` — `{email, acceptPolicies: true, returnTo?, workspaceId?}`;
  returns 202 `{accepted, challengeId, expiresInSeconds: 600, resendAfterSeconds: 60}` with a
  server-issued challenge handle. Only verified active identities receive an email;
  unknown/unverified identities receive the same hosted response shape. A 202 response does not
  confirm recipient delivery. Optional workspace selection requires current membership.
  A newly issued PIN replaces older PINs.
- `POST /v1/auth/pin/verify` — `{challengeId, pin}` with a six-digit string (including leading zeros);
  returns `{redirectTo}` and the creator cookie only after successful, single-use verification.
  Wrong, expired, exhausted, and reused credentials return 401; malformed input returns 400.
- `GET /v1/auth/me` — creator/workspace context, entitlements (including `cohosting`), branding,
  and workspace-resolved `productFeatures` after Admin policy or inherited rollout configuration
  is applied. The `workspace` object carries the actual name, explicit personal/organization
  account type, organization identity and assigned role, license unit, plan source, and settings
  permissions. Community feature access is distinct from a paid organization subscription.
  The top-level `csvExportUnavailableReason` and `checkpointSetImportUnavailableReason` fields
  reflect the same effective `csvExport` grant. Both are `null` when the grant is enabled,
  `operator_policy` when an explicit rule denies access, and `plan_limit` when the deployment's
  default plan entitlement denies access.
  When `productFeatures.presentationRealtime` is false, the optional
  `productFeatures.presentationRealtimeUnavailableReason` explains setup availability for the
  workspace's effective plan. `operator_policy` means a saved rule disables live Presentations
  or a prerequisite, or excludes the effective plan. `rollout_unavailable` means the workspace
  is blocked by inherited rollout flags or allowlists. A blocking saved rule takes precedence
  when both apply. The reason is omitted when live Presentations are enabled.
  `productFeatures.canvasBoardsCreationUnavailableReason` and
  `productFeatures.ideaBoardsCreationUnavailableReason` use the same reason values and precedence
  for Board creation in the active workspace. Canvas creation depends on the Brainstorming Board
  feature. Each reason is omitted when its feature is enabled.
  For active-workspace owners and editors, `productFeatures.ideaBoardsLaunchUnavailableReason`
  and `productFeatures.canvasBoardsLaunchUnavailableReason` explain a separate launch denial
  when the corresponding Board feature is enabled. `operational_pause` means the runtime
  session-creation control is paused. `organization_restricted` means the required active
  organization or workspace is unavailable. The runtime pause takes precedence. The organization
  and workspace gate applies to Brainstorming Boards in hosted business mode and to Canvas creation
  in all modes. These fields are omitted when there is no applicable launch denial.
  Role and workspace permissions apply separately. Clients can show a generic availability message
  for a missing or unfamiliar reason.
- `POST /v1/auth/logout`
- `GET /v1/workspaces` — authenticated identity's accessible workspaces with account/organization
  metadata. `activeWorkspaceId` is null after selected workspace access has been revoked.
- `POST /v1/workspaces/{id}/select` — explicit authenticated identity-level selection, including
  when the previous selected workspace is no longer accessible.
- `POST /v1/customer/setup` — requires `x-idempotency-key`; personal setup reuses an owned personal
  workspace or creates one, while organization setup accepts `{accountType:"organization",name,
workspaceName,segment}` and creates a user-license organization and its owner's setup workspace.
  The selected session context changes only after successful setup. Organization setup requires
  enabled hosted business management; it does not create a paid subscription.
- `PATCH /v1/workspace/settings` — owner or authorized organization administrator updates the name
  or session policy.
- `GET /v1/workspace/members`
- `POST /v1/workspace/invitations`
- `POST /v1/invitations/accept` — returns `{creator, requiresSignIn, redirectTo}`. Anonymous invitees
  must separately request and enter a PIN. A matching authenticated user keeps their existing session
  and switches to the invited workspace.
- `DELETE /v1/workspace/invitations/{invitationId}`
- `PATCH|DELETE /v1/workspace/members/{userId}`

Workspace settings, theme, embed origins, institution policy, linked identities, LTI registrations,
institution audit export, and the owner-only People routes accept an optional
`expectedWorkspaceId` UUID query parameter. Signed-in workspace requests return `409 CONFLICT`
when the active workspace differs from the expected ID. Requests for the matching workspace still
require the route's usual permissions. Callers can omit the parameter to use the active workspace
directly.

- `GET|PUT|DELETE /v1/account/theme` — workspace Round branding. The existing
  `{organizationName, primaryColor, accentColor}` object accepts optional
  `colorMode: "light" | "dark"`; omitted mode preserves legacy rendering. GET returns
  `{theme, enabled, unavailableReason}`. A disabled grant has reason `operator_policy` when an
  explicit rule denies access, or `plan_limit` when the default plan entitlement denies access.
  An enabled grant has a null reason. PUT retains workspace-management and branding-entitlement
  checks. Its `402 ENTITLEMENT_LIMIT` response includes
  `error.details.{unavailableReason, actorId, workspaceId}` for the authorized request. Clients
  can use the reason when both identifiers match the request and use generic wording otherwise.
  Theme reads and saves use `Cache-Control: private, no-store`. Workspace managers can still
  remove the saved brand when saving a new one is unavailable. New rooms freeze the resolved
  mode and palette. Interface theme preferences
  are browser-local and do not use this endpoint.
- `GET|PUT /v1/account/embed-origins`
- `GET /v1/account/export`
- `GET /v1/workspace/audit-export?since=...` — contract-gated owner export, at most 10,000
  ordered events with explicit truncation metadata.
- `DELETE /v1/account` with `{ "confirmation": "DELETE" }` — returns 409 while personal billing
  still has a nonterminal provider subscription or pending subscription checkout. Complete
  cancellation before deleting the billing sign-in; refusal preserves the session and content.

User-license organizations manage people through `/v1/organizations/{id}`: `GET /seats` reports
purchased, assigned, reserved and available creator licenses; owner/admin `PUT /members/{userId}/license`
assigns or releases a license. `POST /invitations` accepts email, organization role and optional
workspace name. Pending creator invitations reserve capacity; billing-only invitations grant no
content workspace. Verified acceptance through `POST /v1/organization-invitations/accept` provisions
and selects a separate organization-owned workspace and returns its `workspaceId`/`activeWorkspaceId`.
Ordinary workspace invitations cannot bypass this organization license flow. Organization rename
uses owner/admin `PATCH /v1/organizations/{id}` with `{name}`. Membership/seat removal retains
organization content and invalidates its selected content context until the user explicitly
chooses an accessible workspace.

Successful PIN sign-in defaults to `/home`. First verification without an explicit local `returnTo`
forwards `/home?welcome=1` to the sign-in page; an already verified identity defaults to `/home`.
Safe explicit return paths are preserved, and
accepted invitations retain their selected workspace and use `/home?invitation=accepted`.
Without an explicit return path, signup uses the account type selected at submission; switching
from Organization to Personal does not retain the organization setup default.
Principals without a workspace continue to `/organization`. Locale preferences may add the
existing `/auth/locale` bridge before the destination.

Email requests have an atomic per-address limit of three requests per 15-minute window and a
60-second cooldown, plus a shared IP limit. Cooldown-rejected retries do not spend the address
quota or extend its window. Unverified and verified PIN requests have separate budgets, so an
earlier request before account verification does not block the first verified request.
Rate-limited requests return 429 `RATE_LIMITED` with a `Retry-After` header in seconds and matching
`error.retryAfterSeconds` and `error.details.retryAfterSeconds` fields. IP rejections report the
remaining shared IP window; address rejections report the longer quota/cooldown wait.
A rate-limited resend leaves the existing PIN valid.

A PIN email SMTP failure returns 503 `EMAIL_DELIVERY_FAILED` with a safe message and revokes the new
challenge. Provider details and credentials are not included in the response. Request a new PIN
after the displayed cooldown; successful PIN verification is still required for a session.

The sign-in page opens PIN entry while the send request is in progress and attaches the
server-issued handle only after its 202 response arrives. Accepted request metadata is kept in
the current tab so a refresh can restore PIN entry; PIN digits are never stored. A denied resend
preserves the existing accepted request. If the first request's response is lost before its handle
is received, wait for the cooldown and request a new PIN.

Verified-email and PIN stages show only sign-in or recovery actions; account creation and mode
switches are available only at the initial email stage. **Use another email** explicitly resets
that stage without losing the safe destination. Separate, bounded tab-only presentation metadata
keeps verified/recovery screens stable on refresh without storing a PIN or inventing an accepted
challenge. Without an accepted or in-flight challenge, the recovery screen hides unusable PIN
submission controls and offers the appropriate cooldown/resend action.

Owners manage members, billing, and workspace deletion. Editors create and host. Viewers have
read-only content/report access. Account export excludes bearer-token hashes and includes
collaboration, Pulse, chat, moderation, Q&A, recovery, follow-up, and authoring records owned by
the workspace.

Account deletion durably marks every owned workspace as deleting before its media object sweep.
That fence rejects new media records and invalidates in-flight finalization commits before account
metadata is cascaded. Any token-scoped object copied by an interrupted finalizer remains tagged
temporary and is removed by the bucket lifecycle even if the account row no longer exists.

## Institution identity and LTI APIs

Institution identity and LTI integrations are disabled by default and require an operator-granted
workspace policy. Enabling a creator integration does not change anonymous guest participation.

- `GET /v1/workspace/institution-policy` — authenticated read-only capability policy; owners
  cannot self-enable it. `GET /v1/workspaces` carries the home-region assignment.
- `GET /v1/auth/oidc/status?workspaceId=...`
- `POST /v1/auth/oidc/start` with `mode=login|link`
- `GET /v1/auth/oidc/callback` — authorization-code callback with one-time state, PKCE, and nonce.
- `GET /v1/auth/federated-identities`
- `DELETE /v1/auth/federated-identities/{identityId}`
- `GET /v1/lti/jwks` — public half of the active tool signing key only.
- `POST /v1/lti/login` — third-party-initiated login (`application/x-www-form-urlencoded`).
- `POST /v1/lti/launch` — platform-signed form-post launch.
- `POST /v1/lti/link` — explicit link of a verified LMS subject to the current creator.
- `GET /v1/lti/launches/{launchId}`
- `POST /v1/lti/launches/{launchId}/deep-link`
- `GET /v1/workspace/lti-registrations` — owner-only, read-only `{ availability, registrations }`
  for the active workspace. The inventory includes both active and disabled registrations.

The registration inventory accepts `expectedWorkspaceId` and returns `Cache-Control: private, no-store`.
Its `availability` reflects local configuration and reports the first applicable state below.

1. `workspace_policy` if the institution contract is disabled or the workspace lacks an LTI grant.
2. `deployment_disabled` if the deployment has LTI disabled.
3. `registration_required` if the inventory has no active registration.
4. `available` if all configuration prerequisites are met.

OIDC login accepts only a previously linked workspace/issuer/subject identity; email hints never
create a link. LTI validates issuer, audience/authorized party, nonce, deployment, version, message
type, signed target, role, and registration. Deep Linking supports a single published
`ltiResourceLink` and returns the same signed result on retry. Instructor launches are supported;
learner launches, NRPS, and AGS are deliberately rejected in this release.

## Round and portability APIs

Legacy `/v1/quizzes` naming is intentionally stable through v1 even though the UI says **Round**.

- `GET /v1/starters` — 24 original, versioned starter summaries, with category and activity type.
- `GET /v1/starters/:id` — authenticated question preview; does not create content.
- `POST /v1/starters/{id}/use` — owner/editor creation of a normal draft with fresh Round,
  question, and choice IDs while preserving linked-recheck relationships.
- `GET|POST /v1/quizzes`; `GET` accepts `archived=true|false` and `summary=true|false`. Normal
  library rows include the tenant-scoped `lastHostedAt` across retained versions; `summary=true`
  returns only each Round's `id` and `title` for filter controls.
- `GET|PATCH /v1/quizzes/{id}` — draft replacement on the legacy path remains supported, but the
  `PATCH` body must be `{ draft, expectedDraftRevision }`; unfenced writes return
  `PRECONDITION_REQUIRED`.
- `PUT /v1/quizzes/{id}/draft` — revision-fenced, idempotent Builder save with
  `{ draft, expectedRevision, mutationId, schemaVersion }`.
- `POST /v1/quizzes/{id}/publish` — requires `expectedDraftRevision` and atomically publishes that
  exact acknowledged draft revision.
- `GET /v1/quizzes/{id}/history`; `POST /v1/quizzes/{id}/history/{revision}/restore`
- `POST /v1/quizzes/{id}/duplicate`
- `POST /v1/quizzes/{id}/archive`
- `GET|POST /v1/folders`
- `PATCH|DELETE /v1/folders/{id}`
- `PATCH /v1/quizzes/{id}/organization`
- `POST /v1/quizzes/import` for `bulk`, `csv`, `openround_json`, or base64 `qti3`
- `POST /v1/quizzes/import/preview` — authenticated, read-only parsing for the same formats.
  Accepts the existing `{format,data,encoding?,title?}` source body and returns
  `{draft,validation,sourceDigest,previewFingerprint,creationContext:{actorId,workspaceId}}`. The
  source-only digest supports per-tab recovery across preview-protocol or authority changes.
  A matching saved intent can use that digest to recover a committed confirmation even when
  the current preview returns `draft:null`; it must reuse the original fingerprint, context and key.
  Invalid parsed
  content returns `draft:null` with row/field diagnostics; no Round, history or creation receipt
  is written. Malformed request bodies still return 400. Preview requires editing permission,
  the existing import entitlement and applicable response-writer grants. No AI is used.
- `POST /v1/quizzes/import/confirm` — explicit creation after preview. Accepts the same source
  fields plus `previewFingerprint`, `creationContext` and a UUID `idempotencyKey`. The server
  reparses and validates the source, current authority and media references; it never accepts a
  client-supplied draft as validation evidence. The fingerprint binds the source, import protocol
  and actor/workspace/authority context; it is a freshness check, not an authorization token.
  First creation returns 201 and `{quiz,validation,replayed:false}`. Exact accepted retries return
  200 and `{quiz,validation,replayed:true}`, recovering the current original Round without
  revalidation or overwriting later edits. Replay validation counts may reflect that current
  draft; they do not replay the original warnings. Receipts are scoped by workspace, actor and key.
  Changed consumed requests return 409 `IDEMPOTENCY_CONFLICT`; stale preview/source/authority
  returns `IMPORT_PREVIEW_STALE`, mismatched user/workspace `IMPORT_CONTEXT_CHANGED`, and an
  archived or deleted original `IMPORT_TARGET_UNAVAILABLE`. Unaccepted validation errors return
  422 and create nothing. A deleted target's receipt prevents its key from recreating content.
- `GET /v1/quizzes/{id}/export.json`
- `GET /v1/quizzes/{id}/export.csv`
- `GET /v1/quizzes/{id}/export.qti.zip`

Authenticated `GET /v1/quizzes` library reads, including `summary=true`, and
`GET /v1/quizzes/{id}` detail reads are tenant-scoped and return `Cache-Control: private,
no-store` with `Pragma: no-cache`. The UX-beta private question picker uses those existing reads and
the normal draft `PATCH`; it appends fresh-ID independent copies in the browser, remaps a valid
main-to-recheck link to the copied recheck, and does not mutate or synchronize with the source
Round. There is no separate question-bank API or shared question identity.

Imports always return a validation report. Polling Pops JSON is lossless and versioned. The QTI 3
profile supports single select, true/false, multiple select, and numeric response; unsupported
types and omitted media are explicit warnings/errors. CSV output escapes spreadsheet formula
prefixes.

All three export endpoints return `Cache-Control: private, no-store` and accept an optional
`expectedWorkspaceId` UUID. A mismatch with the signed-in creator's active workspace returns
`409 CONFLICT`. Callers can omit the parameter to use the active workspace. Export looks up the
checkpoint set in that workspace before checking the effective `csvExport` entitlement reported by
`/v1/auth/me`. A denied entitlement returns `402 ENTITLEMENT_LIMIT`. The response's `error.details`
contains `unavailableReason` (`plan_limit` or `operator_policy`), `actorId`, and `workspaceId`.

The UI uses preview followed by confirmation. The retained legacy `POST /v1/quizzes/import`
continues to validate and create in one action for existing clients; it does not provide the new
confirmation retry guarantee. Source text and file contents are not stored in import receipts.
Preview, legacy import, and new confirmations require the workspace's effective portability
entitlement (`csvExport`). When that entitlement is disabled, these requests return
`402 ENTITLEMENT_LIMIT` with a workspace availability message. The response includes the current
`error.details.unavailableReason` (`plan_limit` or `operator_policy`) and
`error.details.creationContext` (`{actorId, workspaceId}`). Clients use the current request's reason
only when that context matches the import panel. An earlier account reason can become stale.
Matching committed confirmation retries can recover an authorized retained draft after a writer
feature or entitlement rollback; they do not authorize a fresh creation. Migration 115 must precede
deployment of the preview/confirmation workflow.

## Question Health APIs

Question Health evaluates saved Round content with deterministic, versioned rules. Findings have
`severity: "advisory"` and do not block publication. Reads are creator-authenticated and
workspace-scoped; mutations require an owner/editor. Responses use `Cache-Control: private,
no-store` and `Pragma: no-cache`.

- `GET /v1/quizzes/{id}/question-health` — saved-draft findings, `draftRevision`,
  `rulesetVersion`, matching dismissals, and explicit `findingsTruncated`; returns a draft ETag.
  Evaluation is bounded to 200 questions and 1,000 findings.
- `GET /v1/quizzes/{id}/versions/{versionId}/question-health` — findings for the exact immutable
  published version, with version identity/hash and `source: "published"`. Draft dismissals do not
  apply, and the version must belong to the Round in the URL.
- `GET /v1/quizzes/{id}/versions/{versionId}/question-health/observations` — aggregate post-use
  evidence for that exact published version.
- `PUT /v1/quizzes/{id}/question-health/dismissals/{findingId}` — record a dismissal with
  `{ ruleVersion, rulesetVersion, contentHash, draftRevision, reason }`. Reasons are
  `false_positive`, `intentional_choice`, or `will_address_later`.
- `DELETE /v1/quizzes/{id}/question-health/dismissals/{findingId}` — reopen the finding using the
  same identity and revision fields, without `reason`.
- `POST /v1/quizzes/{id}/question-health/findings/{findingId}/preview` — submit the finding
  identity, `draftRevision`, and `action`; return one or two before/after field changes without
  saving them.
- `POST /v1/quizzes/{id}/question-health/findings/{findingId}/apply` — the preview body plus a
  UUID `mutationId`; atomically save a new draft revision, history, mutation receipt, application
  provenance, and audit event. Returns the authoritative `quiz`, `applicationId`,
  `appliedRevision`, and changes.
- `POST /v1/quizzes/{id}/question-health/applications/{applicationId}/undo` —
  `{ expectedRevision, mutationId }`; restore the source draft as a new revision only while the
  application's applied revision is still current. A later edit prevents undo with a conflict.

A finding identity includes its rule/ruleset versions and content hash. Dismissals appear only
while that identity still matches the saved content. Preview/apply reevaluate the saved finding,
require the acknowledged revision, and require the proposed edit to resolve its original rule.
Allowed actions are `align_opinion_settings`, `set_explanation`, `set_choice_feedback`,
`set_choice_label`, `set_prompt`, and `set_recheck_prompt`; published versions and question/choice
IDs remain unchanged. Stale identity/revision or reused mutation IDs with different input return
`409`; unsupported or unresolved edits return `422`. Identical apply/undo retries return current
Round state, even after a newer edit, rather than presenting an old receipt snapshot as current.

New evaluation, dismissal, preview, and apply actions require the Question Health flag and
allowlist. After rollback, matching stored draft dismissals can still be read and reopened, and
accepted application retries and undo remain available. Published evaluation and observation
reads require current eligibility.

Post-use observations select at most 250 recent ready reports from retained sessions for the exact
version and expose `history.hasMoreReports`. They consider scorable main questions only and keep
learning/verified, timed/flex, and accuracy/speed cohorts separate. Each included question/session
sample needs at least 20 responses. Instability requires at least three compatible sessions and a
range of at least 30 percentage points; an unused incorrect choice requires complete choice
coverage across the selected eligible samples. Output contains aggregate counts and descriptive
advisories, without learner rows, aliases, or raw answers. It does not establish causation or
learning efficacy.

## Presentation authoring and Library APIs

- `GET|POST /v1/presentations`; `GET` accepts `archived=true|false`.
  Creation accepts optional `initialSlide: "native" | "classic"`. `native` atomically creates a
  document-v7/scene-v3 title/body starter with paper/sans/relaxed design. Omitted or `classic`
  retains the existing document-v2 starter. The blank web launcher explicitly requests `native`;
  existing drafts and immutable versions are never converted automatically.
- `GET /v1/presentations/{id}` — saved draft and version metadata, with a draft ETag.
- `PUT /v1/presentations/{id}/draft` — fenced, idempotent save with
  `{ draft, expectedRevision, mutationId, schemaVersion: 2 }`.
- `POST /v1/presentations/{id}/publish` — publish the exact `expectedDraftRevision`.
- `GET /v1/presentations/{id}/history`;
  `POST /v1/presentations/{id}/history/{revision}/restore`
- `POST /v1/presentations/{id}/blocks/import` — copy 1–50 selected `questionIds` from an exact
  `sourceQuizVersionId`, using `expectedRevision`, `mutationId`, and optional `afterBlockId`.
  Selecting either side of a linked Recovery pair copies the pair in source order, with fresh
  block/question/choice IDs, remapped links, and source provenance. Copies are independent.
- `PATCH /v1/presentations/{id}/organization`; `POST /v1/presentations/{id}/archive`
- `GET /v1/library/favorites` — the current workspace member's private favorites.
- `PUT /v1/library/favorites/{artifactType}/{artifactId}` with `{ favorite: boolean }`, where
  `artifactType` is `round` or `presentation`. Adding a favorite requires an existing item in the
  same workspace; favorites never grant content access.
- `DELETE /v1/quizzes/{id}`; `DELETE /v1/presentations/{id}` — owner-only permanent deletion of
  archived Library content under its workspace and Presentation gates. Success returns `204`;
  missing/foreign items return `404`; unarchived items return `409 ARTIFACT_NOT_ARCHIVED`.
  Any retained session or practice assignment prevents deletion with `409 ARTIFACT_IN_USE`,
  including finished/expired sessions and closed assignments. Delete associated sessions first;
  content needed by an assignment must remain archived until that dependency is removed.

Presentation authoring and organization mutations require an owner/editor and the applicable
authoring/workspace gates. Permanent deletion requires an owner. Existing list/detail reads remain available after authoring rollback and return private, no-store
responses. Permanent deletion atomically removes drafts, immutable versions, history, mutation
receipts, Question Health records where applicable, every member's favorites, group links/schedule
entries, and content media references. It preserves unrelated content and media assets; removing a
reference does not itself delete its stored image. Successful deletions are audited.

Presentation content schema v2 stores `textElements` with stable string IDs, a `title` or `body`
role, one of nine `top|middle|bottom` × `left|center|right` regions (such as `top_left`), and
integer `order` 0–7. IDs are nonempty strings of at most 200 characters. A slide has **one to eight text elements total, including exactly one title**. IDs and
`(region, order)` pairs must be unique within the slide. Title text is at most 160 characters and
body text at most 4,000. Layout is `title`, `title_body`, `media`, `quote`, `section`, or `callout`.
Optional `frame: { x, y, width, height }` values are finite canvas percentages: coordinates 0–100, width 12–100, height 6–100, and the rectangle must fit inside the
canvas. Arbitrary CSS is not accepted. Drafts may keep empty text or incomplete image descriptions;
publishing requires slide text or an image, and nonblank `mediaAlt` for an image. A Presentation
contains at most 200 blocks and publication requires at least one visible content slide or valid
interactive question. Content-only decks do not require an artificial activity.

Read upcasters project legacy content-slide `title`/`body` fields into v2 text elements with
stable IDs; they do not rewrite immutable published rows. Unsupported future schema versions fail
closed. Public live content projections include layout, text elements, media ID, and image alt,
while excluding speaker notes, citations, and source disclosure.

### Native scenes and composition versions

Native visuals remain `kind: "content"` blocks with an authoritative `scene`, empty
`textElements`, and null block-level `mediaId`/`mediaAlt`. Scene v1 uses Presentation document v4;
rich text adds scene v2/document v5, visibility adds document v6, and design/image fit adds scene
v3/document v7. Composition adds **scene v4/document v8**. Document v8 also accepts older scene
versions; older documents reject scene v4 rather than discarding its fields. Persisted draft,
history, immutable-content and session readers must support v8 before writers are enabled.
The draft mutation envelope remains **`schemaVersion: 2`**, independently of `draft.schemaVersion`.
Default API creation remains v2; the explicit blank web starter remains scene3/document7.

All scenes retain the 16:9 aspect ratio, at most 50 nodes, 128 KiB serialized UTF-8 scene budget,
stable IDs and an explicit `readingOrder` containing every node exactly once. Native documents
retain the 3 MiB budget, including hidden blocks and frozen Pack baselines. Existing v1–v7 JSON
and immutable hashes are not rewritten. Document-v8 publication/session admission validates the
complete visible content and excludes hidden editable blocks.

Scene v4 adds the following closed fields and node types:

- `groups?: [{ id, nodeIds }]`: at most 25 flat groups, each containing 2–50 distinct existing
  framed nodes. A node belongs to at most one group. Group IDs are distinct from node IDs;
  groups cannot contain connectors or other groups. Movement, proportional resizing, alignment
  and layers operate on stored groups without changing semantic reading order.
- Framed nodes may declare finite `rotation` from −180 to 180 degrees. Both their raw frame and
  their rotated painted bounds must stay inside the slide. Geometry uses the physical 16:9
  ratio, not square percentage coordinates. The presence of rotation, including zero, requires
  scene4/document8; readers do not install a rotation default in old JSON.
- A table node is `{ id, type: "table", frame, rotation?, caption, headers, rows }`.
  `caption` is at most 160 characters; `headers` has 1–6 strings of at most 120 characters;
  `rows` has 1–20 rows with exactly one string per header, at most 300 characters per cell.
  Publication requires a nonblank caption and headings; cells remain literal text.
- A chart node is `{ id, type: "chart", frame, rotation?, chartType, title, summary, categories, series }`,
  with `chartType: "bar" | "line" | "pie"`. Title is at most 160 characters,
  summary 800, category/series labels 80, categories 1–20, and series 1–4. Each series is
  `{ name, values }`, with exactly one finite numeric value per category and absolute values
  at most `1e12`. Pie charts require exactly one nonnegative series with a positive total.
  Publication requires nonblank title, summary, category and series labels. Rendering uses local
  SVG and a full labeled data table; no remote chart or spreadsheet service is called.

CSV/TSV parsing and cell editing are local authoring operations. **Preview pasted data** stages a
replacement grid; **Apply table changes**/**Apply chart changes** commits one existing revisioned
draft mutation and one Undo operation. **Discard staged changes** restores the object's current
data. Transient snap guides use a six-screen-pixel movement tolerance, with Alt bypass and Escape
cancellation; guide state is never serialized. No new endpoint is required for these operations.

The web catalogue combines 12 original eight-slide native scenarios with nine retained facilitated
v2 templates, 21 entries in total. The native factories explicitly create document8/scene4 decks, use fresh block/node
IDs and carry no asset media IDs or external assets. Template creation uses the existing
`POST /v1/presentations` then fenced `PUT …/draft`, always with envelope v2. A failed PUT retry in
the open chooser reuses its exact pending draft, revision and mutation ID instead of creating a
second blank shell. Read-only shared-renderer preview does not create a presentation.

**External video** creates an ordinary rich-text node containing a title, an HTTPS video link and
a required HTTPS captions/transcript fallback. The helper rejects embedded URL credentials; the
existing general rich-text link contract remains unchanged. Links open only on an explicit click,
in a new tab with opener/referrer protection. There is no provider metadata request, iframe,
script, thumbnail or video-byte load during authoring/preview, no availability probe and no
uploaded-video transcoding. The existing `frame-src 'none'` and `media-src 'self'` CSP remains
unchanged. Images retain the existing private reference and scan/lifecycle rules; table/chart
data and links add no media-reference path or SQL migration. See the
[v8 reader rollout](runbooks/upgrade.md#native-presentation-composition-compatibility).

### Basic interaction versions

Native reveal panels and external link controls opt into **scene v5 / Presentation document v11**.
The draft mutation envelope stays v2 and existing creation defaults remain unchanged. Document
v11 also accepts earlier scene versions, polls, rankings and moderated text without changing
their response formats, scores or reports. Migration 094 and compatible artifact/session readers
must precede v11 writes. Existing stored JSON and immutable hashes are not rewritten.

Two strict framed node types extend the existing union:

- `{ id, type: "reveal", frame, rotation?, scope: "local", label, body }`: label at most 120
  characters and plain-text body at most 4,000. The panel opens independently on the current
  screen. There is no broadcast, response submission or stored reveal state.
- `{ id, type: "link", frame, rotation?, label, href }`: label at most 120 characters and href
  at most 2,048. Links use the existing absolute HTTP(S) allowlist, rejecting credentials,
  whitespace, backslashes and executable schemes. No server fetch or embedded content is added.

Drafts permit incomplete labels/body and an empty href; nonempty unsafe URLs are rejected.
Publication requires readable labels, nonblank reveal content and a safe nonempty link. Scripts,
arbitrary HTML, extra action fields and broadcast scope are rejected. Existing node/frame,
reading-order, scene and document budgets still apply. Duplication remaps stable IDs and keeps
inline panel content with its control; reordering never changes a target index.

Revealed text is public audience content in the recipient-safe scene, not confidential data or an
answer-key access mechanism. The renderer omits collapsed body text from the DOM, uses native
buttons/anchors, and offers an equivalent readable outline. Local actions do not mutate live
revisions, question phase, scoring or reports. Speaker notes, provenance and hidden slides retain
their separate private projection rules. See the [v11 rollout](runbooks/upgrade.md#presentation-basic-interactions-compatibility).

## Presentation visual import APIs

Visual import converts one PDF or an ordered PNG/JPEG/WebP image set without an AI provider.
It is separate from the source-grounded proposal APIs below. Creator authentication and workspace
scope apply throughout; creation, cancellation and insertion require owner/editor access.

- `GET /v1/presentations/{id}/visual-imports` — availability, limits and recent private jobs.
  The response uses `Cache-Control: private, no-store` and includes `unavailableReason` when
  `available` is `false`.
- `POST /v1/presentations/{id}/visual-imports` — `{requestId, files: [{name, mimeType, base64}],
retainOriginal: false}`; returns `202 {job}`. Keep the exact UUID and body for a lost-response retry.
- `GET /v1/presentations/{id}/visual-imports/{jobId}` — pending/processing/ready/failed/canceled
  status, safe error/recovery message, conversion warnings and bounded page metadata/text.
- `GET /v1/presentations/{id}/visual-imports/{jobId}/pages/{pageNumber}` — an authorized private
  download URL for a ready page. Raw source bytes and object keys are never returned.
- `DELETE /v1/presentations/{id}/visual-imports/{jobId}` — cancel, invalidate the worker claim,
  erase retained originals and release temporary page references. Already inserted slides remain.
- `POST /v1/presentations/{id}/visual-imports/{jobId}/insert` — ordered, unique selected pages,
  `expectedRevision`, `mutationId`, optional `afterBlockId`, and `fidelityAccepted: true`. Each page
  supplies `pageNumber`, `title` (160 characters), `alternativeText` (300), `accessibleText` (3,000)
  and `readingOrderReviewed: true`. Each selection adds two ordinary native slides: a fitted visual
  image and an editable reading version. An otherwise empty initial placeholder is replaced.
  Existing native content/activities can be interleaved afterward. Draft revision/mutation receipts
  prevent duplicate insertion; readiness is checked atomically with cancellation and expiry.

Availability describes new uploads. The first applicable reason is `operator_policy` when
workspace feature policy blocks Presentation authoring, `rollout_unavailable` when its deployment
rollout excludes the workspace, `presentation_archived` when the target Presentation is archived,
`deployment_unavailable` when the deployment lacks upload support, storage, scanning, or conversion,
and `media_uploads_paused` when operations have paused uploads. Fresh creation denied by one of
these checks includes the same value in `error.details.unavailableReason`. Scanner communication
failures during an upload return `503 DEPENDENCY_UNAVAILABLE`. An exact accepted creation retry
returns its retained job even when new uploads are unavailable.

Sources are limited to one 6 MB PDF (40 pages) or 40 images (10 MiB each, 20 MB total), with three
active conversions and ten new jobs per workspace per UTC day. No PPTX rendering, editable source
object import or OCR is provided. The preview discloses flattening, fitted stage geometry, lost
animation/links/audio/video and unverified extracted reading order. Encrypted, malformed,
over-budget or unsupported PDFs fail with a fixed message suggesting a fresh PDF or smaller batch.

Originals are retained only for pending/processing conversion, erased on ready/terminal failure/
cancellation, and expire after 24 hours for the retention sweep. Preview access also expires after
24 hours. Converted page assets use the existing quarantine, malware scan, private-media and
reference/deletion lifecycle. Canceling a preview does not erase a page already referenced by a
draft, history or publication. Successful imports use existing native Presentation content fields;
defaults and historical document meanings are unchanged. See the
[visual import rollout notes](runbooks/upgrade.md#presentation-visual-import-compatibility).

## Source-grounded authoring APIs

Workspace owners can read `GET /v1/account/workspace/ai?expectedWorkspaceId={id}` and update one
preference at a time with `PATCH` on the same URL. The request is
`{ "operation": "round_source", "enabled": false }`. Both methods return an `operations` map for
`round_source`, `presentation_outline`, `presentation_text`, and `presentation_questions`.
Each entry has the saved `enabled` preference, effective `available`, and an optional reason
of `workspace_disabled`, `provider_unavailable`, `operation_unavailable`, or
`operator_paused`. Responses use `Cache-Control: private, no-store`. A preference switch applies
to new generation. Existing jobs, saved proposals and exact accepted retries use their existing
access and lifecycle rules. The `round_source` preference controls the shared draft generator
for Rounds, Presentations from sources, and Recovery Packs. Its current setting is checked when
the API stores a source and charges the job allowance. Operator pauses defer accepted jobs
without spending a generation attempt.

- `GET /v1/authoring/status` — authenticated workspace status with `enabled`,
  `fileUploadAvailable`, `monthlyLimit`, `used`, and `remaining`. Responses use
  `Cache-Control: private, no-store`. `fileUploadAvailable` is true when workspace authoring is
  available and a malware scanner is configured. File
  submissions still require a successful scan, and pasted text remains available when the
  provider is configured and the scanner is absent.
- `GET /v1/authoring/jobs`
- `POST /v1/authoring/jobs` — pasted text or base64 PDF/DOCX/PPTX; returns 202.
- `GET /v1/authoring/jobs/{id}`
- `POST /v1/authoring/jobs/{id}/apply` — idempotently creates one unpublished review draft.
- `POST /v1/authoring/jobs/{id}/apply-presentation` — creates an unpublished mixed Presentation
  from the explicitly selected content-slide proposals and Recovery questions; an omitted
  selection preserves the select-all legacy behavior.
- `POST /v1/presentations/{id}/blocks/source-proposals` — revision-fenced insertion after an
  optional block. The request carries the authoring job, selected proposal IDs, expected draft
  revision, and mutation ID; retries are idempotent and every inserted block/question/choice gets
  a fresh ID with Recovery links remapped inside the inserted selection.

Uploaded files are limited to 6 MB. Arbitrary URLs are rejected. Unavailable workspace authoring returns
`AUTHORING_DISABLED` before storing the source. Hosted monthly limits return `AUTHORING_LIMIT`.
Jobs expose no retained raw source through ordinary API views. Output is schema- and
citation-validated and includes bounded, reviewable content-slide excerpts derived directly from
extracted sections plus the linked Recovery pair. Each proposed block retains citations and
provider/model disclosure. Nothing mutates an artifact until a creator confirms a proposal
selection, and source-created artifacts remain unpublished drafts.

### Presentation opinion formats

Embedded Presentation draft/content **`schemaVersion: 9`** explicitly permits `poll` questions with
`maxSelections > 1` and `ranking` questions. A poll's optional `maxSelections` is 1–6 and cannot
exceed the choice count; omission or one retains the existing single-choice poll meaning.
Rankings have two to six choices and an optional `rankCount` from one to the choice count.
Omission ranks every choice; a specified count requires exactly that many ordered IDs.

The new formats require opinion purpose, confidence off, `basePoints:0`, main delivery,
no linked recheck and no correct choice. Omitted purpose/confidence use opinion/off semantics;
authors normally write `purpose:"opinion"` and `confidence:"off"` explicitly. Text opinions remain
rejected even in v9. Promotion
occurs only when an actual multiple-selection poll or ranking enters the document. Existing v9
documents retain that floor through editing, design changes, duplication and history operations.
The draft mutation envelope remains v2. Default API creation remains document v2, the blank native
launcher document v7/scene v3, and native scenario templates document v8/scene v4. Existing
document v1–v8 JSON, immutable hashes and accepted retry fingerprints are not rewritten.

Authoring `POST /v1/presentations/{id}/blocks/import` may copy these formats from an exact retained
Round version, preserving choices and limits with fresh block/question/choice IDs and promoting
the destination to v9 when needed. Text opinions require v10 as described below. Companion's existing
`insert_published_question` can independently copy eligible standalone text-only main poll/ranking
questions into a live session, applying the same v9 floor. Existing source-access, safe phase,
recovery-topology, provenance, receipt and revision fences remain in force. New source publications
do not update already copied authoring questions or frozen live insertions. Quick Check creation
retains its existing single-choice poll contract.

For `presentation.response.submit` and `POST /v1/presentation-sessions/{id}/responses`, preserve the
existing session/block/revision/idempotency envelope. The `response` member is:

```json
{ "choiceIds": ["choice-uuid-a", "choice-uuid-b"] }
```

for an unordered multiple-selection poll, or:

```json
{ "orderedChoiceIds": ["choice-uuid-b", "choice-uuid-a", "choice-uuid-c"] }
```

for a ranking in highest-priority-first order. Examples use placeholder IDs; actual values must
be valid unique choice UUIDs from the current frozen question. Rankings reject `choiceIds`,
numeric/rating response members and confidence. Polls accept one to `maxSelections` choices;
rankings require exactly `rankCount` choices, or all choices when that count is omitted. The
database marks new-format accepted rows with `response_schema_version:2`; this storage field is
not a replacement REST or Socket.IO envelope version.

Acknowledgements follow durable commit and retain existing receipt recovery. Poll choice order
does not change the selected set; ranking order is part of the intent. Reusing a ranking's
idempotency key with a different order returns `409 IDEMPOTENCY_CONFLICT` without changing the
original receipt. Accepted new-format responses store null correctness and zero participant
score. Their participant snapshots and acknowledgements keep `responseResult:null`, including
after reveal and finish; the receipt still confirms acceptance. Opinion-only rooms have no
participant standings, while a mixed room retains its assessment standings. Legacy question
semantics and existing response hashes remain unchanged.

Host, participant, stage and Companion projections may include anonymous `opinionSummary` only
for the current, closed/revealed opinion block. It is absent while that block accepts responses
and must not carry a previous block's summary across navigation. Poll summaries contain
`maxSelections`, `responseCount`, `totalSelections`, and per-choice `count` and
`percentOfRespondents`. Percentages divide by accepted respondents, so their sum may exceed 100%.
Ranking summaries contain `rankCount`, `responseCount`, `totalRankings`, and per-choice
`weightedScore`, `rankedRespondents`, `averageRank` and `rankCounts`. With N available choices,
rank position i (zero based) contributes N−i; unranked choices contribute zero. Summary fields
exclude participant identities, individual response order, private notes, citations and answer keys.

Opinion-format reports without text use **Presentation Report V4**; mixed text rooms use V5
as described below. Fetch V4 with
`GET /v1/presentation-sessions/{id}/report?includeOpinionResults=true`, optionally combined with
`includeSessionContext=true` and `includeQuickChecks=true`. A V4 read without the opinion opt-in
returns `422 VALIDATION_ERROR`; there is no lossy V1/V2/V3 projection of its new result meaning.
Question evidence carries its anonymous `opinionSummary`, null correctness/accuracy and zero
participant score. Opinion-only reports have empty scored leaderboards and recovery evidence.
The report page's **Export evidence CSV** downloads `presentation-{sessionId}-evidence.csv` with
poll counts/respondent percentages, ranking weights/rank counts and the existing assessment
columns. Cells are quoted, embedded quotes escaped, and authored formula-like prefixes made
literal. Stored reports and legacy V1–V3 meanings remain unchanged.

Apply migration `091_presentation_opinion_formats.sql` and complete the coordinated
[reader/writer rollout](runbooks/upgrade.md#presentation-opinion-formats-compatibility) before new
writes. The first-family [verification record](evidence/presentation-e04-opinion-formats.md) records its executed checks.

### Presentation moderated text

Embedded Presentation document **v10** adds `open_text` and `word_cloud` as main, unscored
opinion questions, with no choices, correct answer, confidence, recovery link or participant points.
Adding either type promotes the document to v10; later editing, design changes, copies and history
retain that floor. Versions 1–9 and the default creation versions keep their existing meanings.
The authoring import and eligible Companion published-question insertion can independently copy
published Round text questions, with new destination identifiers and a frozen source version.

Submit `response:{"textValue":"..."}` through the existing REST or Socket.IO response envelope.
The server normalizes NFC and trims before validating and hashing. Open text accepts at most
1,000 UTF-16 code units and permits internal tabs/newlines; word clouds accept at most 80 and
reject control characters. Empty, excessive or mixed text/choice/numeric/rating/confidence payloads
are rejected. There is one accepted response per participant and block, including after removal.
Limits are 10 text blocks, 250 text respondents per block, 2,500 text entries per room and 5,000
moderation receipts. Text-capable rooms and live insertion enforce the 250-participant limit atomically.

New text rows use **response storage v3**, an empty public response object and a separate private
body. Ordinary snapshots, acknowledgements and raw account exports never contain that body.
Malformed primitive responses return the existing sanitized `400 VALIDATION_ERROR`; invalid
text values or incompatible text answer fields return `422 VALIDATION_ERROR`.
The participant's current-block `ownTextResponse` carries only response/block identifiers,
moderation status and moderation version. A durable receipt confirms saving; an approval is a
separate operation. Pending is the initial status, approval is explicit, and removal is terminal
and erases the private body. A removed response cannot be submitted again.

- `GET /v1/presentation-sessions/{id}/response-moderation` requires the exact active host Bearer
  pass. Query `status=pending|approved|removed`, optional `blockId`, `limit` (1–50) and `cursor`.
  It returns a private queue with aliases and bodies; removed bodies are null.
- `POST /v1/presentation-sessions/{id}/response-moderation/{responseId}` requires the same host
  pass and `{commandId,expectedRevision,expectedModerationVersion,status:"approved"|"removed"}`.
  Per-response compare-and-swap and the session lock protect transitions. Moderation advances the
  event sequence without changing the host revision or response window. Exact retries recover
  the original receipt, including after later removal; conflicting reuse of a command ID fails.
  A lost acknowledgement must retry the original intent. Finishing closes new moderation.
- `GET /v1/presentation-sessions/{id}/response-results` requires `blockId` and explicit
  `role=creator|host|participant|companion|stage`, with optional `limit` (1–50) and `cursor`.
  Creator reads use the eligible workspace cookie; all other roles require their exact Bearer
  pass and omit cookies. An invalid pass never falls back to creator authorization. Results are
  current-block only and contain no participant/response identifiers or submission timestamps.

Public results require a durable reveal for that block and at least five approved respondents.
Pending and removed responses are excluded. Removing an approved response below five hides
all bodies and cloud counts. Cloud groups collapse whitespace, normalize NFC and ignore case;
percentages divide by approved respondents. Cursors are bounded and tied to the session,
block, filter, revision and event sequence; stale pagination returns `409` and starts again.
Wrong, missing, expired, revoked or cross-session passes return `401`; invalid inputs return
`422`, missing/current-block mismatches `404`, and stale versions or intent conflicts `409`.

Text rooms produce **Presentation Report V5**. Retrieve with `includeTextResults=true`; mixed
V5 reports containing poll/ranking summaries also require `includeOpinionResults=true`.
`includeQuickChecks=true` independently opts into Quick Check attribution. There is no lossy
legacy downgrade. `textResults` contains only revealed, threshold-qualified approved text or
cloud frequencies. The immutable report and evidence CSV exclude pending and removed bodies.
CSV V5 appends five text columns; V1–V4 keep their previous columns. Formula-like prefixes are
made literal. Aggregate session summaries continue to suppress participant text.

Apply migration `092_presentation_text_opinions.sql` and deploy matching API, worker, artifact,
history/export, retention and web readers before accepting v10 writes. See the
[rollout boundary](runbooks/upgrade.md#presentation-moderated-text-compatibility) and
[verification record](evidence/presentation-e04-moderated-text.md).

## Media APIs

- `POST /v1/media` — constrained signed quarantine upload.
- `POST /v1/media/{id}/complete` — verify metadata/bytes/signature, scan, and promote clean data.
- `GET /v1/media/{id}` — creator-scoped signed clean-object URL.
- `DELETE /v1/media/{id}` — owner/editor logical deletion for unreferenced workspace media.
- `GET /v1/sessions/{sessionId}/media/{mediaId}` — authorized frozen-session media.
- `GET /v1/followups/{id}/media/{mediaId}` — current follow-up checkpoint media.

Pending, rejected, or deleting media is never returned by a read endpoint. DELETE rejects media
that still has a durable content reference, immediately blocks completion/download/reference
creation, and retains an internal tombstone beyond the ten-minute presigned-upload lifetime.
Retention performs a second object sweep before removing that metadata; a successful DELETE means
the public metadata is unavailable, not that the internal tombstone has already been purged.
Abandoned quarantine uploads and temporary finalization candidates also have bucket lifecycle
expiry. This deferred physical cleanup prevents a late PUT or stale finalizer from recreating a
permanent untracked object.

## Live session, staff, presenter, and embed APIs

- `GET /v1/workspaces/current/room-funding` — private event-credit availability and, when enabled,
  Pro event entitlements and `eventProductFeatures` for setup. The preview resolves
  `presentationRealtime` and `presentationRealtimeUnavailableReason` using the event's Pro plan
  and the current workspace's policy and rollout eligibility.
- `GET /v1/sessions` — tenant-scoped Round summary history with `status`, `quizId`, `from`,
  `to`, `cursor`, and `limit` filters. Optional `search` is a trimmed, case-insensitive literal
  substring of the frozen room title or room code (maximum 160 characters), applied before
  cursor pagination.
- `GET /v1/sessions/counts` — authenticated, private/no-store unfiltered counts of retained
  rooms: `{counts: {rounds, presentations, surveys}}`. Deleted rooms are excluded; expired rooms
  remain counted until retention cleanup. Presentation counts are zero when that workspace's
  Presentation feature is disabled. Paused Survey creation does not hide Survey history.
- `POST /v1/sessions`
- `GET /v1/sessions/join/preflight?code=...` — rate-limited, non-mutating nickname-policy lookup
  for the join form.
- `POST /v1/sessions/join`
- `GET /v1/sessions/{id}/snapshot?role=...`
- `POST /v1/sessions/{id}/commands`
- `POST /v1/sessions/{id}/answers`
- `POST /v1/sessions/{id}/control-pass` — owner/editor secure resume for an active room.
- `DELETE /v1/sessions/{id}` — owner-only deletion of a Round session, its answers, report,
  and linked follow-ups.
- `DELETE /v1/presentation-sessions/{id}` — owner-only deletion of a finished or expired
  Presentation session and its responses, report, credentials, and room-code claim.
  Returns `204`, tenant-scoped `404`, or `409 CONFLICT` for an active, unexpired room.
  Eligibility uses durable status/`liveExpiresAt`, checked atomically with deletion.
- `GET /v1/sessions/{id}/staff` — same-workspace owners and editors receive the retained
  credential list and `{availability: {cohosting?, cohostingUnavailableReason?, embedOriginsConfigured?}}`
  with `Cache-Control: private, no-store`. `cohosting` describes new shareable co-host credentials.
  When unavailable, its reason is `room_coverage` if the saved Round coverage excludes co-hosting.
  For Rounds without applicable saved coverage, it is `operator_policy` when a configured feature
  rule denies access or `plan_limit` when the effective workspace plan excludes co-hosting.
  Community mode uses current entitlements for legacy coverage. `embedOriginsConfigured` indicates
  whether the workspace has configured HTTPS origins for secure embeds. The `availability` object
  is always present on success. If a lookup fails, its fields are omitted and the credential list
  and any available fields are returned.
- `POST /v1/sessions/{id}/staff` — creates a co-host or presenter credential. A co-host
  entitlement denial returns `402 ENTITLEMENT_LIMIT` with `error.details.cohostingUnavailableReason`.
  Presenter credentials remain available independently of co-hosting and embed setup. The creation
  response supplies the origins applied to the new presenter credential.
- `DELETE /v1/sessions/{id}/staff/{credentialId}` — revokes a credential. Owners and editors can
  list and revoke retained credentials when new co-host credentials are unavailable or either
  availability lookup fails.
- Presenter/embed policy issuance under the session routes
- `GET /v1/embed/policies/{sessionId}/{policyKey}`

Presentation REST endpoints additionally include:

- `GET|POST /v1/presentation-sessions` — creation accepts `presentationId` and optional
  `timeMode`; the private list returns `{ sessions }` with an additive `liveExpiresAt` field,
  including retained expired rooms. `GET` with `includeReportStatus=true` adds `reportStatus`
  to each item. It is `pending`, `ready`, or `failed` for a finished session with a report
  record, and `null` otherwise. Pending reports can serve evidence while processing continues.
- `GET /v1/presentation-sessions/{id}` — creator host snapshot.
- `POST /v1/presentation-sessions/{id}/advance` with `expectedRevision`.
- `POST /v1/presentation-sessions/{id}/control-pass`;
  `DELETE /v1/presentation-sessions/{id}/control-passes/{credentialId}`
- `POST /v1/presentation-sessions/join`;
  `GET /v1/presentation-sessions/{id}/participant`
- `POST /v1/presentation-sessions/{id}/responses` — scoped participant credential,
  idempotency key, and validated response payload; acknowledge only after durable commit.
- `GET /v1/presentation-sessions/{id}/host-media/{mediaId}`;
  `GET /v1/presentation-sessions/{id}/media/{mediaId}` — role-scoped frozen media access.
- `POST /v1/presentation-sessions/{id}/stage-pass` — creator owner/editor only; returns
  `{credentialId,stageToken,expiresAt}` and replaces stage access only. Expiry is capped at one
  hour and the session lifetime. `DELETE /v1/presentation-sessions/{id}/stage-passes/{credentialId}`
  atomically revokes only that active, unexpired stage credential. A replaced, already-revoked
  or expired pass returns `409 CONFLICT` with `details.reason:"STALE_STAGE_PASS"`; a missing,
  wrong-role or cross-session/workspace identifier returns `404`. A stale request does not revoke
  a newer pass or record a successful revocation. Host/Companion revocation retains its existing
  idempotent behavior.
- `GET /v1/presentation-sessions/{id}/stage` — requires an explicit stage Bearer pass; returns
  `{snapshot}` with projection `stage`. `GET /v1/presentation-sessions/{id}/stage-media/{mediaId}`
  permits current-block media only. These routes use no-store responses and cannot use host,
  participant or Companion passes. A stage pass cannot issue commands, submit answers, list or write Q&A,
  edit a deck or mint another role's pass. Existing creator-cookie authority is independent.
  The `qnaSpotlight=1` opt-in adds the current published question as `qnaSpotlight: {questionId, body}`
  while the Presentation and Q&A are active. The stage uses its normal authorized polling path.
- `GET /v1/presentation-sessions/{id}/report` — private creator response; `202` while pending
  without a report, otherwise `200`. Legacy report contracts remain compatible; new opinion-format
  Report V4 requires `includeOpinionResults=true`. V5 requires `includeTextResults=true` and,
  when it also carries opinion summaries, `includeOpinionResults=true`. Quick Check attribution
  independently requires `includeQuickChecks=true` as described above.

Presentation document **v12** opts into named `sections:[{id,title,blockIds}]` and durable live
navigation. Titles are plain text up to 120 characters, with at most 50 sections and one membership
per block. Drafts may retain unnamed/empty sections; publication requires names and removes hidden
members and empty sections. UUID membership comparisons are semantic while authored JSON remains
unchanged. Existing block order is the default path. Scene versions and ordinary defaults stay
unchanged. Migration095 and compatible readers must precede these writes.

Host and Companion command transports accept `jump_to_block` with `targetBlockId:UUID` and
`return_to_path` without a target. The existing command envelope supplies session/role credential,
`commandId` and `expectedRevision`. Navigation is authorized against the frozen session blocks,
never a client array index. Exact retries keep their ID/revision/action/target and may bind a
replacement credential of the same role. Target UUID spelling is canonicalized in the fingerprint.
Changed intent with a reused key returns an idempotency conflict; competing commands keep the
existing revision fence.

V12 host/Companion snapshots optionally include `navigation` with ordered `entries`, explicit
`returnTarget`, `canReturn` and `blockedReason`. Entries contain stable block ID, public title,
kind, section label, current/visited/not_visited status, saved phase and server-derived `canJump`/
reason. Participant and stage snapshots omit this entire map. Open questions must close/reveal
before jump/return; pending linked rechecks remain indivisible. Direct recheck jumps are rejected.
Saved closed phases, original windows and interventions are restored without another attempt or
score. Ordinary Next emits `navigation.revisited` when restoring a visited block; explicit commands
emit `navigation.jumped` or `navigation.returned` with from/to/anchor IDs and a restored flag.

Finished v12 sessions produce **Presentation ReportV6**. Add `includeNavigation=true` to the private
report GET; omit it and a ready v6 report returns 422. Existing text/opinion/Quick Check opt-ins
still apply. The `navigation` report contains each block's section, presented/skipped status and
saved phase, plus jump/return counts. Skipped questions have zero respondents/score, null
correctness/accuracy and no result summary. Old reports and their event enums retain their shape.
See the [v12 rollout](runbooks/upgrade.md#presentation-sections-and-navigation-compatibility).

Document **v13 / scene v6** adds typed `hotspot`, `dialog` and `navigation` nodes and the
`broadcast` reveal scope. Hotspots refer to a same-scene unrotated image and must remain inside
its frame at publication. Detail content is plain audience text. Internal targets are stable
published block UUIDs, with missing/hidden/self/recheck targets rejected. Drafts may retain
incomplete fields for editing. Migration096 and matching readers must precede these writes.

Both staff command transports additionally accept `set_reveal:{blockId,nodeId,revealed}`,
`navigate_scene:{blockId,nodeId}` and `follow_branch:{blockId,branchId}`, inside the existing exact
command envelope. The server resolves frozen controls and computes branch eligibility; a client
cannot provide a replacement target or aggregate. Reveal state commits separately from scene,
navigation, response and scoring state. Exact retries preserve every intent field while role
credentials may rotate. New-ID reveal no-ops are rejected. Audience snapshots expose only current
block reveal flags, redact closed broadcast bodies and omit internal target graphs/branch rules.

Question `branches` contain at most ten named UUID rules with a forward target and a `condition`:
`{kind:"choice_share",choiceId,minPercent,minResponses}` or
`{kind:"correct_share",minPercent,minResponses}`.
Minimum responses is 1–10000 and percentage 0–100. Only unlinked main questions support branches.
Staff snapshots include server-derived `branches` availability after explicit reveal. Ordinary
Next remains linear; `follow_branch` is an explicit facilitator action. The transaction rechecks
the accepted response aggregate. No participant submission automatically moves the shared room.

Finished v13 rooms produce **ReportV7**, requiring `includeInteractions=true` as well as existing
navigation/result opt-ins. `interactionSummary` counts reveal changes and branches. Timeline
events `scene.reveal_changed` and `navigation.branched` contain typed IDs/aggregate metadata,
never reveal bodies. Old reports retain their event enums.

Private Presentation review sharing uses separate **recipient contract v1** and migration097:

- `POST /v1/presentations/{id}/shares` — owner/editor, published unarchived source, body
  `{requestId,versionId,expiresAt,token}`. `expiresAt` is absolute and within thirty days; `token`
  is a canonical base64url 32-byte random value. Retain this exact request before sending. The
  response contains safe metadata, a fragment-token URL and `replayed`; only hashes are stored.
  An expired request that was never accepted returns `410` with error code
  `PRESENTATION_SHARE_REQUEST_EXPIRED`. A matching accepted receipt is replayed before expiry
  validation, even if its link has since expired. Only the explicit expired-request response
  releases a pending create intent; network errors and unrelated rejections retain exact retries.
- `GET /v1/presentations/{id}/shares` and `DELETE /v1/presentations/{id}/shares/{shareId}` — private
  owner/editor list and explicit revocation. Limits are twenty active and one hundred retained
  records per deck; expired records are retained for seven days for reconciliation.
- `GET /v1/shared-presentations/{id}` — Bearer capability only, no-store recipient-safe frozen
  version. Notes, keys, explanations, provenance, branch configuration, moderation, scores and
  live state are excluded. Questions are read-only; no learner attempt is created.
- `GET /v1/shared-presentations/{id}/access` — small capability/authority/feature recheck returning
  `{versionId,expiresAt}`, used before each local page transition without loading the full deck.
- `GET /v1/shared-presentations/{id}/media/{mediaId}` — scanned frozen-reference image bytes,
  authorized before and after bounded storage reads. No signed URL bypasses later revocation.
- `GET /v1/presentation-sessions/{id}/companion-media/{mediaId}` — explicit Companion Bearer pass,
  current-block image only, returning `{media,downloadUrl}` under the existing live-media policy.

Review URLs put their token in the fragment, which the client scrubs into per-tab state. Requests
omit cookies and use no-referrer. Expiry, revocation, publisher authority loss, feature disablement
and source deletion invalidate access. A link stays on its immutable version after later edits or
publications. Review interactions and navigation are local; these links do not implement self-paced
assignments, responses or completion. See the
[advanced/sharing rollout](runbooks/upgrade.md#presentation-advanced-interactions-and-private-sharing-compatibility).

New Presentation rooms require their workspace and realtime creation eligibility. Creator control
requires an owner/editor; guest routes use session-scoped credentials. Deleting a room disconnects
its sockets through the shared adapter and removes credentials, pending broadcasts, and durable
report work. In-flight projections and report completions recheck durable existence so deletion
cannot recreate the room or its report.

Host snapshots add optional `presenter:{speakerNotes,nextBlock}` from the frozen session version.
Text-capable rooms also expose host-only `textModerationAvailable:true`, derived from the full
frozen content. It keeps review available after advancing to a nontext slide; ordinary rooms
omit it and the host UI makes no moderation-queue reads.
The next block uses the participant-safe content shape; its media is available through creator-only
host-media alongside current-block media. Stage, participant and Companion snapshots omit this
private field. Stage answer material appears only for the current question after explicit reveal.
Apply migration 090 and deploy all compatible readers before creating any stage credential;
see the [coordinated rollout](runbooks/upgrade.md#presentation-stage-credential-compatibility).

Live Round creation accepts `settings.timeMode: "timed" | "flex"`; omission preserves the
existing timed behavior. Flex is frozen at creation: an open question has no deadline, the host
closes it, and speed scoring is replaced by accuracy scoring. This applies to the whole room,
including linked rechecks and revotes; there is no per-question timed/flex override. Timed and flex
Round snapshots and ready reports expose their effective `timeMode`. Live Presentation creation likewise accepts a
top-level `timeMode` and defaults to timed. Its flex questions have no `questionClosesAt` and
remain open until the host reveals/closes them. Both creation paths require the deployment flag
and workspace allowlist for flex; existing rooms remain usable if eligibility changes later. The
stored legacy Presentation V1 report and its default response remain unchanged for strict legacy
readers. New opinion results use the separate V4 read boundary above;
`GET /v1/presentation-sessions/{id}/report?includeSessionContext=true` adds
`sessionContext.timeMode` to an opt-in response.

Live Round creation also accepts optional `settings.confidenceEnabled`. `false` turns confidence
off for the room. `true` offers optional confidence on scored diagnostic and practice questions;
it does not add confidence to opinion questions. New live rooms persist `false` when the setting
is omitted, including when the source question authored confidence as optional or required.
Already-running legacy rooms whose saved setting is absent retain their authored collection:
authored off stays off, while authored optional or required is offered as optional. A live answer
never requires confidence. The authoring setting is preserved for other delivery modes.

`POST /v1/sessions/join` accepts an optional `JoinRequest.avatarId` from the fixed, content-free
allowlist `comet`, `fox`, `owl`, `otter`, `panda`, `robot`, `rocket`, `star`, `bear`, `bunny`,
`cat`, `dog`, `koala`, `lion`, `penguin`, `tiger`, `turtle`, `dolphin`, `whale`, `octopus`,
`butterfly`, `bee`, `frog`, and `hedgehog`. Omitting it keeps
older clients compatible: after allocating the participant UUID, the server deterministically
selects one of the same valid IDs. An unrecognized value fails request validation. The selected or
fallback ID is stored in canonical game state and survives refresh/reconnect; a reconnect cannot
replace it. Participant, staff-audience, and report DTOs expose `avatarId` additively so legacy
payloads remain readable. Host and presenter snapshots, moderator audience views, and authorized
reports may show session avatars. In private-result participant snapshots, only the requesting
participant's avatar remains visible; every other participant's avatar is suppressed.

Host commands carry `commandId` and `expectedVersion`. Recovery actions include
`intervention.start`, `intervention.finish`, and `recheck.open`; the engine validates when peer
discussion, explain/example/break, linked recheck, or revote is legal. A dedicated presenter or
embed credential is read-only and never reuses the host token.

`confidence.set` accepts `confidenceEnabled: boolean` through the same authenticated host command
route or `host.command` event. It uses the normal `commandId`/`expectedVersion` checks and publishes
the updated setting and effective question confidence in snapshots, including during an open
question. Turning confidence off does not change accepted answers, recorded confidence or scores.
Participant clients discard an unsent confidence selection when the setting turns off. Opinion
questions always project confidence off. When confidence is off, accepted answers store null
confidence even if an older or concurrently updated client sends a valid confidence value.

Shareable cohost credential creation requires the `cohosting` entitlement (Pro, Team, or Community);
presenter credentials remain core. Staff credential views include
`purpose: collaboration | creator_resume`. A creator control pass is a host-equivalent cohost
credential with purpose `creator_resume`, expires after four hours or at session expiry (whichever
comes first), and does not depend on the cohosting entitlement. Issuing another pass for the same
creator/session atomically revokes the prior one. The response is `Cache-Control: private,
no-store`; clients keep its bearer only in session storage and never place it in a URL.

Join preflight accepts only a seven-digit code, is limited to 20 requests per minute, returns
`Cache-Control: no-store`, and exposes only `nicknamePolicy` for a joinable room. Invalid, expired,
locked, full, finished, and institution-restricted rooms all return the same `INVALID_CODE`
response. It creates no participant, changes no session version, and reveals no title, workspace,
phase, capacity, or participant count.

After lock/reveal, staff snapshots may include an additive `responseDistribution` only when at
least five people answered. Choice and rating payloads contain aggregate buckets; multi-select uses
`percentBasis: respondents`; numeric payloads expose only correct/incorrect totals. Participant
snapshots never contain this field.

Ranking adds aggregate weighted scores and average ranks. Moderated text uses the dedicated
approved-results endpoint above, with a five-approved-respondent threshold; snapshot invalidations
contain no text bodies.

Normal routes deny framing. `/embed/present/{sessionId}` is constrained by a server-issued policy
and the workspace's allowlist of at most ten HTTPS origins.

## Round Experience and audience interaction APIs

- `GET /v1/experience-presets` — immutable public registry summaries and validated semantic
  tokens.
- `GET|PATCH /v1/sessions/{id}/interactions/settings`
- `GET /v1/sessions/{id}/interactions/summary`
- `GET /v1/sessions/{id}/interactions/sync?limit=...`
- `PUT /v1/sessions/{id}/signals/current`
- `GET|POST /v1/sessions/{id}/chat/messages`
- `PATCH /v1/sessions/{id}/chat/messages/{messageId}`
- `PUT|DELETE /v1/sessions/{id}/chat/messages/{messageId}/reaction`
- `POST /v1/sessions/{id}/chat/messages/{messageId}/report`
- `PATCH /v1/sessions/{id}/interactions/participants/{participantId}`

Interaction synchronization includes `capabilities.audiencePulse` and `capabilities.roomChat` so
clients can disable unavailable controls instead of treating a rollout gate as a session setting.

Round drafts and Polling Pops JSON v2 carry `category` and `{ id, version }` experience preset
metadata. JSON v1 remains importable and defaults to General/Focus with a visible validation
warning. `POST /v1/sessions` may carry a one-session preset override and presenter-sound choice;
its returned snapshot contains the frozen validated theme.

Interaction list endpoints use opaque cursor pagination and accept at most 50 rows. Mutations use
idempotency keys—inside the validated Pulse/chat body where specified, otherwise in
`x-idempotency-key`. A durable acknowledgement includes the newly allocated audience sequence.
Presenter credentials are read-only. Chat begins disabled, supports only plain text, and limits
replies to one level. Private-at-creation aliases remain anonymous on every non-moderator read even
after the current identity setting changes.

Participant summaries return only that participant’s own current signal. Public/presenter signal
counts are null until five unique participants have signalled in the current context. Host/cohost
summaries additionally include participant activity and moderation projection but never individual
answer content or correctness while a checkpoint is open.

## Q&A APIs

- `GET|POST /v1/sessions/{id}/qna/questions`
- Reply creation under `/v1/sessions/{id}/qna/questions/{questionId}/replies`
- Vote add/remove under a question
- Question moderation under `/v1/sessions/{id}/qna/questions/{questionId}`
- Reply moderation under `/v1/sessions/{id}/qna/replies/{replyId}`
- Creator/staff Q&A settings routes under the session
- `GET /v1/sessions/{id}/qna/spotlight` returns `{spotlight: {questionId,body} | null}` to authorized
  Round staff and presenter credentials. The projector consumes this private, non-cacheable read.
- `PATCH /v1/sessions/{id}/qna/spotlight` accepts `{action: "show" | "hide", questionId}` from the
  host or a cohost. Show selects one published question. Hide clears it if it is still selected.
  The response has the same shape as GET. Active moderator list reads include the optional
  `spotlightQuestionId` separately from pagination.

Lists use cursor pagination. Questions use `pending | published | answered | dismissed | removed`;
replies use `pending | published | removed`. Stable errors include `QNA_DISABLED`,
`MODERATION_REQUIRED`, and `QNA_RATE_LIMITED`. Unique participant votes, sanitization, limits,
moderation, kick/ban, retention, export, and deletion are enforced server-side.
The `qna.spotlight.updated` notification carries an empty payload. Disable, moderation, and session
updates cause current readers to revalidate or clear the selection. The spotlight carries only
the selected question ID and text, with no aliases, votes, replies, or moderation details.

## Reports and self-paced practice APIs

Aggregate summary schema version 1 has a separate strict boundary from private Report V1–V7:

- `GET /v1/session-summaries/features?kind={kind}&id={id}` — creator-authenticated availability
  probe for one source. During a writer pause, only that source's retained snapshot enables it;
  snapshots from other sources in the workspace do not.
- `GET /v1/session-summaries/{kind}/{id}` — aggregate preview, source retention, role/export capabilities.
- `GET /v1/session-summaries/{kind}/{id}/shares` — safe link metadata, no secrets.
- `POST /v1/session-summaries/{kind}/{id}/shares` — owner/editor publication with UUID `idempotencyKey`,
  `expiresInDays` (1–30, default 7), `allowDownloads` (default true), and plain-text `nextSteps` (max 2,000).
  Returns 201 with one-time fragment URL; accepted retries return 200 with `url: null`, `replayed: true`.
  Changed intent with an accepted key conflicts. Link expiry is capped by source retention.
- `DELETE /v1/session-summaries/{kind}/{id}/shares/{shareId}` — owner/editor revocation, 204.
- `POST /v1/session-summaries/{kind}/{id}/export` — authorized binary PDF/PNG/XLSX with `format`,
  supported `locale` (default `en-CA`), optional PNG `questionIndex`, and optional `nextSteps`.
- `GET /v1/shared-session-summaries/{id}` — aggregate capability read with `Authorization: Bearer`
  containing the secret extracted from the fragment. Send no creator cookies.
- `POST /v1/shared-session-summaries/{id}/export` — public binary export when permitted; same format
  fields, but public next steps cannot be overridden.

`kind` is `round`, `presentation`, or `survey`; `id` is respectively a Round session, Presentation
session, or Survey room UUID. Only completed retained evidence is accepted. New snapshots/links
require `FEATURE_SESSION_SUMMARIES` and the core-parity workspace allowlist. Existing summaries and
revocation survive pausing writers. Publishing/downloads retain the existing report-export access
gate, including Event-funded coverage. Public reads recheck publisher role, expiry, revocation,
and source deletion. Responses use no-store/noindex and generic unavailable errors. Rendering is
rate/queue/deadline/size bounded and rechecks access before releasing bytes. See the
[implementation plan](idea-005-session-summaries-plan.md) for privacy and lifecycle details.

- `GET /v1/sessions/{id}/report`
- `GET /v1/reports` — tenant-scoped recovery-oriented result summaries; filters are
  `status=pending|ready|failed`, `quizId`, `from`, `to`, and optional title `search`.
- `GET /v1/reports/{id}`
- `GET /v1/reports/{id}.csv`
- `GET /v1/reports/{id}.json`
- `GET /v1/reports/{id}/interactions`
- `GET /v1/reports/{id}/interactions.csv`
- `POST /v1/reports/{id}/followups`
- `POST /v1/quizzes/{id}/practice-assignments` — create an immutable standalone assignment from
  the reviewed published version identified by the required `sourceQuizVersionId`; returns `409`
  if that version is no longer current, and returns the generic link and any requested labelled
  one-attempt links exactly once.
- `GET /v1/followups` — tenant-scoped recovery-follow-up and standalone-assignment summaries and
  attempt counts; filters are
  `purpose=recovery|assignment`, `status=scheduled|open|closed|expired`, `quizId`, `from`, `to`,
  and optional title `search`.
- `GET /v1/followups/{id}` — creator view, immutable Round/version context, aggregate progress, and
  access management; bearer tokens and answer bodies are never returned.
- `POST /v1/followups/{id}/personal-passes` — create a labelled, revocable, single-attempt link for
  a standalone assignment; the bearer URL is returned exactly once.
- `POST /v1/followups/{id}/accommodation-passes`
- `DELETE /v1/followups/{id}/access/{accessId}`
- `POST /v1/followups/{id}/close`
- `POST /v1/followups/{id}/start`
- `GET /v1/followups/{id}/snapshot`
- `POST /v1/followups/{id}/answers`
- `POST /v1/followups/{id}/advance`

Finished rounds create pending versioned reports. Until the worker completes, export returns a
conflict with an actionable “still being generated” message. Report v3 derives from durable rows,
not cached historical state, and adds the frozen experience plus aggregate Pulse, chat, reaction,
report, and moderation evidence. Sessions created with decision replay enabled produce Report v4,
which extends v3 with `decisionTimeline`, `decisionReplayAvailable`, and `decisionReplayComplete`.
Report v1–v3 remain renderable; sessions without capture retain v3 output. The standard report omits
raw chat and participant-level signals; the transcript requires report access, CSV follows the export
entitlement, and revealing removed bodies additionally requires owner/editor audit access.

`GET /v1/reports/{id}` includes `csvExportUnavailableReason` alongside `entitlements.csvExport`.
It is `null` when exports are available and `room_coverage` when the Round's saved coverage excludes
export. If current workspace entitlements apply, `plan_limit` means the plan does not include
export and `operator_policy` means a configured policy prevents it. CSV, JSON, and interaction CSV
downloads use the same entitlement decision and include the reason in `error.details.unavailableReason`
when they return `402 ENTITLEMENT_LIMIT`.

Decision capture is server-resolved at Round creation and never backfilled into older sessions.
The durable timeline records accepted insight/reveal, intervention, recheck/revote, question-advance,
and finish decisions with server timestamps and sequence numbers, without prompt text, raw answer
bodies, or aliases. It is bounded to 5,000 events plus an optional `capture_truncated` marker.
Availability/completeness flags distinguish missing or truncated evidence from a complete trail.
Existing report/detail/JSON/CSV routes serve the versioned report; there is no separate replay API.
This facilitator decision trail is separate from realtime reconnect replay.

Practice start accepts a generic, personal, or accommodation bearer and returns the credential to
use for that attempt. Generic access receives a separate client- or server-generated resume
credential. A personal or accommodation bearer is also its attempt credential so repeated starts
deterministically resume its one allowed attempt. Attempt answer and advance calls require the
returned credential. Generic links create unpaired anonymous attempts. Standalone assignments
clone only the published version's main questions: linked conditional rechecks stay in the live
Recovery Loop and are not made unconditional practice. All timing, resume, completion,
idempotency, revocation, and expiry are server-owned.

The session, report, and follow-up history endpoints return `{ items, nextCursor }`, default to 25
rows, cap at 50, and order by `(createdAt DESC, id DESC)`. Cursors are opaque base64url values;
malformed cursors return a validation error. Report and practice title searches are trimmed,
limited to 160 characters, and match case-insensitive literal substrings before pagination.
Report searches use the frozen session title; practice searches use the assignment or follow-up title.
These endpoints expose summaries only—never answer
bodies, aliases, chat content, or state snapshots. Report detail keeps the versioned `report` and
adds Round/session context (`quizId`, `quizTitle`, `sessionCreatedAt`, `sessionUpdatedAt`) when
available. Recovery-follow-up creation accepts ready Report V2, V3, V4, and V5 evidence. Standalone
assignment creation and personal-link issuance require the independent practice-assignment beta
feature plus the workspace beta allowlist; existing practice remains manageable and answerable if
that creation switch is later disabled.

## Billing APIs

- `GET /v1/billing/status` — subscription/customer state remains authoritative for payment
  recovery even when expired grace reduces effective feature access to Free.
- `GET /v1/billing/catalog` — hosted business billing only; published subscription offers matching
  the selected account's license unit and whether checkout is enabled. Provider price IDs and
  internal entitlement snapshots are excluded.
- `POST /v1/billing/checkout` — hosted business billing accepts optional `{offerId}`. An explicit
  offer is required when multiple matching subscriptions are published; `{}` retains the
  single-offer upgrade path.
- `POST /v1/billing/portal`
- `POST /v1/webhooks/stripe`

Stripe webhooks require a verified signature and apply provider event identity plus event ordering
idempotently before changing entitlements. Billing remains disabled in community mode.

## Realtime interface

Round game messages carry `eventId`, `sessionId`, `sessionVersion`, `seq`, `type`,
`schemaVersion`, `serverTime`, and a validated role-filtered `payload`.

Required client messages are:

- `session.join`
- `answer.submit`
- `host.command`
- `sync.request`

Principal server messages are:

- `lobby.updated`
- `question.open`
- `question.locked`
- `question.reveal`
- `leaderboard.updated`
- `session.snapshot`
- `game.finished`
- `qna.question.*`, `qna.reply.*`, and `qna.vote.updated`

New Round snapshots can include optional `competitionStandings` when result visibility is
`leaderboard`. It contains only released scored-main-question totals, ranks, previous ranks,
tie markers, points gaps, scoring policy and released-question progress. Private-result sessions
omit it. Waiting/unscored states have no ranked entries. Scores and ordering remain frozen through
an unrevealed checkpoint; final early-end standings do not publish that checkpoint's pending points.
New sessions persist the additive release ledger; legacy active rooms can omit the new field.
Entries can also include optional `lastScoreDelta` and `correctStreak`, committed only at a scored
main reveal. A wrong or missed scored question resets the streak; opinions/rechecks leave it
unchanged. These recognition fields do not change scoring or tie-breaking. Older entries may omit them.
Answer acknowledgements confirm acceptance/idempotency without including their optional `score`.
Clients should read score feedback after reveal instead of inferring correctness from a receipt.
Round participant snapshots may include private `myScoredResponseSummary` with
`answeredScoredQuestions`, `correctScoredQuestions`, `revealedScoredQuestions`, and optional
`lastResponseStatus` (`correct`, `incorrect`, or `unanswered`). These counts cover revealed scored
main questions only and are available in private and competitive rounds. Host/presenter snapshots
omit this personal summary. Legacy release history without answer counts omits the summary rather
than guessing that no responses were saved.
Presentation host snapshots may also contain a staff-only `competitionStandings`; Presentation
participant/Companion schemas do not gain other participants' identities.

Client acknowledgements return `{ data }` or `{ error: { code, message } }`. An answer uses the
canonical versioned response payload plus confidence; legacy `choiceId` remains accepted for
single-select/true-false clients and is canonicalized. Keep idempotency keys until acknowledged.
For live Round answers, `confidence` is optional even when the authored question marked it
required. The participant client sends confidence only when the live question offers it and the
participant selected a level. Competitive single-choice and true/false main questions submit on
answer selection; collecting confidence does not add another required action. Other response
formats and private/recheck flows retain explicit submission.

After reconnect, send `sync.request` with the last observed sequence. The response includes a
role-filtered authoritative snapshot, bounded replay metadata, and `replayComplete`. Treat the
snapshot as authoritative whenever the journal cannot cover the full gap.

Audience interaction uses an independent `audienceSeq` and envelope with `eventId`, `sessionId`,
`schemaVersion`, `serverTime`, `type`, and role-filtered payload. Server events are:

- `audience.settings.updated`
- `audience.signal.updated` for host/cohost projection only
- `audience.summary.updated`, coalesced for public aggregate projection
- `chat.message.created|updated|removed|pinned`
- `chat.reaction.updated`
- `audience.moderation.updated`
- `audience.event`, carrying sequenced `qna.*` envelopes during the compatibility release

Send `audience.sync.request` with the last audience cursor after reconnect or a gap. The response
contains current settings, visible recent messages, aggregate signal state, the participant’s own
signal where applicable, and moderation state. Clients deduplicate at-least-once delivery by
`eventId`. Existing direct `qna.*` notifications remain available for compatibility while the same
committed Q&A changes also advance the audience cursor through `audience.event`.

### Presentation realtime

Presentation uses its own strict protocol. Clients send `presentation.join`,
`presentation.sync.request`, `presentation.command`, and `presentation.response.submit`.
Server events are `presentation.session.updated` and `presentation.room-status.updated`; envelopes
carry `{ eventId, sessionId, revision, seq, type, serverTime, payload }`. They do not use the Round
`sessionVersion`/`schemaVersion` envelope fields.

Sync requests contain `sessionId`, `afterSeq`, and a `projection` of `host`, `participant`, or
`companion`, with the matching `controlToken`, `participantToken`, or `companionToken`. The response
contains `{ resetRequired, events, snapshot }`, with at most 1,000 role-filtered replay events and
an authoritative role snapshot. Honor the revision and stream sequence independently; use the
snapshot when a reset is required. An advance command includes `commandId`, `expectedRevision`,
and `action: "advance"`; response submission uses an idempotency key. Credential scope and phase
projection prevent participants/companions from receiving unrevealed answers or authoring notes.

### Presentation Companion foundation

- `POST /v1/presentation-sessions/{id}/companion-pass` — owner/editor issuance, returning
  `{ credentialId, companionToken, expiresAt }`. Requires professional Presentation eligibility,
  both `FEATURE_PRESENTATION_REALTIME` and `FEATURE_PRESENTATION_COMPANION`, and explicit evidence
  workspace membership. Rotates only the companion role; the host control pass is unchanged.
- `DELETE /v1/presentation-sessions/{id}/companion-passes/{credentialId}` — owner/editor revocation,
  restricted to the companion role. Available even when new issuance is paused.
- `GET /v1/presentation-sessions/{id}/companion` — bearer companion pass, returning `{ snapshot }`.
  Add `includeQuickChecks=true` and/or `includePublishedQuestions=true` to opt independently into
  the Quick Check/published-question capability fields. Default reads preserve the legacy strict shape.
- `GET /v1/presentation-sessions/{id}/companion-recovery-packs` — bearer companion pass,
  returning a bounded `{ packs: [{ packId, packVersionId, packVersion, title }] }` catalog of
  current published, text-only versions in the session's workspace. Drafts, checkpoints,
  interventions, citations, and source-review data are not returned.
- `GET /v1/presentation-sessions/{id}/companion-published-questions` — bearer companion pass,
  returning `{ questions, hasMore }`, at most 100 matching questions from current published,
  non-archived Rounds in the session's workspace. Optional `search` is trimmed, limited to 100
  characters, and matches literal case-insensitive title/prompt substrings (not SQL wildcards).
  Each item contains only `sourceQuizId`, `sourceQuizVersionId`, `sourceQuizVersion`,
  `sourceQuestionId`, `contentHash`, `title`, `prompt`, and `type`. The hash identifies the exact
  immutable Round version. Refine search when `hasMore` is true. Keys, choices, explanations,
  concepts, citations, media, and draft content are never returned. Rechecks, linked sources,
  Pack-derived questions, and media-backed items are excluded. All current non-archived source
  schema versions are checked before JSON interpretation, search, eligibility, or the result cap;
  unsupported versions fail the catalog read rather than appearing as an empty catalog.
- `POST /v1/presentation-sessions/{id}/companion-command` — strict
  `{ sessionId, companionToken, commandId, expectedRevision, action, ...actionFields }`, returning
  `{ snapshot }`. Actions are `advance`, `insert_recovery_pack` with `packVersionId`, and
  `start_recovery_card` with `recoveryPackCard: { insertionId, cardId }` and
  `interventionType: "explain" | "example"`, and `insert_quick_check` with
  `quickCheck: { prompt, choices, timeLimitSeconds }`. Quick Checks accept a 1–500-character
  prompt, 2–6 distinct 1–180-character choice labels, and an integer 10–300-second limit.
  Prompt/labels are trimmed; choice uniqueness ignores Unicode compatibility, case, and repeated
  whitespace. Correctness, scoring, media, identity, and other extra fields are rejected.
  `insert_published_question` accepts only
  `publishedQuestion: { sourceQuizVersionId, sourceQuestionId, contentHash }`; the server resolves
  and validates that exact retained version. The client cannot supply question content or keys.
  The same commands are accepted by
  `presentation.command` over Socket.IO.
  Add `includeQuickChecks=true` and/or `includePublishedQuestions=true` to the REST command URL
  to receive the respective capability fields; default acknowledgements retain the legacy shape.

Passes expire after at most one hour and never outlive the live session. Tokens are hashed in the
existing tenant-scoped credential store; responses are private/no-store and admission controls
are session/credential-scoped. Read, command, synchronization, and revocation paths remain usable
after flag/allowlist rollback for existing valid passes. New Pack insertion/catalog access require
current professional Presentation, Companion/realtime, Pack/live-card, and workspace eligibility,
plus a session created with live Pack cards enabled. Exact accepted insertion retries and already
frozen card playback remain available during rollback. A companion cannot use a host-only
credential, change settings, kick participants, or retrieve identities.

Companion snapshots contain a participant-safe current block and aggregate room counts. Optional
`resultSummary` contains only `{ blockId, responseCount, choiceCounts: [{ choiceId, count }] }` for
the current question after reveal. It contains no correctness, keys, explanations, citations,
participant responses, raw numeric/rating values, or leaderboard. Before reveal it is `null`.
New v9 opinion formats use the separate anonymous `opinionSummary` described above for selection
percentages or ordered-ranking aggregates; do not interpret a ranking as legacy choice counts.
The browser consumes `#pass=...`, removes it from URL history before requests, and keeps the pass
in session storage, with no inherited host passes or creator cookies on companion API fetches.

Optional `canInsertPublishedQuestion` uses the same safe closed-boundary/pending-recheck fence.
New catalog access and insertion require current professional Presentation, Companion/realtime,
and workspace eligibility, independently of Pack flags and the Pack session-creation latch.
Only standalone text-only main questions are eligible, including supported choice, numeric,
poll, rating and document-v9 ranking types. Multiple-selection poll/ranking insertion requires
the [opinion-format reader/writer floor](#presentation-opinion-formats); moderated text and word
clouds additionally require the [text reader/writer floor](#presentation-moderated-text). Both outgoing and incoming recovery links and Pack provenance are
excluded. A selected retained version remains valid after a newer publication, but new insertion
requires a still-present, non-archived workspace source and an exact version hash.
Source eligibility is revalidated and locked in the insertion transaction through the state,
timeline, and receipt commit. An archive or delete that wins the race rejects the new insertion
without partial writes; accepted receipt recovery does not require the source to remain present.

The command freezes the full published question, derives new destination IDs, retains existing
block provenance, and records `livePublishedQuestions` with command/block/source Round/version/
question IDs, version number, and version hash. This metadata exists only in live snapshots,
survives durable reads/restoration, and is not copied into authoring drafts. Content, timer,
revision, sequence, event, and receipt commit atomically. Existing sources/drafts remain unchanged.
Timed/flex behavior and ordinary scoring/confidence follow the frozen question and room settings.
Legacy-format reports use existing question evidence with no new provenance fields or schema
version. A new opinion-format insertion instead requires Report V4 and its explicit read opt-in;
the standalone insertion creates no linked/paired recovery claim. Existing snapshots retain the
internal provenance for session export and retention/deletion with their parent session.

Exact receipt recovery occurs before source, phase, gate, or stale-revision rejection, including
after source deletion and feature rollback. New commands cannot interrupt open responses,
interventions, or pending linked rechecks. Limits remain 100 live blocks/insertions and the existing
size bound. Best-effort audit action `presentation.session.published_question.insert` records IDs
only, never question bodies or participant data; version/hash provenance remains frozen in the snapshot.

Optional `canInsertRecoveryPack` is the server-authoritative insertion capability. Insertion is
allowed in the lobby, on a content block, or after a closed question only when no previously
visited source question has a linked recheck still ahead, including practice-purpose sources.
Intervening content or standalone questions
do not bypass that fence. It is never allowed while responses are open, during an intervention,
or after finish.
The command inserts the frozen diagnostic/recheck pair after the current block (first in the
lobby) and immediately opens the diagnostic. Content, question timing, revision, event sequence,
timeline, and command receipt change atomically; published Presentation/Pack versions and drafts
remain untouched. Every copy retains immutable Pack/version/item-role/hash provenance and a full
frozen baseline. Limits remain 100 blocks/insertions and the existing Presentation size bound.
Media on diagnostic, recheck, or delayed probe is rejected until live-session media ownership and
retention are implemented. The delayed probe is not run by this live insertion.

After diagnostic reveal, optional `recoveryPackCards` contains only title/reference choices;
unselected bodies and citations are never supplied to the sidecar. An explicit card action starts
the existing explanation/worked-example intervention and returns only the selected card in
`recoveryPackIntervention`. Advance then opens the linked recheck. Receipt recovery precedes
phase/revision/source/rollout checks, so an exact retry does not duplicate an insertion even after
the source Pack is deleted or the host advances.

Optional `canInsertQuickCheck` uses the same closed-boundary and pending-linked-recheck fence,
with a one-per-session limit. New Quick Checks require current professional Presentation,
Companion/realtime, and workspace eligibility, but not Pack/live-card flags or the Pack session
creation latch. The poll is inserted after the current block (first in the lobby) and opens
immediately through the same atomic content/timer/revision/event/receipt transition. The command
fingerprint includes prompt, ordered choices, and timing; exact receipt recovery precedes new
creation gates and stale-state checks. New creation stops during rollout rollback, while existing
polls, responses, report reads, and accepted retries remain usable.

Quick Checks are immutable session-only opinion polls: no correct answer, confidence, points,
media, concept metadata, or recovery links. The best-effort audit action
`presentation.session.quick_check.insert` records the block ID and choice count only, never prompt,
choice text, or participant data; the durable receipt remains authoritative if audit delivery fails.
Timed rooms use the submitted deadline; flex rooms
have no deadline/countdown and the facilitator closes responses. The frozen live snapshot stores
`liveQuickCheck: { commandId, blockId }`, excluded from authoring drafts and retained across
PostgreSQL reads/restoration. Published sources remain unchanged. Presentation Report V3
question evidence optionally carries `sessionOnly: "quick_check"`, with null correctness/accuracy
and zero score. This records participation/opinion only, not learning or recovery evidence.
Reports without a Quick Check or new v9 opinion-format evidence still use V1/V2; those strict
formats are unchanged. V9 opinion results use V4 and require `includeOpinionResults=true`. Add
`?includeQuickChecks=true` to report retrieval for V3 evidence (combinable with
`includeSessionContext=true`). Default retrieval projects V3 to a compatible unscored V1/V2
response without session-only metadata; the ready stored report is never rewritten.

Upgrade order: pause new Companion use via `FEATURE_PRESENTATION_COMPANION=false` on every API
node, upgrade all API/report-worker readers and web clients, then re-enable the flag/allowlist.
Live published-question markers also require compatible API/report-worker snapshot readers;
retain these readers when disabling creation rather than deploying an older binary that strips
session-only provenance. Older clients can continue to use the legacy REST projection.
Once V3 reports exist, do not roll back API/report workers to binaries that only read V1/V2.
Disable new creation and retain compatible readers, or apply a forward fix; feature rollback
continues to preserve existing polls and reports. Older web clients use the legacy REST projection.

## Stable errors

Core stable errors include `INVALID_CODE`, `SESSION_FULL`, `SESSION_LOCKED`,
`NICKNAME_REJECTED`, `STALE_VERSION`, `ANSWER_LATE`, `ANSWER_INVALID`, `ENTITLEMENT_LIMIT`,
`UNAUTHORIZED`, and `RATE_LIMITED`, plus `ARTIFACT_NOT_ARCHIVED`, `ARTIFACT_IN_USE`,
revision/mutation `CONFLICT`, and the Q&A, follow-up, portability, and authoring errors
described above.

Experience/audience errors add `THEME_NOT_FOUND`, `THEME_VERSION_UNSUPPORTED`,
`INTERACTIONS_DISABLED`, `CHAT_DISABLED`, `CHAT_MUTED`, `CHAT_RATE_LIMITED`,
`CHAT_CAPACITY_REACHED`, `AUDIENCE_BANNED`, `SIGNAL_RATE_LIMITED`, `MESSAGE_REMOVED`,
`INVALID_REACTION`, and `AUDIENCE_SYNC_REQUIRED`.

## Administrative APIs

- `GET|PATCH /v1/admin/features`
- `PUT /v1/admin/workspaces/{id}/institution-policy`
- `POST /v1/admin/workspaces/{id}/lti-registrations`
- `PUT /v1/admin/workspaces/{id}/lti-registrations/{registrationId}`
- `POST /v1/admin/retention/run`
- `GET /v1/admin/sessions/by-code/{code}`

They require the configured `ADMIN_TOKEN`, are audited, and must never be called from public
browser code.

Institution errors add `INSTITUTION_NOT_ENABLED`, `INSTITUTION_AUTH_REQUIRED`,
`FEDERATED_AUTH_DISABLED`, `FEDERATED_IDENTITY_NOT_LINKED`, `FEDERATED_AUTH_REPLAYED`,
`LTI_DISABLED`, `LTI_REGISTRATION_NOT_FOUND`, and `LTI_LAUNCH_INVALID`. See the
[institution integration guide](institution-integrations.md) for callback URLs, registration
fields, and pilot gates.

## Standalone idea boards

Boards use independent version 1 contracts and a `draft → collecting → voting → closed` lifecycle.
See the [IDEA-006 plan](idea-006-brainstorming-boards-plan.md) for privacy, limits and rollout.

Creator-cookie routes:

- `GET /v1/idea-boards?cursor={uuid}&limit={1..50}` lists safe board summaries.
- `POST /v1/idea-boards` creates with `idempotencyKey`, `title`, optional `description`,
  `identityMode` (`anonymous` or `alias`), `moderationEnabled`, `ideasVisible`, `voteBudget` (1–10),
  and `windowDays` (1–30). Creation checks operator policy, plan and operational admission.
  The response contains a server-generated board ID independent of the workspace-scoped retry key.
  Accepted retries return the retained board; reusing a key after deletion or purging creates a
  new ID and cannot restore or replace the old participant link.
- `GET /v1/idea-boards/{id}` returns the moderator projection to owners/editors and only the
  approved projection to viewers. Neither projection includes guest identities or ballots.
- `POST /v1/idea-boards/{id}/commands` requires `idempotencyKey`, `expectedRevision`, and `command`.
  Commands include `collect`, `start_voting`, `close`, `reopen`, `visibility`, `moderate`, `group.create`,
  `group.rename`, `group.delete`, and `idea.group`. Owner/editor access is rechecked for retries.
- `DELETE /v1/idea-boards/{id}` is owner-only and deletes all board operational data.

`start_voting` requires an approved idea; pending moderation returns `422 VALIDATION_ERROR`.
`reopen` starts a fresh collecting/voting round on the same retained board and guest link,
preserving ideas, groups, intake privacy, resource quotas and prior aggregate results. Its
optional `windowDays` is 1–30 (default 7), clipped to hard retention; a canvas-wrapped reopen
also clips to that canvas's expiry. Expiry is never extended, and workshops support 20 rounds.
View fields `roundNumber` (legacy default 1), `roundHistory` and `roundHistoryIdeas` (default
empty arrays) expose scalar prior counts plus one deduplicated, currently redacted idea-text
map. Public admission metadata contains the round number, without history or participant data.

An operational pause or organization restriction on authorized Idea Board creation or a fresh
`collect` or `reopen` returns the existing `409 ROOM_CLOSED` with
`error.details.boardLaunchUnavailableReason`. Canvas creation returns the existing `403 FORBIDDEN`
for an operational pause or `404 NOT_FOUND` for an organization or workspace restriction. Canvas
creation includes the detail only for the authenticated user's active workspace and editing role.
An operational pause on a fresh Canvas workshop `collect` or `reopen` returns the existing
`403 FORBIDDEN` with the detail for authorized facilitators. Authorized reads and accepted retries
retain their existing access rules.

Deploy web and API readers together and reload already-open browsers: older strict readers do
not recognize the additive round fields. Host commands and guest idea/ballot writes send the
current `roundNumber`; omission remains valid only for legacy round 1. Preserve an accepted
intent's original envelope on retries, including omitted fields, to retain its historical hash.
Reopening advances board and guest revisions; clients use `hasVoted`, rather than a positive
guest revision, to identify a submitted ballot in the current round. Accepted old receipts
replay without applying their mutation to a new round.

Audience routes omit creator cookies. `GET /v1/idea-boards/{id}/public` returns only admission
metadata. For other guest calls, send a browser-generated 32-byte hex credential as
`Authorization: Bearer {credential}`; the server stores a hash, and credentials never appear in
the participant link:

- `POST /v1/idea-boards/{id}/join` admits or restores the same guest; alias boards require a
  chosen board nickname, while anonymous boards reject aliases.
- `GET /v1/idea-boards/{id}/guest` returns visible approved ideas, own submissions and own ballot.
- `POST /v1/idea-boards/{id}/ideas` accepts `body` and `idempotencyKey` during collection, plus
  optional `attachments`, `links`, `sketch` and `canvas`. The request limit is 64 KiB. Text remains required.
  Attachments are `{mediaId, alt}` (up to three); images must be clean uploads owned by this
  board and guest. Links are `{url, label?, imageMediaId?}` (up to three), using HTTP(S) without
  URL credentials. A link's optional image must be in the same idea's attachments. Sketches are
  versioned typed geometry, at most 32 elements / 1,024 points / 16 KiB; arbitrary SVG is rejected.
  Empty rich fields are omitted, preserving text-only idea objects and legacy retry fingerprints.
  `canvas` is an independently versioned V1 composition `{schemaVersion:1,x,y,width,height,objects}`.
  Its world placement `x`/`y` is finite and within ±100,000; dimensions are 1–10,000. Objects use
  frozen native V4 content primitives (including shapes, frames, connectors, pen, images and links),
  without `visibility`, `version`, embedded `idea` or `idea_ref` authority. Their coordinates,
  rotated bounds, endpoints and drawing points stay inside the composition. Frame/connector
  references are local, frames are acyclic, and geometric groups share a parent. A composition
  contains 1–32 objects, at most 1,024 pen points and 32 KiB of normalized UTF-8 JSON. Canvas images
  must also occur in the same idea's attachment manifest and pass the existing clean/guest-owner
  checks. A nonempty legacy sketch and a canvas cannot be submitted together.
  One composition remains one moderated idea and one voting choice. Unsubmitted drafts are local
  and private; submitted pending content is visible only to its author and moderators. Approval
  publishes through the existing idea projection and `ideasVisible` policy. The linked canvas's
  protected reference starts at the submitted placement and size; subsequent facilitator moves
  remain authoritative. Nested content never becomes ordinary guest-writable scene objects.
  Across nonremoved ideas, the sum of one reference plus each composition's child objects is
  limited to 200. Admission checks this budget atomically and returns `ENTITLEMENT_LIMIT` without
  consuming a submission or retry key when full. Existing lifetime idea/upload limits and the
  1 MiB retained board bound remain unchanged. Removal strips the canvas and revokes its media
  through the existing attachment retention rules; reopening does not reset quotas or retention.
- `POST /v1/idea-boards/{id}/media` reserves a board-private image upload using the existing
  media upload request (`fileName`, `mimeType`, `sizeBytes`, `altText`). The admitted guest
  must be in collection and the upload pipeline available. It returns
  `{mediaId, uploadUrl, expiresInSeconds, scanStatus}`. PUT the file bytes to `uploadUrl` without
  creator cookies or the guest bearer. Reservations count toward the board/guest quotas.
- `POST /v1/idea-boards/{id}/media/{mediaId}/complete` scans and finalizes the same guest's
  upload, returning `{media: {id, scanStatus, altText}}`. Only `clean` images can be submitted.
  It does not return a signed download URL.
- `GET /v1/idea-boards/{id}/media/{mediaId}/content` returns authorized JPEG/PNG/WebP bytes.
  Send the guest bearer without creator cookies, or the creator cookie for a host view. Pending
  images are limited to their author and moderators; other guests see images only in approved,
  currently visible ideas. Removed or expired content is unavailable. The endpoint rechecks
  authorization after storage I/O and uses private/no-store, nosniff and no-referrer headers.
  Board-private assets cannot use the generic creator media completion/download routes.
- `PUT /v1/idea-boards/{id}/votes` accepts distinct `ideaIds`, guest `expectedRevision`, and
  `idempotencyKey` during voting. One accepted ballot is final; exact retries return its receipt.

Responses are private/no-store. Vote totals are null before closure. Fixed deadlines and workspace
restrictions are checked transactionally; expired boards are unavailable. Staff commands use the
board revision, while ballots use the guest revision so other guests' activity cannot create a
false ballot conflict.

Guest view responses include optional `imageUploadsAvailable` for the current pipeline; it is
computed by the server rather than stored with the board. The rich-content fields are additive
to version 1 and require a coordinated server/web deployment for strict readers. Public admission
metadata never contains idea text or attachments. Link cards are user-supplied links: no remote
metadata fetches or social embeds are performed.

## Canvas diagrams and activity references

Canvas creation/mutation requests accept frozen strict schema versions 1 and 2 plus current
version 3. Current scene responses use V3, deterministically upcasting old scenes and undo objects;
old request fingerprints remain unchanged. V3 adds diamond/parallelogram nodes and bounded connector
routing, stroke, markers and colors. Saved-version preview responses use independent view V2 with
V3 objects and an upcaster for old V1 views; facilitation commands remain V1. The `/v1` route prefix
does not select those payload versions.

Creator-cookie endpoints are scoped to `/v1/quizzes/:id/canvas-snapshot-links` or
`/v1/presentations/:id/canvas-snapshot-links`:

- `GET /` returns V1 `{canCreate, links}` metadata, filtered by current target and source access.
- `GET /eligible` returns same-workspace owned boards and saved-version metadata for a target editor.
- `POST /` accepts V1 `{operationId, linkId, boardId, versionId}` and returns a durable receipt.
- `DELETE /:linkId` accepts V1 `{operationId, expectedRevision}` and returns a deletion receipt.
- `GET /:linkId/preview` returns the exact saved layout through current version-view authorization.
- `GET /:linkId/media/:mediaId` serves private bytes through both target and source authorization.

Every JSON request/response includes `schemaVersion`; create/delete/list envelopes use V1. Link
revision is currently 1. At most 20 links and 2,000 operation receipts are retained per target, with
deletion headroom. Operation IDs bind exact normalized request intent, including target context;
uncertain retries must resend the same body. Source-owner and target-editor rights are required for
create/delete. Current access to both sides and current guest moderation govern all reads, including
historical media and delayed delivery. Sources must belong to the target workspace. Archived targets
allow existing authorized reads but reject new links. No guest, participant, published-content,
activity/image export or duplication contract is extended with these private authoring references.
Authorized account exports include reference metadata for owned workspaces.

## Collaboration Groups

The authenticated Groups collection supports both existing workspace groups and additive
organization groups. The directory is joined-only: nonmembers cannot discover or inspect a
group, including organization administrators who have not joined it. There is no public
directory, open join or request-to-join endpoint. Group owners add eligible existing members;
this does not create an organization invitation, workspace membership or creator license.

| Route                                               | Behavior                                                                                                       |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET /v1/groups`                                    | Return joined group summaries and current creation context for both scopes                                     |
| `POST /v1/groups`                                   | Create a group and add its creator as an owner                                                                 |
| `GET /v1/groups/:id`                                | Return authorized group detail, members, available-member choices, content and discussion                      |
| `GET /v1/groups/:id/available-members?search=…`     | Active-group owner searches eligible members to add; returns up to 100 `{userId, email}` entries and `hasMore` |
| `PATCH /v1/groups/:id`                              | Owner updates active-group metadata, archives a group or restores an archived group                            |
| `POST /v1/groups/:id/members`                       | Owner adds `{userId}` from the scope's current eligible members                                                |
| `PATCH /v1/groups/:id/members/:userId`              | Owner sets `{role: "owner" \| "member"}` with last-owner protection                                            |
| `DELETE /v1/groups/:id/members/:userId`             | Owner removes a member with last-owner protection                                                              |
| `POST /v1/groups/:id/messages`                      | Current member posts `{body}` to an active group                                                               |
| `POST /v1/groups/:id/library-shares`                | Organization-group owner curates an authorized same-organization publication with `{shareId}`                  |
| `DELETE /v1/groups/:id/library-shares/:shareId`     | Organization-group owner removes that association without revoking its publication                             |
| `POST /v1/groups/:id/artifacts`                     | Existing workspace-group curation with `{artifactType, artifactId}`                                            |
| `DELETE /v1/groups/:id/artifacts/:artifactRecordId` | Existing workspace-group artifact removal                                                                      |
| `POST /v1/groups/:id/schedule`                      | Existing workspace-group scheduling; unavailable for organization groups                                       |

Create accepts `{name, description?, scope?, organizationId?, purpose?}`. `name` is trimmed and
1–120 characters; `description` is at most 1,000 characters. `scope` is `workspace` (the compatible
default) or `organization`. `purpose` is `team` (default), `department`, `project`, `cohort`,
`community` or `other`. Purpose is descriptive and grants no authority. An organization group
requires an organization owner or administrator in the same active organization. Group roles
are separate `owner` and `member` roles; organization administration does not override group
membership or group ownership on existing groups.

List returns `{groups, context}`. Each summary includes `scope`, `scopeName`, `purpose`,
`status: "active" | "archived"`, the caller's `role`, counts and server-derived
`capabilities: {manageMembers, shareContent, postMessage, schedule, manageGroup}` alongside its
identity, name, description and timestamps. `context` contains `organizationId`,
`organizationName`, `canCreateOrganizationGroup` and `canCreateWorkspaceGroup`. Directory
scope/purpose/access/status filters operate on this authorized result; they do not expose
groups outside it. Clients must honor capabilities instead of deriving foreign-content
authority from the active workspace's edit role.

Detail returns `{group}` with `members`, `availableMembers`, `messages`, `artifacts`,
`canvasBoards`, `schedule` and, for organization groups, `sharedLibrary` summaries. Available
member choices are returned only to authorized membership managers. Organization groups return
empty workspace artifact, Canvas and schedule collections; current authorized Library
publications appear in `sharedLibrary` instead. Ordinary organization-group members can read
and post; group owners additionally manage members, metadata and curated associations.

PATCH accepts one or more of `{name?, description?, purpose?, status?}`. Status is `active` or
`archived`. Archived groups preserve authorized reading but reject group mutations except a
separate `{status: "active"}` restore. The owner retains `manageGroup` for restoration; other
mutation capabilities are false while archived. Changing roles or removing members cannot
remove the final owner. Workspace-group creation, curation, membership management and scheduling
also retain the applicable owning-workspace role and feature checks.

Canvas sharing does not offer archived workspace groups as new grant targets and rejects grant
creation or role updates to them. Existing board access remains governed by current Canvas
permissions. An authorized source-board owner or facilitator can still revoke an existing grant
with `DELETE /v1/canvas-boards/:id/group-grants/:groupId` and `{operationId}` while the target
group is archived; archive guards must preserve revocation and source cleanup.

Organization curation accepts only an existing Library publication whose `organizationId`
matches the group and whose `audience` is `organization`. The caller must currently be able to
read it through Library authorization. Direct `people` shares, unpublished content, foreign
publications, Guided workshops and Canvas boards cannot be linked to organization groups.
Association grants zero additional content access. Group detail and counts include publications
only while the requesting person remains authorized through the Library.

Open organization content through `GET /v1/library/shares/:id` and its existing media, progress
and copy routes below. Preserve the shared reader's `view`/`use` distinction, pinned version,
privacy projection, destination license checks and durable copy receipts. There is no
group-derived original edit, host, assignment, response or results permission. Use a permitted
independent copy before the normal workspace delivery workflow. Publication `dueAt` and recipient
progress support follow-up in Content; organization groups omit the Schedule panel and do not
introduce a scheduling endpoint.

Removing group membership invalidates subsequent group detail and discussion access. It does
**not** revoke an independently authorized organization-wide publication; the former member
may still open it through the organization Library. Removing a curated association or archiving
a group likewise does not revoke the share or delete completed copies. Organization membership
removal, source eligibility and publication revocation continue to govern all Library reads.

Migration **112** adds the organization-group domain and common purpose/status metadata while
preserving existing workspace groups, content associations, board grants, messages and schedules.
There is no automatic group conversion or content migration. See
[Groups, workspaces and organizations](groups-workspaces-organizations.md) for the action matrix,
lifecycle and design rationale.

## Authenticated organization Library sharing

These routes distribute explicit published versions across workspaces in the same organization.
They use the current signed-in identity, not public audience/review bearer links. Organization
membership never grants the source workspace's editor, host, media, or reporting credentials.

| Route                                                        | Behavior                                                                                                 |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `GET /v1/library/shares?scope=organization\|shared\|managed` | Principal-filtered metadata with `limit` (1–100), `cursor`, and optional `organizationId`                |
| `GET /v1/library/share-recipients?search=…`                  | Bounded verified-member directory for an authorized source-workspace sharer                              |
| `POST /v1/library/shares`                                    | Pin a published Round, Presentation, or Survey and choose organization-wide or named-member distribution |
| `GET /v1/library/shares/:id`                                 | Safe read-only published content and current action capabilities                                         |
| `GET /v1/library/shares/:id/media/:mediaId`                  | Authorized clean image bytes referenced by that publication                                              |
| `PUT /v1/library/shares/:id/progress`                        | Set the current recipient's `in_progress` or `done` state                                                |
| `POST /v1/library/shares/:id/copy`                           | Create an independent draft in the active, authorized, same-organization workspace                       |
| `DELETE /v1/library/shares/:id`                              | Revoke distribution; retained independent copies are unaffected                                          |

Creation uses `{requestId, artifactType, artifactId, versionId, audience, recipientIds,
permission, message, dueAt}`. Types are `round`, `presentation`, and `survey`; audiences are
`organization` and `people`; permissions are `view` and `use`. Named recipients are limited to
50 current verified non-billing organization members. Copy uses `{requestId}` and returns a
verified local editor destination with an idempotent receipt. Reusing a request ID for another
operation or destination is a conflict. Reading permissions and destination copy permissions are
separate; summaries include server-derived capabilities and an unavailable-copy reason.

Responses use private, no-store caching. Missing/revoked/inaccessible items return unavailable
rather than disclosing a foreign publication. Every detail, media, progress, and copy operation
rechecks current membership and source eligibility. Copy commits serialize with membership and
revocation changes. Media preparation occurs outside database locks, with four concurrent
preparations per process and a 50-image/50-MB limit per copy; capacity responses are retryable
`503` errors. Unknown commit acknowledgements retain prepared image objects to avoid deleting
images that might already belong to a committed draft.

Migration **111** adds the sharing, progress, and copy-receipt tables with forced row-level
security. Deploy it through the existing migration workflow before serving these routes. See
[Organization Library and Shared with me](organization-shared-library.md) for the ownership,
privacy, and lifecycle contract.
