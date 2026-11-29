import {
  LIVE_RECOVERY_MIN_PAIRED_RESPONSES,
  QUESTION_TYPE_REGISTRY,
  questionDelivery,
  questionPurpose,
} from "@openround/contracts";
import type { EngineAnswer, FrozenLiveRecovery, GameState } from "@openround/game-engine";

type AnswerCorrectness = Pick<EngineAnswer, "participantId" | "roundId" | "correct">;

export function pairedRecovery(
  answers: readonly AnswerCorrectness[],
  sourceRoundId: string,
  recheckRoundId: string,
) {
  const initialByParticipant = new Map<string, AnswerCorrectness>();
  const recheckByParticipant = new Map<string, AnswerCorrectness>();
  for (const answer of answers) {
    if (answer.roundId === sourceRoundId) initialByParticipant.set(answer.participantId, answer);
    if (answer.roundId === recheckRoundId) recheckByParticipant.set(answer.participantId, answer);
  }
  const pairedParticipantIds: string[] = [];
  const recoveredParticipantIds = new Set<string>();
  for (const [participantId, initial] of initialByParticipant) {
    const recheck = recheckByParticipant.get(participantId);
    if (initial.correct || !recheck) continue;
    pairedParticipantIds.push(participantId);
    if (recheck.correct) recoveredParticipantIds.add(participantId);
  }
  return { pairedParticipantIds, recoveredParticipantIds };
}

export function liveRecoverySource(state: GameState, recheckRoundId: string) {
  const sourceRoundId = state.sourceRoundId;
  if (!sourceRoundId) return null;
  const source = state.rounds[sourceRoundId];
  const recheck = state.rounds[recheckRoundId];
  if (
    !source ||
    !recheck ||
    source.kind !== "main" ||
    recheck.kind !== "linked_recheck" ||
    recheck.sourceRoundId !== sourceRoundId ||
    source.lockedAtMs == null ||
    recheck.lockedAtMs == null ||
    state.questionIndex !== recheck.position
  )
    return null;
  const sourceQuestion = state.quiz.questions[source.position];
  const recheckQuestion = state.quiz.questions[recheck.position];
  if (
    !sourceQuestion ||
    !recheckQuestion ||
    sourceQuestion.id !== source.questionId ||
    recheckQuestion.id !== recheck.questionId ||
    sourceQuestion.linkedRecheckQuestionId !== recheckQuestion.id ||
    source.position >= recheck.position ||
    questionDelivery(sourceQuestion) !== "main" ||
    questionDelivery(recheckQuestion) !== "recheck" ||
    questionPurpose(sourceQuestion) === "opinion" ||
    questionPurpose(recheckQuestion) === "opinion" ||
    !QUESTION_TYPE_REGISTRY[sourceQuestion.type].supportsRecovery ||
    !QUESTION_TYPE_REGISTRY[recheckQuestion.type].supportsRecovery
  )
    return null;
  return {
    roundId: sourceRoundId,
    questionId: sourceQuestion.id,
    diagnosticPrompt: sourceQuestion.prompt,
    explanation: sourceQuestion.explanation,
    revealed: source.revealedAtMs != null,
  };
}

export function liveRecoveryDiagnostic(
  source: NonNullable<ReturnType<typeof liveRecoverySource>>,
  sourceRevealRecorded = false,
) {
  return {
    diagnosticPrompt: source.diagnosticPrompt,
    ...(source.explanation && (source.revealed || sourceRevealRecorded)
      ? { diagnosticExplanation: source.explanation }
      : {}),
  };
}

export function freezeLiveRecovery(
  state: GameState,
  sourceRoundId: string,
  recheckRoundId: string,
  answers: readonly AnswerCorrectness[],
): FrozenLiveRecovery {
  const eligibleAnswers = answers.filter((answer) => {
    const participant = state.participants[answer.participantId];
    return participant && !participant.kicked;
  });
  const { pairedParticipantIds, recoveredParticipantIds } = pairedRecovery(
    eligibleAnswers,
    sourceRoundId,
    recheckRoundId,
  );
  if (!pairedParticipantIds.length) return { roundId: recheckRoundId, status: "unavailable" };
  if (pairedParticipantIds.length < LIVE_RECOVERY_MIN_PAIRED_RESPONSES)
    return { roundId: recheckRoundId, status: "withheld" };
  return {
    roundId: recheckRoundId,
    status: "measured",
    pairedParticipantIds,
    recovered: recoveredParticipantIds.size,
  };
}
