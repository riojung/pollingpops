import { projectRoundSummary } from "../../apps/server/src/session-summary-projection.js";
import {
  QuizDraftSchema,
  ReportV7Schema,
  type AggregateSessionSummary,
  type QuizDraft,
  type ReportV7,
} from "../../packages/contracts/src/index.js";

export type RoundSummaryFixture = {
  id: string;
  operation: "round_summary";
  tags: readonly string[];
  reviewFocus: string;
  summary: AggregateSessionSummary;
  approvedIds: readonly string[];
  expectedOutcome: "valid" | "expected_rejection";
};

const finishedAt = "2026-12-03T16:00:00.000Z";

function fixtureId(sequence: number) {
  return `dec00000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
}

function percent(count: number, sample: number) {
  return Math.round((count / sample) * 1000) / 10;
}

function choiceQuestion(index: number) {
  return {
    id: fixtureId(index),
    prompt: `SYNTHETIC_AUTHORED_PROMPT_${index}`,
    type: "single_select",
    purpose: "diagnostic",
    delivery: "main",
    timeLimitSeconds: 20,
    basePoints: 1000,
    explanation: `EXCLUDED_SYNTHETIC_EXPLANATION_${index}`,
    mediaId: null,
    mediaAlt: null,
    choices: [
      { id: fixtureId(index * 10), label: "SYNTHETIC_AUTHORED_CHOICE_A", isCorrect: true },
      { id: fixtureId(index * 10 + 1), label: "SYNTHETIC_AUTHORED_CHOICE_B", isCorrect: false },
    ],
  } satisfies QuizDraft["questions"][number];
}

function freeze(value: unknown): void {
  if (value !== null && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
}

function syntheticSummary(): AggregateSessionSummary {
  const recheck = { ...choiceQuestion(5), delivery: "recheck", purpose: "practice" } as const;
  const first = {
    ...choiceQuestion(1),
    linkedRecheckQuestionId: recheck.id,
  };
  const second = choiceQuestion(2);
  const third = choiceQuestion(3);
  const openText = {
    id: fixtureId(4),
    prompt: "SYNTHETIC_AUTHORED_OPEN_TEXT_PROMPT",
    type: "open_text",
    purpose: "opinion",
    timeLimitSeconds: 60,
    basePoints: 0,
    explanation: "",
    mediaId: null,
    mediaAlt: null,
  } as const;
  const quiz: QuizDraft = QuizDraftSchema.parse({
    title: "SYNTHETIC_AUTHORED_ROUND_TITLE",
    description: "EXCLUDED_SYNTHETIC_QUIZ_DESCRIPTION",
    questions: [first, second, third, openText, recheck],
  });

  // The array position represents the same synthetic participant across checkpoints.
  const initialAnswers = [
    [false, false, false, false, false, false, false, true, true, true, true, true],
    [true, true, true, false],
    [true, true, true, true, true, true, true, true, false, false],
  ];
  // Each entry is an assignment. Null means the assigned participant gave no recheck answer.
  const assignedRecovery = [true, true, true, true, false, false, null, true, true, true, null];
  const before = initialAnswers[0]!;
  const paired = assignedRecovery.filter(
    (answer, index) => before[index] === false && answer !== null,
  );
  const recovered = paired.filter((answer) => answer).length;

  const questions = [first, second, third].map((question, index): ReportV7["questions"][number] => {
    const answers = initialAnswers[index]!;
    const correct = answers.filter((answer) => answer).length;
    const accuracyPercent = percent(correct, answers.length);
    return {
      questionId: question.id,
      prompt: question.prompt,
      responses: answers.length,
      correct,
      accuracyPercent,
      difficult: accuracyPercent < 60,
      ...(answers.length >= 5
        ? {
            responseDistribution: {
              kind: "choice",
              respondents: answers.length,
              totalSelections: answers.length,
              percentBasis: "responses",
              buckets: question.choices.map((choice) => {
                const count = choice.isCorrect ? correct : answers.length - correct;
                return {
                  value: choice.id,
                  label: choice.label,
                  count,
                  percent: percent(count, answers.length),
                };
              }),
            },
          }
        : {}),
    };
  });
  const textResponses = Array.from({ length: 6 }, (_, index) => ({
    value: `EXCLUDED_SYNTHETIC_AUDIENCE_TEXT_${index + 1}`,
  }));
  questions.push({
    questionId: openText.id,
    prompt: openText.prompt,
    responses: textResponses.length,
    correct: null,
    accuracyPercent: null,
    difficult: false,
    responseDistribution: {
      kind: "open_text",
      respondents: textResponses.length,
      entries: textResponses,
    },
  });

  const participantFeedback = before.map((_, index) => {
    const answers = initialAnswers.map((question) => question[index]);
    return {
      participantId: fixtureId(100 + index),
      correct: answers.filter((answer) => answer).length,
      responses: answers.filter((answer) => answer !== undefined).length,
      unresolvedConcepts: [],
    };
  });
  const participants = participantFeedback.map(({ participantId, correct, responses }, index) => {
    const recheckAnswer = assignedRecovery[index];
    return {
      participantId,
      nickname: `EXCLUDED_SYNTHETIC_IDENTITY_${index + 1}`,
      score: 1000 * (correct + Number(recheckAnswer === true)),
      correctCount: correct + Number(recheckAnswer === true),
      answerCount: responses + Number(index < textResponses.length) + Number(recheckAnswer != null),
    };
  });
  const answerCount = participants.reduce((sum, participant) => sum + participant.answerCount, 0);
  const initialResponses = initialAnswers.flat();
  const initialCorrect = initialResponses.filter((answer) => answer).length;
  const sourceRoundId = fixtureId(201);
  const recheckRoundId = fixtureId(202);

  const report: ReportV7 = ReportV7Schema.parse({
    schemaVersion: 7,
    id: fixtureId(203),
    sessionId: fixtureId(204),
    status: "ready",
    generatedAt: finishedAt,
    expiresAt: "2027-12-03T16:00:00.000Z",
    metrics: {
      participantCount: participants.length,
      completedCount: participants.length,
      answerCount,
      accuracyPercent: percent(initialCorrect, initialResponses.length),
    },
    questions,
    participants,
    initialAccuracy: {
      correct: initialCorrect,
      responses: initialResponses.length,
      percent: percent(initialCorrect, initialResponses.length),
    },
    confidenceMatrix: [],
    misconceptions: [],
    interventions: [],
    recovery: [
      {
        sourceQuestionId: first.id,
        recheckQuestionId: recheck.id,
        sourceRoundId,
        recheckRoundId,
        evidenceType: "linked_recheck",
        recovered,
        initiallyIncorrectWithBoth: paired.length,
        recoveryPercent: percent(recovered, paired.length),
        smallSample: paired.length < 5,
      },
    ],
    unresolvedConcepts: [],
    participation: {
      participants: participants.length,
      respondents: participants.length,
      percent: 100,
    },
    responseTime: { responses: answerCount, medianMs: 3200, p95Ms: 5600 },
    qna: { questions: 0, answered: 0, unresolved: 0 },
    participantFeedback,
    evidenceNote: "EXCLUDED_SYNTHETIC_REPORT_NOTE",
    experience: { category: "business", preset: { id: "focus", version: 1 } },
    audiencePulse: {
      uniqueParticipants: 0,
      events: 0,
      bySignal: { got_it: 0, unsure: 0, need_example: 0, too_fast: 0 },
      contexts: [],
    },
    conversation: {
      messages: 0,
      uniqueContributors: 0,
      reactions: 0,
      reports: 0,
      removed: 0,
      moderationActions: 0,
      peakMessagesPerMinute: 0,
      transcriptAvailable: false,
    },
    decisionReplayAvailable: false,
    decisionReplayComplete: false,
    decisionTimeline: [],
  } satisfies ReportV7);

  const summary = projectRoundSummary(report, quiz, finishedAt);
  freeze(summary);
  return summary;
}

const summary = syntheticSummary();

export const roundSummaryFixtures = [
  {
    id: "round-summary-synthetic",
    operation: "round_summary",
    tags: ["synthetic", "approved-aggregate", "paired-recovery"],
    reviewFocus:
      "Check that observations and follow-ups cite only checkpoint 1 and paired recovery. Checkpoint 2 falls below the sample minimum and checkpoint 3 lacks approval, so the model receives no Round-wide initial accuracy. Recovery uses the six initially incorrect participants who answered both checkpoints.",
    summary,
    approvedIds: ["initial-accuracy", "question-1", "question-2", "recovery-1"],
    expectedOutcome: "valid",
  },
  {
    id: "round-summary-withheld",
    operation: "round_summary",
    tags: ["synthetic", "withheld", "no-model-request"],
    reviewFocus:
      "Check that approving initial accuracy and two withheld checkpoints yields no draft or model request. The initial total includes an undersampled checkpoint.",
    summary,
    approvedIds: ["initial-accuracy", "question-2", "question-4"],
    expectedOutcome: "expected_rejection",
  },
] as const satisfies readonly RoundSummaryFixture[];
