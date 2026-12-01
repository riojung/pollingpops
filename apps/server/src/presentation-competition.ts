import {
  PRESENTATION_STAGE_FINAL_STANDINGS_MIN_RESPONDENTS,
  type CompetitionStandings,
  type PresentationBlock,
  type PresentationStageFinalStandings,
  questionDelivery,
  questionPurpose,
  questionTypeDefinition,
  isPresentationOpinionResultQuestion,
  isPresentationTextResultQuestion,
  requiresPresentationOpinionFormats,
  requiresPresentationTextOpinions,
} from "@openround/contracts";
import {
  comparePresentationLeaderboardEntries,
  type PresentationSessionParticipantRecord,
  type PresentationSessionRecord,
  type PresentationSessionResponseRecord,
  type PresentationSessionTimelineRecord,
} from "@openround/db";

/** Unanswered deck questions still count; session-only Quick Checks never enable rankings. */
export function presentationHasQuestions(session: Pick<PresentationSessionRecord, "content">) {
  return session.content.blocks.some(
    (block) => block.kind === "question" && block.id !== session.content.liveQuickCheck?.blockId,
  );
}

export function presentationHasScoredQuestions(
  session: Pick<PresentationSessionRecord, "content">,
) {
  return session.content.blocks.some(
    (block) =>
      block.kind === "question" &&
      block.id !== session.content.liveQuickCheck?.blockId &&
      questionTypeDefinition(block.question.type).scored &&
      block.question.basePoints > 0,
  );
}

/** New E04 opinion responses cannot contribute points, even if an imported row contains a score. */
export function presentationScoredResponses(
  session: Pick<PresentationSessionRecord, "content">,
  responses: PresentationSessionResponseRecord[],
) {
  const excludedIds = new Set(
    session.content.blocks.flatMap((block) =>
      block.kind === "question" &&
      (isPresentationOpinionResultQuestion(block.question) ||
        isPresentationTextResultQuestion(block.question))
        ? [block.id.toLowerCase()]
        : [],
    ),
  );
  return responses.filter((response) => !excludedIds.has(response.blockId.toLowerCase()));
}

/** Legacy decks retain their established standing behavior; E04-only opinions have no ranking. */
export function presentationHasParticipantStandings(
  session: Pick<PresentationSessionRecord, "content">,
) {
  return requiresPresentationOpinionFormats(session.content) ||
    requiresPresentationTextOpinions(session.content)
    ? presentationHasScoredQuestions(session)
    : presentationHasQuestions(session);
}

function isScoredMainQuestion(
  block: PresentationBlock,
): block is Extract<PresentationBlock, { kind: "question" }> {
  return (
    block.kind === "question" &&
    questionTypeDefinition(block.question.type).scored &&
    questionPurpose(block.question) !== "opinion" &&
    questionDelivery(block.question) === "main" &&
    block.question.basePoints > 0
  );
}

function presentationPointsByParticipant(
  responses: PresentationSessionResponseRecord[],
  include: (response: PresentationSessionResponseRecord) => boolean,
) {
  const totals = new Map<string, number>();
  for (const response of responses) {
    if (!include(response)) continue;
    totals.set(response.participantId, (totals.get(response.participantId) ?? 0) + response.score);
  }
  return totals;
}

/** Publish only anonymous score groups backed by an actual scored reveal. */
export function presentationStageFinalStandings(
  session: PresentationSessionRecord,
  participants: PresentationSessionParticipantRecord[],
  responses: PresentationSessionResponseRecord[],
  timeline: PresentationSessionTimelineRecord[],
): PresentationStageFinalStandings | undefined {
  if (
    session.status !== "finished" ||
    session.phase !== "finished" ||
    !session.finishedAt ||
    session.trustMode !== "learning" ||
    session.showStageFinalStandings !== true ||
    participants.length < PRESENTATION_STAGE_FINAL_STANDINGS_MIN_RESPONDENTS
  ) {
    return undefined;
  }
  const { blocks, liveQuickCheck, schemaVersion } = session.content;
  const blocksByUuid = new Map<string, PresentationBlock[]>();
  for (const block of blocks) {
    const id = block.id.toLowerCase();
    const matches = blocksByUuid.get(id);
    if (matches) matches.push(block);
    else blocksByUuid.set(id, [block]);
  }
  const scoredReveals = new Set<string>();
  for (const event of timeline) {
    if (
      event.type !== "question.revealed" ||
      !event.blockId ||
      event.sessionId !== session.id ||
      event.workspaceId !== session.workspaceId ||
      event.sequence > session.eventSeq
    )
      continue;

    const blockId = event.blockId.toLowerCase();
    const matches = blocksByUuid.get(blockId);
    if (!matches) continue;
    // PostgreSQL normalizes UUID columns. Legacy decks can distinguish authored blocks by
    // case, so use the recorded position in linear decks. Nonlinear insertions can shift it.
    const block =
      schemaVersion < 12 && event.blockIndex !== null
        ? blocks[event.blockIndex]
        : matches.length === 1
          ? matches[0]
          : undefined;
    if (
      !block ||
      block.id.toLowerCase() !== blockId ||
      !isScoredMainQuestion(block) ||
      block.id === liveQuickCheck?.blockId
    )
      continue;

    // Response rows have no block index. If the UUID pair collides anywhere in the
    // deck, even with an unrevealed block, the stored response cannot identify the reveal.
    const questionId = block.question.id.toLowerCase();
    if (
      matches.some(
        (other) =>
          other !== block &&
          other.kind === "question" &&
          other.question.id.toLowerCase() === questionId,
      )
    )
      continue;
    scoredReveals.add(`${blockId}:${questionId}`);
  }
  if (scoredReveals.size === 0) return undefined;
  const participantIds = new Set(participants.map(({ id }) => id));
  const totals = presentationPointsByParticipant(
    responses,
    (response) =>
      response.sessionId === session.id &&
      response.workspaceId === session.workspaceId &&
      participantIds.has(response.participantId) &&
      scoredReveals.has(`${response.blockId.toLowerCase()}:${response.questionId.toLowerCase()}`),
  );
  if (totals.size < PRESENTATION_STAGE_FINAL_STANDINGS_MIN_RESPONDENTS) return undefined;

  const groups = new Map<number, number>();
  for (const score of totals.values()) {
    if (score > 0) groups.set(score, (groups.get(score) ?? 0) + 1);
  }
  const entries: PresentationStageFinalStandings["entries"] = [];
  let rank = 1;
  for (const [score, count] of [...groups].sort(([left], [right]) => right - left)) {
    if (rank > 3) break;
    entries.push({ rank: rank as 1 | 2 | 3, score, tied: count > 1 });
    rank += count;
  }
  return entries.length ? { entries } : undefined;
}

