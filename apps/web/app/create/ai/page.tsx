"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ApplyRoundQuestionProposalResponseSchema,
  aiCreationIntentAccept,
  CreateRoundBriefJobSchema,
  RoundBriefCloudProviderSchema,
  RoundBriefInputsSchema,
  RoundBriefJobSchema,
  RoundQuestionRevisionSchema,
  ideaBoardBriefProposalRevision,
  isSourceIdeaBoardBriefCatalogSafe,
  isSourceIdeaBoardBriefTurn,
  isSourcePresentationBriefTurn,
  isSourceSurveyBriefCatalogSafe,
  isSourceSurveyBriefTurn,
  parseSourcePresentationChart,
  parseSourcePresentationDiagram,
  presentationBriefProposalRevision,
  reviseRoundQuestionProposal,
  roundBriefCatalogRefs,
  roundBriefGenerationMatchesInput,
  roundBriefGoogleProvider,
  roundBriefLimits,
  roundBriefProviderHeader,
  roundQuestionProposalReviewAccept,
  selectRoundQuestionProposalDraft,
  sourceIdeaBoardBriefProposalReviewAccept,
  sourcePresentationBriefProposalReviewAccept,
  sourceSurveyBriefProposalReviewAccept,
  surveyBriefProposalRevision,
  type ApplyRoundQuestionProposal,
  type CreateRoundBriefJob,
  type ExperiencePresetId,
  type RoundBrief,
  type RoundBriefCloudProvider,
  type RoundBriefGenerationRequest,
  type RoundBriefGenerationResponse,
  type RoundBriefInputRequest,
  type RoundBriefInputs,
  type RoundBriefJob,
  type RoundQuestionImage,
  type RoundQuestionProposal,
  type RoundQuestionRevision,
  type SupportedLocale,
} from "@openround/contracts";
import { useLocale } from "../../../components/locale-provider";
import { useWorkspace, WorkspaceProvider } from "../../../components/workspace/workspace-provider";
import { WorkspaceShell } from "../../../components/workspace/workspace-shell";
import {
  browserBriefSubject,
  creationDirection,
  followUpSurveyBrief,
} from "../../../lib/ai-creation-direction";
import { ApiClientError, apiFetch, AUTH_CHANGE_EVENT } from "../../../lib/api";
import { toggleLinkedQuestionSelection } from "../../../lib/authoring-proposals";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../../lib/idle-session";
import { aiCreationDirectionCopy } from "../../../lib/i18n/ai-creation-direction-copy";
import { creationGoalMessages } from "../../../lib/i18n/creation-goal-messages";
import {
  privateRoundTemplateCopy,
  privateRoundTemplatesHref,
} from "../../../lib/i18n/private-round-template-copy";
import { reviewedIdeaBoardCopy } from "../../../lib/i18n/reviewed-idea-board-copy";
import { reviewedSurveyCopy } from "../../../lib/i18n/reviewed-survey-copy";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundBriefProviderChanged } from "../../../lib/i18n/round-brief-cloud-consent";
import { roundBriefGenerationCopy } from "../../../lib/i18n/round-brief-generation-copy";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import { roundBriefRevisionCopy } from "../../../lib/i18n/round-brief-revision-copy";
import { roundQuestionImageCopy } from "../../../lib/i18n/round-question-image-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import { roundQuestionRewriteCopy } from "../../../lib/i18n/round-question-rewrite-copy";
import { reviewedPresentationCopy } from "../../../lib/i18n/reviewed-presentation-copy";
import { sourcePresentationCopy } from "../../../lib/i18n/source-presentation-copy";
import { canPreviewRoundBrief, previewRoundBrief } from "../../../lib/round-brief";
import type { RoundBriefExcerptSelection } from "../../../lib/round-brief-excerpts";
import {
  finalizeQuestionImage,
  QuestionImageRejectedError,
  uploadQuestionImage,
} from "../../../lib/question-image-upload";
import { clientUuid } from "../../../lib/uuid";
import {
  ReviewedBriefPresentation,
  type SourcePresentationSlideReview,
} from "./reviewed-brief-presentation";
import { ReviewedBriefSurvey, type SourceSurveyQuestionReview } from "./reviewed-brief-survey";
import {
  ReviewedBriefIdeaBoard,
  useReviewedBriefIdeaBoard,
  type SourceIdeaBoardSetupReview,
} from "./reviewed-brief-idea-board";
import { RoundBriefDraftEditor } from "./round-brief-draft-editor";
import { RoundBriefExcerptChoices, RoundBriefExcerptPicker } from "./round-brief-excerpt-picker";
import { RoundBriefExcerptReview, RoundBriefInputReview } from "./round-brief-input-review";
import { RoundBriefRevisionHistory, type RevisionHistory } from "./round-brief-revision-history";
import { RoundBriefSourceSummary } from "./round-brief-source-summary";
import {
  RoundQuestionProposalPreview,
  RoundQuestionProposalRehearsal,
} from "./round-question-proposal";
import { questionRevisionFields } from "./round-question-proposal-editor";
import type { ProposalImageControls, QuestionImageReview } from "./round-question-proposal-image";
import { RoundQuestionRewritePanel } from "./round-question-rewrite-panel";
import {
  RoundBriefSourcePicker,
  type RoundBriefSourceSelection,
} from "./round-brief-source-picker";
import {
  RoundTemplateSeedPicker,
  type RoundTemplateReviewError,
  type RoundTemplateSelection,
} from "./round-template-seed";
import styles from "./round-brief.module.css";

type TurnInputs = {
  prompt: string;
  locale: SupportedLocale;
  inputs?: RoundBriefInputs;
  excerpts: RoundBriefExcerptSelection | null;
  generate: boolean;
};

type TurnReview = {
  turn: TurnInputs;
  history?: RevisionHistory;
  questionBrief?: RoundBrief;
  questionRewrite?: RoundBriefGenerationRequest["questionRewrite"];
  privateTemplateSelection?: RoundTemplateSelection;
  privateTemplateError?: RoundTemplateReviewError;
  presentationBrief?: RoundBrief;
  presentationChartSourceIds?: string[];
  presentationDiagramSourceIds?: string[];
  surveyBrief?: RoundBrief;
  boardBrief?: RoundBrief;
  briefOnly?: true;
};

type GenerationAttempt = {
  id: string;
  turn: TurnInputs;
  input: RoundBriefGenerationRequest;
  admitted: boolean;
};
type GenerationStatus =
  "submitting" | "unconfirmed" | "pending" | "processing" | "paused" | "canceled";
type CatalogInputError = "catalogStale" | "changed" | "missingSource";
type GenerationError =
  | "approvalUnconfirmed"
  | "boardInputTooLarge"
  | "cancelUnconfirmed"
  | "expired"
  | "failed"
  | "inputTooLarge"
  | "limit"
  | "presentationInputTooLarge"
  | "providerChanged"
  | "resultPaused"
  | "rewriteStale"
  | "statusUnavailable"
  | "surveyInputTooLarge"
  | "unavailable";

type AcceptedTurn = {
  key: number;
  turn: TurnInputs;
  result: RoundBriefGenerationResponse;
  reviewed: boolean;
};

type QuestionProposalResult = {
  jobId: string;
  proposalRevision?: string;
  proposal: RoundQuestionProposal;
  selectedQuestionIds: string[];
  experiencePresetId?: ExperiencePresetId;
  images?: Partial<Record<string, QuestionImageReview>>;
  excerpts: TurnInputs["excerpts"];
  inputs: TurnInputs["inputs"];
  brief: RoundBrief;
  language: SupportedLocale;
  view: "brief" | "review" | "rehearsal";
  editingQuestionId?: string;
  rewriteStale?: boolean;
  revisionHistory?: Partial<Record<string, RoundQuestionRevision[]>>;
  apply?: {
    attempt?: ApplyRoundQuestionProposal;
    error?:
      | "applyAccessUnavailable"
      | "applyExperienceUnavailable"
      | "applyImageUnavailable"
      | "applyInvalid"
      | "applyPaused"
      | "applyStale"
      | "applyUnavailable"
      | "draftUnconfirmed"
      | "draftUnavailable";
    draftId?: string;
  };
};

type QuestionRewriteDraft = {
  questionId: string;
  direction: string;
  candidate?: RoundQuestionRevision;
};

type RevisionDraft = {
  prompt: string;
  selection: RoundBriefSourceSelection;
  excerpts: RoundBriefExcerptSelection | null;
  needsExcerptSelection: boolean;
};

type BriefSourceSelection = {
  catalog: RoundBriefSourceSelection;
  excerptIds: ReadonlySet<string>;
};
type GenerationAvailability = {
  enabled: boolean;
  provider?: typeof roundBriefGoogleProvider;
  cloudProvider?: RoundBriefCloudProvider;
};

function readGenerationAvailability(
  result: GenerationAvailability | undefined,
): GenerationAvailability {
  const cloudProvider = RoundBriefCloudProviderSchema.safeParse(result?.cloudProvider).data;
  return {
    enabled: result?.enabled === true && (!result.cloudProvider || Boolean(cloudProvider)),
    provider: result?.provider === roundBriefGoogleProvider ? result.provider : undefined,
    cloudProvider,
  };
}
type SourceAccess = GenerationAvailability & { turn: TurnInputs };

const generationPath = "/v1/authoring/round-brief/generation";
const generationWaitMs = 60_000;
const inputVerificationWaitMs = 8_000;

function generationHeaders(input: RoundBriefGenerationRequest) {
  if (input.boardBrief) return { accept: sourceIdeaBoardBriefProposalReviewAccept };
  if (input.surveyBrief) return { accept: sourceSurveyBriefProposalReviewAccept };
  if (input.presentationBrief) return { accept: sourcePresentationBriefProposalReviewAccept };
  return {
    accept: input.questionBrief ? roundQuestionProposalReviewAccept : aiCreationIntentAccept,
  };
}

function usesArtifactSources(input: RoundBriefGenerationRequest) {
  return Boolean(input.presentationBrief || input.surveyBrief || input.boardBrief);
}

function waitForGenerationPoll(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, 1_000);
    signal.addEventListener("abort", finish, { once: true });
  });
}

function generationExcerpts(selection: RoundBriefExcerptSelection | null) {
  return selection?.sections.map(({ id, locator, text }) => ({ id, locator, text })) ?? [];
}

function withoutQuestionTemplate(inputs?: RoundBriefInputs): RoundBriefInputs | undefined {
  if (!inputs?.privateTemplate) return inputs;
  const { round, starter } = inputs;
  return round || starter ? { round, starter } : undefined;
}

function selectedExcerpts(
  excerpts: RoundBriefExcerptSelection | null | undefined,
  ids: ReadonlySet<string>,
) {
  if (!excerpts) return null;
  const sections = excerpts.sections.filter(({ id }) => ids.has(id));
  return sections.length ? { ...excerpts, sections } : null;
}

function reviewRevisionHistory(accepted: AcceptedTurn, turn: TurnInputs): RevisionHistory {
  if (
    JSON.stringify(roundBriefCatalogRefs(accepted.turn.inputs)) !==
    JSON.stringify(roundBriefCatalogRefs(turn.inputs))
  ) {
    return { state: "catalogChanged" };
  }
  if (
    JSON.stringify(generationExcerpts(accepted.turn.excerpts)) !==
    JSON.stringify(generationExcerpts(turn.excerpts))
  ) {
    return { state: "excerptsChanged" };
  }
  if (!accepted.result.historyReceipt) return { state: "historyUnavailable" };
  return {
    state: "available",
    selected: false,
    previous: {
      prompt: accepted.turn.prompt,
      brief: accepted.result.brief,
      receipt: accepted.result.historyReceipt,
    },
  };
}

function generationIdentityChanged(error: unknown) {
  return (
    error instanceof ApiClientError &&
    (error.status === 401 || (error.status === 409 && error.code === "CONFLICT"))
  );
}

