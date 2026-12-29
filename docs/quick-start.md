# Polling Pops quick start

For in-product guidance after sign-in, open **Help**. Watch the quick-start video, then browse
**Written feature guides**. Use search or a topic filter to open a feature's cover card and follow
its numbered steps. Guides include success checks and troubleshooting; linked video chapters
load paused. Written guide URLs under `/help/<guide>` can be shared with other workspace members.
The guides are currently in English and label optional capabilities that are not enabled.

This guide starts the complete community stack and walks through one live checkpoint round. The
normal path takes about ten minutes after container images are available.

Core-parity includes Presentation Q&A, a gated self-paced Survey beta, and gated Live Round
multiple-selection polls, ranking, moderated open text and word clouds. Standalone Q&A feedback
rooms and advanced feedback exports remain pending.
The first Presentation opinion-format increment adds multiple-selection polls and full/top-N
rankings after migration 091 and the matching reader/writer release. Moderated Presentation text
and word clouds additionally require migration 092 and document-v10/response-v3/report-V5 readers.

## Find contextual Help

Open **Help** from the workspace navigation. Library, Sessions, Results, and Account open a
related task. In a Round editor, open **More actions → Help**. In host setup or the live host
screen, **Help** opens in a new tab so you can keep your session open. Cohosts using a session
link without signing in can open the public hosting guide from the live screen.

Choose the task you want to complete. Contextual Help shows the relevant steps, when they were
reviewed, and a link to the public guide. The linked steps are currently in English. Availability
uses the current workspace's visible permissions and feature settings. Help checks renaming,
member management, and billing separately. For a specific session or report, open that item to
see its current controls. Contextual Help uses no AI jobs.

## Try the new creation workflows

Sign-in opens **Home**, with Library, Sessions, and Results available by default on every plan.
Core navigation requires no UX beta flag or pilot allowlist; explicit Admin feature and plan
restrictions still apply. Presentations, Surveys, and the professional Round builder keep their
existing gates.

When the professional Round builder is enabled, **Create → Round** offers Live quiz, Live poll,
Survey and Custom Round. Search 24 templates and preview questions before making a copy.
Polls are host-paced; Surveys are self-paced.

To opt into the Survey beta, migrate the current database release first, then configure these existing
environment keys for your current deployment/runtime, preserving other allowlisted workspace IDs:

```dotenv
FEATURE_AUDIENCE_SCOPES=true
FEATURE_FEEDBACK_ROOMS=true
FEATURE_SURVEYS=true
CORE_PARITY_WORKSPACE_ALLOWLIST=YOUR_WORKSPACE_UUID
```

Find your own `creator.workspaceId` through authenticated `GET /v1/auth/me`. Restart the API with
your working service profile/runtime; do not switch runtimes or delete volumes to enable a feature.
The service launcher passes these keys. The flags enable an opt-in beta, not production approval.