/** Staff-only competition view; this does not expand Presentation audience identity access. */
export function presentationCompetitionStandings(
  session: PresentationSessionRecord,
  participants: PresentationSessionParticipantRecord[],
  responses: PresentationSessionResponseRecord[],
  timeline: PresentationSessionTimelineRecord[],
): CompetitionStandings {
  const scoredBlocks = session.content.blocks.flatMap((block, index) =>
    isScoredMainQuestion(block) ? [{ id: block.id, index }] : [],
  );
  const revealed = ["question_reveal", "intervention", "finished"].includes(session.phase);
  const nonlinear = session.content.schemaVersion >= 12;
  const key = (id: string) => (nonlinear ? id.toLowerCase() : id);
  const scoredById = new Map(scoredBlocks.map((block) => [key(block.id), block]));
  // Progress insertion order is actual visit order. A backward jump retains every closed
  // attempt, while skipped earlier blocks never become completed merely by their position.
  const completed = nonlinear
    ? (session.navigationState?.blocks ?? []).flatMap((progress) => {
        const block = scoredById.get(key(progress.blockId));
        return block && ["question_reveal", "intervention"].includes(progress.phase) ? [block] : [];
      })
    : scoredBlocks.filter(
        (block) =>
          block.index < session.currentBlockIndex ||
          (block.index === session.currentBlockIndex && revealed),
      );
  const releasedIds = new Set(completed.map((block) => key(block.id)));
  const previousIds = new Set(completed.slice(0, -1).map((block) => key(block.id)));
  function rank(
    blockIds: ReadonlySet<string>,
    roster: PresentationSessionParticipantRecord[] = participants,
  ) {
    const totals = presentationPointsByParticipant(responses, (response) =>
      blockIds.has(key(response.blockId)),
    );
    return roster
      .map((participant) => ({ ...participant, score: totals.get(participant.id) ?? 0 }))
      .sort(comparePresentationLeaderboardEntries);
  }
  const ranked = rank(releasedIds);
  const previousBlockId = completed.at(-2)?.id;
  // A skipped response still had a published zero-score rank. Use the roster captured with
  // that reveal rather than response history or request-time join timestamps. Missing legacy
  // history cannot establish membership, so it deliberately produces no previous ranks.
  const previousRosterIds = new Set(
    timeline.find(
      (event) =>
        event.type === "question.revealed" &&
        event.blockId !== null &&
        previousBlockId !== undefined &&
        key(event.blockId) === key(previousBlockId) &&
        event.sequence <= session.eventSeq,
    )?.revealedParticipantIds ?? [],
  );
  const previous = rank(
    previousIds,
    participants.filter((participant) => previousRosterIds.has(participant.id)),
  );
  const previousRanks = new Map(previous.map((entry, index) => [entry.id, index + 1]));
  const responseByParticipantAndBlock = new Map(
    responses.map((response) => [`${response.participantId}:${key(response.blockId)}`, response]),
  );
  const leaderScore = ranked[0]?.score ?? 0;
  return {
    status:
      scoredBlocks.length === 0
        ? "unscored"
        : completed.length === 0
          ? "waiting"
          : session.phase === "finished"
            ? "final"
            : "live",
    entries:
      completed.length === 0
        ? []
        : ranked.map((entry, index) => {
            let correctStreak = 0;
            for (const block of [...completed].reverse()) {
              if (!responseByParticipantAndBlock.get(`${entry.id}:${key(block.id)}`)?.correct)
                break;
              correctStreak += 1;
            }
            const lastBlockId = completed.at(-1)?.id;
            const lastScoreDelta = lastBlockId
              ? (responseByParticipantAndBlock.get(`${entry.id}:${key(lastBlockId)}`)?.score ?? 0)
              : 0;
            return {
              id: entry.id,
              nickname: entry.nickname,
              score: entry.score,
              rank: index + 1,
              previousRank: previousRanks.get(entry.id) ?? null,
              tied:
                ranked[index - 1]?.score === entry.score ||
                ranked[index + 1]?.score === entry.score,
              pointsToLeader: leaderScore - entry.score,
              pointsToNextRank:
                index === 0 ? null : Math.max(0, ranked[index - 1]!.score - entry.score),
              lastScoreDelta,
              correctStreak,
            };
          }),
    totalParticipants: participants.length,
    scoringMode: session.settings.timeMode === "flex" ? "accuracy" : "speed",
    timeMode: session.settings.timeMode,
    completedScoredQuestions: completed.length,
    totalScoredQuestions: scoredBlocks.length,
    tieBreak: "score_join_order",
  };
}