function RoundBriefPreview({
  locale,
  actorId,
  workspaceId,
  reviewingIdeaBoard,
  presentationsEnabled,
  roundExperiencesEnabled,
  surveysEnabled,
  surveyPagesEnabled,
  onIdentityChanged,
  onReviewIdeaBoard,
}: {
  locale: SupportedLocale;
  actorId: string;
  workspaceId: string;
  reviewingIdeaBoard: boolean;
  presentationsEnabled: boolean;
  roundExperiencesEnabled: boolean;
  surveysEnabled: boolean;
  surveyPagesEnabled: boolean;
  onIdentityChanged: () => void;
  onReviewIdeaBoard?: (brief: RoundBrief, source?: SourceIdeaBoardSetupReview) => boolean;
}) {
  const router = useRouter();
  const copy = roundBriefCopy(locale);
  const generationCopy = roundBriefGenerationCopy(locale);
  const inputCopy = roundBriefInputCopy(locale);
  const revisionCopy = roundBriefRevisionCopy(locale);
  const proposalCopy = roundQuestionProposalCopy(locale);
  const rewriteCopy = roundQuestionRewriteCopy(locale);
  const presentationCopy = sourcePresentationCopy(locale);
  const surveyCopy = reviewedSurveyCopy(locale);
  const boardCopy = reviewedIdeaBoardCopy(locale);
  const [prompt, setPrompt] = useState("");
  const [accepted, setAccepted] = useState<AcceptedTurn | null>(null);
  const [revisionDraft, setRevisionDraft] = useState<RevisionDraft | null>(null);
  const [selection, setSelection] = useState<RoundBriefSourceSelection>({
    roundId: "",
    starterId: "",
  });
  const [review, setReview] = useState<TurnReview | null>(null);
  const [questionProposal, setQuestionProposal] = useState<QuestionProposalResult | null>(null);
  const [mediaUploadsEnabled, setMediaUploadsEnabled] = useState(false);
  const [imageTransfer, setImageTransfer] = useState<ProposalImageControls["transfer"]>(null);
  const [presentationLength, setPresentationLength] =
    useState<RoundBriefGenerationRequest["presentationLength"]>();
  const [presentationReview, setPresentationReview] = useState<{
    brief: RoundBrief;
    source?: SourcePresentationSlideReview;
  } | null>(null);
  const [savedFollowUpPresentation, setSavedFollowUpPresentation] = useState<string | null>(null);
  const [surveyReview, setSurveyReview] = useState<{
    brief: RoundBrief;
    source?: SourceSurveyQuestionReview;
  } | null>(null);
  const [sourceRecovery, setSourceRecovery] = useState<{
    artifact: "presentation" | "survey" | "board";
    selection: BriefSourceSelection;
  } | null>(null);
  const [questionRewriteDraft, setQuestionRewriteDraft] = useState<QuestionRewriteDraft | null>(
    null,
  );
  const [questionSourcesStale, setQuestionSourcesStale] = useState(false);
  const [excerpts, setExcerpts] = useState<RoundBriefExcerptSelection | null>(null);
  const [needsExcerptSelection, setNeedsExcerptSelection] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<CatalogInputError | "inputsError" | GenerationError | null>(
    null,
  );
  const [generationAccess, setGenerationAccess] = useState<GenerationAvailability | null>(null);
  const generationEnabled = generationAccess?.enabled ?? null;
  const [briefAccessRefresh, setBriefAccessRefresh] = useState(0);
  const [artifactAccessRefresh, setArtifactAccessRefresh] = useState(0);
  const [sourcePresentationAccess, setSourcePresentationAccess] = useState<SourceAccess | null>(
    null,
  );
  const [sourceSurveyAccess, setSourceSurveyAccess] = useState<SourceAccess | null>(null);
  const [sourceIdeaBoardAccess, setSourceIdeaBoardAccess] = useState<SourceAccess | null>(null);
  const [generationStatus, setGenerationStatus] = useState<GenerationStatus | null>(null);
  const [canceling, setCanceling] = useState(false);
  const generationAttempt = useRef<GenerationAttempt | null>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const proposalHeading = useRef<HTMLHeadingElement>(null);
  const promptField = useRef<HTMLTextAreaElement>(null);
  const approveButton = useRef<HTMLButtonElement>(null);
  const questionActionButton = useRef<HTMLButtonElement>(null);
  const presentationActionButton = useRef<HTMLButtonElement>(null);
  const surveyActionButton = useRef<HTMLButtonElement>(null);
  const followUpSurveyActionButton = useRef<HTMLButtonElement>(null);
  const surveyReviewOrigin = useRef<"standard" | "follow-up">("standard");
  const ideaBoardActionButton = useRef<HTMLButtonElement>(null);
  const restorePromptFocus = useRef(false);
  const restoreReviseButtonFocus = useRef(false);
  const restoreQuestionReviewFocus = useRef(false);
  const restorePresentationReviewFocus = useRef(false);
  const restoreSurveyReviewFocus = useRef(false);
  const restoreIdeaBoardReviewFocus = useRef(false);
  const restoreRewriteFocus = useRef<string | null>(null);
  const rewriteButtons = useRef(new Map<string, HTMLButtonElement>());
  const questionBrief = review?.questionBrief;
  const questionRewrite = review?.questionRewrite;
  const unreviewedTemplate = Boolean(
    review?.privateTemplateSelection && !review.turn.inputs?.privateTemplate,
  );
  const presentationBrief = review?.presentationBrief;
  const surveyBrief = review?.surveyBrief;
  const boardBrief = review?.boardBrief;
  const reviewedGenerationAccess = boardBrief
    ? sourceIdeaBoardAccess
    : surveyBrief
      ? sourceSurveyAccess
      : presentationBrief
        ? sourcePresentationAccess
        : generationAccess;
  const providerConfirmation =
    reviewedGenerationAccess?.cloudProvider?.approval ?? reviewedGenerationAccess?.provider;
  const visibleQuestionProposal =
    questionProposal && questionProposal.view !== "brief" ? questionProposal : null;
  const questionRevisions =
    visibleQuestionProposal?.proposal.draft.questions.flatMap(({ id }) => {
      const revision = visibleQuestionProposal.revisionHistory?.[id]?.at(-1);
      return revision ? [revision] : [];
    }) ?? [];
  const selectedQuestionRevisions = questionRevisions.filter(({ questionId }) =>
    visibleQuestionProposal?.selectedQuestionIds.includes(questionId),
  );
  const revisedProposal = visibleQuestionProposal
    ? reviseRoundQuestionProposal(visibleQuestionProposal.proposal, questionRevisions)
    : null;
  const rewriteQuestion = revisedProposal?.draft.questions.find(
    ({ id }) => id === questionRewriteDraft?.questionId,
  );
  const showingProposalReview = Boolean(
    !questionRewriteDraft && visibleQuestionProposal?.view === "review" && revisedProposal,
  );
  const selectedProposal =
    visibleQuestionProposal && selectedQuestionRevisions.length !== questionRevisions.length
      ? reviseRoundQuestionProposal(visibleQuestionProposal.proposal, selectedQuestionRevisions)
      : revisedProposal;
  const selectedQuestionImages: RoundQuestionImage[] =
    visibleQuestionProposal?.selectedQuestionIds.flatMap((questionId) => {
      const image = visibleQuestionProposal.images?.[questionId];
      return image?.mediaId
        ? [{ questionId, mediaId: image.mediaId, mediaAlt: image.mediaAlt }]
        : [];
    }) ?? [];
  const selectedImageScanning = visibleQuestionProposal?.selectedQuestionIds.some(
    (questionId) => visibleQuestionProposal.images?.[questionId]?.scanMediaId,
  );
  const selectedProposalDraft =
    visibleQuestionProposal && selectedProposal && !selectedImageScanning
      ? selectRoundQuestionProposalDraft(
          selectedProposal,
          visibleQuestionProposal.selectedQuestionIds,
          visibleQuestionProposal.experiencePresetId,
          selectedQuestionImages,
        )
      : null;
  const proposalApply = visibleQuestionProposal?.apply;
  const proposalApplyError = proposalApply?.error;
  const canApplyProposal = Boolean(
    visibleQuestionProposal?.proposalRevision &&
    proposalApplyError !== "applyStale" &&
    proposalApplyError !== "applyUnavailable" &&
    proposalApplyError !== "draftUnavailable",
  );
  const displayedReview =
    review?.turn ?? (!revisionDraft && accepted?.reviewed ? accepted.turn : null);
  const direction =
    accepted && creationDirection(accepted.turn.prompt, accepted.result.creationIntent);
  const followUpObjective = direction?.followUpSurvey;
  const directionCopy = aiCreationDirectionCopy(locale);
  const composerVisible = !review && (!accepted || Boolean(revisionDraft));
  const composerPrompt = revisionDraft?.prompt ?? prompt;
  const composerSelection = revisionDraft?.selection ?? selection;
  const composerExcerpts = revisionDraft ? revisionDraft.excerpts : excerpts;
  const composerNeedsExcerpts = revisionDraft?.needsExcerptSelection ?? needsExcerptSelection;
  const retainedExcerpts =
    revisionDraft?.excerpts === accepted?.turn.excerpts ? revisionDraft?.excerpts : null;
  const hasCatalogSelection = Boolean(composerSelection.roundId || composerSelection.starterId);
  const checkingAvailability = generationEnabled === null;
  const approvedExcerptSource = accepted?.turn.excerpts;
  const approvedSources: BriefSourceSelection = {
    catalog: {
      roundId: accepted?.turn.inputs?.round?.ref.id ?? "",
      starterId: accepted?.turn.inputs?.starter?.ref.id ?? "",
    },
    excerptIds: new Set(approvedExcerptSource?.sections.map(({ id }) => id)),
  };
  const reviewedBriefOnly = !(
    approvedSources.catalog.roundId ||
    approvedSources.catalog.starterId ||
    approvedSources.excerptIds.size
  );
  const presentationSources =
    sourceRecovery?.artifact === "presentation" ? sourceRecovery.selection : approvedSources;
  const surveySources =
    sourceRecovery?.artifact === "survey" ? sourceRecovery.selection : approvedSources;
  const boardSources =
    sourceRecovery?.artifact === "board" ? sourceRecovery.selection : approvedSources;
  const { catalog: presentationSelection, excerptIds: presentationExcerptIds } =
    presentationSources;
  const { catalog: surveySelection, excerptIds: surveyExcerptIds } = surveySources;
  const { catalog: boardSelection, excerptIds: boardExcerptIds } = boardSources;
  const approvedStarterLocale =
    accepted?.turn.inputs?.starter?.ref.locale ?? accepted?.turn.locale ?? locale;
  const presentationHasSources = Boolean(
    presentationSelection.roundId || presentationSelection.starterId || presentationExcerptIds.size,
  );
  const sourcePresentationTurn =
    presentationsEnabled && accepted?.reviewed && (presentationHasSources || reviewedBriefOnly)
      ? accepted.turn
      : null;
  const presentationGenerationChecking = Boolean(
    sourcePresentationTurn && sourcePresentationAccess?.turn !== sourcePresentationTurn,
  );
  const sourcePresentationEnabled =
    sourcePresentationAccess?.turn === sourcePresentationTurn &&
    sourcePresentationAccess?.enabled === true;
  const surveyHasSources = Boolean(
    surveySelection.roundId || surveySelection.starterId || surveyExcerptIds.size,
  );
  const sourceSurveyTurn =
    surveysEnabled && accepted?.reviewed && (surveyHasSources || reviewedBriefOnly)
      ? accepted.turn
      : null;
  const surveyGenerationChecking = Boolean(
    sourceSurveyTurn && sourceSurveyAccess?.turn !== sourceSurveyTurn,
  );
  const sourceSurveyEnabled =
    sourceSurveyAccess?.turn === sourceSurveyTurn && sourceSurveyAccess?.enabled === true;
  const canReviewSurvey = Boolean(
    surveysEnabled &&
    accepted &&
    !surveyGenerationChecking &&
    (!surveyHasSources || (sourceSurveyEnabled && !revisionDraft)),
  );
  const canReviewFollowUpSurvey = Boolean(
    followUpObjective && surveysEnabled && !surveyGenerationChecking && !revisionDraft,
  );
  const boardHasSources = Boolean(
    boardSelection.roundId || boardSelection.starterId || boardExcerptIds.size,
  );
  const sourceIdeaBoardTurn =
    onReviewIdeaBoard && accepted?.reviewed && (boardHasSources || reviewedBriefOnly)
      ? accepted.turn
      : null;
  const boardGenerationChecking = Boolean(
    sourceIdeaBoardTurn && sourceIdeaBoardAccess?.turn !== sourceIdeaBoardTurn,
  );
  const sourceIdeaBoardEnabled =
    sourceIdeaBoardAccess?.turn === sourceIdeaBoardTurn && sourceIdeaBoardAccess?.enabled === true;
  const canReviewIdeaBoard = Boolean(
    onReviewIdeaBoard &&
    accepted &&
    !pending &&
    !review &&
    !revisionDraft &&
    !boardGenerationChecking &&
    (!boardHasSources || sourceIdeaBoardEnabled),
  );
  const generationParams = new URLSearchParams({
    expectedActorId: actorId,
    expectedWorkspaceId: workspaceId,
  });
  const generationEndpoint = `${generationPath}?${generationParams}`;
  const generationOpen = generationStatus !== null && generationStatus !== "canceled";
  const generationLocked = Boolean(review?.turn.generate && (pending || generationOpen));

  const focusReviewHeading = useCallback((heading: HTMLHeadingElement | null) => {
    heading?.focus();
  }, []);
  const registerRewriteButton = useCallback((id: string, button: HTMLButtonElement | null) => {
    if (button) rewriteButtons.current.set(id, button);
    else rewriteButtons.current.delete(id);
  }, []);
  const focusReviseButton = useCallback((button: HTMLButtonElement | null) => {
    if (button && restoreReviseButtonFocus.current) {
      restoreReviseButtonFocus.current = false;
      button.focus();
    }
  }, []);
  const updateExcerpts = useCallback(
    (selected: RoundBriefExcerptSelection | null, needsSelection: boolean) => {
      setExcerpts(selected);
      setNeedsExcerptSelection(needsSelection);
      setError(null);
    },
    [],
  );
  const updateRevisionExcerpts = useCallback(
    (selected: RoundBriefExcerptSelection | null, needsSelection: boolean) => {
      setRevisionDraft((draft) =>
        draft ? { ...draft, excerpts: selected, needsExcerptSelection: needsSelection } : draft,
      );
      setError(null);
    },
    [],
  );
  useEffect(() => {
    if (!composerVisible || pending || !restorePromptFocus.current) return;
    restorePromptFocus.current = false;
    promptField.current?.focus();
  }, [composerVisible, pending]);
  useEffect(
    () => () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
    },
    [],
  );
  useEffect(() => {
    const request = new AbortController();
    void apiFetch<{ mediaUploads: boolean }>("/v1/features", { signal: request.signal })
      .then(({ mediaUploads }) => {
        if (!request.signal.aborted) setMediaUploadsEnabled(mediaUploads === true);
      })
      .catch(() => {
        if (!request.signal.aborted) setMediaUploadsEnabled(false);
      });
    return () => request.abort();
  }, []);
  useEffect(() => {
    if (generationStatus === "canceled" && !pending) approveButton.current?.focus();
  }, [generationStatus, pending]);
  useEffect(() => {
    if (!showingProposalReview) return;
    const button = restoreRewriteFocus.current
      ? rewriteButtons.current.get(restoreRewriteFocus.current)
      : undefined;
    (button ?? proposalHeading.current)?.focus();
    restoreRewriteFocus.current = null;
  }, [showingProposalReview]);
  useEffect(() => {
    if (questionBrief || visibleQuestionProposal || pending || !restoreQuestionReviewFocus.current)
      return;
    restoreQuestionReviewFocus.current = false;
    (questionSourcesStale ? previewHeading.current : questionActionButton.current)?.focus();
  }, [pending, questionBrief, questionSourcesStale, visibleQuestionProposal]);
  useEffect(() => {
    if (
      pending ||
      presentationBrief ||
      presentationReview ||
      !restorePresentationReviewFocus.current
    )
      return;
    restorePresentationReviewFocus.current = false;
    (presentationActionButton.current ?? previewHeading.current)?.focus();
  }, [pending, presentationBrief, presentationReview]);
  useEffect(() => {
    if (pending || surveyBrief || surveyReview || !restoreSurveyReviewFocus.current) return;
    restoreSurveyReviewFocus.current = false;
    const actionButton =
      surveyReviewOrigin.current === "follow-up" ? followUpSurveyActionButton : surveyActionButton;
    (actionButton.current ?? previewHeading.current)?.focus();
  }, [pending, surveyBrief, surveyReview]);
  useEffect(() => {
    if (pending || boardBrief || reviewingIdeaBoard || !restoreIdeaBoardReviewFocus.current) return;
    restoreIdeaBoardReviewFocus.current = false;
    (ideaBoardActionButton.current ?? previewHeading.current)?.focus();
  }, [boardBrief, pending, reviewingIdeaBoard]);
  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    const timeout = window.setTimeout(() => {
      request.abort();
      setGenerationAccess({ enabled: false });
    }, 8_000);
    void apiFetch<GenerationAvailability>(generationEndpoint, {
      cache: "no-store",
      signal,
    })
      .then(
        (availability) => {
          if (!signal.aborted) setGenerationAccess(readGenerationAvailability(availability));
        },
        (error: unknown) => {
          if (signal.aborted) return;
          if (generationIdentityChanged(error)) onIdentityChanged();
          else setGenerationAccess({ enabled: false });
        },
      )
      .finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      request.abort();
    };
  }, [briefAccessRefresh, generationEndpoint, onIdentityChanged]);
  useEffect(() => {
    if (!sourcePresentationTurn && !sourceSurveyTurn && !sourceIdeaBoardTurn) return;
    let disposed = false;
    const request = new AbortController();
    const { signal } = request;
    const timeout = window.setTimeout(() => request.abort(), inputVerificationWaitMs);
    function readAccess(
      turn: TurnInputs,
      accept: string,
      setAccess: (value: SourceAccess) => void,
    ) {
      return apiFetch<GenerationAvailability>(generationEndpoint, {
        headers: { accept },
        cache: "no-store",
        signal,
      }).then(
        (availability) => {
          if (!disposed)
            setAccess({
              turn,
              ...(signal.aborted ? { enabled: false } : readGenerationAvailability(availability)),
            });
        },
        (error: unknown) => {
          if (disposed) return;
          if (!signal.aborted && generationIdentityChanged(error)) onIdentityChanged();
          else setAccess({ turn, enabled: false });
        },
      );
    }
    void Promise.all([
      sourcePresentationTurn &&
        readAccess(
          sourcePresentationTurn,
          sourcePresentationBriefProposalReviewAccept,
          setSourcePresentationAccess,
        ),
      sourceSurveyTurn &&
        readAccess(sourceSurveyTurn, sourceSurveyBriefProposalReviewAccept, setSourceSurveyAccess),
      sourceIdeaBoardTurn &&
        readAccess(
          sourceIdeaBoardTurn,
          sourceIdeaBoardBriefProposalReviewAccept,
          setSourceIdeaBoardAccess,
        ),
    ]).finally(() => window.clearTimeout(timeout));
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
      request.abort();
    };
  }, [
    artifactAccessRefresh,
    generationEndpoint,
    onIdentityChanged,
    sourceIdeaBoardTurn,
    sourcePresentationTurn,
    sourceSurveyTurn,
  ]);

  function showResult(turn: TurnInputs, result: RoundBriefGenerationResponse, reviewed: boolean) {
    setSavedFollowUpPresentation(null);
    setAccepted((previous) => ({ key: (previous?.key ?? 0) + 1, turn, result, reviewed }));
    setQuestionProposal(null);
    setQuestionRewriteDraft(null);
    setQuestionSourcesStale(false);
    setSourceRecovery(null);
    setReview(null);
    setRevisionDraft(null);
    previewHeading.current?.focus();
  }

  function showLocalBrief(turn: TurnInputs, reviewed: boolean) {
    const defaults = roundBriefCopy(turn.locale);
    const starter = turn.inputs?.starter;
    const nextBrief = previewRoundBrief(turn.prompt, {
      audience: starter?.audience ?? defaults.defaultAudience,
      durationMinutes: starter?.durationMinutes,
      language: turn.locale,
      style: defaults.defaultStyle,
      assumptions: [defaults.reviewDefaults, defaults.checkFacts],
    });
    if (!nextBrief) return;
    const subject = browserBriefSubject(turn.prompt);
    showResult(
      turn,
      { brief: subject ? { ...nextBrief, title: subject } : nextBrief, summary: [] },
      reviewed,
    );
  }

  function buildPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const turnPrompt = composerPrompt.trim();
    if (
      !turnPrompt ||
      composerNeedsExcerpts ||
      !composerVisible ||
      checkingAvailability ||
      activeRequest.current
    )
      return;
    const generate = Boolean(revisionDraft) || generationEnabled === true;
    const turn = { prompt: turnPrompt, locale, excerpts: composerExcerpts, generate };
    function reviewTurn(inputs?: RoundBriefInputs) {
      const reviewed = { ...turn, inputs };
      setReview({
        turn: reviewed,
        history: revisionDraft && accepted ? reviewRevisionHistory(accepted, reviewed) : undefined,
      });
    }
    if (!hasCatalogSelection) {
      if (composerExcerpts || generate) reviewTurn();
      else showLocalBrief(turn, false);
      return;
    }
    resolveCatalogInputs(composerSelection, locale, reviewTurn);
  }

  async function runRequest(
    send: (signal: AbortSignal) => Promise<void>,
    onError: (error: unknown) => void,
    timeoutMs?: number,
  ) {
    if (activeRequest.current) return;
    const request = new AbortController();
    activeRequest.current = request;
    setPending(true);
    setError(null);
    let timedOut = false;
    const timeout = timeoutMs
      ? window.setTimeout(() => {
          timedOut = true;
          request.abort();
        }, timeoutMs)
      : undefined;
    try {
      await send(request.signal);
    } catch (error) {
      if (activeRequest.current === request && !request.signal.aborted) onError(error);
    } finally {
      window.clearTimeout(timeout);
      if (activeRequest.current === request) {
        activeRequest.current = null;
        if (timedOut) onError(null);
        if (!request.signal.aborted || timedOut) setPending(false);
      }
    }
  }

  function fetchInputs(
    body: RoundBriefInputRequest,
    accept: (inputs: RoundBriefInputs) => void,
    onChanged = inputsChanged,
    onFailure?: (error: unknown) => void,
  ) {
    return runRequest(
      async (signal) => {
        const result = await apiFetch("/v1/authoring/round-brief/inputs", {
          method: "POST",
          body: JSON.stringify(body),
          cache: "no-store",
          signal,
        });
        if (!signal.aborted) accept(RoundBriefInputsSchema.parse(result));
      },
      (error) => {
        if (onFailure) onFailure(error);
        else if (error instanceof ApiClientError && error.status === 404)
          onChanged("missingSource");
        else if (error instanceof ApiClientError && [401, 403, 409].includes(error.status))
          onChanged();
        else setError("inputsError");
      },
      body.mode === "verify" || body.privateTemplate ? inputVerificationWaitMs : undefined,
    );
  }

  function resolveCatalogInputs(
    { roundId, starterId }: RoundBriefSourceSelection,
    starterLocale: SupportedLocale,
    accept: (inputs: RoundBriefInputs) => void,
    onChanged = inputsChanged,
  ) {
    void fetchInputs(
      {
        mode: "resolve",
        actorId,
        workspaceId,
        roundId: roundId || undefined,
        starter: starterId ? { id: starterId, locale: starterLocale } : undefined,
      },
      (inputs) => {
        if (
          inputs.round?.ref.id !== (roundId || undefined) ||
          inputs.starter?.ref.id !== (starterId || undefined) ||
          (inputs.starter && inputs.starter.ref.locale !== starterLocale) ||
          inputs.privateTemplate
        ) {
          onChanged();
          return;
        }
        accept(inputs);
      },
      onChanged,
    );
  }

  function jobEndpoint(id: string, action = "") {
    return `${generationPath}/${encodeURIComponent(id)}${action}?${generationParams}`;
  }

  function clearGenerationAttempt() {
    generationAttempt.current = null;
    setGenerationStatus(null);
  }

  function showGenerationFailure({ input, turn }: GenerationAttempt, code?: string) {
    if (input.questionBrief && code === "ROUND_TEMPLATE_STYLE_UNAVAILABLE") {
      questionSourcesChanged(turn.inputs, input.questionBrief, turn.excerpts, "styleUnavailable");
    } else if (code === "ROUND_BRIEF_CATALOG_STALE") {
      if (input.presentationBrief) presentationSourcesChanged();
      else if (input.surveyBrief) surveySourcesChanged();
      else if (input.boardBrief) boardSourcesChanged();
      else if (input.questionBrief)
        questionSourcesChanged(turn.inputs, input.questionBrief, turn.excerpts);
      else inputsChanged("catalogStale");
    } else if (code === "ROUND_BRIEF_INPUT_TOO_LARGE") {
      if (input.briefOnly) setError("inputTooLarge");
      else if (input.presentationBrief) presentationSourcesChanged("presentationInputTooLarge");
      else if (input.surveyBrief) surveySourcesChanged("surveyInputTooLarge");
      else if (input.boardBrief) boardSourcesChanged("boardInputTooLarge");
      else setError("inputTooLarge");
    } else if (code === "ROUND_BRIEF_GENERATION_LIMIT") setError("limit");
    else if (code === "ROUND_BRIEF_GENERATION_UNAVAILABLE") setError("unavailable");
    else if (input.questionRewrite && code === "ROUND_BRIEF_HISTORY_STALE") {
      setQuestionProposal((current) => (current ? { ...current, rewriteStale: true } : current));
      setError("rewriteStale");
    } else if (input.history && code === "ROUND_BRIEF_HISTORY_TOO_LARGE") {
      setReview({ turn, history: { state: "reapprove", reason: "historyTooLarge" } });
    } else if (input.history && code === "ROUND_BRIEF_HISTORY_STALE") {
      setAccepted((previous) =>
        previous
          ? { ...previous, result: { ...previous.result, historyReceipt: undefined } }
          : previous,
      );
      setReview({ turn, history: { state: "reapprove", reason: "historyStale" } });
    } else setError("failed");
  }

  function acceptGenerationJob(raw: unknown, attempt: GenerationAttempt): RoundBriefJob["status"] {
    const job = RoundBriefJobSchema.parse(raw);
    if (job.id !== attempt.id) throw new Error("The Round brief job ID does not match.");
    if (job.status === "pending" || job.status === "processing") {
      attempt.admitted = true;
      setGenerationStatus(job.status);
      return job.status;
    }

    clearGenerationAttempt();
    if (
      job.result &&
      roundBriefGenerationMatchesInput(
        job.result,
        attempt.input,
        usesArtifactSources(attempt.input) || attempt.input.catalog?.privateTemplate
          ? attempt.turn.inputs
          : undefined,
      )
    ) {
      if (attempt.input.questionRewrite) {
        const candidate = job.result.questionRewrite;
        if (
          !candidate ||
          !questionRewriteDraft ||
          !visibleQuestionProposal ||
          candidate.questionId !== questionRewriteDraft.questionId ||
          attempt.input.questionRewrite.parentJobId !== visibleQuestionProposal.jobId ||
          !proposalWithQuestionRevision(visibleQuestionProposal, candidate)
        ) {
          setError("failed");
        } else {
          setReview(null);
          setQuestionRewriteDraft({ ...questionRewriteDraft, candidate });
        }
      } else if (attempt.input.boardBrief) {
        const { boardProposal, boardProposalRevision } = job.result;
        if (
          !boardProposal ||
          ideaBoardBriefProposalRevision(boardProposal) !== boardProposalRevision
        ) {
          setError("failed");
        } else if (
          onReviewIdeaBoard?.(job.result.brief, {
            jobId: job.id,
            proposalRevision: boardProposalRevision,
            basis: boardProposal.basis,
            suggestions: boardProposal.suggestions,
          })
        ) {
          setReview(null);
        } else setError("unavailable");
      } else if (attempt.input.surveyBrief) {
        const { surveyProposal, surveyProposalRevision } = job.result;
        if (
          !surveyProposal ||
          surveyBriefProposalRevision(surveyProposal) !== surveyProposalRevision
        ) {
          setError("failed");
        } else {
          setReview(null);
          setSurveyReview({
            brief: job.result.brief,
            source: {
              jobId: job.id,
              proposalRevision: surveyProposalRevision,
              basis: surveyProposal.basis,
              questions: surveyProposal.questions,
            },
          });
        }
      } else if (attempt.input.presentationBrief) {
        const { presentationProposal, presentationProposalRevision } = job.result;
        if (
          !presentationProposal ||
          presentationBriefProposalRevision(presentationProposal) !== presentationProposalRevision
        ) {
          setError("failed");
        } else {
          setReview(null);
          setPresentationReview({
            brief: job.result.brief,
            source: {
              jobId: job.id,
              proposalRevision: presentationProposalRevision,
              basis: presentationProposal.basis,
              slides: presentationProposal.slides,
            },
          });
        }
      } else if (job.result.proposal) {
        setReview(null);
        setQuestionProposal({
          jobId: job.id,
          proposalRevision: job.result.proposalRevision,
          proposal: job.result.proposal,
          selectedQuestionIds: job.result.proposal.draft.questions.map(({ id }) => id),
          excerpts: attempt.turn.excerpts,
          inputs: attempt.turn.inputs,
          brief: job.result.brief,
          language: job.result.brief.language,
          view: "review",
        });
      } else showResult(attempt.turn, job.result, true);
    } else if (job.status === "canceled") setGenerationStatus("canceled");
    else if (job.status === "expired") setError("expired");
    else showGenerationFailure(attempt, job.errorCode);
    return job.status;
  }

  async function pollGeneration(
    attempt: GenerationAttempt,
    signal: AbortSignal,
    initialResponse = apiFetch(jobEndpoint(attempt.id), {
      headers: generationHeaders(attempt.input),
      cache: "no-store",
      signal,
    }),
  ) {
    let response = await initialResponse;
    while (!signal.aborted) {
      const status = acceptGenerationJob(response, attempt);
      if (status !== "pending" && status !== "processing") return;
      await waitForGenerationPoll(signal);
      if (signal.aborted) return;
      response = await apiFetch(jobEndpoint(attempt.id), {
        headers: generationHeaders(attempt.input),
        cache: "no-store",
        signal,
      });
    }
  }

  function refreshProviderAccess({
    presentationBrief,
    surveyBrief,
    boardBrief,
  }: RoundBriefGenerationRequest) {
    clearGenerationAttempt();
    setError("providerChanged");
    if (presentationBrief || surveyBrief || boardBrief) {
      if (presentationBrief) setSourcePresentationAccess(null);
      if (surveyBrief) setSourceSurveyAccess(null);
      if (boardBrief) setSourceIdeaBoardAccess(null);
      setArtifactAccessRefresh((current) => current + 1);
    } else {
      setGenerationAccess(null);
      setBriefAccessRefresh((current) => current + 1);
    }
  }

  function handleGenerationAccessError(error: unknown, attempt: GenerationAttempt) {
    if (generationIdentityChanged(error)) {
      onIdentityChanged();
      return true;
    }
    if (!(error instanceof ApiClientError)) return false;
    if (error.status === 409 && error.code === "ROUND_BRIEF_PROVIDER_CHANGED") {
      refreshProviderAccess(attempt.input);
      return true;
    }
    if (attempt.input.catalog?.privateTemplate && error.code === "ROUND_BRIEF_CATALOG_STALE") {
      clearGenerationAttempt();
      showGenerationFailure(attempt, error.code);
      return true;
    }
    if (error.status === 503 && error.code === "ROUND_BRIEF_RESULT_PAUSED") {
      attempt.admitted = true;
      setGenerationStatus("paused");
      setError("resultPaused");
      return true;
    }
    // An unconfirmed submission can still be admitting when a status read returns 404.
    if (
      attempt.admitted &&
      error.status === 404 &&
      error.code === "ROUND_BRIEF_GENERATION_UNAVAILABLE"
    ) {
      clearGenerationAttempt();
      showGenerationFailure(attempt, error.code);
      return true;
    }
    return false;
  }

  function generateTurn({
    turn,
    history,
    briefOnly,
    questionBrief,
    questionRewrite,
    presentationBrief,
    presentationChartSourceIds,
    presentationDiagramSourceIds,
    surveyBrief,
    boardBrief,
  }: TurnReview) {
    if (
      activeRequest.current ||
      generationAttempt.current ||
      !reviewedGenerationAccess?.enabled ||
      (presentationBrief && !sourcePresentationEnabled) ||
      (surveyBrief && !sourceSurveyEnabled) ||
      (boardBrief && !sourceIdeaBoardEnabled)
    )
      return;
    const catalog = roundBriefCatalogRefs(turn.inputs);
    const attempt: GenerationAttempt = {
      id: clientUuid(),
      admitted: false,
      turn,
      input: {
        prompt: turn.prompt,
        language: turn.locale,
        excerpts: generationExcerpts(turn.excerpts),
        ...(briefOnly ? { briefOnly } : {}),
        ...(catalog ? { catalog } : {}),
        ...(presentationBrief
          ? {
              presentationBrief,
              presentationInteractions: true,
              ...(presentationLength ? { presentationLength } : {}),
            }
          : {}),
        ...(presentationChartSourceIds ? { presentationChartSourceIds } : {}),
        ...(presentationDiagramSourceIds ? { presentationDiagramSourceIds } : {}),
        ...(surveyBrief ? { surveyBrief } : {}),
        ...(boardBrief ? { boardBrief } : {}),
        ...(questionBrief ? { questionBrief } : {}),
        ...(history?.state === "available" && history.selected
          ? { history: history.previous }
          : {}),
        ...(questionRewrite ? { questionRewrite } : {}),
      },
    };
    const body: CreateRoundBriefJob = { requestId: attempt.id, ...attempt.input };
    if (
      (presentationBrief && !isSourcePresentationBriefTurn(attempt.input)) ||
      (surveyBrief && !isSourceSurveyBriefTurn(attempt.input)) ||
      (boardBrief && !isSourceIdeaBoardBriefTurn(attempt.input)) ||
      (usesArtifactSources(attempt.input) && !CreateRoundBriefJobSchema.safeParse(body).success)
    ) {
      setError("failed");
      return;
    }
    generationAttempt.current = attempt;
    setGenerationStatus("submitting");
    void runRequest(
      (signal) =>
        pollGeneration(
          attempt,
          signal,
          apiFetch(generationEndpoint, {
            method: "POST",
            body: JSON.stringify(body),
            headers: {
              ...generationHeaders(attempt.input),
              ...(providerConfirmation ? { [roundBriefProviderHeader]: providerConfirmation } : {}),
            },
            cache: "no-store",
            signal,
          }),
        ),
      (error) => {
        if (handleGenerationAccessError(error, attempt)) return;
        if (attempt.admitted) setError("statusUnavailable");
        else if (
          error instanceof ApiClientError &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408
        ) {
          clearGenerationAttempt();
          showGenerationFailure(attempt, error.code);
        } else {
          setGenerationStatus("unconfirmed");
          setError("approvalUnconfirmed");
        }
      },
      generationWaitMs,
    );
  }

  function checkGenerationStatus() {
    const attempt = generationAttempt.current;
    if (!attempt) return;
    void runRequest(
      (signal) => pollGeneration(attempt, signal),
      (error) => {
        if (!handleGenerationAccessError(error, attempt))
          setError(generationStatus === "paused" ? "resultPaused" : "statusUnavailable");
      },
      generationWaitMs,
    );
  }

  function cancelGeneration() {
    const attempt = generationAttempt.current;
    if (!attempt || canceling || generationStatus === "paused") return;
    activeRequest.current?.abort();
    activeRequest.current = null;
    if (!attempt.admitted) setGenerationStatus("unconfirmed");
    setCanceling(true);
    void runRequest(
      async (signal) => {
        const response = await apiFetch(jobEndpoint(attempt.id, "/cancel"), {
          method: "POST",
          headers: usesArtifactSources(attempt.input)
            ? generationHeaders(attempt.input)
            : undefined,
          cache: "no-store",
          signal,
        });
        if (signal.aborted) return;
        const status = acceptGenerationJob(response, attempt);
        if (status === "pending" || status === "processing") setError("cancelUnconfirmed");
      },
      (error) => {
        if (!handleGenerationAccessError(error, attempt)) setError("cancelUnconfirmed");
      },
      8_000,
    ).finally(() => setCanceling(false));
  }

  function approveInputs() {
    if (!review || unreviewedTemplate) return;
    if (review.turn.generate) generateTurn(review);
    else previewReviewedTurn(review.turn);
  }

  function previewReviewedTurn(turn: TurnInputs) {
    const reviewedInputs = turn.inputs;
    if (!reviewedInputs) {
      showLocalBrief(turn, true);
      return;
    }
    void fetchInputs(
      {
        mode: "verify",
        actorId,
        workspaceId,
        round: reviewedInputs.round?.ref,
        starter: reviewedInputs.starter?.ref,
      },
      (inputs) => {
        // Review remains valid only for the exact displayed projection.
        if (JSON.stringify(inputs) !== JSON.stringify(reviewedInputs)) {
          inputsChanged();
          return;
        }
        showLocalBrief(turn, true);
      },
    );
  }

  function continueWithPreview() {
    if (
      !review ||
      review.questionBrief ||
      review.presentationBrief ||
      review.surveyBrief ||
      review.boardBrief ||
      generationAttempt.current ||
      activeRequest.current
    )
      return;
    setError(null);
    clearGenerationAttempt();
    const turn = { ...review.turn, generate: false };
    setReview({ ...review, turn });
    previewReviewedTurn(turn);
  }

  function inputsChanged(reason: CatalogInputError = "changed") {
    restorePromptFocus.current = true;
    setReview(null);
    setError(reason);
  }

  function questionSourcesChanged(
    inputs?: RoundBriefInputs,
    brief?: RoundBrief,
    excerpts: TurnInputs["excerpts"] = null,
    privateTemplateError: RoundTemplateReviewError = "stale",
  ) {
    setQuestionProposal(null);
    setQuestionRewriteDraft(null);
    const seed = inputs?.privateTemplate;
    if (seed && brief) {
      setError(null);
      setReview({
        questionBrief: brief,
        privateTemplateSelection: { id: seed.ref.id, mode: seed.ref.mode },
        privateTemplateError,
        turn: {
          prompt: brief.objective,
          locale: brief.language,
          inputs: withoutQuestionTemplate(inputs),
          excerpts,
          generate: true,
        },
      });
      return;
    }
    restoreQuestionReviewFocus.current = true;
    setQuestionSourcesStale(true);
    setReview(null);
  }

  function verifyQuestionSources(
    reviewedInputs: TurnInputs["inputs"],
    accept: () => void,
    onChanged = () => questionSourcesChanged(),
  ) {
    if (questionSourcesStale || activeRequest.current) return;
    setError(null);
    if (!reviewedInputs) {
      accept();
      return;
    }
    restoreQuestionReviewFocus.current = true;
    void fetchInputs(
      {
        mode: "verify",
        actorId,
        workspaceId,
        ...roundBriefCatalogRefs(reviewedInputs),
      },
      (inputs) => {
        if (JSON.stringify(inputs) !== JSON.stringify(reviewedInputs)) onChanged();
        else accept();
      },
      onChanged,
    );
  }

  function startQuestionReview(brief: RoundBrief) {
    if (!accepted || !generationEnabled) return;
    const turn = {
      ...accepted.turn,
      prompt: brief.objective,
      locale: brief.language,
      generate: true,
    };
    verifyQuestionSources(turn.inputs, () => setReview({ turn, questionBrief: brief }));
  }

  function selectQuestionTemplate(selection?: RoundTemplateSelection) {
    if (
      !review?.questionBrief ||
      review.questionRewrite ||
      activeRequest.current ||
      generationAttempt.current
    )
      return;

    const turn = { ...review.turn, inputs: withoutQuestionTemplate(review.turn.inputs) };
    const next = { ...review, turn, privateTemplateSelection: selection };
    setError(null);
    setReview({ ...next, privateTemplateError: undefined });
    if (!selection?.mode) return;

    const { id, mode } = selection;
    void fetchInputs(
      { mode: "resolve", actorId, workspaceId, privateTemplate: { id, mode } },
      ({ privateTemplate }) => {
        if (privateTemplate?.ref.id !== id || privateTemplate.ref.mode !== mode) {
          setReview({ ...next, privateTemplateError: "stale" });
          return;
        }
        setReview({
          ...next,
          privateTemplateError: undefined,
          turn: { ...turn, inputs: { ...turn.inputs, privateTemplate } },
        });
      },
      undefined,
      (error) => {
        let privateTemplateError: RoundTemplateReviewError = "retry";
        if (error instanceof ApiClientError) {
          if (error.code === "ROUND_TEMPLATE_STRUCTURE_UNAVAILABLE")
            privateTemplateError = "structureUnavailable";
          else if (error.code === "ROUND_TEMPLATE_STYLE_UNAVAILABLE")
            privateTemplateError = "styleUnavailable";
          else if ([401, 403, 404, 409].includes(error.status)) privateTemplateError = "stale";
        }
        setReview({ ...next, privateTemplateError });
      },
    );
  }

  function startPresentationReview(brief: RoundBrief) {
    if (!accepted || !presentationsEnabled || activeRequest.current || generationAttempt.current)
      return;
    if (!presentationHasSources && !sourcePresentationEnabled) {
      setPresentationReview({ brief });
      return;
    }
    if (!sourcePresentationEnabled || revisionDraft) return;

    setError(null);
    const approvedExcerpts = selectedExcerpts(approvedExcerptSource, presentationExcerptIds);
    const presentationChartSourceIds = approvedExcerpts?.sections.flatMap(
      ({ id, text, truncated }) => (!truncated && parseSourcePresentationChart(text) ? [id] : []),
    );
    const presentationDiagramSourceIds = approvedExcerpts?.sections.flatMap(
      ({ id, text, truncated }) => (!truncated && parseSourcePresentationDiagram(text) ? [id] : []),
    );
    function reviewPresentationTurn(inputs?: RoundBriefInputs) {
      setReview({
        turn: {
          prompt: brief.objective,
          locale: brief.language,
          inputs,
          excerpts: approvedExcerpts,
          generate: true,
        },
        presentationBrief: brief,
        ...(presentationChartSourceIds?.length ? { presentationChartSourceIds } : {}),
        ...(presentationDiagramSourceIds?.length ? { presentationDiagramSourceIds } : {}),
        briefOnly: presentationHasSources ? undefined : true,
      });
    }
    if (presentationSelection.roundId || presentationSelection.starterId) {
      resolveCatalogInputs(
        presentationSelection,
        approvedStarterLocale,
        reviewPresentationTurn,
        presentationSourcesChanged,
      );
    } else reviewPresentationTurn();
  }

  function startSurveyReview(brief: RoundBrief) {
    if (!canReviewSurvey || activeRequest.current || generationAttempt.current) return;
    surveyReviewOrigin.current = "standard";
    if (!surveyHasSources && !sourceSurveyEnabled) {
      setSurveyReview({ brief });
      return;
    }

    setError(null);
    const excerpts = selectedExcerpts(approvedExcerptSource, surveyExcerptIds);
    function reviewSurveyTurn(inputs?: RoundBriefInputs) {
      if (inputs && !isSourceSurveyBriefCatalogSafe(inputs)) {
        surveySourcesChanged("missingSource");
        return;
      }
      setReview({
        turn: { prompt: brief.objective, locale: brief.language, inputs, excerpts, generate: true },
        surveyBrief: brief,
        briefOnly: surveyHasSources ? undefined : true,
      });
    }
    if (surveySelection.roundId || surveySelection.starterId) {
      resolveCatalogInputs(
        surveySelection,
        approvedStarterLocale,
        reviewSurveyTurn,
        surveySourcesChanged,
      );
    } else reviewSurveyTurn();
  }

  function startFollowUpSurvey(brief: RoundBrief, savedPresentationId?: string) {
    if (
      !followUpObjective ||
      !canReviewFollowUpSurvey ||
      activeRequest.current ||
      generationAttempt.current
    )
      return;
    if (savedPresentationId) {
      setSavedFollowUpPresentation(savedPresentationId);
      setPresentationReview(null);
    }

    // This second approval covers only the feedback brief.
    surveyReviewOrigin.current = "follow-up";
    setError(null);
    const surveyBrief = followUpSurveyBrief(brief, followUpObjective, directionCopy.feedback);
    if (sourceSurveyEnabled) {
      setReview({
        turn: {
          prompt: surveyBrief.objective,
          locale: surveyBrief.language,
          excerpts: null,
          generate: true,
        },
        surveyBrief,
        briefOnly: true,
      });
    } else setSurveyReview({ brief: surveyBrief });
  }

  function startIdeaBoardReview(brief: RoundBrief) {
    if (!canReviewIdeaBoard || activeRequest.current || generationAttempt.current) return;
    restoreIdeaBoardReviewFocus.current = true;
    setError(null);
    if (!boardHasSources && !sourceIdeaBoardEnabled) {
      onReviewIdeaBoard?.(brief);
      return;
    }

    const excerpts = selectedExcerpts(approvedExcerptSource, boardExcerptIds);
    function reviewBoardTurn(inputs?: RoundBriefInputs) {
      if (inputs && !isSourceIdeaBoardBriefCatalogSafe(inputs)) {
        boardSourcesChanged("missingSource");
        return;
      }
      setReview({
        turn: { prompt: brief.objective, locale: brief.language, inputs, excerpts, generate: true },
        boardBrief: brief,
        briefOnly: boardHasSources ? undefined : true,
      });
    }
    if (boardSelection.roundId || boardSelection.starterId) {
      resolveCatalogInputs(
        boardSelection,
        approvedStarterLocale,
        reviewBoardTurn,
        boardSourcesChanged,
      );
    } else reviewBoardTurn();
  }

  function backToIdeaBoardBrief() {
    if (closeReview()) restoreIdeaBoardReviewFocus.current = true;
  }

  function continueWithArtifactPreview() {
    if (!closeReview()) return;
    if (presentationBrief) setPresentationReview({ brief: presentationBrief });
    if (surveyBrief) setSurveyReview({ brief: surveyBrief });
    if (boardBrief) onReviewIdeaBoard?.(boardBrief);
  }

  function boardSourcesChanged(reason: CatalogInputError | "boardInputTooLarge" = "catalogStale") {
    restoreIdeaBoardReviewFocus.current = true;
    setSourceRecovery({ artifact: "board", selection: boardSources });
    setReview(null);
    setError(reason === "changed" ? "catalogStale" : reason);
  }

  function backToSurveyBrief() {
    if (!closeReview()) return;
    restoreSurveyReviewFocus.current = true;
    setSurveyReview(null);
  }

  function surveySourcesChanged(
    reason: CatalogInputError | "surveyInputTooLarge" = "catalogStale",
  ) {
    restoreSurveyReviewFocus.current = true;
    setSourceRecovery({ artifact: "survey", selection: surveySources });
    setReview(null);
    setError(reason === "changed" ? "catalogStale" : reason);
  }

  function presentationSourcesChanged(
    reason: CatalogInputError | "presentationInputTooLarge" = "catalogStale",
  ) {
    restorePresentationReviewFocus.current = true;
    setSourceRecovery({ artifact: "presentation", selection: presentationSources });
    setReview(null);
    setError(reason === "changed" ? "catalogStale" : reason);
  }

  function selectPresentationLength(length: RoundBriefGenerationRequest["presentationLength"]) {
    if (!review?.presentationBrief || activeRequest.current || generationAttempt.current) return;
    clearGenerationAttempt();
    if (error === "failed" || error === "inputTooLarge") setError(null);
    setPresentationLength(length);
  }

  function toggleSourceExcerpt(id: string, checked: boolean) {
    if (!sourceRecovery) return;
    const excerptIds = new Set(sourceRecovery.selection.excerptIds);
    if (checked) excerptIds.add(id);
    else excerptIds.delete(id);
    setSourceRecovery({
      ...sourceRecovery,
      selection: { ...sourceRecovery.selection, excerptIds },
    });
    setError(null);
  }

  function backToPresentationBrief() {
    if (!closeReview()) return;
    restorePresentationReviewFocus.current = true;
    setPresentationReview(null);
  }

  function openQuestionProposal(view: "review" | "rehearsal") {
    if (!questionProposal || questionProposal.editingQuestionId || questionProposal.apply?.attempt)
      return;
    if (view === "rehearsal" && !selectedProposalDraft) return;
    verifyQuestionSources(
      questionProposal.inputs,
      () => {
        setQuestionProposal((current) =>
          current === questionProposal ? { ...current, view } : current,
        );
      },
      () =>
        questionSourcesChanged(
          questionProposal.inputs,
          questionProposal.brief,
          questionProposal.excerpts,
        ),
    );
  }

  function startQuestionRewrite(questionId: string) {
    if (
      !generationEnabled ||
      questionSourcesStale ||
      activeRequest.current ||
      questionRewriteDraft ||
      visibleQuestionProposal?.view !== "review" ||
      !visibleQuestionProposal.proposalRevision ||
      visibleQuestionProposal.rewriteStale ||
      visibleQuestionProposal.editingQuestionId ||
      visibleQuestionProposal.apply?.attempt
    )
      return;

    setError(null);
    setQuestionRewriteDraft({ questionId, direction: "" });
  }

  function reviewQuestionRewrite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const proposal = visibleQuestionProposal;
    const direction = questionRewriteDraft?.direction.trim();
    const proposalRevision = proposal?.proposalRevision;
    if (!direction || !rewriteQuestion || !proposal || !proposalRevision || review) return;

    verifyQuestionSources(
      proposal.inputs,
      () => {
        setReview({
          turn: {
            prompt: direction,
            locale: proposal.language,
            inputs: proposal.inputs,
            excerpts: proposal.excerpts,
            generate: true,
          },
          questionBrief: proposal.brief,
          questionRewrite: {
            parentJobId: proposal.jobId,
            proposalRevision,
            questionId: rewriteQuestion.id,
            currentRevision: proposal.revisionHistory?.[rewriteQuestion.id]?.at(-1),
          },
        });
      },
      () => questionSourcesChanged(proposal.inputs, proposal.brief, proposal.excerpts),
    );
  }

  function closeQuestionRewrite() {
    if (!questionRewriteDraft || !closeReview()) return;
    restoreRewriteFocus.current = questionRewriteDraft.questionId;
    setQuestionRewriteDraft(null);
  }

  function useQuestionRewrite() {
    const candidate = questionRewriteDraft?.candidate;
    if (!candidate || !visibleQuestionProposal || activeRequest.current) return;
    const next = proposalWithQuestionRevision(visibleQuestionProposal, candidate);
    if (!next) return;
    closeQuestionRewrite();
    setQuestionProposal(next);
  }

  function toggleProposalQuestion(questionId: string) {
    if (activeRequest.current) return;
    setQuestionProposal((current) => {
      if (current?.view !== "review" || current.editingQuestionId || current.apply?.attempt)
        return current;
      return {
        ...current,
        selectedQuestionIds: toggleLinkedQuestionSelection(
          current.proposal.draft.questions,
          current.selectedQuestionIds,
          questionId,
        ),
        apply: current.apply?.error === "applyInvalid" ? undefined : current.apply,
      };
    });
  }

  function selectProposalExperience(presetId: ExperiencePresetId) {
    if (!roundExperiencesEnabled || activeRequest.current) return;
    setQuestionProposal((current) => {
      if (current?.view !== "review" || current.editingQuestionId || current.apply?.attempt)
        return current;
      const originalPresetId = current.proposal.draft.experiencePreset?.id ?? "focus";
      return {
        ...current,
        experiencePresetId: presetId === originalPresetId ? undefined : presetId,
      };
    });
  }

  function editProposalQuestion(questionId: string) {
    if (activeRequest.current) return;
    setQuestionProposal((current) =>
      current?.view === "review" && !current.editingQuestionId && !current.apply?.attempt
        ? { ...current, editingQuestionId: questionId }
        : current,
    );
  }

  function editableImageJob(questionId: string) {
    const proposal = visibleQuestionProposal;
    if (
      activeRequest.current ||
      proposal?.view !== "review" ||
      proposal.editingQuestionId ||
      proposal.apply?.attempt ||
      !canApplyProposal ||
      !proposal.selectedQuestionIds.includes(questionId)
    )
      return undefined;
    return proposal.jobId;
  }

  function updateQuestionImage(
    jobId: string,
    questionId: string,
    update: (image: QuestionImageReview) => QuestionImageReview,
  ) {
    setQuestionProposal((current) =>
      current?.jobId === jobId && current.view === "review"
        ? {
            ...current,
            images: {
              ...current.images,
              [questionId]: update(current.images?.[questionId] ?? { mediaAlt: "" }),
            },
            apply: current.apply?.error === "applyImageUnavailable" ? undefined : current.apply,
          }
        : current,
    );
  }

  function editQuestionImage(
    questionId: string,
    update: (image: QuestionImageReview) => QuestionImageReview,
  ) {
    const jobId = editableImageJob(questionId);
    if (jobId) updateQuestionImage(jobId, questionId, update);
  }

  function transferQuestionImage(questionId: string, file?: File) {
    const jobId = editableImageJob(questionId);
    if (!jobId) return;
    const image = visibleQuestionProposal?.images?.[questionId];
    const alt = image?.mediaAlt.trim();
    const scanMediaId = image?.scanMediaId;
    if (file ? !mediaUploadsEnabled || scanMediaId : !scanMediaId) return;
    if (!alt) {
      updateQuestionImage(jobId, questionId, (current) => ({ ...current, error: "description" }));
      return;
    }

    setImageTransfer({ questionId, phase: file ? "uploading" : "scanning" });
    updateQuestionImage(jobId, questionId, (current) => ({ ...current, error: undefined }));
    const expectedIdentity = { actorId, workspaceId };
    void runRequest(
      async (signal) => {
        const options = { signal, expectedIdentity, requestTimeoutMs: 60_000 };
        const { mediaId } = file
          ? await uploadQuestionImage(file, alt, {
              ...options,
              onScanning: (id) => {
                // Keep the uploaded image available if the author leaves while scanning.
                updateQuestionImage(jobId, questionId, (current) => ({
                  ...current,
                  scanMediaId: id,
                }));
                setImageTransfer({ questionId, phase: "scanning" });
              },
            })
          : await finalizeQuestionImage(scanMediaId!, options);
        if (signal.aborted) return;
        updateQuestionImage(jobId, questionId, () => ({ mediaId, mediaAlt: alt }));
        setImageTransfer(null);
      },
      (error) => {
        setImageTransfer(null);
        if (
          error instanceof ApiClientError &&
          (error.code === "ROUND_BRIEF_IDENTITY_CHANGED" || error.status === 401)
        ) {
          onIdentityChanged();
          return;
        }
        const rejected = error instanceof QuestionImageRejectedError;
        updateQuestionImage(jobId, questionId, (current) => ({
          ...current,
          scanMediaId: rejected ? undefined : current.scanMediaId,
          error: rejected ? "rejected" : current.scanMediaId ? "scan" : "upload",
        }));
      },
    );
  }

  function cancelQuestionEdit() {
    setQuestionProposal((current) =>
      current?.editingQuestionId ? { ...current, editingQuestionId: undefined } : current,
    );
  }

  function saveQuestionEdit(revision: RoundQuestionRevision) {
    const current = visibleQuestionProposal;
    if (
      current?.editingQuestionId !== revision.questionId ||
      current.apply?.attempt ||
      activeRequest.current
    )
      return false;

    const next = proposalWithQuestionRevision(current, revision);
    if (!next) return false;
    setQuestionProposal(next);
    return true;
  }

  function proposalWithQuestionRevision(
    current: QuestionProposalResult,
    revision: RoundQuestionRevision,
  ): QuestionProposalResult | null {
    const parsed = RoundQuestionRevisionSchema.safeParse(revision);
    if (!parsed.success || !reviseRoundQuestionProposal(current.proposal, [parsed.data]))
      return null;

    const previous = revisedProposal?.draft.questions.find(({ id }) => id === revision.questionId);
    if (
      previous &&
      JSON.stringify(questionRevisionFields(previous)) === JSON.stringify(parsed.data)
    ) {
      return { ...current, editingQuestionId: undefined };
    }

    const revisionHistory = current.revisionHistory ?? {};
    // Keep every edit compatible with the original and each other question's Undo history.
    const conflicts = Object.values(revisionHistory).some((history) =>
      history?.some(
        (earlier) =>
          earlier.questionId !== revision.questionId &&
          !reviseRoundQuestionProposal(current.proposal, [parsed.data, earlier]),
      ),
    );
    if (conflicts) return null;

    const history = revisionHistory[revision.questionId] ?? [];
    return {
      ...current,
      editingQuestionId: undefined,
      revisionHistory: { ...revisionHistory, [revision.questionId]: [...history, parsed.data] },
      apply: current.apply?.error === "applyInvalid" ? undefined : current.apply,
    };
  }

  function undoQuestionEdit(questionId: string) {
    if (activeRequest.current) return;
    setQuestionProposal((current) => {
      if (current?.view !== "review" || current.editingQuestionId || current.apply?.attempt)
        return current;
      const history = current.revisionHistory?.[questionId];
      if (!history?.length) return current;
      return {
        ...current,
        revisionHistory: { ...current.revisionHistory, [questionId]: history.slice(0, -1) },
        apply: current.apply?.error === "applyInvalid" ? undefined : current.apply,
      };
    });
  }

  function applyQuestionSelection() {
    const proposal = visibleQuestionProposal;
    if (
      !proposal?.proposalRevision ||
      !canApplyProposal ||
      !selectedProposalDraft ||
      proposal.editingQuestionId ||
      proposal.apply?.draftId ||
      activeRequest.current
    )
      return;

    const { jobId } = proposal;
    // Keep the job revision, selection and request ID together until the save is confirmed.
    const previousAttempt = proposal.apply?.attempt;
    const attempt = previousAttempt ?? {
      requestId: clientUuid(),
      proposalRevision: proposal.proposalRevision,
      questionIds: selectedProposalDraft.questions.map(({ id }) => id),
      ...(selectedQuestionRevisions.length ? { questionRevisions: selectedQuestionRevisions } : {}),
      ...(proposal.experiencePresetId ? { experiencePresetId: proposal.experiencePresetId } : {}),
      ...(selectedQuestionImages.length ? { questionImages: selectedQuestionImages } : {}),
    };
    function updateApply(apply: QuestionProposalResult["apply"]) {
      setQuestionProposal((current) =>
        current?.jobId === jobId ? { ...current, apply } : current,
      );
    }

    updateApply({ attempt });
    void runRequest(
      async (signal) => {
        const response = await apiFetch(jobEndpoint(jobId, "/apply"), {
          method: "POST",
          body: JSON.stringify(attempt),
          cache: "no-store",
          signal,
        });
        if (signal.aborted) return;
        const { quiz, receipt } = ApplyRoundQuestionProposalResponseSchema.parse(response);
        if (receipt.jobId !== jobId || receipt.mutationId !== attempt.requestId)
          throw new Error("The Round draft receipt does not match the reviewed application.");
        updateApply({ attempt, draftId: quiz.id });
        router.replace(`/quiz/${quiz.id}`);
      },
      (error) => {
        if (error instanceof ApiClientError) {
          if (
            error.code === "ROUND_BRIEF_IDENTITY_CHANGED" ||
            (error.status === 401 && (!previousAttempt || error.code !== "UNAUTHORIZED"))
          ) {
            onIdentityChanged();
            return;
          }
          if (error.code === "ROUND_BRIEF_PROPOSAL_STALE") {
            if (proposal.inputs?.privateTemplate)
              questionSourcesChanged(proposal.inputs, proposal.brief, proposal.excerpts);
            else updateApply({ error: "applyStale" });
            return;
          }
          if (error.code === "ROUND_EXPERIENCE_UNAVAILABLE") {
            if (proposal.inputs?.privateTemplate?.experiencePreset) {
              questionSourcesChanged(
                proposal.inputs,
                proposal.brief,
                proposal.excerpts,
                "styleUnavailable",
              );
              return;
            }
            // The receipt has been closed for this request, so a new Apply cannot duplicate it.
            setQuestionProposal((current) =>
              current?.jobId === jobId
                ? {
                    ...current,
                    experiencePresetId: undefined,
                    apply: { error: "applyExperienceUnavailable" },
                  }
                : current,
            );
            return;
          }
          if (error.code === "ROUND_QUESTION_IMAGE_UNAVAILABLE") {
            updateApply({ error: "applyImageUnavailable" });
            return;
          }
          if (
            error.code === "ROUND_BRIEF_DRAFT_UNAVAILABLE" ||
            error.code === "ROUND_BRIEF_RESULT_UNAVAILABLE" ||
            error.code === "ROUND_BRIEF_RESULT_PAUSED" ||
            error.code === "UNAUTHORIZED"
          ) {
            // Access can change before the server can confirm an earlier save.
            updateApply({
              attempt: previousAttempt,
              error:
                error.code === "ROUND_BRIEF_RESULT_PAUSED"
                  ? "applyPaused"
                  : "applyAccessUnavailable",
            });
            return;
          }
          if (error.code === "ROUND_BRIEF_PROPOSAL_UNAVAILABLE") {
            updateApply({ error: "applyUnavailable" });
            return;
          }
          if (error.code === "VALIDATION_ERROR") {
            updateApply({ error: "applyInvalid" });
            return;
          }
          if (
            error.code === "IDEMPOTENCY_CONFLICT" ||
            error.code === "ROUND_BRIEF_DRAFT_TARGET_UNAVAILABLE"
          ) {
            updateApply({ error: "draftUnavailable" });
            return;
          }
        }
        updateApply({ attempt, error: "draftUnconfirmed" });
      },
      15_000,
    );
  }

  function closeReview() {
    if (generationAttempt.current) return false;
    activeRequest.current?.abort();
    activeRequest.current = null;
    setImageTransfer(null);
    setPending(false);
    clearGenerationAttempt();
    setError(null);
    setReview(null);
    return true;
  }

  function backToInputs() {
    if (closeReview()) restorePromptFocus.current = true;
  }

  function backToBrief() {
    if (visibleQuestionProposal?.editingQuestionId || visibleQuestionProposal?.apply?.attempt)
      return;
    if (!closeReview()) return;
    restoreQuestionReviewFocus.current = true;
    setQuestionProposal((current) => (current ? { ...current, view: "brief" } : null));
  }

  function clearQuestionProposals() {
    setQuestionProposal(null);
    setQuestionRewriteDraft(null);
    setError(null);
  }

  function discardQuestionProposals() {
    if (visibleQuestionProposal?.editingQuestionId || visibleQuestionProposal?.apply?.attempt)
      return;
    restoreQuestionReviewFocus.current = true;
    clearQuestionProposals();
  }

  function startRevision() {
    if (!accepted?.turn.generate) return;
    restorePromptFocus.current = true;
    setRevisionDraft({
      prompt: "",
      selection: {
        roundId: accepted.turn.inputs?.round?.ref.id ?? "",
        starterId: accepted.turn.inputs?.starter?.ref.id ?? "",
      },
      excerpts: accepted.turn.excerpts,
      needsExcerptSelection: false,
    });
  }

  function cancelRevision() {
    if (!closeReview()) return;
    restorePromptFocus.current = false;
    restoreReviseButtonFocus.current = true;
    setRevisionDraft(null);
  }

  function discardBrief() {
    if (!closeReview()) return;
    restorePromptFocus.current = true;
    setAccepted(null);
    setPresentationLength(undefined);
    setSavedFollowUpPresentation(null);
    setQuestionProposal(null);
    setQuestionRewriteDraft(null);
    setQuestionSourcesStale(false);
    setSourceRecovery(null);
  }

  function selectHistory(selected: boolean) {
    if (generationAttempt.current) return;
    clearGenerationAttempt();
    setError(null);
    setReview((current) =>
      current?.history?.state === "available"
        ? { ...current, history: { ...current.history, selected } }
        : current,
    );
  }

  const canRetryGeneration =
    generationStatus === "canceled" ||
    error === "expired" ||
    error === "failed" ||
    error === "limit" ||
    error === "unavailable";
  const generateLabel = questionRewrite
    ? rewriteCopy.approve
    : questionBrief
      ? proposalCopy.generate
      : presentationBrief
        ? presentationCopy.generate
        : surveyBrief
          ? surveyCopy.generate
          : boardBrief
            ? boardCopy.generate
            : generationCopy.approve;
  const approvalLabel = review?.history
    ? review.history.state === "reapprove"
      ? revisionCopy.approveWithoutHistory
      : revisionCopy.approve
    : review?.turn.generate
      ? canRetryGeneration
        ? generationCopy.retry
        : generateLabel
      : pending
        ? inputCopy.checking
        : inputCopy.approve;
  const jobCopy = boardBrief
    ? { ...generationCopy, ...boardCopy, unavailable: boardCopy.generationUnavailable }
    : presentationBrief
      ? presentationCopy
      : questionRewrite
        ? rewriteCopy
        : questionBrief
          ? proposalCopy
          : surveyBrief
            ? { ...generationCopy, queued: surveyCopy.queued, generating: surveyCopy.generating }
            : generationCopy;
  const backFromInputReview = boardBrief
    ? backToIdeaBoardBrief
    : presentationBrief
      ? backToPresentationBrief
      : surveyBrief
        ? backToSurveyBrief
        : questionBrief
          ? backToBrief
          : backToInputs;
  const generationMessage = canceling
    ? generationCopy.canceling
    : generationStatus === "pending"
      ? jobCopy.queued
      : generationStatus === "processing"
        ? jobCopy.generating
        : generationStatus === "canceled"
          ? generationCopy.canceled
          : generationStatus === "submitting"
            ? generationCopy.submitting
            : null;

  return (
    <>
      <section
        aria-labelledby="round-brief-chat"
        className={styles.chatPanel}
        hidden={Boolean(
          reviewingIdeaBoard ||
          surveyReview ||
          presentationReview ||
          (visibleQuestionProposal && !questionRewrite),
        )}
      >
        <header className={styles.panelHeader}>
          <h2 id="round-brief-chat">{copy.chat}</h2>
        </header>
        {error ? (
          <p className="error" role="alert">
            {error === "providerChanged"
              ? roundBriefProviderChanged[locale]
              : error === "boardInputTooLarge"
                ? boardCopy.inputTooLarge
                : error === "presentationInputTooLarge"
                  ? presentationCopy.inputTooLarge
                  : error === "surveyInputTooLarge"
                    ? surveyCopy.inputTooLarge
                    : error === "rewriteStale"
                      ? rewriteCopy.stale
                      : error === "catalogStale" ||
                          error === "changed" ||
                          error === "missingSource" ||
                          error === "inputsError"
                        ? inputCopy[error]
                        : error === "failed" ||
                            error === "expired" ||
                            error === "inputTooLarge" ||
                            error === "resultPaused" ||
                            error === "unavailable"
                          ? jobCopy[error]
                          : generationCopy[error]}
          </p>
        ) : null}
        {accepted && questionSourcesStale && !revisionDraft ? (
          <p className="error" id="round-question-catalog-error" role="alert">
            {proposalCopy.catalogStale}
          </p>
        ) : null}
        {displayedReview ? (
          <RoundBriefInputReview
            approved={!review}
            provider={reviewedGenerationAccess?.provider}
            cloudProvider={reviewedGenerationAccess?.cloudProvider}
            providerAccess={
              error === "providerChanged" && !reviewedGenerationAccess?.enabled
                ? reviewedGenerationAccess
                  ? "unavailable"
                  : "checking"
                : undefined
            }
            boardBrief={boardBrief}
            briefOnly={review?.briefOnly}
            briefLocale={displayedReview.locale}
            excerpts={displayedReview.excerpts}
            generate={displayedReview.generate}
            headingRef={review ? focusReviewHeading : undefined}
            inputs={displayedReview.inputs}
            locale={locale}
            presentationBrief={presentationBrief}
            presentationLength={
              review?.presentationBrief
                ? {
                    value: presentationLength,
                    disabled: generationLocked,
                    onChange: selectPresentationLength,
                  }
                : undefined
            }
            hasPresentationChartSources={Boolean(review?.presentationChartSourceIds?.length)}
            hasPresentationDiagramSources={Boolean(review?.presentationDiagramSourceIds?.length)}
            prompt={displayedReview.prompt}
            questionBrief={questionBrief}
            rewriteQuestion={
              questionRewrite && rewriteQuestion
                ? questionRevisionFields(rewriteQuestion)
                : undefined
            }
            revision={Boolean(review?.history)}
            surveyBrief={surveyBrief}
            templatePicker={
              review && questionBrief && !questionRewrite ? (
                <RoundTemplateSeedPicker
                  actorId={actorId}
                  checking={pending && unreviewedTemplate}
                  disabled={pending || generationOpen}
                  error={review.privateTemplateError}
                  locale={locale}
                  onChange={selectQuestionTemplate}
                  selection={review.privateTemplateSelection}
                  workspaceId={workspaceId}
                />
              ) : undefined
            }
          >
            {review?.history ? (
              <RoundBriefRevisionHistory
                disabled={generationLocked}
                history={review.history}
                locale={locale}
                onSelect={selectHistory}
              />
            ) : null}
            {review ? (
              <div className={styles.actions}>
                {error !== "inputTooLarge" && error !== "rewriteStale" ? (
                  <button
                    className="button"
                    disabled={
                      pending ||
                      generationOpen ||
                      unreviewedTemplate ||
                      (review.turn.generate && !reviewedGenerationAccess?.enabled) ||
                      (Boolean(presentationBrief) && !sourcePresentationEnabled) ||
                      (Boolean(surveyBrief) && (!surveysEnabled || !sourceSurveyEnabled)) ||
                      (Boolean(boardBrief) && !sourceIdeaBoardEnabled)
                    }
                    onClick={approveInputs}
                    ref={approveButton}
                    type="button"
                  >
                    {approvalLabel}
                  </button>
                ) : null}
                {generationOpen && !pending ? (
                  <button className="button" onClick={checkGenerationStatus} type="button">
                    {generationCopy.checkStatus}
                  </button>
                ) : null}
                {generationOpen && generationStatus !== "paused" ? (
                  <button
                    className="button-quiet"
                    disabled={canceling}
                    onClick={cancelGeneration}
                    type="button"
                  >
                    {generationCopy.cancel}
                  </button>
                ) : null}
                {(canRetryGeneration ||
                  error === "inputTooLarge" ||
                  (error === "providerChanged" && reviewedGenerationAccess?.enabled === false)) &&
                !revisionDraft &&
                !questionBrief &&
                !presentationBrief &&
                !surveyBrief &&
                !boardBrief ? (
                  <button className="button-quiet" onClick={continueWithPreview} type="button">
                    {generationCopy.browserPreview}
                  </button>
                ) : null}
                {review.briefOnly ? (
                  <button
                    className="button-quiet"
                    disabled={generationLocked}
                    onClick={continueWithArtifactPreview}
                    type="button"
                  >
                    {generationCopy.browserPreview}
                  </button>
                ) : boardBrief &&
                  onReviewIdeaBoard &&
                  (canRetryGeneration || !sourceIdeaBoardEnabled) ? (
                  <button
                    className="button-quiet"
                    disabled={generationLocked}
                    onClick={continueWithArtifactPreview}
                    type="button"
                  >
                    {boardCopy.withoutSources}
                  </button>
                ) : null}
                {questionRewrite ? (
                  <>
                    {error !== "rewriteStale" ? (
                      <button
                        className="button-quiet"
                        disabled={generationLocked}
                        onClick={closeReview}
                        type="button"
                      >
                        {rewriteCopy.back}
                      </button>
                    ) : null}
                    <button
                      className="button-quiet"
                      disabled={generationLocked}
                      onClick={closeQuestionRewrite}
                      type="button"
                    >
                      {error === "rewriteStale" ? rewriteCopy.backToProposals : revisionCopy.cancel}
                    </button>
                  </>
                ) : (
                  <button
                    className="button-quiet"
                    disabled={generationLocked}
                    onClick={backFromInputReview}
                    type="button"
                  >
                    {questionBrief || presentationBrief || surveyBrief || boardBrief
                      ? proposalCopy.back
                      : inputCopy.back}
                  </button>
                )}
                {revisionDraft ? (
                  <button
                    className="button-quiet"
                    disabled={generationLocked}
                    onClick={cancelRevision}
                    type="button"
                  >
                    {revisionCopy.cancel}
                  </button>
                ) : null}
              </div>
            ) : null}
            {generationMessage && !error ? (
              <p className={styles.status} role="status">
                {generationMessage}
              </p>
            ) : null}
          </RoundBriefInputReview>
        ) : accepted && !revisionDraft ? (
          <>
            <blockquote className={styles.promptMessage} dir="auto">
              {accepted.turn.prompt}
            </blockquote>
            <p className={styles.status} role="status">
              {copy.ready}
            </p>
          </>
        ) : null}
        <form className={styles.composer} hidden={!composerVisible} onSubmit={buildPreview}>
          {composerVisible ? (
            <>
              <label className="field">
                <span>{revisionDraft ? revisionCopy.prompt : copy.prompt}</span>
                <textarea
                  className="textarea"
                  dir="auto"
                  disabled={pending}
                  maxLength={roundBriefLimits.prompt}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (revisionDraft) {
                      setRevisionDraft((draft) => (draft ? { ...draft, prompt: value } : draft));
                    } else setPrompt(value);
                  }}
                  ref={promptField}
                  required
                  rows={4}
                  spellCheck={false}
                  value={composerPrompt}
                />
              </label>
              <RoundBriefSourcePicker
                disabled={pending}
                locale={locale}
                onChange={(value) => {
                  if (revisionDraft)
                    setRevisionDraft((draft) => (draft ? { ...draft, selection: value } : draft));
                  else setSelection(value);
                  setError(null);
                }}
                selection={composerSelection}
              />
              {!revisionDraft ? (
                <Link className="button-quiet" href={privateRoundTemplatesHref}>
                  {privateRoundTemplateCopy(locale).browse}
                </Link>
              ) : null}
              {retainedExcerpts ? (
                <RoundBriefExcerptReview excerpts={retainedExcerpts} locale={locale}>
                  <div className={styles.actions}>
                    <button
                      className="button-quiet"
                      onClick={() => updateRevisionExcerpts(null, false)}
                      type="button"
                    >
                      {revisionCopy.removeExcerpts}
                    </button>
                  </div>
                </RoundBriefExcerptReview>
              ) : null}
            </>
          ) : null}
          <div hidden={Boolean(revisionDraft)}>
            <RoundBriefExcerptPicker
              actorId={actorId}
              disabled={!composerVisible || Boolean(revisionDraft) || pending}
              locale={locale}
              needsSelection={needsExcerptSelection}
              onChange={updateExcerpts}
              workspaceId={workspaceId}
            />
          </div>
          {revisionDraft ? (
            <RoundBriefExcerptPicker
              actorId={actorId}
              disabled={!composerVisible || pending}
              locale={locale}
              needsSelection={revisionDraft.needsExcerptSelection}
              onChange={updateRevisionExcerpts}
              workspaceId={workspaceId}
            />
          ) : null}
          <div className={styles.actions}>
            <button
              className="button"
              disabled={
                pending || checkingAvailability || composerNeedsExcerpts || !composerPrompt.trim()
              }
              type="submit"
            >
              {pending || checkingAvailability
                ? inputCopy.checking
                : revisionDraft || hasCatalogSelection || composerExcerpts || generationEnabled
                  ? inputCopy.review
                  : copy.previewAction}
            </button>
            {revisionDraft ? (
              <button className="button-quiet" onClick={cancelRevision} type="button">
                {revisionCopy.cancel}
              </button>
            ) : null}
          </div>
        </form>
      </section>
      <section
        aria-labelledby="round-brief-preview"
        className={styles.previewPanel}
        hidden={Boolean(
          reviewingIdeaBoard ||
          boardBrief ||
          surveyReview ||
          surveyBrief ||
          presentationReview ||
          presentationBrief ||
          questionBrief ||
          visibleQuestionProposal,
        )}
      >
        <header className={styles.panelHeader}>
          <h2 id="round-brief-preview" ref={previewHeading} tabIndex={-1}>
            {copy.previewTitle}
          </h2>
          {revisionDraft ? <p>{revisionCopy.currentBrief}</p> : null}
        </header>
        {accepted ? (
          <RoundBriefDraftEditor
            actorId={actorId}
            brief={accepted.result.brief}
            key={accepted.key}
            locale={locale}
            direction={direction || undefined}
            formatAvailability={{
              round: true,
              presentation: presentationsEnabled,
              survey: surveysEnabled,
              board: Boolean(onReviewIdeaBoard),
            }}
            previewOnly={!accepted.turn.generate}
            objectiveIsExcerpt={
              !accepted.turn.generate && accepted.result.brief.objective !== accepted.turn.prompt
            }
            onBriefChange={questionProposal ? clearQuestionProposals : undefined}
            onDiscard={discardBrief}
            onIdentityChanged={onIdentityChanged}
            onReviewIdeaBoard={canReviewIdeaBoard ? startIdeaBoardReview : undefined}
            onReviewPresentation={
              presentationsEnabled &&
              !presentationGenerationChecking &&
              (!presentationHasSources || (sourcePresentationEnabled && !revisionDraft))
                ? startPresentationReview
                : undefined
            }
            onReviewQuestions={generationEnabled ? startQuestionReview : undefined}
            onReviewSurvey={canReviewSurvey ? startSurveyReview : undefined}
            onReviewFollowUpSurvey={canReviewFollowUpSurvey ? startFollowUpSurvey : undefined}
            onRevise={accepted.turn.generate ? startRevision : undefined}
            onViewProposals={questionProposal ? () => openQuestionProposal("review") : undefined}
            questionActionButtonRef={questionActionButton}
            presentationActionButtonRef={presentationActionButton}
            presentationActionLabel={
              sourcePresentationEnabled ? presentationCopy.reviewInputs : undefined
            }
            questionReviewBlocked={questionSourcesStale}
            questionReviewPending={!revisionDraft && !review && pending && !visibleQuestionProposal}
            reviseButtonRef={focusReviseButton}
            revising={Boolean(revisionDraft)}
            surveyActionButtonRef={surveyActionButton}
            followUpSurveyActionButtonRef={followUpSurveyActionButton}
            surveyActionLabel={sourceSurveyEnabled ? surveyCopy.reviewInputs : undefined}
            ideaBoardActionButtonRef={ideaBoardActionButton}
            ideaBoardActionLabel={sourceIdeaBoardEnabled ? boardCopy.reviewInputs : undefined}
            workspaceId={workspaceId}
          >
            {savedFollowUpPresentation ? (
              <Link className="button-quiet" href={`/presentation/${savedFollowUpPresentation}`}>
                {reviewedPresentationCopy(locale).openDraft}
              </Link>
            ) : null}
            {sourceRecovery && !revisionDraft ? (
              <>
                <RoundBriefSourcePicker
                  disabled={pending}
                  locale={locale}
                  onChange={(catalog) => {
                    setSourceRecovery({
                      ...sourceRecovery,
                      selection: { ...sourceRecovery.selection, catalog },
                    });
                    setError(null);
                  }}
                  selection={sourceRecovery.selection.catalog}
                  starterLocale={approvedStarterLocale}
                />
                {approvedExcerptSource ? (
                  <RoundBriefExcerptChoices
                    disabled={pending}
                    locale={locale}
                    onToggle={toggleSourceExcerpt}
                    selectedIds={sourceRecovery.selection.excerptIds}
                    source={approvedExcerptSource}
                  />
                ) : null}
              </>
            ) : null}
            {accepted.result.summary.length && accepted.turn.excerpts ? (
              <RoundBriefSourceSummary
                briefLanguage={accepted.result.brief.language}
                excerpts={accepted.turn.excerpts.sections}
                locale={locale}
                summary={accepted.result.summary}
              />
            ) : null}
          </RoundBriefDraftEditor>
        ) : (
          <div className={styles.emptyState}>
            <p>{copy.empty}</p>
          </div>
        )}
      </section>
      {presentationReview ? (
        <ReviewedBriefPresentation
          actorId={actorId}
          available={presentationsEnabled}
          brief={presentationReview.brief}
          key={`${actorId}:${workspaceId}:${presentationReview.source?.jobId ?? ""}:${presentationReview.source?.proposalRevision ?? ""}`}
          locale={locale}
          onBack={backToPresentationBrief}
          onReviewFollowUpSurvey={
            canReviewFollowUpSurvey
              ? (id) => startFollowUpSurvey(presentationReview.brief, id)
              : undefined
          }
          onIdentityChanged={onIdentityChanged}
          source={presentationReview.source}
          workspaceId={workspaceId}
        />
      ) : null}
      {surveyReview ? (
        <ReviewedBriefSurvey
          actorId={actorId}
          available={surveysEnabled}
          brief={surveyReview.brief}
          locale={locale}
          onBack={backToSurveyBrief}
          onIdentityChanged={onIdentityChanged}
          pagesEnabled={surveyPagesEnabled}
          source={surveyReview.source}
          workspaceId={workspaceId}
        />
      ) : null}
      {questionRewriteDraft && rewriteQuestion && visibleQuestionProposal ? (
        !questionRewrite ? (
          <RoundQuestionRewritePanel
            candidate={questionRewriteDraft.candidate}
            direction={questionRewriteDraft.direction}
            error={error === "inputsError" ? inputCopy.inputsError : undefined}
            language={visibleQuestionProposal.language}
            locale={locale}
            onClose={closeQuestionRewrite}
            onDirectionChange={(direction) => {
              setQuestionRewriteDraft({ ...questionRewriteDraft, direction });
              setError(null);
            }}
            onReview={reviewQuestionRewrite}
            onUse={useQuestionRewrite}
            pending={pending}
            question={rewriteQuestion}
          />
        ) : null
      ) : visibleQuestionProposal?.view === "rehearsal" && selectedProposalDraft ? (
        <RoundQuestionProposalRehearsal
          draft={selectedProposalDraft}
          headingRef={focusReviewHeading}
          intervention={visibleQuestionProposal.proposal.intervention}
          language={visibleQuestionProposal.language}
          locale={locale}
          onBack={() =>
            setQuestionProposal((current) => (current ? { ...current, view: "review" } : null))
          }
        />
      ) : visibleQuestionProposal && revisedProposal ? (
        <RoundQuestionProposalPreview
          applyError={
            proposalApplyError === "draftUnconfirmed" || proposalApplyError === "draftUnavailable"
              ? copy[proposalApplyError]
              : proposalApplyError === "applyImageUnavailable"
                ? roundQuestionImageCopy(locale).applyUnavailable
                : proposalApplyError
                  ? proposalCopy[proposalApplyError]
                  : !visibleQuestionProposal.proposalRevision
                    ? proposalCopy.applyUnavailable
                    : null
          }
          applyLocked={Boolean(proposalApply?.attempt)}
          draftId={proposalApply?.draftId}
          editedQuestionIds={questionRevisions.map(({ questionId }) => questionId)}
          editingQuestionId={visibleQuestionProposal.editingQuestionId}
          error={error === "inputsError" ? inputCopy.inputsError : null}
          experiencePresetId={
            visibleQuestionProposal.experiencePresetId ??
            revisedProposal.draft.experiencePreset?.id ??
            "focus"
          }
          excerpts={visibleQuestionProposal.excerpts}
          headingRef={proposalHeading}
          imageControls={
            canApplyProposal
              ? {
                  records: visibleQuestionProposal.images,
                  transfer: imageTransfer,
                  uploadsEnabled: mediaUploadsEnabled,
                  onAltChange: (questionId, mediaAlt) =>
                    editQuestionImage(questionId, (image) => ({
                      ...image,
                      mediaAlt,
                      error: image.error === "description" ? undefined : image.error,
                    })),
                  onUpload: transferQuestionImage,
                  onRetryScan: transferQuestionImage,
                  onDiscardScan: (questionId) =>
                    editQuestionImage(questionId, (image) => ({
                      ...image,
                      scanMediaId: undefined,
                      error: undefined,
                    })),
                  onRemove: (questionId) => editQuestionImage(questionId, () => ({ mediaAlt: "" })),
                }
              : undefined
          }
          language={visibleQuestionProposal.language}
          locale={locale}
          onApply={canApplyProposal ? applyQuestionSelection : undefined}
          onBack={backToBrief}
          onCancelEdit={cancelQuestionEdit}
          onDiscard={discardQuestionProposals}
          onEditQuestion={editProposalQuestion}
          onExperiencePresetChange={
            roundExperiencesEnabled && proposalApplyError !== "applyExperienceUnavailable"
              ? selectProposalExperience
              : undefined
          }
          onRehearse={() => openQuestionProposal("rehearsal")}
          onRewriteQuestion={
            generationEnabled &&
            visibleQuestionProposal.proposalRevision &&
            !visibleQuestionProposal.rewriteStale
              ? startQuestionRewrite
              : undefined
          }
          onSaveEdit={saveQuestionEdit}
          onToggleQuestion={toggleProposalQuestion}
          onUndoEdit={undoQuestionEdit}
          pending={pending}
          privateTemplate={visibleQuestionProposal.inputs?.privateTemplate}
          proposal={revisedProposal}
          rewriteButtonRef={registerRewriteButton}
          selectedQuestionIds={visibleQuestionProposal.selectedQuestionIds}
          selectionValid={Boolean(selectedProposalDraft)}
        />
      ) : null}
    </>
  );
}