Choose **Survey → Training feedback**, edit and wait for **Saved.**, publish, and create a sharing link. Participants
scan/open the QR/link or enter its code, save progress, and submit without a nickname or account.
In a Survey poll, **Maximum selections** controls single-choice radios or multi-choice checkboxes,
up to the number of available options. Live Round polls offer the same bounded setting when
`FEATURE_ROUND_CLIENT_PROTOCOL=true` and the workspace UUID is in
`CORE_PARITY_WORKSPACE_ALLOWLIST`. Their multiple-selection player uses explicit submission;
polls remain unscored. Practice delivery remains unsupported; Presentation delivery uses the
separate document-v9/migration-091 boundary described below rather than the Round protocol.
The same gate enables Ranking, Open text and Word cloud in Live Round builders. Text responses
start in a private moderation queue; approve at least five responses and reveal results before
they appear publicly. Review responses before ending the session. See
[response-format guidance](user-guide.md#create-and-organize-rounds) for controls and limits.
Creator draft changes autosave; **Save draft** saves immediately. Publishing waits for the latest
save and remains an explicit action. If a save fails, select **Retry save**. A revision conflict
pauses saving: download your local draft before confirming **Reload latest version**. Keep the
editor open until saving succeeds; participant progress still uses **Save progress** explicitly.
Return via **Library → Surveys**. Opinion polls and rating questions are supported; aggregate distributions
appear only after closing the run or reaching its deadline, with five finalized responses per question.
New runs retain results for 30 days on Free, 365 on Pro, or the Community operator setting after
the scheduled close. The sharing screen shows the frozen expiry date; closing early does not extend it.
See the [user guide](user-guide.md) for limits and privacy behavior.

To organize content, select **Rounds**, **Presentations**, or **Surveys** in Library, then choose
**Manage folders**. Each type has its own folder tree. Create a folder at the top level or inside
another folder; use **Rename**, **Move**, and **Move up/down** to arrange it. Open a folder or
**Unfiled**, select content, choose a destination, and select **Move selected**. Workspace owners
and editors can make changes; viewers can browse folders. Deleting a folder keeps its content,
moves its direct content to Unfiled, and promotes its child folders to the top level. A conflicting
top-level name must be resolved before deletion.

Apply migration 063 and deploy the matching web/API release before creating multiple-selection
Surveys. Version-1 Surveys and their frozen runs remain readable. New content uses version 2;
do not roll back to an older binary that cannot read it. Keep these beta flags allowlisted rather
than enabling Surveys globally before the release gates pass.

## Try the shared Idea Board pilot

After applying the current migrations, enable these independent flags for an allowlisted
workspace, or configure their equivalent Admin feature policies:

```dotenv
FEATURE_IDEA_BOARDS=true
FEATURE_CANVAS_BOARDS=true
FEATURE_CANVAS_BOARD_SHARING=true
FEATURE_CANVAS_BOARD_REALTIME=true
CORE_PARITY_WORKSPACE_ALLOWLIST=YOUR_WORKSPACE_UUID
```

Restart the API through your existing runtime. Open **Idea boards → New board → Team canvas**,
enter a title and create the board. Add a sticky note, edit its text and choose **Save changes**.
To try collaboration, use **Share board** to invite another verified, licensed member of your
organization; the member keeps their own workspace. Choose **Guided workshop** instead to
collect, moderate and vote on guest ideas, or add a canvas to an existing draft/collecting
workshop. See the [user guide](user-guide.md#idea-boards-and-shared-canvases) for editing,
privacy and recovery behavior. These opt-in flags enable a pilot; they do not establish
production capacity or bypass workspace licensing.

## What you need

- A running Docker Desktop, Docker Engine, or Docker-backed Colima profile, with Docker Compose v2
- At least 2 GB of memory for the core profile; allow at least 4 GB for ClamAV image scanning
- Local ports `8080`, `8025`, `9000`, and `3002` available
- A modern browser; use a second browser or private window to simulate a participant

Run all commands from the repository root, the directory containing `compose.yaml`.

### Check the Docker runtime first

```bash
docker context ls
docker info
```

If `docker info` reports a missing socket such as `/var/run/docker.sock`, the selected Docker
daemon is stopped or the context points to the wrong runtime. This is not a Polling Pops image
or branding error. On macOS, start Docker Desktop with `open -a Docker`, or start the **existing**
Colima profile that contains your data. Replace `YOUR_EXISTING_PROFILE` below with its name:

```bash
colima start --profile YOUR_EXISTING_PROFILE
docker context ls
docker --context colima-YOUR_EXISTING_PROFILE info
pnpm service development restart --profile core --docker-context colima-YOUR_EXISTING_PROFILE
```

Use the exact context name shown by `docker context ls` (the default Colima profile usually uses
`colima`). The service option selects it for this command only, without changing the global
Docker context. `DOCKER_CONTEXT=NAME pnpm service ...` also works, including for
`pnpm product:build development`. Check `DOCKER_HOST` and `DOCKER_CONTEXT` for stale overrides if
the selected endpoint is unexpected. See [Docker contexts](https://docs.docker.com/engine/manage-resources/contexts/).

Do not delete Docker/Colima volumes or create a new runtime to repair a missing socket. Separate
Colima profiles have separate Docker data. Switching profiles will not migrate your existing
checkpoint sets, accounts, or uploaded images.

### One-command startup after a reboot (Colima)

If you already use Colima on macOS, run this from the repository root after each reboot:

```bash
pnpm local:start
```

This requires a supported Node.js version (22.13+ on 22.x, 24.x, or 26+), pnpm, installed repository dependencies
(`pnpm install --frozen-lockfile`), Colima, the Docker CLI, and Docker Compose v2. It verifies your
existing **`default` Colima VM / `colima` Docker context**, starts that VM if stopped, waits up to
180 seconds for Docker readiness, and starts the **core** services. A healthy VM is reused.
It preserves the `openround` Compose namespace and existing volumes. It does not create a VM,
change your global Docker context, or install automatic login/startup tasks.

For faster startup when the current application images are already built, or to recreate just
the product's containers:

```bash
pnpm local:start --no-build
pnpm local:start --restart --no-build
```

For another **existing** Colima profile, supply its name and the exact context from
`docker context ls`. Do not select a different profile to repair a broken one; its data is separate.

```bash
pnpm local:start --colima-profile YOUR_EXISTING_PROFILE --docker-context YOUR_EXISTING_CONTEXT
pnpm local:start --dry-run
pnpm local:start --help
```

If Colima reports `Running` but Docker keeps returning `EOF`, ordinary startup only waits and
then fails without starting product services. To explicitly allow one stop/start of the **same**
VM, retaining its volumes:

```bash
pnpm local:start --restart-runtime
```

**This interrupts every container inside the selected Colima VM**, including unrelated products.
Use it only when that interruption is acceptable. It does not delete the VM or volumes.
`--wait-seconds 300` increases the runtime startup/readiness budget on slower machines.
Stale Docker endpoint, TLS, and API-version overrides are cleared for child commands only;
your shell environment and saved Colima configuration are unchanged.

If Docker is ready but an image build fails with `getaddrinfo EAI_AGAIN registry.npmjs.org`
while Corepack downloads pnpm, the build cannot resolve the package registry. Docker readiness
only checks the daemon; it does not check the build network. Read the preceding build output;
container logs help with services that started.

Compare DNS resolution on the host and inside a container, using your selected Docker context:

```bash
node --input-type=module -e "import { lookup } from 'node:dns/promises'; console.log(await lookup('registry.npmjs.org'))"
docker --context colima run --rm --pull=never node:22-alpine \
  node --input-type=module -e "import { lookup } from 'node:dns/promises'; console.log(await lookup('registry.npmjs.org'))"
```

The container probe requires an already-cached `node:22-alpine` image; `--pull=never` prevents an
image download. If both probes fail, inspect the host's network/DNS connection first. If only
the container fails, inspect the selected Colima VM/container network. Retry `pnpm local:start`
after resolution recovers. `--restart-runtime` does not restart a VM whose Docker daemon responds,
and `--no-build` is suitable only when the current, unchanged application images are cached.

## 1. Start the core stack

The core profile includes the product, API/realtime server, management console, dedicated jobs,
PostgreSQL, Valkey, private MinIO storage, Mailpit, and Caddy. Untrusted image uploads are disabled
because this profile has no malware scanner.

```bash
pnpm service development start --profile core
pnpm service development status --profile core
```

Wait until `server`, `web`, `postgres`, `valkey`, and `minio` are healthy. Confirm the public readiness endpoint:

```bash
curl -fsS http://localhost:8080/health/ready
```

Local application images are `polling-pops-server:development`, `polling-pops-web:development`, and
`polling-pops-control:development`. Rebuild after code or service-profile changes before using `--no-build`.
The Compose project remains `openround` to reuse existing data volumes; `core`, `media`, and
`observability` are service bundles, not product names or Colima profile names.

Open:

- Product: <http://localhost:8080>
- Captured development email: <http://localhost:8025>

### Local admin access

The service bundles start the separate operator console at <http://localhost:3002>. Provision
the first administrator explicitly in an interactive terminal after the services are running:

```bash
pnpm admin:setup --username admin --name "Platform admin" --role founder
```

Enter and confirm a hidden password, then add the displayed TOTP secret or enrollment URI manually
to an authenticator app or compatible vault. Open the console and sign in with the chosen
username, password and current six-digit authenticator code. There is no default account or
password. Customer email verification, PIN sign-in and workspace roles do not grant console access;
the customer product has no business-admin navigation.

Local startup reuses the private `data/admin/credential.key`, unless `OPERATOR_CREDENTIAL_KEY` is
explicitly configured. Back up the key securely with the database because it encrypts authenticator
secrets. Keep enrollment material out of shared logs. See the
[console authentication guide](../apps/control/README.md#standalone-password-authentication) for
credential resets, other Docker contexts and hosted provisioning.

## 2. Sign in as a creator

1. Select **Create a free checkpoint set**.
2. Select **Create account**, then choose **Workplace learning** or **Education**. This sets the session defaults described in the [user guide](user-guide.md#roles-and-screens).
3. Enter any valid development email address.
4. Accept the draft Terms and Privacy notice, then select **Send verification email**.
5. Select **Open local email inbox** in the confirmation, choose the newest Polling Pops message, and
   open its verification link within 15 minutes. You can also open Mailpit directly at <http://localhost:8025>.
6. Verification returns to **Sign in** without creating a session. Enter the verified email,
   accept the policies, and select **Send sign-in PIN**.
7. Open the newest PIN email in Mailpit, enter its six-digit PIN, and select **Sign in**. PINs
   expire after ten minutes. Wait 60 seconds before requesting another; the newest PIN replaces
   the previous one. Existing accounts start at step 6. Normal sign-in opens **Home** (`/home`);
   a safe return path or invitation preserves its destination and selected workspace.

Mailpit keeps local messages inside the development stack; it does not send external email. The
Compose profile does not return verification tokens or sign-in PINs in API responses by default.

Sign-in cookies belong to the configured `OPENROUND_PUBLIC_URL`. If the browser is using a
different origin—for example, `localhost` while the stack is configured for a LAN IP—the sign-in
page identifies both addresses and links to the configured one. Continue using that configured
address after opening the email link.

Once signed in, `/help` is available in the default workspace and its classic fallback. The page
keeps its steps and links aligned with the capabilities enabled for the
current workspace. The Polling Pops quick-start video appears when the professional Round Builder
is enabled. The longer user guide also requires the themes, Pulse, chat, Presentation, and practice
features it demonstrates. Both have English narration, captions, transcripts, and chapter shortcuts;
the default Compose profile uses the classic Round editor inside the standard workspace navigation.

The bundled files are served at `/guides/polling-pops-quick-start.mp4` and
`/guides/polling-pops-user-guide.mp4`. Start with the quick video, then try one question from a second
browser or phone. A phone needs a reachable LAN or public join address, not `localhost`.
The recording's older **Continue to dashboard** shortcut is not part of the current sign-in flow;
use the separate verification and PIN steps above. Rebuild the app after updating this checkout
to see new media.

## 3. Create and publish a Round

1. In the professional workspace, select **Create**, then **Round**, choose a starting method, and
   give the Round a title. In the classic view, enter a title under **Your checkpoint sets** and
   select **Create checkpoint set**.
2. Add a single-select, true/false, multiple-select, numeric, rating, or poll checkpoint. Enabled
   Live Round workspaces also offer ranking, open text and word clouds.
3. Choose a topic category and one of the seven Round Experience presets. New blank work starts
   with Candy Pop, the Polling Pops signature. The category recommends a
   preset but does not replace an explicit selection. Preview the host, presenter, and phone
   treatment.
4. Enter the prompt and complete the response-specific answer settings.
5. For a diagnostic checkpoint, optionally collect confidence, add a concept key, and create a
   linked recheck.
6. Set the timer, points, optional explanation, and private misconception feedback.
7. Wait for the header to show **Saved**, select **Preview**, and step through the participant view.
8. Return to the editor, select **Publish**, then return to **Library** or, in the classic view,
   **Dashboard**.

Publishing creates an immutable version for future sessions. You can keep editing the draft afterward; a running session continues to use the version it started with.

An eligible beta workspace can also review **Question Health** before publishing. Its advice,
dismissals, and preview/apply/undo actions use the saved draft revision; published-version reviews
and aggregate post-use observations are separate. This is optional and absent from the default
classic walkthrough. See [Question Health](user-guide.md#review-question-health).

### Save and reuse a private Round template

After saving a Round with a title and questions, choose **Save as private template**
in the editor. Review the saved questions and the Round experience, then confirm.
The template keeps authored questions, answer keys, linked rechecks, and the current
experience. The original Round retains its source citations, uploads, and session
history. Add any images you need to the new draft in the editor.

Open **My Round templates** from Templates, or choose **Use a saved Round template**
in Create with AI. Select a template, review its questions, and edit the title and
description for the new Round. **Create Round draft** opens a separate editable
Library draft. This workflow uses zero AI jobs. Templates are available to the
author in the workspace where they were saved, while the author has editing access.
Removing a template leaves any Rounds created from it in the Library.
If a save or draft creation could not be confirmed, reopen the review in the same
browser tab and retry. You can reload the page before retrying.

The saved template store is available with migration `150_private_round_templates.sql`.

## 4. Host and join a round

1. On the published Round card, select **Host**.
2. Review the audience, late-join, scoring, result, nickname, and published experience settings.
   Optionally choose a one-session preset override. Presenter sounds remain off unless explicitly
   enabled. **Timed** is the default. An eligible workspace can choose whole-room **Flex**: no
   response deadline or countdown, no speed bonus, and the host closes each question. Session
   creation freezes that choice.
3. Select **Create live session**.
4. Leave the host tab open. It contains the session-scoped host credential.
5. In another browser or private window, open <http://localhost:8080/join>.
6. Enter the seven-digit code shown by the host. Choose a nickname, or leave it blank for a
   generated one. If the host selected generated-only nicknames, the room assigns one when you join.
7. Confirm the participant appears in the host lobby. In **Audience Pulse**, enable room chat for
   this test; it is off by default. Choose whether participant aliases are public, set slow mode,
   and choose the presenter feed mode.
8. On the participant device, select **I’m unsure** or **Show an example**. Confirm that the host
   sees the alias and signal while the participant view withholds room totals until five unique
   people have signalled. Send a plain-text chat message and try a reaction or one-level reply.
9. Select **Start round**. The lobby signal clears for the new checkpoint context.
10. Answer on the participant device. The participant should see **Answer received and saved** before reveal.
11. As host, use **Lock answers**, inspect the deterministic insight card, record an intervention,
    and select **Reveal answer**.
12. Open the linked recheck or same-checkpoint revote before continuing. **Pause**, **Resume**,
    **Show standings**, and **End session** appear only when valid for the current phase.
13. Finish the last recovery branch and select **Open report**.

The report shows initial evidence, confidence, misconceptions, interventions, linked recovery,
revote improvement, unresolved concepts, participant outcomes, Q&A, aggregate pulse/chat evidence,
and versioned exports. Authorized report users can open the separate interaction transcript.
When decision replay capture was enabled at Round creation, report v4 also offers **Decision
replay** for recorded insight measurements and facilitator actions; older sessions are not
reconstructed.

Each live surface also provides local high-contrast, reduced-motion, and mute controls. These
preferences override the selected preset on that device and do not change the frozen session
experience for anyone else.

## Join from phones, tablets, and other computers

One seven-digit code identifies one live session; it is intentionally shared by every participant in that room. Up to the configured session limit can join the same code from separate devices.

`localhost` always means “this device,” so a QR containing `localhost` cannot work on a phone. For devices on the same trusted Wi-Fi or LAN:

1. Find the host computer's IPv4 address. Developers with Node.js installed can run `pnpm network:urls`; otherwise use the operating system's network settings, `ipconfig` on Windows, or `ipconfig getifaddr en0` on macOS.
2. Confirm another device can open `http://HOST_ADDRESS:8080`, for example `http://192.168.1.20:8080`.
3. Keep the facilitator on `localhost`, then expand **Change join address** in the host's **Scan to join** panel and enter the reachable network address.
4. The host and presenter screens now show a QR and copyable link with the code prefilled. Scan it from each participant device.

Polling Pops uses same-origin API and realtime routes in the Compose profile, so participants need only reach port `8080`. If access fails, allow Docker/Caddy through the host firewall and check that the Wi-Fi does not use client isolation. A LAN address works only on that network; internet-wide access requires a deployed HTTPS domain.

To make the LAN address canonical for verification emails, redirects, and QR codes, start or rebuild the stack with it:

```bash
OPENROUND_PUBLIC_URL=http://192.168.1.20:8080 docker compose up --build -d
```

Then open the facilitator interface at that same address. Replace the example address with the host's address.

To use scanned question images across LAN devices, also expose MinIO deliberately and give signed URLs a reachable address:

```bash
OPENROUND_PUBLIC_URL=http://192.168.1.20:8080 \
OPENROUND_STORAGE_URL=http://192.168.1.20:9000 \
OPENROUND_STORAGE_BIND=0.0.0.0 \
docker compose -f compose.yaml -f compose.media.yaml up --build -d
```

Replace `192.168.1.20` with the host address. This exposes the product and signed-object endpoint to the local network; use it only on a trusted network. A public deployment must use HTTPS, a real SMTP provider, private production storage, rotated secrets, and the production readiness gates.

## Enable question images

Use the media overlay to add ClamAV quarantine and scanning. The first start may take several minutes while ClamAV initializes its signature database.

```bash
docker compose -f compose.yaml -f compose.media.yaml up --build -d
docker compose -f compose.yaml -f compose.media.yaml ps
```

After the scanner is healthy, the quiz editor accepts JPEG, PNG, and WebP images up to 10 MB. Enter meaningful instructional alt text before selecting a file. Files are private and unavailable until they pass validation and malware scanning.

## Optional beta workflows

Core Home, Library, Sessions, and Results navigation is already available without these flags.
`FEATURE_WORKSPACE_SHELL` remains accepted for older configurations but no longer gates that
baseline. A saved Admin feature rule can still disable workspace navigation or restrict its plans.
The default Compose profile leaves the remaining beta flags off. An operator can enable a local test
workspace using its UUID in the applicable comma-separated allowlist and the required flags in
`.env`, then rebuild the server and web services. Feature availability also follows workspace
roles and entitlements; flags do not complete production or institutional readiness gates.

| Workflow                                          | Required deployment configuration                                                                                                          |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Professional Round builder                        | `FEATURE_UX_BETA=true`, `FEATURE_BUILDER_V2=true`, and the workspace UUID in `UX_BETA_WORKSPACE_ALLOWLIST`                                 |
| Presentation authoring                            | `FEATURE_UX_BETA=true`, `FEATURE_PRESENTATIONS=true`, and the workspace UUID in `UX_BETA_WORKSPACE_ALLOWLIST`                              |
| Live Presentation creation                        | Presentation configuration plus `FEATURE_PRESENTATION_REALTIME=true` and the workspace UUID in `EVIDENCE_FEATURES_WORKSPACE_ALLOWLIST`     |
| Presentation Companion foundation                 | Live Presentation configuration plus `FEATURE_PRESENTATION_COMPANION=true`; issuance remains owner/editor-only                             |
| Presentation Q&A                                  | Live Presentation configuration plus `FEATURE_AUDIENCE_SCOPES=true` and the workspace UUID in `CORE_PARITY_WORKSPACE_ALLOWLIST`            |
| Companion live Recovery Pack insertion            | Companion configuration plus `FEATURE_RECOVERY_PACKS=true` and `FEATURE_RECOVERY_PACK_LIVE_CARDS=true`; create a new eligible live session |
| Whole-room live flex timing                       | `FEATURE_LIVE_FLEX_MODE=true` and the workspace UUID in `EVIDENCE_FEATURES_WORKSPACE_ALLOWLIST`                                            |
| Question Health in the professional Round builder | Professional builder configuration plus `FEATURE_QUESTION_HEALTH=true` and the workspace UUID in `EVIDENCE_FEATURES_WORKSPACE_ALLOWLIST`   |
| Decision replay capture for new Round sessions    | `FEATURE_DECISION_REPLAY=true` and the workspace UUID in `EVIDENCE_FEATURES_WORKSPACE_ALLOWLIST`                                           |

The evidence-feature allowlist is independent of the UX beta allowlist. Enable only the workflows
you intend to inspect. For Presentation authoring, start from **Create → Presentation**, add
content slides and question blocks, save, preview, and publish. Blank presentations now open a
native slide with Design controls above the canvas; **New slide** adds another designed slide.
Existing ordinary slides offer **Convert to native slide** in the toolbar above the canvas.
Ordinary slides retain their six structured layouts and eight-element limit. Native slides add
bounded text, images, shapes, connectors and design tools without requiring an activity.
**Templates → Presentations** offers 21 entries: 12 native, eight-slide scenario decks alongside the nine
retained facilitated templates. Search by workflow, choose **Preview structure**, then use
**Previous slide**/**Next slide** or Left/Right, Home and End; Escape closes the preview.
**Use presentation template** creates an independent draft. The sample stories and data are
illustrative, with adaptation guidance in the speaker notes.

On a native slide, **Group selected objects** keeps a selection together; use **Group and rotate**
for proportional resizing and bounded rotation. Moving near an edge or centre shows local snap
guides; hold Alt to move freely and Escape to cancel the drag. **Add table** and **Add bar chart**,
**Add line chart** or **Add pie chart** provide editable inline data. Use **Preview pasted data**
before **Apply table changes**/**Apply chart changes**; **Discard staged changes** leaves the
saved object unchanged. Tables support 20 data rows × six columns; charts support 20 categories
and four series, with a full data table and description. Pie charts use one nonnegative series.

**External video** adds an explicit HTTPS destination plus a captions/transcript fallback. It opens
on the external site only when followed; it does not embed or upload video. The preview and live
views share the slide renderers. Operators must deploy the
[scene4/document8-compatible reader set](runbooks/upgrade.md#native-presentation-composition-compatibility)
before accepting the new composition/template writes. Existing feature policies and entitlements
are unchanged. See
[the Presentation walkthrough](user-guide.md#create-and-host-a-presentation).

For an opinion activity, choose **Poll** and set **Maximum selections**, or choose **Ranking** and
set **Choices to rank** to all choices or an exact top-N. These formats have no correct answer,
confidence or participant points. Participants explicitly submit their selected options or ordered
ranking, then wait for **Saved**. **Reveal and close question** shows anonymous current-question
results: poll percentages count respondents; ranking weights decrease from the number of available
choices and give zero to unranked options. The report offers **Export evidence CSV**. A published
Round's multiple-selection poll or ranking can also be copied into an independent Presentation.
Operators must complete the [migration-091/document-v9 rollout](runbooks/upgrade.md#presentation-opinion-formats-compatibility)
before these writes; older content/default creation versions remain unchanged. See the
[poll/ranking walkthrough](user-guide.md#collect-presentation-polls-and-rankings).

For written feedback, choose **Open text** (1,000 characters) or **Word cloud** (80 characters).
Participants submit once and wait for **Saved**. The host uses **Text response moderation** to
approve or remove each response. **Reveal and close question** displays only approved responses,
with a minimum of five approved respondents. Removing a response erases its body; fewer than
five approvals hide all text results. **Export evidence CSV** includes qualified approved
results. See the [text walkthrough](user-guide.md#collect-moderated-presentation-text) and
[migration-092 rollout](runbooks/upgrade.md#presentation-moderated-text-compatibility).

In an eligible live Presentation, **Open audience stage** creates a separate read-only window for
screen sharing; use its new-tab link when popups are blocked. Keep the presenter workspace for
private notes, next-slide preview and the local **Presentation timer**. The audience stage keeps
the join code/address/QR visible. Right Arrow, Page Down and Space advance when controls/dialogs
are not focused and the previous action is confirmed. Operators must apply migration 090 and
complete the [coordinated stage-reader rollout](runbooks/upgrade.md#presentation-stage-credential-compatibility)
before minting stage passes. See [delivery guidance](user-guide.md#present-with-private-notes-and-an-audience-stage).

In an eligible live Presentation host, select **Launch companion** to open the compact sidecar.
Its dedicated pass expires within one hour; launching a replacement revokes the old companion
pass without rotating host controls. The host can also select **Revoke companion pass**. The
sidecar shows aggregate room health and one phase action, with the same server acknowledgement
and retry fencing as the host. Join details include the canonical join link, QR, and room code;
results show aggregate choice counts only after reveal. **Return to deck** closes the overlay
back to the sidecar; it does not focus a desktop slide application. Existing valid passes continue
working if new issuance is disabled.

For Q&A, select **Activate audience Q&A** on the live host. Participants expand **Questions and
answers** to ask and vote; the host publishes, dismisses, marks answered, removes, or blocks.
Companion shows public Q&A read-only. Education starts premoderated with anonymous public names,
but the facilitator still sees aliases. Replies, Presentation chat/Pulse, and organizer-blind
feedback remain pending. See [Presentation Q&A](user-guide.md#collect-presentation-qna).

For live Packs, enable Pack authoring/live cards before creating the session, then select
**Add Recovery Pack** at a safe boundary. Choose a published text-only Pack and select
**Insert and start Pack**. This starts its frozen diagnostic immediately without changing the
published Presentation or Pack. After revealing responses, choose a card title and explicitly
explain or work an example; **Continue to recheck** opens its linked recheck. The picker is not
available during an open question, an intervention, or anywhere between a source question and its
pending linked recheck, including intervening slides or standalone questions. A lost
acknowledgement must be retried with the displayed retry action; it does not insert another copy.
Published text-only snapshots continue working after source deletion or a rollout pause. Packs
with media on any checkpoint/probe remain unsupported for live insertion until session-owned
media retention is added.

For a spontaneous poll, select **Add Quick Check** at the same safe boundary. Enter a prompt and
2–6 different choices, then select **Insert and start Quick Check**. One Quick Check is allowed
per live session. In timed rooms choose 10–300 seconds; flex rooms have no deadline and you reveal
responses when ready. No correct answer, confidence, points, media, or recovery link is attached.
Quick Checks require the existing Companion configuration/allowlist, not Pack flags. They never
change your draft or published Presentation. Closing the form preserves your draft in this tab;
an accepted poll is fixed for that session. If confirmation is lost, use **Retry Quick Check
acknowledgement** to confirm the original poll rather than submitting another. Reports label it
**Session-only Quick Check · unscored**; opinion responses do not establish learning or recovery.

For an existing standalone checkpoint, select **Add published question**. Search by published
Round title or question prompt, choose the **Published Round** and **Published question**, then
select **Insert and start question**. The picker exposes no answer keys or explanation previews.
Only text-only main questions without Pack provenance or linked recovery flow are offered.
Refine search when more than 100 questions match. Insertion freezes the explicitly selected
published version, not a later update, and leaves the Round and Presentation drafts unchanged.
It uses the same Companion configuration/allowlist, independently of Pack flags. If confirmation
is lost, use **Retry published question acknowledgement**; the exact retry never inserts a second
copy, including after source deletion. Existing scoring/confidence and room timed/flex behavior
are retained. Standalone results are ordinary question evidence, not linked recovery evidence.

In the professional **Library** and **Sessions** screens, workspace owners can also permanently
delete archived content and finished or expired session history. Confirmation is required;
retained sessions or practice assignments prevent source-content deletion. See
[deletion and retention](user-guide.md#delete-archived-content-and-session-history) before trying
this with synthetic data. Existing slide documents are read as the v2 structured model without a
database migration; permanent Library deletion uses migration
`048_library_artifact_deletion.sql`, applied through the normal database migration workflow.

### Save and reuse a private Presentation template

Save a Presentation with a title and at least one slide or activity. In the editor, open
**More options → Save as private template** and review the saved version. Save again and
reopen the review if the Presentation changes. The template keeps editable slides, activities,
branches, the deck’s experience and transition, and the reviewed image placements and alt text.
Images must be available in the same workspace and have passed scanning. If an image fails to
load, retry its preview before saving. If the source image is unavailable, fix or remove the
placement in the source deck, save, and reopen the review.
Speaker notes, source citations, and authoring provenance stay with the source deck.

From **Templates → Presentations → My Presentation templates**, preview a template and
review the images, title, and description for the new deck. Retry any failed preview before
creating the draft. **Create Presentation draft** opens
an independent editable draft in the editor and uses zero AI jobs. The template and each
created draft retain their references to the existing workspace images. Removing a template
leaves its copies in the Library. If a save or creation could not be confirmed, use the retry
in the review. You can reopen it in the same tab after reloading.

Private templates are available to their authors in the workspace where they saved them,
while they have editing access. Removing a workspace member also removes their private
Presentation templates that retain images there. Existing drafts keep their own image
references. The database migration workflow creates private templates in
`151_private_presentation_templates.sql` and adds template image retention in
`155_private_presentation_template_media.sql`.

## Optional: enable visual Presentation import

Use the current server image (Node 26), apply migration 093 and configure the existing private
object storage, malware scanning and media-upload feature. Keep the jobs and retention processes
running. The Builder's **Import visual slides** accepts one PDF or an image set, presents a loss
report and requires author-reviewed reading text. It does not require an AI provider. See the
[user flow](user-guide.md#import-a-pdf-or-a-set-of-slide-images) and
[conversion limits/rollout](runbooks/upgrade.md#presentation-visual-import-compatibility).

## Optional: enable source-grounded authoring

### Configure a cloud provider in AI settings

Open the [admin console](http://localhost:3002), then choose **AI settings**. Select OpenAI,
Claude, or Google Gemini, choose a preset model, and enter the provider's API key. Polling Pops
provides the endpoint and supported model list. Save the configuration, run its synthetic probe,
and have a different authorized operator approve it. Activate the approved revision to use it
for **Create with AI**. A staged change leaves the current approved revision active until you
activate the replacement.

Use **Advanced settings** to assign a model to a specific creation format and set monthly
attempt, token, or estimated USD limits per workspace. Polling Pops reserves against these limits
before sending generation requests. Open the **AI usage** widget for observed tokens, estimated
and reconciled costs, and outstanding reservations. Provider billing can differ from the estimate.
Existing trusted-source, in-deck assistance, and Round summary features use their independently
configured routes.

Local startup creates a private credential wrapping key under the Git common directory so
linked worktrees that share the deployment can read the same saved credential. Back up this key
with the database. Hosted deployments provide `AUTHORING_AI_SETTINGS_CREDENTIAL_KEY` through
deployment secrets to Control, API, and jobs. Use matching versions and apply database migration
152 before using the cloud settings.

### Enable Google Gemini in development through deployment settings

The development stack also supports the environment-configured Google Gemini preset for reviewed **Create with AI** turns.
With the preset enabled, each approved turn sends the reviewed inputs to the
[Google Gemini API](https://ai.google.dev/gemini-api/docs/openai#structured-output) using
[Gemini 3.5 Flash-Lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite).
Use synthetic or public sample data for local development. Google handles prompts and responses
under its [Gemini API terms](https://ai.google.dev/gemini-api/docs/terms), and API calls may incur
charges under the project's billing plan.

1. Store the key in your local secret manager or the checkout's ignored `.env` file. Restrict the
   file to your account with `chmod 600 .env`. For local development with sample data, you can
   supply your existing Gemini API key to both credential maps. A separate scoped probe key for
   the same Google project can be stored in the Control map.

   ```dotenv
   AUTHORING_AI_MODE=local_gemini_default
   LOCAL_GEMINI_ENABLED=true
   AUTHORING_AI_CREDENTIALS='{"gemini-local":{"version":"1","apiKey":"YOUR_GEMINI_API_KEY"}}'
   AUTHORING_AI_PROBE_CREDENTIALS='{"gemini-local":{"version":"1","apiKey":"YOUR_GEMINI_API_KEY"}}'
   ```

2. Run `pnpm service development start --profile core` with your existing Docker context. For
   direct host processes, set
   `OPENROUND_DEPLOYMENT_ENVIRONMENT=development` and use the same preset in API, jobs, and Control.
   Leave custom creator endpoint, model, and profile settings unset when using the preset.
3. In Control, open **AI settings** and register `google-gemini-local` revision 1. Run the
   synthetic probe and have a different authorized operator approve the revision. Use the
   [local operator setup](#local-admin-access) to provision accounts if needed.
4. Open **Create → Create with AI** in a workspace with the beta builder enabled. Check the
   Google Gemini disclosure and review the inputs before sending a turn.

To rotate credentials, update both credential maps and set `LOCAL_GEMINI_PROFILE_REVISION` to the
next number. Use the same number as a string for both credential versions. Register, test, and
approve that revision. The preset uses a single approved provider. Set `AUTHORING_AI_MODE=disabled`
and reapply the development profile to turn off generation.

### Use Ollama in development

Set `AUTHORING_AI_MODE=local_ollama_default` in the development stack to use
[Qwen3 8B](https://ollama.com/library/qwen3%3A8b) on [local Ollama](https://ollama.com/download)
for source-grounded authoring and Presentation assistance. Start Ollama on the host and make the
model available before using the assistant.

```bash
ollama pull qwen3:8b
ollama list
```

Keep Ollama listening on loopback. The API and jobs containers both use
`http://host.docker.internal:11434/v1/chat/completions` on Docker Desktop and the default Colima
networking setup. The local endpoint requires no API key. Polling Pops requests structured JSON
with reasoning disabled for this preset to stay within its job deadlines. For a server and worker
running directly on the host, set `AUTHORING_AI_MODE=openai_compatible`,
`AUTHORING_AI_ENDPOINT=http://127.0.0.1:11434/v1/chat/completions`, `AUTHORING_AI_MODEL=qwen3:8b`
and `AUTHORING_AI_PROVIDER_NAME=ollama` in both processes' environments.

### Try local Round brief generation

Run the API directly on the same development machine as Ollama. Use the host Ollama settings
above with `NODE_ENV=development`, `OPENROUND_DEPLOYMENT_ENVIRONMENT=development`, and
`ROUND_BRIEF_LOCAL_GENERATION=true` on the API.
For a separate jobs process, use the same configuration on both processes with one PostgreSQL
database. Apply migrations through 138 and use matching web, API, and worker versions.
In-memory development uses the in-process worker.
The beta Round builder must be available for your workspace. Sign in as a workspace owner or
editor and open **Create → Create with AI**. Describe a Round and optionally select one active
Library Round from My workspace, one built-in starter, and up to six pasted or scanned document
excerpts. Check the displayed inputs and choose **Approve and generate**. Ollama receives the
reviewed catalog metadata as planning context. Summary citations come from the selected
excerpts. You can cancel queued or running work and edit the brief when it is ready.
If a selected Round or starter changes before dispatch, review the current inputs or remove the
unavailable source before trying again.
If the submission response is lost, use **Check generation status** or **Cancel generation**
to act on that same request. If the operator pauses access to a ready result, use
**Check generation status** after the pause ends.
If generation fails, retry the reviewed turn or choose **Preview in this browser**.

Choose **Revise brief**, enter a follow-up instruction, and review the current catalog selections
and excerpts. You can select **Include previous turn** to review the previous prompt and generated
brief when the source selections and revisions still match. If you change the sources or omit the
previous turn, write a self-contained instruction for the new turn. **Approve and generate
revision** replaces the current brief when generation succeeds. Manual edits and previous source
summaries stay in the browser. The previous turn's receipt expires after 30 minutes or when the
API restarts. If the receipt expires, you can explicitly approve the turn without that context.

Round briefs request a 16,384-token context from local Ollama. Polling Pops checks a conservative
bound for the reviewed text and reserves space for the reply before admitting the job.
If the previous turn pushes the request over this limit, review and approve again without it.
If the current inputs also exceed the limit, shorten the instruction or select fewer sources,
then review the inputs again.

The pilot uses direct loopback on port 11434 and the credential-free `qwen3:8b` model. Run it with
Node's environment proxy mode, provider routing profiles, registry enforcement, and USD budgets
disabled. Use synthetic material for testing. The workspace's **Generate Round briefs and
questions** and Round source AI settings and the operator outbound pause control availability.

Round briefs use the plan's shared monthly authoring job allowance and the server's shared
execution-attempt budget. The worker permits one Round brief attempt per workspace at a time.
Local Ollama token counts appear in the operator's **Round briefs and question proposals** usage
row. To set `AUTHORING_AI_MONTHLY_TOKEN_LIMIT`, configure a matching
`AUTHORING_AI_PRIMARY_USAGE_PROFILE`.
Canceling a job clears its private input and result. Usage remains counted for requests that
reached Ollama. The job expires ten minutes after admission. When Ollama access is unavailable,
you can still review a Library Round or starter for a browser preview.

### Review proposed Round questions

With local generation enabled, open a ready Round brief and choose **Review question inputs**.
Check the displayed brief and any selected source metadata or excerpts, then choose
**Generate question proposals**. The default has two practice questions and a Recovery Loop
sequence with its diagnostic, facilitator intervention, and linked recheck.

Before generating, choose **Add a saved Round template** to review how a private template
will shape this proposal:

- **Structure** takes the checkpoint order, question purposes, answer-choice counts,
  time limits, points, and confidence settings from an eligible template. Use one to four
  standalone assessed single-choice questions, or up to two practice questions followed by
  a diagnostic and its linked recheck. Each question can have two to four choices.
- **Visual style** carries over the template’s native Round experience preset. It works with
  any private Round template while Round Experiences are available in the workspace.
- **Structure and visual style** applies both selections.

Check the displayed settings before choosing **Generate question proposals**. AI writes
new questions, answers, and explanations from the approved brief and sources. The template’s
authored wording, answer keys, and identity stay outside the model request. Review the new
questions and preset before rehearsal and Apply. If the template becomes unavailable, choose
another one or clear the selection and generate again from the same brief.

Check each answer key and rationale, and confirm that the recheck tests the same concept in a
different scenario. When excerpts were approved, compare the questions with the quoted source.
You can edit a question's wording, answer choices, correct answer, explanation, and feedback
in review. Undo restores the previous version of that question in this tab. For edited
questions, check the original excerpts again and make sure linked questions still assess the
same concept. Editing and undo use no AI allowance.

To ask Ollama for a revision, choose **Rewrite with AI** on a question and enter a direction.
Review the current question and answer key, the output language, and the original excerpts
and catalog details before approving. Each approved rewrite uses one authoring job. Check
the suggested wording, key, explanation, and feedback before choosing **Use rewrite**. The
previous version is available through Undo. A rewrite uses the original proposal's sources
and keeps the question's role and any diagnostic–recheck link. Original excerpts can help you
check the suggestion. If the proposal expires or a catalog source changes, generate a proposal
with current inputs before requesting another rewrite.

Use **Back to brief** to check the full inputs and **View question proposals** to reopen the
same result in the current tab without using another AI job. Editing the brief or choosing
**Discard question proposals** clears that result.
Select the questions you want. Keep a linked diagnostic and recheck together. Choose
an **Experience preset** when Round Experiences are available in your workspace, then choose
**Rehearse Round** to try the questions with that preset. Use **Presenter view** to see the
facilitator intervention between the diagnostic and linked recheck, and **Participant view** to
try the question flow with the workspace’s branding. Test answers stay in this browser and are
cleared when you choose **Back to question proposals**. Rehearsal uses no additional AI job.
If a catalog source has changed, revise or rebuild the brief with current inputs before reviewing
another proposal.

To add an instructional image, open **Add image** on a selected question, enter alternative
text, and choose a JPEG, PNG, or WebP up to 10 MB. Polling Pops scans the upload in workspace
media storage before it can appear in rehearsal. If the scan is interrupted, choose **Retry
image scan** to check the same upload. You can edit the alternative text after scanning or
remove the image before Apply. Question images and their alt text stay outside AI generation.

Choose **Apply to new Round draft** to save the selected questions, their scanned images and
alt text, and the preset. The normal editor opens for further editing. The
draft is unpublished and appears in **Library → My workspace → Rounds**. The intervention
and citations stay in private review. Apply uses no additional AI job. If the save response
is lost, choose **Retry applying questions** in the same tab to recover the original draft.
If access is temporarily denied during that retry, keep the proposal open and retry again once
access returns. If the server confirms the selected preset became unavailable and the original
attempt ended without saving, choose **Apply to new Round draft** again to save the questions
with the proposal’s original preset. If that preset came from a template and Round Experiences
are unavailable, return to the brief and choose **Structure** or clear the template selection.
An operator pause or disabled workspace AI setting holds
new saves until access returns or the proposal expires.
If a selected image is no longer available, replace or remove it and Apply again.

Apply the [reviewed Round proposal migrations](runbooks/upgrade.md#reviewed-round-question-proposals) before
deploying the updated API and jobs. Generate a new proposal after upgrading if yours lacks
the Apply or Rewrite action.

### Create a Library draft from a Round brief

Review and edit the title and learning objective in either the browser preview or a generated
brief. Choose **Create Round draft** to save them as the Round title and description and open
the editor. Find the draft later in **Library → My workspace → Rounds**. Add questions and
publish it through the normal Round editor. Creating the draft uses no AI allowance.
If the save response is lost, choose **Retry draft creation** in the same tab to recover the
original draft.

### Generate editable drafts from a short prompt

In **Create → Create with AI**, describe the outcome you want, who it is for, and any content or
follow-up to include. Review the editable brief and the recommended format. You can still choose
another available format. In a workspace with an approved provider, review the inputs for that
format and choose **Generate** to request editable content. Each generation uses one shared
authoring job. Saving an approved selection uses no additional job.

When you approve a brief without sources, the model receives only the brief shown in input
review and the proposal has no source citations. Check the suggested wording, factual claims,
and choices before saving. Use the source-backed workflows below when the draft needs citations
to a specific document, Library Round, or starter.

**Preview in this browser** gives you editable starter content without sending a generation
request. The preview identifies itself as browser-generated. You can use it for a Presentation,
Survey, or Idea Board when your workspace can create that format. A brief-only Round draft has
no generated questions. For an AI-generated Round, review and approve the question proposals.

### Create a Presentation from a reviewed brief

With the beta builder and Presentations enabled, prepare a brief and choose **Review
Presentation inputs**. Choose Standard for up to three editable slides, or Extended for four
to six. Prompt-only generation can use native layouts for the opening, short parallel points,
or a closing activity. Review the slides, visual design, private facilitator cues, and any
proposed live polls. Choose which items to keep before saving a private draft. You can edit the
saved content in **Library → My workspace → Presentations**.

If the request includes a separate feedback Survey, save the Presentation and choose **Review
follow-up Survey**. Check the feedback objective and approve its own generation request before
reviewing the proposed Survey questions. The Presentation and Survey are separate private
drafts. Publish and share the Survey separately when ready.

If the save response is interrupted, use **Retry draft creation** in the same tab to recover the
original draft. Recovery remains available if the beta builder turns off and you still have
Presentation editing access. The saved slide titles and body text carry the brief's reviewed
language into the editor and audience views.

### Generate cited Presentation slides from reviewed sources

With an approved Create with AI provider, prepare a brief with a Library Round from **My workspace**, a built-in
starter, or selected pasted or scanned excerpts. You can combine sources in one turn. Choose
**Review Presentation inputs** to check the edited brief, selected excerpts, and each selected
item's title and description. A starter can also show its audience and estimated minutes.
If a selected item changes or becomes unavailable, review the current inputs before generating
again. If the inputs exceed the model limit, Polling Pops returns you to the edited brief. Remove
a catalog item or deselect excerpts, then review and approve the smaller selection.
Choose **Presentation length** before generation. **Standard** proposes up to three slides.
**Extended** proposes four to six concise slides from the same approved inputs. The option also
applies when generating from an approved brief without sources. Review and choose each slide and
poll before saving or inserting. **Generate Presentation slides** uses one job from the shared
authoring allowance in either mode.
For PostgreSQL, [apply migration 139](runbooks/upgrade.md#source-backed-presentation-briefs)
and use matching web, API, and worker versions.

Review the exact quote and source locator on each slide. Check whether every claim follows from
the quoted text, then select the slides you want in the draft. A slide may also suggest an
unscored opinion poll. Review the question and answer choices, then approve the poll separately
to place it directly after its slide. **Create Presentation
draft** saves your selections as editable content and keeps citations and facilitator cues in
staff-only draft fields. If the save response is lost, **Retry draft creation** checks for the
original draft before attempting to save again. If the proposal expired or was canceled before
the draft was saved, choose **Back to brief** to keep your edits and generate another proposal.

To offer an editable bar chart, select a complete excerpt of up to 240 characters that contains
two columns separated by a vertical bar, a header naming the measure, and two to four rows with
distinct labels and numbers. For decimal values, use a point. For example, paste these lines
together as one excerpt.

```text
Task | Time (minutes)
Matching | 3.5
Explaining | 6
```

Polling Pops can propose one chart using the exact labels and values from an eligible excerpt.
Check the source and the chart data table, then select **Include chart for slide** to add it to
an approved slide. The chart opens in the regular Presentation editor and can be edited there.

For a sequence diagram, select one complete excerpt of up to 240 characters with two to four
numbered lines. Start at `1.` and number the lines consecutively. Follow each number and period
with a space and up to 40 characters of step text. For example, paste these lines together as
one excerpt.

```text
1. Review the request
2. Confirm the evidence
3. Record the decision
```

When a slide cites an eligible excerpt, Polling Pops can offer its exact steps as a sequence
diagram. Check the source and the step order, then select **Include diagram for slide** to
approve it separately. The saved steps and connections are editable in the Presentation editor.

To reuse a Presentation, choose to insert the selected slides and any approved polls, chart, or
diagram into an existing draft. Select a Presentation in **My workspace** and choose the
beginning of the deck or the block the new slides should follow. Confirm the insertion to open
the saved draft in the editor. If the draft changed during review, check the refreshed order and choose the position
again. If you lose the save response, retry the same insertion from the review. Saving the
selections uses zero additional AI jobs. Any published version stays available until you publish
the edited draft.
If an older draft can’t accept cited slides, choose another Presentation or create a new draft.

### Reuse a private Presentation template style

In **Review Presentation slides**, choose **Private template style** for an AI-generated proposal
from a prompt or approved sources. Select one of your saved templates and review the updated
previews before creating a new draft. The style uses the first visible slide with a native
design for its theme, palette, font, and spacing. It also carries the deck’s experience preset
and saved transition. The proposed content, source citations, and reviewed visual selections
come from the current proposal. The template retains its slide wording, media, notes, and motion
backgrounds. Style selection uses zero additional AI jobs.

If the template becomes unavailable before creation, choose another template or **Default
style**. Your slide and activity selections stay available. If creation committed and the
response was lost, **Retry draft creation** recovers the original draft. When you insert slides
into an existing Presentation, they use the standard insertion workflow.

### Reuse a private Presentation template layout

After choosing a **Private template style**, use **Reuse from template** to choose
**Layout only** or **Layout and style** when the template offers eligible layouts. Review the
slide previews and fit checks before saving. Layout reuse takes the title and body positions
from eligible text slides among the template's first three visible content slides.
An eligible bar-chart slide can also supply three nonoverlapping frames for the title, body,
and chart. Approve a proposed bar chart at the matching position to use those frames. Its
labels and values come from the current approved source.

Each generated slide keeps its original proposal position when you uncheck an earlier
slide. A template with a simple two- to four-step sequence diagram can also supply the
title, body, step frames, and arrow attachment points. Approve a diagram with the same
number of steps at the matching position. The step labels, order, and citations come
from the approved source. Slides without a matching template layout use their
standard layouts.
Select at least one slide marked **Template layout** to save with layout reuse. An extended
proposal can use the template's overall style across the deck. Layout, section grouping,
poll timing, and image reuse cover the first three visible template slide positions.

The new draft keeps the wording, citations, notes, and interactions from your reviewed
proposal. Layout reuse uses zero additional AI jobs. If the template layout changes or
becomes unavailable, choose an available reuse option and review the updated previews.

### Fill a Presentation template text placeholder

On a native Presentation slide with a title and body, select **Text** in the canvas toolbar
to add one extra box. Use a short label in double braces as the entire text, such as
`{{Facilitator reminder}}`. Use **Arrange** to keep all three frames separate and unrotated.
Use a slide without charts, shapes, or images. Save the deck and then save it as a private
template. A direct copy from My Presentation templates keeps the text you authored.

In **Create with AI**, generate a Presentation proposal and select the private template's
layout. Include the matching text slide and enter your text in the labeled field. Check the
updated slide preview and fit check before selecting **Create Presentation draft**. Leave
the field blank to omit the extra box. The saved presentation has an editable native text
box and preserves the reviewed slide title, body, and citations. Polling Pops fills the box
locally, using zero additional AI jobs. Clear a slide’s template text before selecting a
source chart or diagram for that slide. You can approve template images on other slides
in the same draft.

### Reuse private Presentation template sections

In the review for a generated Presentation, choose a private template with sections. Select
**Sections only** under **Reuse from template**, or choose **Include sections** alongside
style or layout. The section preview shows the grouping for the slides and polls you selected.
Grouping follows the first three visible content slides of the template. Unchecking a slide
keeps the original proposal positions, and groups without selected slides are omitted.

Each new section takes its title from its first selected slide, and an approved poll stays
with its slide. You can rename sections or move slides in the Presentation editor. The
template's section names and wording stay in the original. The preview and save use zero
additional AI jobs. If the template becomes unavailable, select another template or remove
section grouping and keep your slide and poll selections.

### Reuse private Presentation template poll timing

In the review for a generated Presentation, choose a private template with eligible polls.
Select **Poll timing only** under **Reuse from template** or choose **Include template poll
timing** with another template option.

The timer applies when an unscored single-choice poll is the only activity directly after a
visible template slide, and the suggested poll matches that slide's original position and
number of choices. Reuse covers the first three visible content positions. Check the timer in
the poll preview, then approve the slide and poll. Other approved polls keep the standard
20-second timer. The new draft uses the wording and choices you reviewed in the proposal.

You can change the timers in the Presentation editor after saving. Review another template
or remove template poll timing if the matched settings become unavailable. The preview and
save use zero additional AI jobs.

### Reuse private Presentation template images

After generating slides in **Create with AI**, choose a private Presentation template. Use
**Images only** under **Reuse from template** to keep the proposal's styling, or approve
images alongside the template's style and other available settings.

Select a slide and review its template image. To approve the image for slide 2, for example,
select **Include the template image on slide 2**. The combined preview uses the proposal's
wording and the template's image, alt text, crop, and frame positions. Use one visual per
slide. Choose the template image, an offered chart, or an offered sequence diagram. In
**Images only**, approve at least one image or remove image reuse before saving.

Image reuse covers the first three visible template slide positions. An eligible template
slide has separate title, body, and single-image frames, and the image has alt text. The
new draft keeps the chosen image editable. Previews and approved image placement use zero
additional AI jobs. The provider receives the approved brief and sources during generation.

If an approved image becomes unavailable, review the template images again or remove the
approvals to continue with your selected slides and polls.

### Create a Survey from a reviewed brief

With the beta builder and Surveys enabled, open **Create → Create with AI** and prepare a
prompt-only brief. Review the title, objective, and output language, then select
**Review Survey questions**, or use **Preview in this browser** during input review. The preview
offers a single-choice opinion poll and a labelled
1–5 rating. Choose the questions to include and set each response to **Required** or **Optional**.
Use the estimated response time as a guide.

If Survey pages are enabled for your workspace, select **Start a new page before this question**
on any included question after the first. The review shows which page each question will
appear on. This works for both prompt-only and cited questions. You can rename, reorder, or
edit the pages in the Survey editor.

Choose **Preview Survey** to check the title, question order, response choices, and required
settings as a respondent would see them. Use **Next** and **Back** to check any page breaks.
Choose **Back to question review** to make changes. The preview is read-only and keeps your
review selections.

Select **Create Survey draft** to open an unpublished Survey in the normal editor. You can
edit its questions, options, order, and descriptions before publishing. The draft appears in
**Library → My workspace → Surveys**. If the save confirmation is interrupted, use
**Retry draft creation** in the same tab to recover the saved Survey. Previewing and saving
the questions uses zero additional AI jobs.

### Save and reuse a private Survey template

Save a titled Survey with at least one question, then choose **Save as private template** in the
editor. Review the saved questions, required responses, and page order before confirming. An
unpublished or published Survey can be the source. If it changes while the review is open, open
the latest saved version and review it again.

Go to **Templates → Surveys → My Survey templates** to preview, reuse, or remove the template.
Review the title and description before creating a new Survey draft. The new draft keeps the
questions, options, required settings, and page layout. The source keeps its runs, responses,
publication, and AI provenance. Preview and reuse use zero AI jobs.

Only the template author can see it in the workspace where it was saved, while they have editing
access. Reusing a paged template requires Survey page authoring. Conditional Surveys are outside
this workflow. Removing a template leaves any drafts already created from it in the Library.
Use the retry in the same tab to recover an unconfirmed save or draft creation.

Apply migration `153_private_survey_templates.sql` through the normal database migration workflow.

### Generate cited Survey questions

With an approved Create with AI provider, prepare a brief with approved sources. Use selected excerpts from
pasted text or a scanned document, a Library Round in **My workspace**, or a built-in starter.
Choose **Review Survey inputs** to check the edited brief and the exact source text for this
turn. **Generate Survey questions** spends one shared authoring job.

Review the quoted passage and source locator for each suggested poll or rating. Check whether
the question fits the passage and whether the choices or scale are balanced. Choose each
question to include and set its response to **Required** or **Optional**. **Create Survey draft**
saves those editable questions in the usual Survey editor. Exact quotes remain in the private
review. Saving uses zero additional AI jobs.

If generation needs a smaller or refreshed source selection, return to the brief and review the
updated inputs before generating again. If a save confirmation is interrupted, use
**Retry draft creation** to recover the saved Survey. With PostgreSQL, use matching web, API,
and worker versions after [applying migration 140](runbooks/upgrade.md#source-backed-survey-briefs).

### Reuse private Survey template settings in Create with AI

After generating Survey questions from a prompt or approved sources, choose a
**Private Survey template** in **Review Survey questions**. The template supplies page grouping
and required-response settings for the first three question positions. Your generated proposal
supplies the questions and choices. If you leave out a question, later questions keep their
template positions and pages with no approved questions drop out. Questions beyond the template
keep their reviewed response setting and follow the last included page.

Choose **Preview Survey** to check what respondents will see before saving. A draft with
multiple pages requires Survey page authoring. Choose **No template** to return to your own
settings or pick another template if the reviewed one becomes unavailable. Template reuse uses
zero additional AI jobs. The new Survey remains editable, and **Retry draft creation** can
recover a committed draft after a lost response.

### Create an Idea Board from a reviewed brief

With the beta builder and Idea Boards enabled, open **Create → Create with AI** and preview
a prompt-only brief. Review its title, objective, and language, then choose
**Review Idea Board setup**, or use **Preview in this browser** during input review. Select the
contribution prompt, agenda, group suggestions, and
starter ideas you want to keep. The contribution prompt is participant-facing. The remaining
suggestions are private facilitator notes.

Use **Workshop preview** to see the selected contribution prompt in the participant starting
view and the selected agenda, suggested groups, and starter ideas in the private facilitator
view. The preview updates as you change your selections.

Select **Create Idea Board draft**. Before you open collection, you can edit the title,
contribution prompt, and notes in the Board setup. Save or discard any pending setup edits
before opening collection. If confirmation is interrupted, select **Retry saving setup** to retry
the original save. By default, the draft starts with anonymous participation and moderation
enabled. When you are ready, use **Open collection** and the usual moderation and voting
controls. Starter ideas stay in facilitator notes and do not enter the ballot.

If confirmation is interrupted, use **Retry draft creation** in the same tab to recover
the saved Board. Recovery stays available for that account and workspace if new Board
creation is paused. Previewing and saving the setup uses zero additional AI jobs.

With Canvas Boards enabled, open the saved Idea Board and choose **Explore templates**.
Preview a layout in the template library, then choose **Use template** to open its editable
canvas. The canvas attaches to the same Idea Board, and private facilitator notes stay in the
Board setup. The new template sits beside the default area for approved ideas. If the canvas
confirmation is interrupted, use **Retry** on the Board to recover that attachment. If another
tab attaches a canvas first, choose **Open workshop canvas** in the message on the Board.
For a blank layout, choose **Add canvas view**.

### Reuse a workshop canvas layout

On a draft or collecting Idea Board without an attached canvas, choose **Reuse a workshop
layout**. Select a retained workshop canvas you own in the current workspace. Preview its
eligible frames, blank stickies and shapes, and connectors. Choose **Use workshop layout** to
attach a new editable canvas. The copy preserves positions, sizes, colors, and frame nesting
for up to 24 eligible objects. Connectors between two copied objects keep their anchors and
line styles. Source wording, connector labels, media, participant ideas, and votes stay with
the original workshop. Groups, rotated objects, and connectors with loose ends are skipped.
If the nested layout exceeds the size limit, the preview can offer a copy of the eligible
top-level shapes. Review the displayed layout before attaching it.

Copied objects start visible to the team. Publish the objects you want participants to see
after filling in the new workshop content. If the source canvas changes during review,
refresh the preview before using it. If the confirmation is interrupted, use **Retry** on the
Idea Board. If another action attaches a canvas first, choose **Open workshop canvas**.

### Save and reuse a private Idea Board template

Open a saved Idea Board and choose **Save as private template**. Review its contribution
prompt, identity mode, moderation setting, vote budget, and any private facilitator notes.
You can use a closed workshop while its Board is still retained. If the Board changes
during review, check the latest saved setup before confirming.

Open **My Idea Board templates** from **Boards** or **Templates**. Preview a template and
review the new title and contribution prompt. **Create Idea Board draft** opens an
independent workshop with editable setup and its own collection window. Participant ideas,
groups, votes, media, and canvases stay on the original Board. Use **Explore templates** on
the new Board to add a built-in canvas layout when Canvas Boards are enabled.

The template is private to its author in that workspace and can be removed without
affecting existing copies. Preview and reuse use zero AI jobs. If confirmation is lost,
use the exact retry in the same tab. Apply migration `154_private_idea_board_templates.sql`
for PostgreSQL deployments.

### Generate Idea Board setup with citations

In the local AI pilot, select pasted or scanned excerpts, a Library Round, or a built-in
starter in **Create with AI**. Review the exact text included for the next turn. After
reviewing and editing the brief, choose **Generate Idea Board setup** and approve the
source selection. Generation uses one shared authoring job.

Read the exact excerpts under each suggested prompt, agenda, group, and starter idea.
Check whether the excerpt supports the suggestion and whether the proposed contribution
prompt is suitable for participants. Select each suggestion you want to use, then choose
**Create Idea Board draft**. Saving uses zero additional AI jobs. Citation excerpts and
source locators stay in the private review. Approved agenda, groups, and starter ideas
are facilitator notes and stay outside participant contributions and voting.

The saved draft can also use an editable canvas layout from **Explore templates**.

If a source changes or the proposal expires, return to the brief and review the inputs
again. **Retry draft creation** recovers an interrupted confirmation for the same account
and workspace. With PostgreSQL, use matching web, API, and worker versions after
[applying migration 141](runbooks/upgrade.md#source-backed-idea-board-briefs).

### Reuse private Idea Board template settings in Create with AI

After generating setup from a brief or approved sources, choose a **Private Idea Board
template** in **Review Idea Board setup**. Check the participant identity mode, moderation,
and votes per participant before creating the draft. The Board uses the current brief title
and the prompt and facilitator notes you approve in this review. Template text, activity,
deadlines, media, and canvas stay with the original workshop.

Choose **No template** to use the default settings, or pick another template if the selected
one becomes unavailable. Reuse uses zero additional AI jobs. **Retry draft creation** can
recover a committed draft even if its template was removed.

### Configure other source-grounded authoring

When upgrading a development checkout, remove old authoring example values from `.env` to use
the Gemini preset. Custom provider settings require explicit activation with
`AUTHORING_AI_MODE=openai_compatible`. Rebuild the shared API and jobs image with
`pnpm service development start --profile core --component server`. Append
`--docker-context colima` if you use that context. To opt out, use `AUTHORING_AI_MODE=disabled`
in `.env` and reapply the development service profile.

Standard deployments leave authoring disabled by default. A community operator can use another
approved OpenAI-compatible provider. Review its privacy, retention, residency, security, cost,
and model terms before using private documents. Set these values in the server and worker
environments and keep the API key in a secret:

```dotenv
AUTHORING_AI_MODE=openai_compatible
AUTHORING_AI_ENDPOINT=https://provider.example/v1/chat/completions
AUTHORING_AI_API_KEY=replace-with-a-provider-secret
AUTHORING_AI_MODEL=approved-model-name
AUTHORING_AI_PROVIDER_NAME=approved-provider
```

### Manage workspace AI availability

Workspace owners can open **Settings → Overview → AI assistance** to control shared source
drafting for Rounds, Presentations, Surveys, and Recovery Packs, plus Presentation outlines,
text edits, and question suggestions. The settings show whether each operation is currently
available.
Provider configuration and credentials stay with the deployment operator. Editors can still
open existing proposals through their normal access. The worker checks current policy before
contacting a provider for queued generation. An operator pause holds accepted jobs for retry
within their existing retention period and preserves their remaining attempts.

Apply database migrations 124 and 125 and deploy matching API and jobs versions before relying
on the switches. Existing workspaces start with all four preferences enabled. A configured provider,
the applicable product feature, and the operator's authoring control still govern availability.

For an operator-managed deployment, optionally set `AUTHORING_AI_PROVIDER_PROFILE` to a JSON
object in both processes. It describes the selected route. The endpoint, provider label and
model must match the environment values above. For an authenticated route, use a versioned
credential slot as described below. Existing profiles can continue to reference
`"AUTHORING_AI_API_KEY"` and load their credential from the existing environment secret. Fill in the actual model revision and processing and storage regions.

```json
{
  "schemaVersion": 1,
  "id": "approved-authoring",
  "revision": 1,
  "adapter": "openai_compatible",
  "endpoint": "https://provider.example/v1/chat/completions",
  "provider": "approved-provider",
  "model": "approved-model-name",
  "modelVersion": "approved-model-release",
  "processingRegion": "approved-processing-region",
  "storageRegion": "approved-storage-region",
  "credentialRef": "AUTHORING_AI_API_KEY",
  "dataClass": "creator_source",
  "structuredOutput": true,
  "operations": ["round_source", "presentation_outline"],
  "status": "paused"
}
```

A missing required key, changed endpoint or model, excluded operation, or unavailable structured
output prevents generation. Keep the profile revision synchronized when deploying updates. The
development Ollama preset and existing Community deployments can continue to use an
environment-only route with the registry requirement disabled.

On the dashboard, expand **Draft checkpoints from a trusted source**. Use pasted text or a PDF,
DOCX, or PPTX file no larger than 6 MB in a profile with file scanning. The result is a cited
proposal. Select **Create unpublished review draft**, verify it in the editor, and publish
manually. The worker only uses source content provided for the draft.

### Choose a language for generated checkpoints

In the trusted-source authoring form, use **AI output language** to choose the language for generated
checkpoint wording. The same choice applies when you create a Round, Presentation, or Recovery Pack from
that proposal, or insert its questions into an existing Presentation. Exact source excerpts,
extracted slides, and source-derived Pack interventions keep their original wording. Review the
generated text and evidence before applying it. Leave the default selected to use the existing
generation behavior.

Apply migration 134 before updating the API and workers. Upgrade the workers with the API so
they can process jobs with a selected output language. Older workers continue processing default
jobs while localized jobs wait for an updated worker.

### Cancel an AI authoring job

Use **Cancel proposal** while a trusted-source or in-deck Presentation job is queued, running,
or ready for review. This clears the job's retained source content and proposal and prevents new
applications of that proposal. Draft changes already accepted stay in place. Closing a review
leaves the job available until its normal expiry.

If the provider already received the request, Polling Pops discards any late result. The original
admission still counts toward the monthly allowance, and a sent provider attempt can still incur
usage. Apply migration 133 before updating the API and jobs processes.

### Qualify an AI provider revision

1. Apply migrations 126 and 127. For hosted single-VM deployments, use the business overlay
   with Control enabled. Configure the same `AUTHORING_AI_PROVIDER_PROFILE` with
   `status: "paused"` in API, jobs, and Control.
   If the primary profile uses a versioned credential or you configure a standby profile, set
   `AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL=true` in API, jobs, and Control before the initial
   deployment for qualification.
2. For an existing authenticated profile with the legacy credential reference, supply
   `AUTHORING_AI_PROBE_API_KEY` to Control as a separate, scoped credential for the same provider
   deployment. Keep `AUTHORING_AI_API_KEY` in API and jobs. For new credentials, use the versioned
   slots below. Control requires HTTPS for authenticated probes. Credential-free local Ollama
   probes are available through an explicitly enabled development Control instance. Deploy
   matching API, jobs, and Control versions with these settings.
3. In Control, open **AI settings** and register the configured revision. A founder or operations
   operator can run the synthetic probe. It sends a fixed structured-output request and records
   only a result category, timestamp, and operator. The audit view records each state change.
4. A different operator with approval permission reviews the result and the profile and
   approves the revision. Use the [privacy and legal approval record](evidence/privacy-legal-approval.md)
   before sending creator sources. The synthetic probe checks connectivity and JSON output.
   Model quality, data residency, retention, and provider terms require their own evidence.
5. If you qualified the profile with registry enforcement disabled, set
   `AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL=true` in API, jobs, and Control before activating it.
   When the release review allows generation, set the profile to `status: "active"` and use
   `AUTHORING_AI_MODE=openai_compatible` in API and jobs. Reapply the component configuration.
   The API and workers require approval of the exact configured revision.

An endpoint, model version, region, authentication requirement, or operation change needs a
new revision and a fresh probe and approval. Revoke an old revision in Control to prevent workers
from sending new generation to that revision. If no approved revision is eligible, queued jobs
deferred by the approval check wait within their existing retention period. Changing the
deployment pause preserves the approval, and an operator can revoke it without redeploying.
A revoked revision requires a new probe and separate approval before reuse.
[Production approval](runbooks/production-readiness.md)

### Rotate credentials and qualify a standby

Use `AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL=true` for versioned credentials and standby routing.
A versioned profile uses a lowercase slot name in `credentialRef` and a nonsecret label in
`credentialVersion`, for example `"authoring-v2"` and `"2026-12-rotation-02"`. Each slot maps to
one object with `version` and `apiKey` fields. Set the JSON map `AUTHORING_AI_CREDENTIALS` in
API and jobs and set `AUTHORING_AI_PROBE_CREDENTIALS` in Control. Use separate secret values for
generation and synthetic qualification and the same slot and version labels in both maps.
Load keys through deployment secret configuration. Keep the label paired with its key and
give each replacement a fresh version. The registry records the labels and qualifies the
deployment revision. It never stores the keys.

1. Allocate a new slot so the current and replacement credentials can coexist. Create a new
   profile revision using the replacement slot and version. Set
   `AUTHORING_AI_FALLBACK_PROVIDER_PROFILE` to that revision in all three processes.
2. Register, test, and approve the standby in Control using the same two-operator workflow.
   Qualify its provider terms and the intended creator-source use before activating it.
3. Make the qualified revision the primary by updating `AUTHORING_AI_PROVIDER_PROFILE`. Keep
   the API and jobs endpoint, provider label, and model variables aligned. Set the standby to
   another eligible revision or clear it. Roll out matching configuration to API, jobs, and Control.
4. After verifying the new route, revoke the old revision in Control. Retire the old generation
   and probe credentials at the provider and remove their slots from the deployment maps.

A standby requires HTTPS and the same processing and storage regions as the primary. It can
receive only operations allowed by both profiles. The API and workers prefer the primary when
eligible. If its credential is missing or its revision lacks approval, they may select the
configured standby when it is active, approved, and eligible. In those cases, if the standby is
paused and otherwise eligible, workers defer queued jobs for retry within their existing
retention period. The workspace controls and the primary deployment or authoring worker pause
apply to both paths. Each worker attempt checks the selected revision before its single provider
call. A provider error follows the existing job retry policy. It does not trigger an immediate
second send to the standby.

### Manage AI execution budgets and pause provider calls

Apply migrations 128 and 129 and deploy matching API, jobs, and Control versions. Set the same limits in
API and jobs. `AUTHORING_AI_MONTHLY_ATTEMPT_LIMIT` defaults to 300 provider attempts across all AI
authoring operations in each workspace per UTC month. `AUTHORING_AI_CONCURRENT_ATTEMPT_LIMIT`
defaults to two simultaneous attempts per workspace and operation. The existing customer request
allowance still records an accepted job once. Each attempted provider send, including a retry,
uses a separate execution unit.

Workers reserve an execution unit before the final authorization and provider approval checks.
A pause or policy block before sending refunds the unit. An expired reservation with an unknown
outcome still counts for its original month, and its concurrency slot becomes available.
Workers defer on a full budget or active concurrency limit without using up the queued job's
retry allowance. A held job can resume if capacity becomes available before the source expires.
Creators can continue editing or drafting manually while jobs wait.

In Control, open **Operations → Service controls → Authoring AI provider calls** to pause or resume new
outbound generation. The pause covers source drafting for Rounds, Recovery Packs, and Surveys,
as well as Presentation outlines, text, and question suggestions. Visual import conversions
continue. Calls that already started remain subject to their operation deadline. **Authoring AI
activity** shows queue age, reserved attempts, uncertain outcomes, and counts by route and
failure category.

The compatible adapters bound serialized request bytes and response bytes, and request a
completion token limit. Request deadlines are 60 seconds for Round drafts and 45 seconds for
Presentation requests.

#### Configure provider usage budgets

An optional usage profile records reported input and output tokens for a route, including calls
whose generated content fails validation. `AUTHORING_AI_MONTHLY_TOKEN_LIMIT` and
`AUTHORING_AI_MONTHLY_USD_MICROS_LIMIT` cap execution per workspace across authoring operations
and routes in each UTC month. Leave a limit blank to disable that cap. Caps require a matching
profile for each configured route. A USD cap also requires rates for both token types.
Before enabling caps on a running deployment, pause outbound AI calls, let in-flight calls
settle, and update all API and worker replicas. Resume after all replicas use the same settings.

Set `AUTHORING_AI_PRIMARY_USAGE_PROFILE` for the primary authoring provider and
`AUTHORING_AI_FALLBACK_USAGE_PROFILE` for an approved standby. Set
`AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE` on the API for a hosted Round summary provider.
Each profile uses the following JSON format with synthetic values.

```json
{
  "endpoint": "https://provider.example.test/v1/chat/completions",
  "provider": "example",
  "model": "qualified-model",
  "billingAccount": "internal-example",
  "inputTokenLimit": 16384,
  "pricing": { "inputUsdMicrosPerMillion": 1000000, "outputUsdMicrosPerMillion": 3000000 }
}
```

Match the exact endpoint, provider label, and model. Use an internal alias for the provider
billing account. Keep it stable across credential rotations within that account and change it
when switching accounts. Use a provider-enforced upper bound on billed input tokens, including
provider-added context. Confirm that the provider honors the adapter's completion limit and
returns complete token counters. Rates are integer USD millionths per million tokens. For
example, `1000000` means USD 1.00 per million tokens. Qualify conservative rates against the
provider's billing terms. Omit `pricing` for token-only metering, such as for internal Ollama.

Before dispatch, each priced attempt holds the maximum expected cost and each metered attempt
holds its input and completion token ceilings. Workers check the budget and record the attempt in
one transaction. Round workers also check budget headroom before extracting the source.
Confirmed unsent attempts release their holds even if the worker lease has expired.
Reported usage replaces the token hold and supplies the rate-based spend estimate. Missing or
invalid usage and expired unknown attempts keep their holds until evidence is available.
Control shows observed tokens, estimates, reconciled charges, and outstanding holds separately.
On activation, existing unmetered attempts remain visible as unmetered and their historical
spend is unknown. Start enforcing limits at a UTC month boundary for a complete accounting period.

Treat the USD cap as dispatch control based on qualified rates and usage. Provider-side changes,
fees beyond those rates, and billing adjustments can create discrepancies. Use the provider's own
spend controls as well. Investigate over-limit results and pause outbound calls if the provider's
pricing or usage needs requalification.

#### Reconcile provider charges

In Control, **Authoring AI activity → Provider usage this UTC month** shows aggregate usage
and cost by operation, including **Round summaries**. Use the operator CLI from the built server
directory for per-attempt reconciliation. The `list` and `apply` commands require the restricted
runtime `DATABASE_URL`. Keep their output in the restricted billing workspace.

The `key` command reads the matching usage profile from the command environment. Use
`--route primary` for `AUTHORING_AI_PRIMARY_USAGE_PROFILE`, `--route fallback` for
`AUTHORING_AI_FALLBACK_USAGE_PROFILE`, or `--route round-summary` for
`AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE`. Supply the profile in effect for the billing account
and deployment you are reconciling, including the earlier profile after a change in billing
account, endpoint, provider label, or model.

For a hosted Round summary provider, set `billing_month` to a UTC month in `YYYY-MM` format and
run the read-only list command. Round summary rows have `"operation": "round_summary"`.
Follow `nextAfterAttemptId` with `--after-attempt-id` to list another page.

```sh
billing_key=$(node dist/authoring-ai-reconcile.js key --route round-summary)
node dist/authoring-ai-reconcile.js list --month "$billing_month" --billing-key "$billing_key"
```

The default loopback Ollama profile for Round summaries meters tokens at zero cost and has
no provider request IDs to reconcile. To inspect its attempts with `list`, supply the built-in
profile to the `key` command for that invocation:

```sh
local_billing_key=$(
  AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE='{
    "endpoint": "http://127.0.0.1:11434/v1/chat/completions",
    "provider": "ollama",
    "model": "qwen3:8b",
    "billingAccount": "round_summary_local",
    "inputTokenLimit": 15872,
    "pricing": { "inputUsdMicrosPerMillion": 0, "outputUsdMicrosPerMillion": 0 }
  }' node dist/authoring-ai-reconcile.js key --route round-summary
)
node dist/authoring-ai-reconcile.js list --month "$billing_month" --billing-key "$local_billing_key"
```

For a billed attempt, verify the amount in integer USD millionths and match the provider's
`x-request-id`, which the API or worker captures before reading the response body. Metered
hosted calls include the attempt UUID as `x-client-request-id` so a provider or approved gateway
can correlate a timed-out call. Use that trail when a response request ID is missing. Leave
unmatched billing lines or statements that only show aggregate charges for manual follow-up.
[OpenAI request ID reference](https://developers.openai.com/api/reference/overview#supplying-your-own-request-id-with-x-client-request-id)

After verifying the statement, set `attempt_id`, `amount`, and `verified_request_id` to the reviewed
values and apply that charge. The CLI reads the request ID from standard input. Reapplying the
same verified amount succeeds without changing the attempt. A conflicting amount or request
reference requires review.

```sh
printf '%s\n' "$verified_request_id" |
  node dist/authoring-ai-reconcile.js apply --month "$billing_month" --billing-key "$billing_key" \
    --attempt-id "$attempt_id" --billed-usd-micros "$amount" \
    --confirm "$billing_month:$attempt_id:$amount"
```

A reconciled charge replaces that attempt's estimate or outstanding USD hold. Missing token counts
still hold the qualified token ceiling. This workflow leaves customer job allowances unchanged.
Reconcile the previous UTC month before its attempt records expire at the end of the current
month. Workspace erasure removes its attempt records. Keep statements and approval records in the
approved billing system according to its retention policy.

## Optional: enable institution integration in a test environment

Generic creator OIDC and LTI 1.3 instructor launch/Deep Linking are disabled by default. They
require deployment secrets, an operator-granted workspace policy, and provider/platform
registration; changing environment variables alone does not enable a workspace. Learner LTI,
NRPS/AGS, managed SAML/SCIM, and K–12 remain unavailable.

Follow the [institution integration guide](institution-integrations.md) to configure callback
URLs, generate a tool signing key, grant the policy, register an LMS, test replay/revocation, and
record the external pilot evidence. Do not use the example Compose secrets for a real institution.

## Day-to-day commands

If a supported Node.js version and pnpm 10 are available, use the repository's lifecycle wrapper so every command
selects a consistent service profile. A restart rebuilds and force-recreates that profile unless
`--no-build` is supplied:

```bash
# Default product stack
pnpm service development restart --profile core

# Product, image scanning, metrics, and dashboards
pnpm service development restart --profile observability
```

The available profiles are `core`, `media`, and `observability`. The last is the complete local
stack and includes the other two. Docker-only users must keep the same Compose file and profile
selection for every lifecycle command:

| Profile         | Docker Compose command prefix                                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core`          | `docker compose --file compose.yaml --file compose.business.yaml --file compose.local-control.yaml`                                                                                     |
| `media`         | `docker compose --file compose.yaml --file compose.business.yaml --file compose.local-control.yaml --file compose.media.yaml`                                                           |
| `observability` | `docker compose --file compose.yaml --file compose.business.yaml --file compose.local-control.yaml --file compose.media.yaml --file compose.observability.yaml --profile observability` |

The examples below use `core`. For `media` or `observability`, replace the leading
core command prefix with that profile's complete prefix; omitting an overlay can leave its services
running as orphans or exclude them from recreation.

Follow service logs:

```bash
docker compose -f compose.yaml -f compose.business.yaml -f compose.local-control.yaml logs -f server web control jobs caddy
```

Stop the stack while preserving the PostgreSQL, Valkey, and MinIO named volumes. Mailpit messages
are ephemeral and will be discarded; request fresh verification/PIN emails after restarting:

```bash
docker compose -f compose.yaml -f compose.business.yaml -f compose.local-control.yaml down
```

Start it again with the same data and existing images:

```bash
docker compose -f compose.yaml -f compose.business.yaml -f compose.local-control.yaml up -d
```

For Docker disk pressure or a clean rebuild of core, media, and observability services, follow the
canonical [cleanup and rebuild procedure](runbooks/deployment.md#reclaim-local-docker-disk-space-and-rebuild).
It distinguishes Polling Pops-only cleanup from host-wide pruning and preserves named data volumes.

Only for an intentional local data reset after creating and verifying any required PostgreSQL and
MinIO backups, delete the core profile's local Polling Pops database, cache, and object-storage
volumes:

```bash
docker compose -f compose.yaml -f compose.business.yaml -f compose.local-control.yaml down --volumes
```

This command is destructive and cannot be undone without a backup. Do not use `--volumes`,
`docker volume prune`, or `docker volume prune --all` as routine disk cleanup.

## Optional native developer mode

For a fast code-editing loop without PostgreSQL, Valkey, SMTP, or object storage, use the in-memory development mode. It is intentionally non-durable: all data disappears when the server stops, and media uploads are disabled.

Requirements are Node.js 22.13+ (22.x), 24.x, or 26+, and Corepack/pnpm.

```bash
corepack enable
pnpm install
env \
  NODE_ENV=development \
  ALLOW_IN_MEMORY=true \
  COMMUNITY_MODE=true \
  WEB_ORIGIN=http://localhost:3000 \
  PUBLIC_API_URL=http://localhost:4000 \
  NEXT_PUBLIC_API_URL=http://localhost:4000 \
  FEATURE_MEDIA_UPLOADS=false \
  RUN_MIGRATIONS=false \
  pnpm exec turbo run dev --env-mode=loose
```

Open <http://localhost:3000> and use the verification and PIN flow. The in-memory mailer prints
verification links and sign-in PINs in the API terminal. Successful sign-in opens Home unless a
safe return destination was supplied.

`--env-mode=loose` is required here so Turborepo passes the explicitly listed shell variables to the web and server development tasks.

The `.env.example` values target services by their Compose network names and are intended for the containerized profile. Do not copy that file unchanged for a host-native server process.

Management workflows need a durable PostgreSQL database shared by the native API and console.
For that setup, use the [native administrator settings](../apps/control/README.md#standalone-password-authentication)
with your PostgreSQL connection. The in-memory recipe above provides the customer product only.

For an operational pause without restarting containers, use the `ADMIN_TOKEN`-protected
`GET|PATCH /v1/admin/features` API described in the
[observability runbook](runbooks/observability.md#kill-switches). Startup `FEATURE_*` settings stay
as hard ceilings, so a runtime update cannot enable a capability disabled by deployment
configuration.

For a staged interaction rollout, set `FEATURE_ROUND_EXPERIENCES`,
`FEATURE_AUDIENCE_PULSE`, and `FEATURE_ROOM_CHAT` independently. A comma-separated
`THEMED_INTERACTIONS_WORKSPACE_ALLOWLIST` restricts those capabilities to selected workspace UUIDs;
leave it empty for normal Community operation.

For a local operations dashboard and alert-rule evaluation, add `compose.observability.yaml` and
the `observability` profile, then run `pnpm smoke:observability`. Prometheus binds to loopback port
9090 and Grafana to loopback port 3001; setup and production caveats are in the
[observability runbook](runbooks/observability.md#bundled-dashboard-and-rules).

## Troubleshooting startup

For **This browser cannot use this round's response formats**, refresh the existing tab and rejoin.
Accepted answers are retained. Keep session storage intact so the participant or host credential
can resume the original session. Operators should deploy matching compatible web/API releases;
turning off a creation flag does not make an older server safe for newly accepted state versions.

| Symptom                                          | Check                                                                                                                              |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Product does not open                            | Run `docker compose ps` and wait for health checks; then inspect `docker compose logs server web caddy`.                           |
| Port is already allocated                        | Stop the process using `8080`, `8025`, `9000`, or `3002`, or change the corresponding Compose port mapping.                        |
| No verification or PIN email                     | Open Mailpit and verify the `mailpit` service is running. Request the matching email again after its cooldown; use the newest PIN. |
| Image control is disabled                        | Start with `compose.media.yaml` and wait for `clamav` to become healthy.                                                           |
| Host or participant cannot resume in another tab | Credentials are stored in that tab's session storage. Return to the original tab; if needed, create or join a new session.         |
| Browser shows **Reconnecting…**                  | Keep the page open and inspect server/Caddy logs. The client automatically requests an authoritative snapshot after reconnecting.  |

## Before public or production use

The included passwords, admin token, HTTP origin, Mailpit service, and policy text are development defaults. Do not expose this stack to a network unchanged. Keep `AUTH_DEBUG_MAGIC_LINKS=false` and complete the [production readiness checklist](runbooks/production-readiness.md), [security guidance](../SECURITY.md), backup/restore rehearsal, provider-specific load tests, legal review, and secret rotation before handling real users or school data.

Continue with the [user guide](user-guide.md) for complete workflows or the [architecture document](architecture.md) for implementation details.
