# Motion, sound, and charts for live Rounds and Presentations

Research checked November 28, 2026. The comparison uses published product documentation and
the Polling Pops source. It describes product capabilities and design choices.

## What leading products do

| Product    | Documented behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Implication for Polling Pops                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Kahoot!    | Answer results, intermediate standings, and a final podium create distinct beats. Professional hosting lets presenters control scoreboards and the podium, and sound effects can be turned off. [Live hosting](https://support.kahoot.com/hc/en-us/articles/360039900153-Tips-for-hosting-a-live-game) · [Professional experience](https://support.kahoot.com/hc/en-us/articles/33774933800595-Professional-experience-the-interactive-presentation-tool-for-hosting) | Use finite effects to mark a beat and respect the room’s purpose.                                   |
| Wayground  | Session settings separate music, sound effects, ranking, and game mechanics. Learners can adjust media preferences on their devices. [Session settings](https://help.wayground.com/support/solutions/articles/158000404930) · [Learner settings](https://help.wayground.com/support/solutions/articles/158000404945-join-a-wayground-session-as-a-student)                                                                                                            | Keep mood and device preferences independent of the scoring and response model.                     |
| Mentimeter | Multiple choice results offer bars, pie, donut, or dots. Quiz slides separately support music, scoring, and leaderboard placement. [Results layouts](https://help.mentimeter.com/en/articles/2350085-change-the-results-layout-for-your-menti) · [Quiz competition](https://help.mentimeter.com/en/articles/410463-how-to-create-a-quiz-competition)                                                                                                                  | Make charts readable on the shared screen and distinguish unscored participation from competition.  |
| Slido      | Hosts can show a growing word cloud or keep results hidden. A quiz can show standings during the session and at the end. [Word cloud](https://community.slido.com/interactive-poll-types-210/create-and-run-a-word-cloud-418) · [Quiz](https://community.slido.com/interactive-poll-types-210/create-and-run-a-quiz-538)                                                                                                                                              | Give a result energy only after the surface is authorized to show it.                               |
| Wooclap    | Competition can reveal current standings on demand or after eligible questions, and participants can see their own position. [Competition mode](https://docs.wooclap.com/en/articles/674966-how-to-use-the-competition-mode)                                                                                                                                                                                                                                          | Keep the facilitator in control of when the group shifts from answering to reflection or standings. |
| PowerPoint | Slide transitions are authored separately from object animations and can be previewed. [Slide transitions](https://support.microsoft.com/en-us/powerpoint/training/add-change-or-remove-transitions-between-slides)                                                                                                                                                                                                                                                   | Keep a short entrance separate from authored media and motion.                                      |

## First delivery

Merged in [PR #347](https://github.com/riojung/pollingpops/pull/347).

- **Round projector.** Give disclosed choice and rating distributions clearer bars and exact
  values. Use short, distinct original sounds for meaningful question and finish moments on
  projectors with sound enabled. Ordinary data updates and reconnects should be quiet.
- **Presentation stage.** Add horizontal marks to revealed poll and ranking tables. The marks
  make the exact values easier to scan across a room. Polls use percent of respondents and rankings
  use weighted points. Keep a brief slide entrance focused on the host’s change of block.
- **Accessibility and visibility.** Honor both device and saved reduced-motion preferences.
  Keep the controls and exact values available throughout an effect. Preserve existing result
  disclosure and scorer authority. Use original interface graphics and synthesized cues.

To try the cues, launch a Round that has experience settings available. Open **Review settings**
when shown in setup and select **Enable optional presenter sound cues**. On the projector
device, open **Display & sound** in Presenter view and clear **Mute sound cues**. If **Enable
sound cues** appears when you open or reload the projector, select it before starting. A preset with
cues, such as Spark, will play short tones as the host opens, locks, and reveals a question or
finishes the Round. To see the chart reveal, lock an eligible choice or rating question with
at least five saved responses.

## Stage and participant effects

Merged in [PR #351](https://github.com/riojung/pollingpops/pull/351).

- **Presentation stage.** **Present on another screen** opens the stage. Slide changes use a
  longer entrance with movement. Reveal a multiple-selection poll or ranking to see the larger
  result bars fill alongside the exact values. The stage checks for updates about every two
  seconds. Optional cues mark slide changes, question openings, reveals, and completion as the
  stage sees them. Sound and motion controls are also available in slide-only view and full screen.
- **Presentation participants.** The join view uses short entrances when the slide or question
  state changes. Participants see the bars when the same poll or ranking results are disclosed to
  them. A connected participant can opt in to the short Presentation cues.
- **Round participants.** Standard and lively presets animate checkpoint opens, locks, disclosed
  feedback, and completion. The participant can opt in to quieter cues when the Round preset
  supports sound. The host's sound setting controls the projector. **Spark** supports participant
  sound and lively entrances.

On each stage or participant device, open **Display & sound** and clear **Mute sound cues** to hear
the cues. If **Enable sound cues** appears after opening or reloading a display, select it to
activate browser audio. Initial loads and snapshots received during reconnection are silent. The device's
reduced-motion setting and the saved **Reduce motion** preference both suppress the entrances
and bar animations. Result values stay visible.

## Round projector rehearsal

Merged in [PR #352](https://github.com/riojung/pollingpops/pull/352).

Open **Rehearse projector** below the preset preview in either Round editor or in **Look, motion,
and sound** during launch setup. Rehearsal applies the workspace branding available to the Round
and the device's saved High contrast preference. **Preview result reveal** brings the projector
chart into view with five sample responses. Standard and lively presets use their live reveal
timing. Calm presets and the device's reduced-motion choices show the exact counts and percentages
without animation.

For presets with sound, choose a cue and select **Play sound cue** to hear it once on this device.
Silent presets show their sound status in the rehearsal. Live sound activation, room sound, and
device mute settings are independent of the audition.
Rehearsal runs locally with sample responses, outside any live room or report.

## Presentation stage rehearsal

Merged in [PR #353](https://github.com/riojung/pollingpops/pull/353).

In the Presentation editor, open **Preview**, then **Rehearse stage**. **Replay slide transition**
uses the live stage entrance on the current draft slide or activity. **Preview result reveal**
shows a sample multiple-selection poll using the stage's respondent-based bars, exact counts,
and percentages. The device's reduced-motion settings apply to both effects.

Choose a sound cue and select **Play sound cue** to hear it locally. The audition uses the stage's
sounds and keeps live activation and device preferences independent. The preview uses the current
draft and requires no published version or live session.

## Saved Presentation stage transitions

Merged in [PR #354](https://github.com/riojung/pollingpops/pull/354), with Slide in added in
[PR #359](https://github.com/riojung/pollingpops/pull/359).

In the editor, open **Presentation designs** and choose **Stage transition**. The choice applies
to the whole Presentation and saves with the draft. **Preview → Rehearse stage** uses the draft
choice. Publishing makes that choice available to future live sessions. Each session uses the
transition from the version it launched with.

- **Rise** uses the existing 440 ms entrance and is the default for older Presentations.
- **Fade** uses a 300 ms opacity change.
- **Slide in** moves the incoming slide horizontally over 420 ms.
- **None** shows the next slide immediately.

Reduced motion takes precedence over the selected entrance. The transition setting applies only to
the shared stage slide entrance. Result bars, sound cues, and participant effects have their own
behavior. Older stages use Rise when a deck selects Slide in. Current servers recover the original
choice from the immutable publication if an older server rewrites the session snapshot. Older APIs
reject the current editor's Slide in saves and publish requests. The editor keeps the draft and its
save request available for retry.

## Chart choices for single-choice Round results

Merged in [PR #355](https://github.com/riojung/pollingpops/pull/355).

When the live aggregate is available in the Round Host or Presenter view, **Chart view** offers
**Bars**, **Donut**, and **Table only** for a complete single-choice distribution. Every view
includes a labeled table with the count and share for each option, including choices with zero
responses. Donut segments use counts from the complete total, so rounded percentages in the table
do not change the geometry. In forced colors, Bars and Donut use the system palette, and patterns
match the donut segments to the choices in the table.

The chart selection applies to the open display and carries over to its next eligible question.
The embedded Presenter uses Bars with the same table. **Rehearse projector** also offers all three
views with sample data. In rehearsal, **Preview result reveal** triggers the bar animation when
motion preferences allow it. Existing release rules and the five-response minimum still apply to
live results. Multiple-selection questions continue to use bars with percentages based on respondents.

## Chart choices for single-choice Presentation polls

Merged in [PR #356](https://github.com/riojung/pollingpops/pull/356).

On the shared stage, reveal a poll that allows one choice per person. Once at least five distinct
participants have a saved response, **Chart view** offers **Bars**, **Donut**, and **Table only**.
Each layout keeps the exact counts and response shares in a labeled table, including options that
received zero responses. Bars and Donut remain distinct in forced colors. Revealing Bars uses the
stage's result animation when motion preferences allow it. Changing the layout is local to the
open stage and carries over to later eligible polls in the same session.

The stage requests an aggregate for its current revealed poll using its existing access pass. Older
clients keep their prior snapshot shape. Multiple-selection polls and rankings continue to use their
own result bars. Scored questions and participant feedback keep their existing behavior.

## Optional lobby room audio

Merged in [PR #357](https://github.com/riojung/pollingpops/pull/357).

On the Round projector or shared Presentation stage, open **Display & sound** while people are
joining and select **Play room audio**. The display plays a quiet original loop. Select **Stop room
audio** at any time while the lobby is open. The Presentation stage keeps the same playback control
in Slide-only view and full screen.

Playback starts off on every display and after reload. It stops when the session leaves the lobby,
the display disconnects or loses access, or its tab is hidden or closed. After a network outage, the
Presentation stage checks that the lobby is still active before offering **Play room audio** again.
The loop plays only through the shared display's speakers. Sound cue mute settings remain available
as their own control.

## Team recognition at the finale

Merged in [PR #358](https://github.com/riojung/pollingpops/pull/358).

At the end of a live Round or Presentation, choose **Recognize a team** on the dedicated Round
projector or shared Presentation stage. Enter the team's name, choose what it did well, then select
**Show recognition**. The card stays visible until you close it or recognize another team. The
reveal uses a short entrance when the display's motion settings and Round preset allow it.

Recognition appears on the open display only and clears on reload. The facilitator chooses the name
and reason manually. This supports scored and unscored sessions. Scores and standings follow the
session's existing visibility rules.

## Manual Round finale reveal

Merged in [PR #360](https://github.com/riojung/pollingpops/pull/360).

In the dedicated Presenter view for a scored leaderboard Round, open **Display & sound** before
finishing the Round and select **Hold final standings**. The projector shows **Round complete**
without the standings when a final podium is available. Select **Reveal final standings** to show
the podium and race. Keyboard focus moves to the **Final standings** heading. The existing
celebration follows the device's motion preferences.

The hold belongs to that Presenter tab and survives a reload before reveal. A temporary
connection loss still allows reveal after the tab receives the final standings. Once revealed,
a reload shows the standings. Other tabs and audience views follow their existing release rules.
The automatic finale remains the default. Rounds without an eligible podium keep their usual
completion screen.

## Host-controlled intermediate standings

Merged in [PR #361](https://github.com/riojung/pollingpops/pull/361).

While setting up a leaderboard Round, open **Review settings** and set **Intermediate standings**
to **On demand**. The host still sees scores as each scored main answer is revealed. The projector
and participant standings appear when the host selects **Show standings**. Advancing to the next
checkpoint hides them again. Recovery activities keep the question on screen. The final standings
include every released score, even if the host skipped an intermediate display.

**Automatic** is the default for each launch. The timing choice applies to that Round. The
projector's separate **Hold final standings** choice still controls the final screen on its tab.

## Presentation stage finale

At launch, select **Allow top scores on the audience stage** and open the shared stage before
finishing. After completion, **Reveal final standings** shows up to three ranks from the revealed
scored main questions. Tied scores share a place. The control appears when at least five
distinct participants answered those questions and at least one earned points. The stage receives
only ranks, scores, and tie indicators. The host retains the private competition view.

The launch choice defaults to off. On an eligible stage, the reveal starts hidden, follows the
display's reduced-motion setting, and can be hidden again. Reload and loss of current stage access
return to the unrevealed display. Team recognition remains independently available.

## Live Recovery Loop reveal

The Round Host view shows paired evidence after the facilitator reveals an authored linked
recheck. It compares saved responses from participants who missed the source checkpoint and
answered both questions. With at least five eligible pairs, the card shows recovered and
still-incorrect counts and the share recovered. The counts are captured once at reveal and
withdrawn if a paired participant is removed. Facilitators can revisit the source prompt and
its recorded explanation before continuing.

Facilitator observation and independent review remain pending. The
[Recovery Loop comparison](implementation-status.md#r2-00-recovery-loop-comparison) tracks that
work and the Wooclap preflight.

## Follow-up increments

| Order | Increment                           | Acceptance                                                                                                                                                                                                                                                                                                          |
| ----- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Author and rehearse display style   | Round and Presentation rehearsals and deck-wide stage transitions, including Slide in, are merged.                                                                                                                                                                                                                  |
| 2     | Add response-specific chart choices | Single-choice Round and Presentation stage chart choices are merged. Multiple-selection and ranking retain their existing chart scales.                                                                                                                                                                             |
| 3     | Expand playful moments              | Optional lobby audio, team recognition, the manual Round finale, and on-demand Round standings are merged. The Presentation stage finale adds an anonymous score reveal. Named Presentation podiums still need a participant identity and consent model. Expanded device audio still needs its own opt-in controls. |
| 4     | Validate in live rooms              | Observe projector and participant effects, standings, and transitions in education and team-building sessions. Complete the Recovery Loop comparison with facilitators and have an independent reviewer assess the evidence.                                                                                        |

The recovery reveal is the clearest opportunity to differentiate. The facilitator can use the
visual moment to discuss a misconception, run a targeted recheck, and see the paired evidence
that helps decide whether to move on. Evaluate it with actual educators and facilitators before
making engagement or learning claims. See the [Recovery Loop comparison](implementation-status.md#r2-00-recovery-loop-comparison)
and [existing competition work](idea-016-kahoot-scoreboard-refinement.md).