function CreateAiAuthoring({
  actorId,
  locale,
  onIdentityChanged,
  workspaceId,
}: {
  actorId: string;
  locale: SupportedLocale;
  onIdentityChanged: () => void;
  workspaceId: string;
}) {
  const { canEdit, productFeatures, loading, error } = useWorkspace();
  const builderEnabled = canPreviewRoundBrief(canEdit, productFeatures);
  const workspaceReady = !loading && !error;
  const ideaBoardsEnabled =
    builderEnabled && workspaceReady && productFeatures?.ideaBoards === true;
  // Account refresh remounts the shell contents. Keep the receipt request with this identity.
  const ideaBoard = useReviewedBriefIdeaBoard({
    actorId,
    available: ideaBoardsEnabled,
    onIdentityChanged,
    workspaceId,
    workspaceReady,
  });
  return (
    <CreateAiShell locale={locale}>
      {builderEnabled || ideaBoard.review ? (
        <div className={styles.workspace}>
          {builderEnabled ? (
            <RoundBriefPreview
              actorId={actorId}
              workspaceId={workspaceId}
              locale={locale}
              reviewingIdeaBoard={Boolean(ideaBoard.review)}
              presentationsEnabled={productFeatures?.presentations === true}
              roundExperiencesEnabled={workspaceReady && productFeatures?.roundExperiences === true}
              surveysEnabled={workspaceReady && productFeatures?.surveys === true}
              surveyPagesEnabled={workspaceReady && productFeatures?.surveyPages === true}
              onIdentityChanged={onIdentityChanged}
              onReviewIdeaBoard={ideaBoardsEnabled ? ideaBoard.openReview : undefined}
            />
          ) : null}
          {ideaBoard.review ? (
            <ReviewedBriefIdeaBoard locale={locale} review={ideaBoard.review} />
          ) : null}
        </div>
      ) : (
        <p role="status">{roundBriefCopy(locale).unavailable}</p>
      )}
    </CreateAiShell>
  );
}

function CreateAiContent() {
  const { locale } = useLocale();
  const { creator, canEdit } = useWorkspace();
  const identity = creator ? `${creator.userId}:${creator.workspaceId}` : null;
  const [invalidatedIdentity, setInvalidatedIdentity] = useState<string | null>(null);
  const invalidate = useCallback(() => setInvalidatedIdentity(identity), [identity]);
  useEffect(() => {
    const events = [AUTH_CHANGE_EVENT, SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT];
    events.forEach((event) => window.addEventListener(event, invalidate));
    return () => events.forEach((event) => window.removeEventListener(event, invalidate));
  }, [invalidate]);
  if (!creator || !canEdit || identity === invalidatedIdentity) {
    return (
      <CreateAiShell locale={locale}>
        <p role="status">{roundBriefCopy(locale).unavailable}</p>
      </CreateAiShell>
    );
  }
  return (
    <CreateAiAuthoring
      key={identity}
      actorId={creator.userId}
      workspaceId={creator.workspaceId}
      locale={locale}
      onIdentityChanged={invalidate}
    />
  );
}

function CreateAiShell({ children, locale }: { children: ReactNode; locale: SupportedLocale }) {
  const copy = roundBriefCopy(locale);
  return (
    <WorkspaceShell
      actions={
        <Link className="button-quiet" href="/create">
          {creationGoalMessages(locale).allGoals}
        </Link>
      }
      description={aiCreationDirectionCopy(locale).description}
      eyebrow={copy.beta}
      title={copy.create}
      translationLevel="full"
    >
      {children}
    </WorkspaceShell>
  );
}

export default function CreateAiPage() {
  return (
    <WorkspaceProvider>
      <CreateAiContent />
    </WorkspaceProvider>
  );
}
