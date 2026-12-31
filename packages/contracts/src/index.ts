import {
  ProductFeatureKeySchema,
  ProductFeatureUnavailableReasonSchema,
  RoundCohostUnavailableReasonSchema,
  WorkspaceCapabilityUnavailableReasonSchema,
} from "./feature-policy";
import {
  PresentationSpatialLayoutSchema,
  PresentationSpatialSnapshotSchema,
} from "./presentation-spatial";
export * from "./presentation-spatial";
import { z } from "zod";
import {
  privatePresentationTemplatePollSlot,
  privatePresentationTemplateStructureSlotMatches,
  PrivatePresentationTemplateFillTextSchema,
  PrivatePresentationTemplateImagesRefSchema,
  PrivatePresentationTemplatePollsRefSchema,
  PrivatePresentationTemplateSectionsRefSchema,
  PrivatePresentationTemplateStructureRefSchema,
  PrivatePresentationTemplateStyleRefSchema,
  reviewPrivatePresentationTemplateSections,
  type PrivatePresentationTemplateImageSlot,
  type PrivatePresentationTemplatePolls,
  type PrivatePresentationTemplateSections,
  type PrivatePresentationTemplateStructure,
  type PrivatePresentationTemplateStructureSlot,
} from "./private-presentation-templates";
import { SupportedLocaleSchema, type SupportedLocale } from "./locales";
export * from "./locales";
import { DEFAULT_SESSION_POLICY, SessionPolicySchema } from "./auth-session";
export * from "./auth-session";
export * from "./library-discovery";
export * from "./feature-policy";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export { PRODUCT_BRAND } from "./product-brand";
export * from "./audience-scopes";
export * from "./qna-policy";
export * from "./text-opinions";
export * from "./presentation-text";
export * from "./presentation-visual-import";
export * from "./presentation-assistance";
export * from "./presentation-text-assistance";
import {
  authoringApplyBindingFields,
  AuthoringApplyReceiptV1Schema,
  AuthoringContentHashSchema,
  AuthoringRequestIdSchema,
  requireAuthoringApplyBinding,
  SourceAuthoringJobRequestV1Schema,
} from "./authoring-ai";
export * from "./authoring-ai";
import {
  AuthoringDocumentSourceSchema,
  requireAuthoringDocumentMime,
  roundBriefExcerptLimits,
  RoundBriefExcerptSectionSchema,
  type RoundBriefExcerptSection,
} from "./round-brief-document";
export * from "./round-brief-document";
import {
  SourceBriefCitationSchema,
  SourceBriefExcerptIdSchema,
  SourceBriefModelCitationSchema,
  sourceBriefCitationsMatchBasis,
  sourceBriefTextIsSafe as roundBriefDraftText,
} from "./source-brief-citations";
import { presentationBriefSlideLimits } from "./presentation-brief-slide-limits";
export { presentationBriefSlideLimits } from "./presentation-brief-slide-limits";
import {
  createReviewedBriefPresentationChartNode,
  parseSourcePresentationChart,
  SourcePresentationBriefChartSchema,
  SourcePresentationBriefChartSourceIdSchema,
  type SourcePresentationBriefChart,
} from "./source-presentation-brief-chart";
import {
  createReviewedBriefPresentationDiagramNodes,
  parseSourcePresentationDiagram,
  SourcePresentationBriefDiagramSchema,
  type SourcePresentationBriefDiagram,
} from "./source-presentation-brief-diagram";
export {
  parseSourcePresentationDiagram,
  SourcePresentationBriefDiagramSchema,
  type SourcePresentationBriefDiagram,
} from "./source-presentation-brief-diagram";
export {
  createReviewedBriefPresentationChartNode,
  parseSourcePresentationChart,
  SourcePresentationBriefChartSchema,
  type SourcePresentationBriefChart,
  type SourcePresentationChartData,
} from "./source-presentation-brief-chart";
import { SourceSurveyBriefProposalSchema } from "./source-survey-brief";
export * from "./source-survey-brief";
import { SourceIdeaBoardBriefProposalSchema } from "./source-idea-board-brief";
import { CreateReviewedBriefIdeaBoardSchema } from "./idea-boards";
export * from "./source-idea-board-brief";
import {
  PresentationTextLanguageSchema,
  type PresentationTextLanguage,
} from "./presentation-languages";
export * from "./presentation-languages";
import { PresentationTextResponseMetadataSchema } from "./presentation-text";
export * from "./session-summaries";
export * from "./canvas-boards";
export * from "./canvas-sharing";
export * from "./board-invitations";
export * from "./canvas-facilitation";
export * from "./canvas-diagram-geometry";
export * from "./canvas-artifact-links";
export * from "./canvas-template-catalog";
export * from "./canvas-template-factory";
export * from "./presentation-scene-prototype";
export * from "./presentation-scene";
export * from "./presentation-rich-text";
export * from "./presentation-scene-adapter";
import {
  createPresentationDesignScene,
  PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
  PRESENTATION_LANGUAGE_SCENE_SCHEMA_VERSION,
  PRESENTATION_STYLED_DOCUMENT_SCHEMA_VERSION,
  PRESENTATION_STYLED_SCENE_SCHEMA_VERSION,
  PRESENTATION_MOTION_BACKGROUND_DOCUMENT_SCHEMA_VERSION,
  PRESENTATION_MOTION_BACKGROUND_SCENE_SCHEMA_VERSION,
  PresentationSceneDesignSchema,
  type PresentationSceneDesign,
  type PresentationSceneDraft,
  type PresentationSceneNode,
} from "./presentation-scene";
import {
  ContentSlideLayoutSchema,
  ContentSlideDraftSchema,
  ContentSlideSchema,
  PresentationCitationSchema,
  PresentationSourceDisclosureSchema,
  PresentationLiveContentBlockSchema,
} from "./presentation-content";
export * from "./presentation-content";
import {
  hasTextOpinionQuestions,
  isTextOpinionQuestion,
  normalizeTextResponse,
  TextResponseValueSchema,
  TextResponseDistributionSchema,
  TextResponseModerationStatusSchema,
  TextResponseModerationCountsSchema,
  TEXT_RESPONSE_MAX_QUESTIONS,
} from "./text-opinions";

export {
  clampContentSlideFrame,
  contentSlideMediaFrame,
  fitContentSlideFrameAroundMedia,
  regionContentSlideFrames,
  regionForContentSlideFrame,
  resolveContentSlideFrames,
  starterContentSlideFrames,
} from "./slide-geometry";

export {
  applyRecoveryPackUpdate,
  buildRecoveryPackUpdatePreview,
  recoveryPackQuestionSemanticValue,
  recoveryPackUpdateLinkIssue,
  RecoveryPackUpdateError,
  type RecoveryPackUpdateComparison,
  type RecoveryPackUpdateErrorCode,
  type RecoveryPackUpdateTarget,
} from "./recovery-pack-updates";

export {
  applyPresentationRecoveryPackUpdate,
  buildPresentationRecoveryPackUpdatePreview,
  presentationRecoveryPackUpdateLinkIssue,
  type PresentationRecoveryPackUpdateComparison,
} from "./presentation-recovery-pack-updates";

import {
  RoundClientCapabilitiesSchema,
  RoundProtocolSchema,
  requiresExtendedRoundResponses,
  hasRankingQuestions,
} from "./round-protocol";
export * from "./round-protocol";
export * from "./management-navigation";
export * from "./presentation-source-digest";
export * from "./presentation-question-suggestions";

function isHttpOrHttpsUrl(value: string) {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

export const errorCodes = [
  "INVALID_CODE",
  "SESSION_FULL",
  "SESSION_LOCKED",
  "NICKNAME_REJECTED",
  "PASSWORD_REQUIRED",
  "INVALID_PASSWORD",
  "STALE_VERSION",
  "ANSWER_LATE",
  "ANSWER_INVALID",
  "ENTITLEMENT_LIMIT",
  "UNAUTHORIZED",
  "SESSION_EXPIRED",
  "EMAIL_DELIVERY_FAILED",
  "ARTIFACT_NOT_ARCHIVED",
  "ARTIFACT_IN_USE",
  "RATE_LIMITED",
  "NOT_FOUND",
  "VALIDATION_ERROR",
  "CONFLICT",
  "DEPENDENCY_UNAVAILABLE",
  "QNA_DISABLED",
  "MODERATION_REQUIRED",
  "QNA_RATE_LIMITED",
  "THEME_NOT_FOUND",
  "THEME_VERSION_UNSUPPORTED",
  "INTERACTIONS_DISABLED",
  "CHAT_DISABLED",
  "CHAT_MUTED",
  "CHAT_RATE_LIMITED",
  "CHAT_CAPACITY_REACHED",
  "AUDIENCE_BANNED",
  "SIGNAL_RATE_LIMITED",
  "MESSAGE_REMOVED",
  "INVALID_REACTION",
  "AUDIENCE_SYNC_REQUIRED",
  "ROOM_CLOSED",
  "PRECONDITION_REQUIRED",
  "STALE_DRAFT",
  "STALE_SESSION",
  "PARTICIPANT_LIMIT",
  "PHASE_CLOSED",
  "ALREADY_RESPONDED",
  "IDEMPOTENCY_CONFLICT",
  "IMPORT_VALIDATION_FAILED",
  "EXPORT_VALIDATION_FAILED",
  "FOLLOWUP_NOT_OPEN",
  "FOLLOWUP_CLOSED",
  "FOLLOWUP_COMPLETED",
  "AUTHORING_DISABLED",
  "AUTHORING_LIMIT",
  "INSTITUTION_NOT_ENABLED",
  "INSTITUTION_AUTH_REQUIRED",
  "FEDERATED_AUTH_DISABLED",
  "FEDERATED_IDENTITY_NOT_LINKED",
  "FEDERATED_AUTH_REPLAYED",
  "LTI_DISABLED",
  "LTI_REGISTRATION_NOT_FOUND",
  "LTI_LAUNCH_INVALID",
  "INTERNAL_ERROR",
  "CLIENT_UPDATE_REQUIRED",
] as const;

export const ErrorCodeSchema = z.enum(errorCodes);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    requestId: z.string().optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const PublicFeaturesSchema = z.object({
  publicWebUrl: z.string().url(),
  developmentEmailInboxUrl: z
    .string()
    .url()
    .refine(isHttpOrHttpsUrl, "Must use HTTP or HTTPS")
    .optional(),
  mediaUploads: z.boolean(),
  billing: z.enum(["disabled", "stripe"]),
  communityMode: z.boolean(),
  signups: z.boolean(),
  sessionCreation: z.boolean(),
  roundExperiences: z.boolean(),
  audiencePulse: z.boolean(),
  roomChat: z.boolean(),
  uxBeta: z.boolean().default(false),
  recoveryRehearsal: z.boolean().default(false),
  practiceAssignments: z.boolean().default(false),
  presentations: z.boolean().default(false),
});
export type PublicFeatures = z.infer<typeof PublicFeaturesSchema>;

export const BoardLaunchUnavailableReasonSchema = z.enum([
  "operational_pause",
  "organization_restricted",
]);
export type BoardLaunchUnavailableReason = z.infer<typeof BoardLaunchUnavailableReasonSchema>;

export const WorkspaceProductFeaturesSchema = z.object({
  ideaBoards: z.boolean().optional(),
  ideaBoardsCreationUnavailableReason:
    ProductFeatureUnavailableReasonSchema.optional().catch(undefined),
  ideaBoardsLaunchUnavailableReason: BoardLaunchUnavailableReasonSchema.optional().catch(undefined),
  canvasBoards: z.boolean().optional(),
  canvasBoardsCreationUnavailableReason:
    ProductFeatureUnavailableReasonSchema.optional().catch(undefined),
  canvasBoardsLaunchUnavailableReason:
    BoardLaunchUnavailableReasonSchema.optional().catch(undefined),
  canvasBoardSharing: z.boolean().optional(),
  canvasBoardRealtime: z.boolean().optional(),
  multiSelectPolls: z.boolean().default(false),
  rankingPolls: z.boolean().default(false),
  openTextPolls: z.boolean().default(false),
  wordCloudPolls: z.boolean().default(false),
  roundExperiences: z.boolean(),
  audiencePulse: z.boolean(),
  roomChat: z.boolean(),
  uxBeta: z.boolean(),
  recoveryRehearsal: z.boolean(),
  practiceAssignments: z.boolean(),
  workspaceShell: z.boolean(),
  builderV2: z.boolean(),
  presentations: z.boolean(),
  presentationRealtime: z.boolean(),
  presentationRealtimeUnavailableReason:
    ProductFeatureUnavailableReasonSchema.optional().catch(undefined),
  presentationCompanion: z.boolean().default(false),
  liveFlexMode: z.boolean().default(false),
  questionHealth: z.boolean().default(false),
  recoveryPacks: z.boolean().default(false),
  surveys: z.boolean().default(false),
  surveyPages: z.boolean().default(false),
  groups: z.boolean(),
  discover: z.boolean(),
});
export type WorkspaceProductFeatures = z.infer<typeof WorkspaceProductFeaturesSchema>;

export const roundBriefLimits = {
  prompt: 2_000,
  title: 160,
  audience: 120,
  durationMinutes: 180,
  style: 80,
  objective: 400,
  assumptions: 5,
  assumptionLength: 240,
} as const;
export const RoundBriefPromptSchema = z.string().trim().min(1).max(roundBriefLimits.prompt);
/** A planning brief only. It carries no sourced claims, questions, or answer keys. */
export const RoundBriefSchema = z.strictObject({
  title: z.string().trim().min(1).max(roundBriefLimits.title),
  audience: z.string().trim().min(1).max(roundBriefLimits.audience),
  durationMinutes: z.number().int().min(1).max(roundBriefLimits.durationMinutes),
  language: SupportedLocaleSchema,
  style: z.string().trim().min(1).max(roundBriefLimits.style),
  objective: z.string().trim().min(1).max(roundBriefLimits.objective),
  assumptions: z
    .array(z.string().trim().min(1).max(roundBriefLimits.assumptionLength))
    .min(1)
    .max(roundBriefLimits.assumptions),
});
export type RoundBrief = z.infer<typeof RoundBriefSchema>;

/** Only the immediately preceding prompt and generated brief are eligible as history. */
export const RoundBriefHistorySchema = z.strictObject({
  prompt: RoundBriefPromptSchema,
  brief: RoundBriefSchema,
});
export type RoundBriefHistory = z.infer<typeof RoundBriefHistorySchema>;

const RoundBriefHistoryReceiptSchema = z.string().regex(/^\d{13}\.[a-f0-9]{64}$/u);

export const RoundQuestionRewriteRequestSchema = z.strictObject({
  parentJobId: AuthoringRequestIdSchema,
  proposalRevision: AuthoringContentHashSchema,
  questionId: z.uuid(),
  currentRevision: z.lazy(() => RoundQuestionRevisionSchema).optional(),
});
export type RoundQuestionRewriteRequest = z.infer<typeof RoundQuestionRewriteRequestSchema>;

/** Each turn carries only its approved prompt, locale, sources, and planning context. */
export const RoundBriefGenerationRequestFieldsSchema = z.strictObject({
  prompt: RoundBriefPromptSchema,
  language: SupportedLocaleSchema,
  excerpts: z
    .array(RoundBriefExcerptSectionSchema.omit({ truncated: true }))
    .max(roundBriefExcerptLimits.selectedSections)
    .refine((excerpts) => new Set(excerpts.map(({ id }) => id)).size === excerpts.length, {
      message: "Duplicate excerpt identifier",
    }),
  catalog: z.lazy(() => RoundBriefCatalogRefsSchema).optional(),
  history: RoundBriefHistorySchema.extend({ receipt: RoundBriefHistoryReceiptSchema }).optional(),
  questionBrief: RoundBriefSchema.optional(),
  questionRewrite: RoundQuestionRewriteRequestSchema.optional(),
  presentationBrief: RoundBriefSchema.optional(),
  presentationInteractions: z.literal(true).optional(),
  presentationLength: z.literal("extended").optional(),
  presentationChartSourceIds: z
    .array(SourcePresentationBriefChartSourceIdSchema)
    .min(1)
    .max(roundBriefExcerptLimits.selectedSections)
    .refine((ids) => new Set(ids).size === ids.length, "Approve each chart source once")
    .optional(),
  presentationDiagramSourceIds: z
    .array(SourceBriefExcerptIdSchema)
    .min(1)
    .max(roundBriefExcerptLimits.selectedSections)
    .refine((ids) => new Set(ids).size === ids.length, "Approve each diagram source once")
    .optional(),
  surveyBrief: RoundBriefSchema.optional(),
  boardBrief: RoundBriefSchema.optional(),
  briefOnly: z.literal(true).optional(),
});
export type RoundBriefGenerationRequest = z.infer<typeof RoundBriefGenerationRequestFieldsSchema>;

type SourceBriefTurn = Omit<RoundBriefGenerationRequest, "history"> & { history?: unknown };

function approvedPresentationVisualSourcesMatchExcerpts({
  presentationChartSourceIds,
  presentationDiagramSourceIds,
  briefOnly,
  excerpts,
}: Pick<
  SourceBriefTurn,
  "presentationChartSourceIds" | "presentationDiagramSourceIds" | "briefOnly" | "excerpts"
>) {
  const matches = (sourceIds: string[] | undefined, parse: (text: string) => unknown) =>
    !sourceIds ||
    (!briefOnly &&
      sourceIds.every((sourceId) =>
        excerpts.some(({ id, text }) => id === sourceId && parse(text)),
      ));
  return (
    matches(presentationChartSourceIds, parseSourcePresentationChart) &&
    matches(presentationDiagramSourceIds, parseSourcePresentationDiagram)
  );
}

function isReviewedSourceBriefTurn(
  {
    prompt,
    language,
    excerpts,
    history,
    catalog,
    questionBrief,
    questionRewrite,
    briefOnly,
  }: SourceBriefTurn,
  brief?: RoundBrief,
): boolean {
  return (
    Boolean(brief) &&
    !catalog?.privateTemplate &&
    !history &&
    !questionBrief &&
    !questionRewrite &&
    brief?.objective === prompt &&
    brief.language === language &&
    (briefOnly
      ? excerpts.length === 0 && catalog === undefined
      : Boolean(excerpts.length || catalog?.round || catalog?.starter)) &&
    excerpts.every(
      ({ id, locator }) =>
        !id.startsWith("catalog:") && locator === locator.trim() && locator.length > 0,
    ) &&
    roundProposalStorageSafe(brief) &&
    roundProposalStorageSafe(excerpts)
  );
}

/** A turn uses a displayed brief for one artifact, with explicit approval of its input basis. */
export function isSourcePresentationBriefTurn(input: SourceBriefTurn) {
  return (
    !input.surveyBrief &&
    !input.boardBrief &&
    approvedPresentationVisualSourcesMatchExcerpts(input) &&
    isReviewedSourceBriefTurn(input, input.presentationBrief)
  );
}

export function isSourceSurveyBriefTurn(input: SourceBriefTurn) {
  return (
    !input.presentationBrief &&
    !input.presentationInteractions &&
    !input.presentationLength &&
    !input.presentationChartSourceIds &&
    !input.presentationDiagramSourceIds &&
    !input.boardBrief &&
    isReviewedSourceBriefTurn(input, input.surveyBrief)
  );
}

export function isSourceIdeaBoardBriefTurn(input: SourceBriefTurn) {
  return (
    !input.presentationBrief &&
    !input.presentationInteractions &&
    !input.presentationLength &&
    !input.presentationChartSourceIds &&
    !input.presentationDiagramSourceIds &&
    !input.surveyBrief &&
    isReviewedSourceBriefTurn(input, input.boardBrief) &&
    CreateReviewedBriefIdeaBoardSchema.shape.title.safeParse(input.boardBrief?.title).success
  );
}

function hasValidBriefOnlyBasis(turn: SourceBriefTurn) {
  return (
    !turn.briefOnly ||
    isSourcePresentationBriefTurn(turn) ||
    isSourceSurveyBriefTurn(turn) ||
    isSourceIdeaBoardBriefTurn(turn)
  );
}

const briefOnlyBasisIssue = {
  path: ["briefOnly"],
  message: "Approve exactly one artifact brief without sources or history",
};

const validPresentationLengthTurn = (turn: SourceBriefTurn) =>
  !turn.presentationLength || isSourcePresentationBriefTurn(turn);
const presentationLengthTurnIssue = {
  path: ["presentationLength"],
  message: "Approve a Presentation brief to request an extended deck",
};

const validPresentationChartTurn = (turn: SourceBriefTurn) =>
  !turn.presentationChartSourceIds || isSourcePresentationBriefTurn(turn);
const presentationChartTurnIssue = {
  path: ["presentationChartSourceIds"],
  message: "Choose chart sources from the approved comparison excerpts for this Presentation",
};

const validPresentationDiagramTurn = (turn: SourceBriefTurn) =>
  !turn.presentationDiagramSourceIds || isSourcePresentationBriefTurn(turn);
const presentationDiagramTurnIssue = {
  path: ["presentationDiagramSourceIds"],
  message: "Choose diagram sources from the approved numbered excerpts for this Presentation",
};

export function roundBriefPrivateTemplateTurnAllowed(turn: SourceBriefTurn) {
  return (
    !turn.catalog?.privateTemplate ||
    (Boolean(turn.questionBrief) &&
      !turn.history &&
      !turn.briefOnly &&
      !turn.presentationBrief &&
      !turn.surveyBrief &&
      !turn.boardBrief)
  );
}
const privateTemplateTurnIssue = {
  path: ["catalog", "privateTemplate"],
  message: "Use a saved Round template only when reviewing Round questions",
};

export const RoundBriefGenerationRequestSchema = RoundBriefGenerationRequestFieldsSchema.refine(
  hasValidBriefOnlyBasis,
  briefOnlyBasisIssue,
)
  .refine(validPresentationLengthTurn, presentationLengthTurnIssue)
  .refine(validPresentationChartTurn, presentationChartTurnIssue)
  .refine(validPresentationDiagramTurn, presentationDiagramTurnIssue)
  .refine(roundBriefPrivateTemplateTurnAllowed, privateTemplateTurnIssue);

export const CreateRoundBriefJobSchema = RoundBriefGenerationRequestFieldsSchema.extend({
  requestId: AuthoringRequestIdSchema,
})
  .refine(hasValidBriefOnlyBasis, briefOnlyBasisIssue)
  .refine(validPresentationLengthTurn, presentationLengthTurnIssue)
  .refine(validPresentationChartTurn, presentationChartTurnIssue)
  .refine(validPresentationDiagramTurn, presentationDiagramTurnIssue)
  .refine(roundBriefPrivateTemplateTurnAllowed, privateTemplateTurnIssue);
export type CreateRoundBriefJob = z.infer<typeof CreateRoundBriefJobSchema>;

export const roundBriefSummaryLimits = {
  points: 5,
  citationsPerPoint: 3,
  pointCharacters: 400,
} as const;

export const AiCreationIntentSchema = z.strictObject({
  format: z.enum(["round", "presentation", "survey", "board"]),
  followUpSurvey: z.string().trim().min(1).max(roundBriefLimits.objective).optional(),
});
export type AiCreationIntent = z.infer<typeof AiCreationIntentSchema>;

export const RoundBriefGenerationSchema = z.strictObject({
  creationIntent: AiCreationIntentSchema.optional(),
  brief: RoundBriefSchema,
  summary: z
    .array(
      z.strictObject({
        text: z.string().trim().min(1).max(roundBriefSummaryLimits.pointCharacters),
        citations: z
          .array(
            z.strictObject({
              sourceId: RoundBriefExcerptSectionSchema.shape.id,
              quote: RoundBriefExcerptSectionSchema.shape.text,
            }),
          )
          .min(1)
          .max(roundBriefSummaryLimits.citationsPerPoint),
      }),
    )
    .max(roundBriefSummaryLimits.points),
  proposal: z.lazy(() => RoundQuestionProposalSchema).optional(),
  questionRewrite: z.lazy(() => RoundQuestionRevisionSchema).optional(),
  presentationProposal: z.lazy(() => SourcePresentationBriefProposalSchema).optional(),
  surveyProposal: SourceSurveyBriefProposalSchema.optional(),
  boardProposal: SourceIdeaBoardBriefProposalSchema.optional(),
});
export type RoundBriefGeneration = z.infer<typeof RoundBriefGenerationSchema>;

/** The API attaches the receipt after validating the model's response. */
// Older clients parse the exact job result shape. Apply-aware clients opt into the revision.
export const aiCreationIntentAccept = "application/json;profile=pollingpops-ai-creation-intent-v1";
export const roundQuestionProposalReviewAccept =
  "application/json;profile=pollingpops-round-proposal-review-v1";
export const sourcePresentationBriefProposalReviewAccept =
  "application/json;profile=pollingpops-source-presentation-brief-v1";
export const sourceSurveyBriefProposalReviewAccept =
  "application/json;profile=pollingpops-source-survey-brief-v1";
export const sourceIdeaBoardBriefProposalReviewAccept =
  "application/json;profile=pollingpops-source-idea-board-brief-v1";
export const roundBriefProviderHeader = "x-authoring-ai-provider";
export const roundBriefGoogleProvider = "google_gemini";

export const CloudAiProviderIdSchema = z.enum(["openai", "gemini", "claude"]);
export type CloudAiProviderId = z.infer<typeof CloudAiProviderIdSchema>;

export const RoundBriefCloudProviderSchema = z.strictObject({
  provider: CloudAiProviderIdSchema,
  model: z.string().min(1).max(200),
  approval: AuthoringContentHashSchema,
});
export type RoundBriefCloudProvider = z.infer<typeof RoundBriefCloudProviderSchema>;

export const RoundBriefGenerationResponseSchema = RoundBriefGenerationSchema.extend({
  historyReceipt: RoundBriefHistoryReceiptSchema.optional(),
  proposalRevision: AuthoringContentHashSchema.optional(),
  presentationProposalRevision: AuthoringContentHashSchema.optional(),
  surveyProposalRevision: AuthoringContentHashSchema.optional(),
  boardProposalRevision: AuthoringContentHashSchema.optional(),
});
export type RoundBriefGenerationResponse = z.infer<typeof RoundBriefGenerationResponseSchema>;

export const RoundBriefJobErrorCodeSchema = z.enum([
  "ROUND_BRIEF_GENERATION_FAILED",
  "ROUND_BRIEF_GENERATION_UNAVAILABLE",
  "ROUND_BRIEF_HISTORY_STALE",
  "ROUND_BRIEF_CATALOG_STALE",
]);
export type RoundBriefJobErrorCode = z.infer<typeof RoundBriefJobErrorCodeSchema>;

export const RoundBriefJobSchema = z
  .strictObject({
    id: AuthoringRequestIdSchema,
    status: z.enum(["pending", "processing", "ready", "failed", "expired", "canceled"]),
    expiresAt: z.iso.datetime(),
    result: RoundBriefGenerationResponseSchema.optional(),
    errorCode: RoundBriefJobErrorCodeSchema.optional(),
  })
  .refine((job) => (job.status === "ready") === (job.result !== undefined), {
    message: "Only a ready job carries a result",
  })
  .refine((job) => (job.status === "failed") === (job.errorCode !== undefined), {
    message: "A failed job carries an error code",
  });
export type RoundBriefJob = z.infer<typeof RoundBriefJobSchema>;

function matchesApprovedBrief(brief: RoundBrief, approvedBrief: RoundBrief | undefined) {
  // Parsing both objects gives the brief the same field order after storage.
  const approved = RoundBriefSchema.safeParse(approvedBrief);
  const returned = RoundBriefSchema.safeParse(brief);
  return (
    approved.success &&
    returned.success &&
    JSON.stringify(approved.data) === JSON.stringify(returned.data)
  );
}

/** Bind an uncited artifact proposal to its canonical reviewed brief. */
export function reviewedBriefInputDigest(brief: RoundBrief) {
  const input = ["reviewed-artifact-brief-v1", RoundBriefSchema.parse(brief)];
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(input))));
}

/** Verify the result against the approved brief and sources for this turn. */
export function roundBriefGenerationMatchesInput(
  result: RoundBriefGeneration,
  input: Pick<
    SourceBriefTurn,
    | "language"
    | "excerpts"
    | "catalog"
    | "history"
    | "briefOnly"
    | "questionBrief"
    | "questionRewrite"
    | "presentationBrief"
    | "presentationInteractions"
    | "presentationLength"
    | "presentationChartSourceIds"
    | "presentationDiagramSourceIds"
    | "surveyBrief"
    | "boardBrief"
  >,
  sourceCatalog?: RoundBriefInputs,
): boolean {
  if (
    result.brief.language !== input.language ||
    (result.creationIntent &&
      (input.questionBrief || input.presentationBrief || input.surveyBrief || input.boardBrief)) ||
    (input.presentationLength && !input.presentationBrief) ||
    !approvedPresentationVisualSourcesMatchExcerpts(input)
  )
    return false;
  const survey = Boolean(input.surveyBrief || result.surveyProposal);
  const presentation = Boolean(
    input.presentationBrief ||
    input.presentationInteractions ||
    input.presentationChartSourceIds ||
    input.presentationDiagramSourceIds ||
    result.presentationProposal,
  );
  const board = Boolean(input.boardBrief || result.boardProposal);
  const reviewedSourceTurns = [survey, presentation, board].filter(Boolean).length;
  if (reviewedSourceTurns) {
    if (reviewedSourceTurns !== 1) return false;
    const proposal = result.boardProposal ?? result.surveyProposal ?? result.presentationProposal;
    const approvedBrief = input.boardBrief ?? input.surveyBrief ?? input.presentationBrief;
    if (
      !proposal ||
      !approvedBrief ||
      input.questionBrief ||
      input.questionRewrite ||
      result.proposal ||
      result.questionRewrite ||
      result.summary.length > 0 ||
      ("slides" in proposal &&
        !input.presentationInteractions &&
        proposal.slides.some(({ interaction }) => interaction)) ||
      !matchesApprovedBrief(result.brief, approvedBrief)
    )
      return false;
    const items =
      "slides" in proposal
        ? proposal.slides
        : "questions" in proposal
          ? proposal.questions
          : proposal.suggestions;
    if (!sourceBriefCitationsMatchBasis(items, proposal.basis)) return false;
    if ("slides" in proposal) {
      const { min, max } = presentationBriefSlideLimits[input.presentationLength ?? "standard"];
      if (
        proposal.slides.length < min ||
        proposal.slides.length > max ||
        !sourcePresentationBriefDiagramsMatchBasis(proposal)
      )
        return false;
      const diagram = proposal.slides.find(({ diagram }) => diagram)?.diagram;
      if (
        diagram &&
        (!input.presentationDiagramSourceIds?.includes(diagram.sourceId) ||
          !input.excerpts.some(
            ({ id, locator, text }) =>
              diagram.sourceId === id && diagram.locator === locator && diagram.quote === text,
          ))
      )
        return false;
      const charts = proposal.slides.flatMap(({ chart }) => (chart ? [chart] : []));
      const [chart] = charts;
      if (
        charts.length > 1 ||
        (chart &&
          (!input.presentationChartSourceIds?.includes(chart.sourceId) ||
            !SourcePresentationBriefChartSchema.safeParse(chart).success ||
            !input.excerpts.some(
              ({ id, locator, text }) =>
                chart.sourceId === id && chart.locator === locator && chart.quote === text,
            )))
      )
        return false;
    }
    if (input.briefOnly) {
      return (
        proposal.basis === "reviewed-brief" &&
        input.excerpts.length === 0 &&
        input.catalog === undefined &&
        sourceCatalog === undefined &&
        input.history === undefined &&
        proposal.sourceDigest === reviewedBriefInputDigest(approvedBrief)
      );
    }
    if (proposal.basis || (sourceCatalog && !isSourcePresentationBriefCatalogSafe(sourceCatalog)))
      return false;
    const approvedSources = sourcePresentationBriefSources(input.excerpts, sourceCatalog);
    const sources = new Map(approvedSources.map((source) => [source.id, source]));
    if (
      !sources.size ||
      sources.size !== approvedSources.length ||
      proposal.sourceDigest !== sourcePresentationBriefSourceDigest(input.excerpts, sourceCatalog)
    )
      return false;
    return items.every(({ citations }) =>
      citations.every(({ sourceId, locator, quote }) => {
        const source = sources.get(sourceId);
        return source?.locator === locator && source.text.includes(quote);
      }),
    );
  }
  if (input.briefOnly) return false;
  if (input.questionRewrite || result.questionRewrite)
    return (
      Boolean(input.questionRewrite) &&
      result.questionRewrite?.questionId === input.questionRewrite?.questionId &&
      !result.proposal &&
      result.summary.length === 0 &&
      matchesApprovedBrief(result.brief, input.questionBrief)
    );

  const excerptText = new Map(input.excerpts.map(({ id, text }) => [id, text]));
  const citesApprovedExcerpt = ({ sourceId, quote }: { sourceId: string; quote: string }) =>
    excerptText.get(sourceId)?.includes(quote) === true;
  if (result.proposal) {
    if (result.summary.length > 0 || !matchesApprovedBrief(result.brief, input.questionBrief))
      return false;

    const { citations, draft } = result.proposal;
    const pin = input.catalog?.privateTemplate;
    if (pin) {
      const template = sourceCatalog?.privateTemplate;
      if (
        !template ||
        template.ref.id !== pin.id ||
        template.ref.mode !== pin.mode ||
        template.ref.digest !== pin.digest ||
        !matchesRoundTemplateDesign(result.proposal, template)
      )
        return false;
    } else if (result.proposal.templateStructure) return false;
    if (excerptText.size === 0) return citations.length === 0;
    const citedQuestions = new Set(citations.map(({ questionId }) => questionId));
    return (
      draft.questions.every(({ id }) => citedQuestions.has(id)) &&
      citations.every(citesApprovedExcerpt)
    );
  }
  if (input.questionBrief || (input.excerpts.length === 0) !== (result.summary.length === 0))
    return false;
  return result.summary.every(({ citations }) => citations.every(citesApprovedExcerpt));
}

export const UpdateLocalePreferenceSchema = z.object({
  locale: SupportedLocaleSchema,
});
export type UpdateLocalePreference = z.infer<typeof UpdateLocalePreferenceSchema>;

export const OperationalFeatureFlagsSchema = z.object({
  signups: z.boolean(),
  sessionCreation: z.boolean(),
  mediaUploads: z.boolean(),
  roundExperiences: z.boolean(),
  audiencePulse: z.boolean(),
  roomChat: z.boolean(),
});
export type OperationalFeatureFlags = z.infer<typeof OperationalFeatureFlagsSchema>;

export const OperationalFeaturesUpdateSchema = OperationalFeatureFlagsSchema.partial().refine(
  (update) => Object.keys(update).length > 0,
  "Provide at least one operational feature",
);
export type OperationalFeaturesUpdate = z.infer<typeof OperationalFeaturesUpdateSchema>;

export const OperationalFeaturesViewSchema = z.object({
  configured: OperationalFeatureFlagsSchema,
  runtime: OperationalFeatureFlagsSchema.extend({ updatedAt: z.string().datetime().nullable() }),
  effective: OperationalFeatureFlagsSchema,
});
export type OperationalFeaturesView = z.infer<typeof OperationalFeaturesViewSchema>;

export const PlanSchema = z.enum(["free", "pro", "team"]);
export type Plan = z.infer<typeof PlanSchema>;

export const EntitlementsSchema = z.object({
  plan: PlanSchema,
  maxParticipants: z.number().int().positive(),
  maxPublishedQuizzes: z.number().int().positive().nullable(),
  reportRetentionDays: z.number().int().positive(),
  csvExport: z.boolean(),
  brandTheme: z.boolean(),
  followups: z.boolean(),
  cohosting: z.boolean().default(false),
  passwordProtection: z.boolean().optional(),
  featureGrants: z.partialRecord(ProductFeatureKeySchema, z.boolean()).optional(),
  authoringJobsPerMonth: z.number().int().nonnegative().nullable(),
  maxPracticePersonalLinks: z.number().int().nonnegative().default(0),
  recoveryTrails: z.boolean().default(false),
  maxRecoveryStages: z.number().int().nonnegative().default(0),
  conceptHealth: z.boolean().default(false),
  decisionReplay: z.boolean().default(false),
});
export type Entitlements = z.infer<typeof EntitlementsSchema>;

const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a six-digit hexadecimal colour such as #0B2239")
  .transform((value) => value.toUpperCase());

function relativeLuminance(hexColor: string) {
  const channels = [1, 3, 5].map((offset) =>
    Number.parseInt(hexColor.slice(offset, offset + 2), 16),
  );
  const [red, green, blue] = channels.map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

export function colorContrastRatio(first: string, second: string) {
  const light = Math.max(relativeLuminance(first), relativeLuminance(second));
  const dark = Math.min(relativeLuminance(first), relativeLuminance(second));
  return (light + 0.05) / (dark + 0.05);
}

export const BrandThemeSchema = z
  .object({
    organizationName: z.string().trim().min(1).max(80),
    primaryColor: HexColorSchema,
    accentColor: HexColorSchema,
    colorMode: z.enum(["light", "dark"]).optional(),
  })
  .superRefine((theme, ctx) => {
    for (const field of ["primaryColor", "accentColor"] as const) {
      if (colorContrastRatio(theme[field], "#FFFFFF") < 4.5) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: "Choose a darker colour with at least 4.5:1 contrast against white",
        });
      }
    }
  });
export type BrandTheme = z.infer<typeof BrandThemeSchema>;

export const RoundCategorySchema = z.enum([
  "general",
  "education",
  "business",
  "technical",
  "safety_compliance",
  "icebreaker",
  "science",
  "health_wellbeing",
  "arts_culture",
  "leadership",
  "sustainability",
  "community",
]);
export type RoundCategory = z.infer<typeof RoundCategorySchema>;

export const ExperiencePresetIdSchema = z.enum([
  "pops",
  "focus",
  "campus",
  "studio",
  "blueprint",
  "signal",
  "spark",
  "observatory",
  "breath",
  "gallery",
  "summit",
  "grove",
  "commons",
  "midnight",
]);
export type ExperiencePresetId = z.infer<typeof ExperiencePresetIdSchema>;

export const ExperiencePresetRefSchema = z.object({
  id: ExperiencePresetIdSchema,
  version: z.literal(1),
});
export type ExperiencePresetRef = z.infer<typeof ExperiencePresetRefSchema>;

export const ExperienceMotionSchema = z.enum(["calm", "standard", "lively"]);
export const ExperienceSoundCueSchema = z.enum(["none", "subtle", "celebration"]);

export const ExperienceThemeTokensSchema = z.object({
  canvas: HexColorSchema,
  surface: HexColorSchema,
  surfaceStrong: HexColorSchema,
  text: HexColorSchema,
  mutedText: HexColorSchema,
  primary: HexColorSchema,
  primaryFill: HexColorSchema.optional(),
  accent: HexColorSchema,
  choiceColors: z.array(HexColorSchema).length(6),
  pattern: z.enum(["none", "dots", "grid", "stripes", "signals", "confetti"]),
  typography: z.enum(["humanist", "academic", "studio", "technical", "signal", "playful"]),
  corners: z.enum(["compact", "soft", "round"]),
});
export type ExperienceThemeTokens = z.infer<typeof ExperienceThemeTokensSchema>;

export const ExperienceThemeSnapshotSchema = z.object({
  preset: ExperiencePresetRefSchema,
  name: z.string().min(1).max(80),
  category: RoundCategorySchema,
  motion: ExperienceMotionSchema,
  soundCue: ExperienceSoundCueSchema,
  soundEnabled: z.boolean(),
  tokens: ExperienceThemeTokensSchema,
});
export type ExperienceThemeSnapshot = z.infer<typeof ExperienceThemeSnapshotSchema>;

export const ExperiencePresetSummarySchema = ExperienceThemeSnapshotSchema.omit({
  soundEnabled: true,
}).extend({
  description: z.string().min(1).max(240),
});
export type ExperiencePresetSummary = z.infer<typeof ExperiencePresetSummarySchema>;

export const QuestionTypeSchema = z.enum([
  "single_select",
  "true_false",
  "multi_select",
  "numeric",
  "rating",
  "poll",
  "ranking",
  "open_text",
  "word_cloud",
]);
export type QuestionType = z.infer<typeof QuestionTypeSchema>;

export const QUESTION_TYPE_REGISTRY_VERSION = 3;

export interface QuestionTypeDefinition {
  type: QuestionType;
  label: string;
  editorLabel: string;
  description: string;
  responseKind: "choice" | "number" | "scale" | "ranking" | "text";
  scored: boolean;
  supportsConfidence: boolean;
  supportsRecovery: boolean;
}

/**
 * Versioned source of truth for question capabilities and human-facing labels. Canvas editors,
 * preview/live renderers, and reports use this registry so a newly introduced type cannot silently
 * appear in only one surface.
 */
export const QUESTION_TYPE_REGISTRY = {
  single_select: {
    type: "single_select",
    label: "Single choice",
    editorLabel: "Single select",
    description: "One correct response with clear feedback.",
    responseKind: "choice",
    scored: true,
    supportsConfidence: true,
    supportsRecovery: true,
  },
  true_false: {
    type: "true_false",
    label: "True or false",
    editorLabel: "True or false",
    description: "A fast check for one precise claim.",
    responseKind: "choice",
    scored: true,
    supportsConfidence: true,
    supportsRecovery: true,
  },
  multi_select: {
    type: "multi_select",
    label: "Multiple choice",
    editorLabel: "Multiple select",
    description: "Learners select every correct response.",
    responseKind: "choice",
    scored: true,
    supportsConfidence: true,
    supportsRecovery: true,
  },
  numeric: {
    type: "numeric",
    label: "Number",
    editorLabel: "Numeric response",
    description: "A numeric answer with optional tolerance and unit.",
    responseKind: "number",
    scored: true,
    supportsConfidence: true,
    supportsRecovery: true,
  },
  rating: {
    type: "rating",
    label: "Rating scale",
    editorLabel: "Rating",
    description: "An unscored sentiment or reflection scale.",
    responseKind: "scale",
    scored: false,
    supportsConfidence: false,
    supportsRecovery: false,
  },
  poll: {
    type: "poll",
    label: "Poll",
    editorLabel: "Poll",
    description: "An unscored choice with no right answer.",
    responseKind: "choice",
    scored: false,
    supportsConfidence: false,
    supportsRecovery: false,
  },
  ranking: {
    type: "ranking",
    label: "Ranking",
    editorLabel: "Ranking",
    description: "An unscored ordering of priorities with no right answer.",
    responseKind: "ranking",
    scored: false,
    supportsConfidence: false,
    supportsRecovery: false,
  },
  open_text: {
    type: "open_text",
    label: "Open text",
    editorLabel: "Open text",
    description: "Moderated plain-text feedback with no right answer.",
    responseKind: "text",
    scored: false,
    supportsConfidence: false,
    supportsRecovery: false,
  },
  word_cloud: {
    type: "word_cloud",
    label: "Word cloud",
    editorLabel: "Word cloud",
    description: "Short phrases grouped into a live or moderated accessible word cloud.",
    responseKind: "text",
    scored: false,
    supportsConfidence: false,
    supportsRecovery: false,
  },
} as const satisfies Record<QuestionType, QuestionTypeDefinition>;

export function questionTypeDefinition(type: QuestionType): QuestionTypeDefinition {
  return QUESTION_TYPE_REGISTRY[type];
}

export const QuestionPurposeSchema = z.enum(["diagnostic", "practice", "opinion"]);
export type QuestionPurpose = z.infer<typeof QuestionPurposeSchema>;

export const ConfidenceModeSchema = z.enum(["off", "optional", "required"]);
export type ConfidenceMode = z.infer<typeof ConfidenceModeSchema>;

export const QuestionDeliverySchema = z.enum(["main", "recheck"]);
export type QuestionDelivery = z.infer<typeof QuestionDeliverySchema>;

export const ConfidenceValueSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type ConfidenceValue = z.infer<typeof ConfidenceValueSchema>;

const ConceptKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/i, "Use letters, numbers, dots, dashes, or underscores");

export const ChoiceDraftSchema = z.object({
  id: z.string().uuid(),
  label: z.string().trim().max(180),
  isCorrect: z.boolean(),
  feedback: z.string().trim().max(500).optional(),
  misconceptionKey: ConceptKeySchema.nullable().optional(),
});
export type ChoiceDraft = z.infer<typeof ChoiceDraftSchema>;

export const ChoiceSchema = ChoiceDraftSchema.extend({
  label: z.string().trim().min(1, "Enter an answer").max(180),
});
export type Choice = z.infer<typeof ChoiceSchema>;

type ChoiceQuestionRuleInput = {
  type: QuestionType;
  choices: Array<{ isCorrect: boolean }>;
  maxSelections?: number;
};

function applySelectionLimitRules(question: ChoiceQuestionRuleInput, ctx: z.RefinementCtx) {
  if (
    question.maxSelections !== undefined &&
    (question.type !== "poll" || question.maxSelections > question.choices.length)
  ) {
    ctx.addIssue({
      code: "custom",
      message: "Set a poll selection limit within the available choices",
      path: ["maxSelections"],
    });
  }
}

function applyChoiceRules(question: ChoiceQuestionRuleInput, ctx: z.RefinementCtx) {
  applySelectionLimitRules(question, ctx);
  const correct = question.choices.filter((choice) => choice.isCorrect);
  const requiredCorrect = question.type === "multi_select" ? "one or more" : "exactly one";
  if (
    question.type !== "poll" &&
    (correct.length === 0 || (question.type !== "multi_select" && correct.length !== 1))
  ) {
    ctx.addIssue({
      code: "custom",
      message: `Select ${requiredCorrect} correct answer${requiredCorrect === "one or more" ? "s" : ""}`,
      path: ["choices"],
    });
  }
  if (question.type === "poll" && correct.length > 0) {
    ctx.addIssue({
      code: "custom",
      message: "Poll choices cannot be marked correct",
      path: ["choices"],
    });
  }
  if (question.type === "true_false" && question.choices.length !== 2) {
    ctx.addIssue({
      code: "custom",
      message: "Use exactly two choices for a true or false question",
      path: ["choices"],
    });
  }
}

type CommonQuestionRuleInput = {
  type: QuestionType;
  purpose?: QuestionPurpose;
  confidence?: ConfidenceMode;
  delivery?: QuestionDelivery;
  linkedRecheckQuestionId?: string | null;
  mediaId: string | null;
  mediaAlt: string | null;
  basePoints: number;
};

function applyCommonQuestionRules(question: CommonQuestionRuleInput, ctx: z.RefinementCtx) {
  if (question.mediaId && !question.mediaAlt?.trim()) {
    ctx.addIssue({
      code: "custom",
      message: "Describe the instructional image for participants who cannot see it",
      path: ["mediaAlt"],
    });
  }
  if (
    question.type === "poll" ||
    question.type === "rating" ||
    question.type === "ranking" ||
    isTextOpinionQuestion(question)
  ) {
    if ((question.purpose ?? "opinion") !== "opinion") {
      ctx.addIssue({
        code: "custom",
        message: "Opinion checkpoints must have an opinion purpose",
        path: ["purpose"],
      });
    }
    if ((question.confidence ?? "off") !== "off") {
      ctx.addIssue({
        code: "custom",
        message: "Opinion checkpoints cannot collect confidence",
        path: ["confidence"],
      });
    }
    if (question.basePoints !== 0) {
      ctx.addIssue({
        code: "custom",
        message: "Opinion checkpoints are unscored",
        path: ["basePoints"],
      });
    }
  }
  if ((question.delivery ?? "main") === "recheck" && question.linkedRecheckQuestionId) {
    ctx.addIssue({
      code: "custom",
      message: "A recheck cannot link to another recheck",
      path: ["linkedRecheckQuestionId"],
    });
  }
}

export const RecoveryPackSourceSchema = z.object({
  artifactType: z.literal("recovery_pack"),
  packId: z.string().uuid(),
  packVersionId: z.string().uuid(),
  packVersion: z.number().int().positive(),
  sourceItemId: z.string().uuid(),
  role: z.enum(["diagnostic", "recheck", "delayed_probe"]),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
});

/** Frozen assignment provenance survives deletion of its published source Pack. */
export const RecoveryPackPracticeModeSchema = z.enum(["delayed_probe", "full_sequence"]);
export type RecoveryPackPracticeMode = z.infer<typeof RecoveryPackPracticeModeSchema>;

export const RecoveryPackPracticeSourceSchema = z
  .object({
    artifactType: z.literal("recovery_pack"),
    packId: z.string().uuid(),
    packVersionId: z.string().uuid(),
    packVersion: z.number().int().positive(),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    packTitle: z.string().trim().min(1).max(160),
    publishedAt: z.string().datetime(),
    sourceItemId: z.string().uuid(),
    role: RecoveryPackPracticeModeSchema,
  })
  .strict();
export type RecoveryPackPracticeSource = z.infer<typeof RecoveryPackPracticeSourceSchema>;

export const SourceCitationSchema = z.object({
  sourceName: z.string().trim().min(1).max(200),
  sourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
  locator: z.string().trim().min(1).max(120),
  excerpt: z.string().trim().min(1).max(500),
});
export type SourceCitation = z.infer<typeof SourceCitationSchema>;

const CommonQuestionDraftSchema = z.object({
  maxSelections: z.never().optional(),
  rankCount: z
    .number()
    .optional()
    .refine((value): boolean => value === undefined, "Only rankings may set a rank count"),
  id: z.string().uuid(),
  prompt: z.string().trim().max(500),
  purpose: QuestionPurposeSchema.optional(),
  confidence: ConfidenceModeSchema.optional(),
  delivery: QuestionDeliverySchema.optional(),
  conceptKeys: z.array(ConceptKeySchema).max(12).optional(),
  linkedRecheckQuestionId: z.string().uuid().nullable().optional(),
  timeLimitSeconds: z.number().int().min(5).max(300),
  basePoints: z.number().int().min(0).max(10_000),
  explanation: z.string().trim().max(1_000),
  mediaId: z.string().uuid().nullable(),
  mediaAlt: z.string().trim().max(300).nullable(),
  sourceCitations: z.array(SourceCitationSchema).max(5).optional(),
  recoveryPackSource: RecoveryPackSourceSchema.optional(),
});

const ChoiceQuestionDraftSchema = CommonQuestionDraftSchema.extend({
  type: z.enum(["single_select", "true_false", "multi_select", "poll"]),
  choices: z.array(ChoiceDraftSchema).min(2).max(6),
  maxSelections: z.number().int().min(1).max(6).optional(),
}).superRefine(applySelectionLimitRules);

const NumericQuestionDraftSchema = CommonQuestionDraftSchema.extend({
  type: z.literal("numeric"),
  correctValue: z.string().trim().max(64),
  tolerance: z.string().trim().max(64),
  unit: z.string().trim().max(32).nullable(),
});

const RatingQuestionDraftSchema = CommonQuestionDraftSchema.extend({
  type: z.literal("rating"),
  min: z.number().int().min(1).max(9),
  max: z.number().int().min(2).max(10),
  minLabel: z.string().trim().max(80),
  maxLabel: z.string().trim().max(80),
});

type RankingQuestionRuleInput = CommonQuestionRuleInput & {
  rankCount?: number;
  choices: Array<{ isCorrect: boolean }>;
};
function applyRankingRules(question: RankingQuestionRuleInput, ctx: z.RefinementCtx) {
  if (question.rankCount !== undefined && question.rankCount > question.choices.length) {
    ctx.addIssue({
      code: "custom",
      message: "Rank no more than the available choices",
      path: ["rankCount"],
    });
  }
  if (question.choices.some((choice) => choice.isCorrect)) {
    ctx.addIssue({
      code: "custom",
      message: "Ranking choices cannot be marked correct",
      path: ["choices"],
    });
  }
  if ((question.delivery ?? "main") !== "main" || question.linkedRecheckQuestionId) {
    ctx.addIssue({
      code: "custom",
      message: "Rankings cannot be linked rechecks",
      path: ["delivery"],
    });
  }
}
const RankingQuestionDraftSchema = CommonQuestionDraftSchema.extend({
  type: z.literal("ranking"),
  choices: z.array(ChoiceDraftSchema).min(2).max(6),
  rankCount: z.number().int().min(1).max(6).optional(),
}).superRefine((question, ctx) => {
  applyRankingRules(question, ctx);
  applyCommonQuestionRules(question, ctx);
});

/**
 * Drafts validate bounded storage shape, not publish-time correctness. This deliberately permits
 * transient editor states such as an unanswered multi-select or an unfinished rating range.
 */
export const LegacyQuestionDraftSchema = z.union([
  ChoiceQuestionDraftSchema,
  NumericQuestionDraftSchema,
  RatingQuestionDraftSchema,
]);
function applyTextOpinionRules(question: CommonQuestionRuleInput, ctx: z.RefinementCtx) {
  if ((question.delivery ?? "main") !== "main" || question.linkedRecheckQuestionId) {
    ctx.addIssue({
      code: "custom",
      message: "Text opinions cannot be linked rechecks",
      path: ["delivery"],
    });
  }
  applyCommonQuestionRules(question, ctx);
}
const TextOpinionQuestionDraftSchema = CommonQuestionDraftSchema.extend({
  type: z.enum(["open_text", "word_cloud"]),
})
  .strict()
  .superRefine(applyTextOpinionRules);
export const QuestionDraftSchema = z.union([
  LegacyQuestionDraftSchema,
  RankingQuestionDraftSchema,
  TextOpinionQuestionDraftSchema,
]);
export type QuestionDraft = z.infer<typeof QuestionDraftSchema>;

export const QUESTION_HEALTH_RULE_IDS = [
  "choice.duplicate",
  "choice.overlap",
  "choice.length_cue",
  "choice.missing_rationale",
  "question.missing_explanation",
  "question.missing_citation",
  "question.dense_content",
  "question.configuration_mismatch",
  "recheck.same_prompt",
  "recheck.concept_mismatch",
] as const;
export const QuestionHealthRuleIdSchema = z.enum(QUESTION_HEALTH_RULE_IDS);
export type QuestionHealthRuleId = z.infer<typeof QuestionHealthRuleIdSchema>;

export const QuestionHealthFindingSchema = z.object({
  id: z.string().min(1).max(500),
  ruleId: QuestionHealthRuleIdSchema,
  ruleVersion: z.number().int().positive().max(99),
  rulesetVersion: z.string().min(1).max(32),
  severity: z.literal("advisory"),
  questionId: z.string().uuid(),
  fieldPath: z.string().min(1).max(500),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  reason: z.string().min(1).max(1_000),
  evidence: z.string().min(1).max(1_000),
  recommendedAction: z.string().min(1).max(1_000),
});
export type QuestionHealthFinding = z.infer<typeof QuestionHealthFindingSchema>;

export const QuestionHealthDismissalReasonSchema = z.enum([
  "false_positive",
  "intentional_choice",
  "will_address_later",
]);
export type QuestionHealthDismissalReason = z.infer<typeof QuestionHealthDismissalReasonSchema>;

export const QuestionHealthDismissalSchema = z.object({
  findingId: z.string().min(1).max(500),
  ruleVersion: z.number().int().positive().max(99),
  rulesetVersion: z.string().min(1).max(32),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  reason: QuestionHealthDismissalReasonSchema,
  createdAt: z.string().datetime(),
});
export type QuestionHealthDismissal = z.infer<typeof QuestionHealthDismissalSchema>;

export const QuestionHealthDismissalInputSchema = QuestionHealthDismissalSchema.omit({
  findingId: true,
  createdAt: true,
}).extend({ draftRevision: z.number().int().nonnegative() });
export type QuestionHealthDismissalInput = z.infer<typeof QuestionHealthDismissalInputSchema>;

export const QuestionHealthDismissalIdentitySchema = QuestionHealthDismissalSchema.omit({
  reason: true,
  createdAt: true,
}).extend({ draftRevision: z.number().int().nonnegative() });
export type QuestionHealthDismissalIdentity = z.infer<typeof QuestionHealthDismissalIdentitySchema>;

export const QuestionHealthResultSchema = z.object({
  quizId: z.string().uuid(),
  draftRevision: z.number().int().nonnegative(),
  rulesetVersion: z.string().min(1).max(32),
  evaluatedQuestionCount: z.number().int().nonnegative().max(200),
  findings: z.array(QuestionHealthFindingSchema).max(1_000),
  findingsTruncated: z.boolean(),
  dismissals: z.array(QuestionHealthDismissalSchema).max(1_000).default([]),
});
export type QuestionHealthResult = z.infer<typeof QuestionHealthResultSchema>;

/** Findings for one immutable published Round version; draft dismissals never apply here. */
export const QuestionHealthPublishedResultSchema = QuestionHealthResultSchema.omit({
  draftRevision: true,
  dismissals: true,
}).extend({
  source: z.literal("published"),
  version: z.object({
    id: z.string().uuid(),
    number: z.number().int().positive(),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    publishedAt: z.string().datetime(),
    sourceDraftRevision: z.number().int().nonnegative().nullable(),
  }),
});
export type QuestionHealthPublishedResult = z.infer<typeof QuestionHealthPublishedResultSchema>;

/** Aggregate-only post-use evidence for one exact published Round version. */
export const QUESTION_HEALTH_POST_USE_MAX_REPORTS = 250;

export const QuestionHealthPostUseSignalSchema = z.discriminatedUnion("ruleId", [
  z.object({
    id: z.string().min(1).max(500),
    ruleId: z.literal("choice.unused_after_use"),
    ruleVersion: z.literal(1),
    severity: z.literal("advisory"),
    questionId: z.string().uuid(),
    choiceId: z.string().uuid(),
    evidence: z.string().min(1).max(1_000),
    recommendedAction: z.string().min(1).max(1_000),
  }),
  z.object({
    id: z.string().min(1).max(500),
    ruleId: z.literal("question.session_instability"),
    ruleVersion: z.literal(1),
    severity: z.literal("advisory"),
    questionId: z.string().uuid(),
    evidence: z.string().min(1).max(1_000),
    recommendedAction: z.string().min(1).max(1_000),
  }),
]);
export type QuestionHealthPostUseSignal = z.infer<typeof QuestionHealthPostUseSignalSchema>;

export const QuestionHealthPostUseObservationSchema = z.object({
  questionId: z.string().uuid(),
  questionPosition: z.number().int().positive(),
  sample: z.object({
    sessions: z.number().int().positive(),
    responses: z.number().int().min(20),
    minimumResponsesPerSession: z.literal(20),
  }),
  correct: z.number().int().nonnegative(),
  accuracyPercent: z.number().min(0).max(100),
  sessionAccuracyRange: z
    .object({
      minPercent: z.number().min(0).max(100),
      maxPercent: z.number().min(0).max(100),
    })
    .nullable(),
  signals: z.array(QuestionHealthPostUseSignalSchema).max(200),
});
export type QuestionHealthPostUseObservation = z.infer<
  typeof QuestionHealthPostUseObservationSchema
>;

export const QuestionHealthPostUseResultSchema = z.object({
  quizId: z.string().uuid(),
  source: z.literal("published"),
  rulesetVersion: z.literal("post-use-1.0.0"),
  version: QuestionHealthPublishedResultSchema.shape.version,
  eligibility: z.object({
    minimumResponsesPerSession: z.literal(20),
    instabilityMinimumSessions: z.literal(3),
    instabilityThresholdPercentagePoints: z.literal(30),
  }),
  history: z.object({
    maxReports: z.literal(QUESTION_HEALTH_POST_USE_MAX_REPORTS),
    reportsIncluded: z.number().int().min(0).max(QUESTION_HEALTH_POST_USE_MAX_REPORTS),
    hasMoreReports: z.boolean(),
  }),
  cohorts: z
    .array(
      z.object({
        trustMode: z.enum(["learning", "verified"]),
        timeMode: z.enum(["timed", "flex"]),
        scoringMode: z.enum(["accuracy", "speed"]),
        questions: z.array(QuestionHealthPostUseObservationSchema).max(200),
      }),
    )
    .max(100),
  evidenceNote: z.string().min(1).max(1_000),
});
export type QuestionHealthPostUseResult = z.infer<typeof QuestionHealthPostUseResultSchema>;

/** Only narrowly-scoped, facilitator-reviewed edits may be applied from a health finding. */
export const QuestionHealthRevisionActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("align_opinion_settings") }),
  z.object({ kind: z.literal("set_explanation"), value: z.string().trim().min(1).max(1_000) }),
  z.object({ kind: z.literal("set_choice_feedback"), value: z.string().trim().min(1).max(500) }),
  z.object({ kind: z.literal("set_choice_label"), value: z.string().trim().min(1).max(180) }),
  z.object({ kind: z.literal("set_prompt"), value: z.string().trim().min(1).max(500) }),
  z.object({ kind: z.literal("set_recheck_prompt"), value: z.string().trim().min(1).max(500) }),
]);
export type QuestionHealthRevisionAction = z.infer<typeof QuestionHealthRevisionActionSchema>;

export const QuestionHealthRevisionPreviewInputSchema = QuestionHealthDismissalInputSchema.omit({
  reason: true,
}).extend({ action: QuestionHealthRevisionActionSchema });
export type QuestionHealthRevisionPreviewInput = z.infer<
  typeof QuestionHealthRevisionPreviewInputSchema
>;

export const QuestionHealthRevisionApplyInputSchema =
  QuestionHealthRevisionPreviewInputSchema.extend({ mutationId: z.string().uuid() });
export type QuestionHealthRevisionApplyInput = z.infer<
  typeof QuestionHealthRevisionApplyInputSchema
>;

export const QuestionHealthRevisionUndoInputSchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
  mutationId: z.string().uuid(),
});
export type QuestionHealthRevisionUndoInput = z.infer<typeof QuestionHealthRevisionUndoInputSchema>;

export const QuestionHealthRevisionChangeSchema = z.object({
  fieldPath: z.string().min(1).max(500),
  before: z.union([z.string(), z.number(), z.null()]),
  after: z.union([z.string(), z.number(), z.null()]),
});
export type QuestionHealthRevisionChange = z.infer<typeof QuestionHealthRevisionChangeSchema>;

export const QuestionHealthRevisionPreviewSchema = z.object({
  findingId: z.string().min(1).max(500),
  draftRevision: z.number().int().nonnegative(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  changes: z.array(QuestionHealthRevisionChangeSchema).min(1).max(2),
});
export type QuestionHealthRevisionPreview = z.infer<typeof QuestionHealthRevisionPreviewSchema>;

/** The API returns the complete QuizRecord; this schema checks the fields needed by the editor. */
const QuestionHealthRevisionQuizSchema = z
  .object({
    id: z.string().uuid(),
    draft: z.lazy(() => QuizDraftSchema),
    draftRevision: z.number().int().nonnegative(),
  })
  .passthrough();

export const QuestionHealthRevisionAppliedSchema = z.object({
  quiz: QuestionHealthRevisionQuizSchema,
  applicationId: z.string().uuid(),
  appliedRevision: z.number().int().nonnegative(),
  changes: z.array(QuestionHealthRevisionChangeSchema).min(1).max(2),
});
export type QuestionHealthRevisionApplied = z.infer<typeof QuestionHealthRevisionAppliedSchema>;

export const QuestionHealthRevisionUndoneSchema = z.object({
  quiz: QuestionHealthRevisionQuizSchema,
  applicationId: z.string().uuid(),
});
export type QuestionHealthRevisionUndone = z.infer<typeof QuestionHealthRevisionUndoneSchema>;

const CommonQuestionSchema = CommonQuestionDraftSchema.extend({
  prompt: z.string().trim().min(1, "Enter the checkpoint prompt").max(500),
});

const ChoiceQuestionSchema = CommonQuestionSchema.extend({
  type: z.enum(["single_select", "true_false", "multi_select", "poll"]),
  choices: z.array(ChoiceSchema).min(2, "Add at least two answer choices").max(6),
  maxSelections: z.number().int().min(1).max(6).optional(),
}).superRefine(applyChoiceRules);

const RankingQuestionSchema = CommonQuestionSchema.extend({
  type: z.literal("ranking"),
  choices: z.array(ChoiceSchema).min(2).max(6),
  rankCount: z.number().int().min(1).max(6).optional(),
}).superRefine(applyRankingRules);

export function normalizeDecimalString(value: string): string {
  const trimmed = value.trim();
  let cursor = trimmed.startsWith("+") || trimmed.startsWith("-") ? 1 : 0;
  let decimalPoint = -1;
  let hasDigit = false;

  for (; cursor < trimmed.length; cursor += 1) {
    const character = trimmed.charAt(cursor);
    if (character >= "0" && character <= "9") {
      hasDigit = true;
      continue;
    }
    if (character === "." && decimalPoint === -1) {
      decimalPoint = cursor;
      continue;
    }
    throw new Error("Enter a decimal number without exponent notation");
  }

  if (!hasDigit) {
    throw new Error("Enter a decimal number without exponent notation");
  }

  const negative = trimmed.startsWith("-");
  const numberStart = trimmed.startsWith("+") || negative ? 1 : 0;
  const integerEnd = decimalPoint === -1 ? trimmed.length : decimalPoint;
  let integerStart = numberStart;
  while (integerStart < integerEnd - 1 && trimmed[integerStart] === "0") {
    integerStart += 1;
  }
  const integer = integerStart === integerEnd ? "0" : trimmed.slice(integerStart, integerEnd);

  let fractionEnd = trimmed.length;
  while (
    decimalPoint !== -1 &&
    fractionEnd > decimalPoint + 1 &&
    trimmed[fractionEnd - 1] === "0"
  ) {
    fractionEnd -= 1;
  }
  const fraction = decimalPoint === -1 ? "" : trimmed.slice(decimalPoint + 1, fractionEnd);
  const normalized = fraction ? `${integer}.${fraction}` : integer;
  return negative && normalized !== "0" ? `-${normalized}` : normalized;
}

const DecimalStringSchema = z
  .string()
  .trim()
  .min(1, "Enter a numeric answer")
  .max(64)
  .transform((value, context) => {
    try {
      return normalizeDecimalString(value);
    } catch (error) {
      context.addIssue({ code: "custom", message: (error as Error).message });
      return z.NEVER;
    }
  });

const NumericQuestionSchema = CommonQuestionSchema.extend({
  type: z.literal("numeric"),
  correctValue: DecimalStringSchema,
  tolerance: DecimalStringSchema.refine((value) => !value.startsWith("-"), {
    message: "Tolerance cannot be negative",
  }),
  unit: z.string().trim().max(32).nullable(),
});

const RatingQuestionSchema = CommonQuestionSchema.extend({
  type: z.literal("rating"),
  min: z.number().int().min(1).max(9),
  max: z.number().int().min(2).max(10),
  minLabel: z.string().trim().max(80),
  maxLabel: z.string().trim().max(80),
}).refine((question) => question.max > question.min, {
  message: "Rating maximum must be greater than its minimum",
  path: ["max"],
});

const TextOpinionQuestionSchema = CommonQuestionSchema.extend({
  type: z.enum(["open_text", "word_cloud"]),
})
  .strict()
  .superRefine(applyTextOpinionRules);
export const QuestionSchema = z
  .union([
    ChoiceQuestionSchema,
    NumericQuestionSchema,
    RatingQuestionSchema,
    RankingQuestionSchema,
    TextOpinionQuestionSchema,
  ])
  .superRefine(applyCommonQuestionRules);
export type Question = z.infer<typeof QuestionSchema>;
export const LegacyQuestionSchema = z
  .union([ChoiceQuestionSchema, NumericQuestionSchema, RatingQuestionSchema])
  .superRefine(applyCommonQuestionRules);

export const RecoveryInterventionCardDraftSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().max(160),
  body: z.string().trim().max(2_000),
  citations: z.array(SourceCitationSchema).max(5).default([]),
});
export const RecoveryInterventionCardSchema = RecoveryInterventionCardDraftSchema.extend({
  title: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(2_000),
});

/** Internal immutable assignment context, never a participant projection. */
export const RecoveryPackPracticeSequenceSchema = z
  .object({
    schemaVersion: z.literal(1),
    interventions: z.array(RecoveryInterventionCardSchema.strict()).min(1).max(5),
    citations: z.array(SourceCitationSchema.strict()).max(20),
  })
  .strict()
  .superRefine((sequence, context) => {
    if (
      new Set(sequence.interventions.map((card) => card.id)).size !== sequence.interventions.length
    )
      context.addIssue({
        code: "custom",
        path: ["interventions"],
        message: "Intervention card IDs must be unique",
      });
  });
export type RecoveryPackPracticeSequence = z.infer<typeof RecoveryPackPracticeSequenceSchema>;

export const RecoveryPackCardSelectionSchema = z
  .object({
    insertionId: z.string().uuid(),
    cardId: z.string().uuid(),
  })
  .strict();
export type RecoveryPackCardSelection = z.infer<typeof RecoveryPackCardSelectionSchema>;

export const RecoveryPackCardReferenceSchema = z
  .object({
    insertionId: z.string().uuid(),
    packId: z.string().uuid(),
    packVersionId: z.string().uuid(),
    packVersion: z.number().int().positive(),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    cardId: z.string().uuid(),
  })
  .strict();
export type RecoveryPackCardReference = z.infer<typeof RecoveryPackCardReferenceSchema>;

export const RecoveryPackLiveCardSchema = RecoveryInterventionCardSchema.omit({ id: true })
  .extend({ reference: RecoveryPackCardReferenceSchema })
  .strict();
export type RecoveryPackLiveCard = z.infer<typeof RecoveryPackLiveCardSchema>;

/** Durable Presentation attribution contains no authored card body or learner responses. */
export const PresentationRecoveryPackInterventionSchema = z
  .object({
    type: z.enum(["explain", "example"]),
    reference: RecoveryPackCardReferenceSchema,
  })
  .strict();
export type PresentationRecoveryPackIntervention = z.infer<
  typeof PresentationRecoveryPackInterventionSchema
>;

export const PresentationRecoveryPackPlaybackSchema = z
  .object({
    type: z.enum(["explain", "example"]),
    card: RecoveryPackLiveCardSchema,
  })
  .strict();

export const RecoveryPackDraftSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  title: z.string().trim().max(160),
  description: z.string().trim().max(1_000).default(""),
  diagnostic: LegacyQuestionDraftSchema,
  interventions: z.array(RecoveryInterventionCardDraftSchema).max(5),
  recheck: LegacyQuestionDraftSchema,
  delayedProbe: LegacyQuestionDraftSchema.nullable().default(null),
  conceptKeys: z.array(ConceptKeySchema).max(12),
  misconceptionKeys: z.array(ConceptKeySchema).max(12).default([]),
  citations: z.array(SourceCitationSchema).max(20).default([]),
});
export type RecoveryPackDraft = z.infer<typeof RecoveryPackDraftSchema>;

export const RecoveryPackContentSchema = RecoveryPackDraftSchema.extend({
  title: z.string().trim().min(1).max(160),
  diagnostic: LegacyQuestionSchema,
  interventions: z.array(RecoveryInterventionCardSchema).min(1).max(5),
  recheck: LegacyQuestionSchema,
  delayedProbe: LegacyQuestionSchema.nullable().default(null),
  conceptKeys: z.array(ConceptKeySchema).min(1).max(12),
}).superRefine((pack, context) => {
  const issue = (path: (string | number)[], message: string) =>
    context.addIssue({ code: "custom", path, message });
  if ((pack.diagnostic.delivery ?? "main") !== "main" || pack.diagnostic.purpose !== "diagnostic")
    issue(["diagnostic"], "The first item must be a main diagnostic checkpoint");
  if (
    pack.recheck.delivery !== "recheck" ||
    pack.diagnostic.linkedRecheckQuestionId !== pack.recheck.id
  )
    issue(["recheck"], "Link the diagnostic to this recheck checkpoint");
  const questions = [
    pack.diagnostic,
    pack.recheck,
    ...(pack.delayedProbe ? [pack.delayedProbe] : []),
  ];
  const ids = [...questions.map((item) => item.id), ...pack.interventions.map((card) => card.id)];
  if (new Set(ids).size !== ids.length) issue([], "Pack item IDs must be unique");
  const normalize = (value: string) =>
    value.normalize("NFKC").toLocaleLowerCase("en").replace(/\s+/g, " ").trim();
  for (const [index, question] of questions.entries()) {
    const path = index === 0 ? "diagnostic" : index === 1 ? "recheck" : "delayedProbe";
    if (!QUESTION_TYPE_REGISTRY[question.type].supportsRecovery)
      issue([path, "type"], "Use a scored recovery question type");
    if (!question.conceptKeys?.some((key) => pack.conceptKeys.includes(key)))
      issue([path, "conceptKeys"], "Each checkpoint must share a Pack concept");
    if (index > 0 && normalize(question.prompt) === normalize(pack.diagnostic.prompt))
      issue([path, "prompt"], "Use a different prompt to check transfer, not recall");
    if (question.recoveryPackSource)
      issue(
        [path, "recoveryPackSource"],
        "Pack source items cannot contain nested Pack provenance",
      );
    if (
      "choices" in question &&
      new Set(question.choices.map((choice) => choice.id)).size !== question.choices.length
    )
      issue([path, "choices"], "Choice IDs must be unique");
  }
  if (
    pack.delayedProbe &&
    ((pack.delayedProbe.delivery ?? "main") !== "main" || pack.delayedProbe.linkedRecheckQuestionId)
  )
    issue(["delayedProbe"], "A delayed probe must be a standalone main checkpoint");
  if (pack.delayedProbe && normalize(pack.delayedProbe.prompt) === normalize(pack.recheck.prompt))
    issue(["delayedProbe", "prompt"], "The delayed probe must differ from the immediate recheck");
});
export type RecoveryPackContent = z.infer<typeof RecoveryPackContentSchema>;

function hashParsedRecoveryPackContent(content: RecoveryPackContent) {
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(content))));
}

/**
 * Hash the strict parsed representation, matching immutable Pack publication in Node and
 * normalizing property order after JSON/JSONB round-trips. This is an integrity check, not proof
 * that a claimed source Pack/version exists or that its citation approvals were granted.
 */
export function recoveryPackContentHash(content: unknown): string {
  return hashParsedRecoveryPackContent(RecoveryPackContentSchema.parse(content));
}

export const RecoveryPackUpdateBaselineSchema = z
  .object({
    packVersionId: z.string().uuid(),
    packVersion: z.number().int().positive(),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    content: RecoveryPackContentSchema,
  })
  .superRefine((baseline, context) => {
    if (hashParsedRecoveryPackContent(baseline.content) !== baseline.contentHash) {
      context.addIssue({
        code: "custom",
        path: ["contentHash"],
        message: "The Recovery Pack update baseline does not match its content hash",
      });
    }
  });
export type RecoveryPackUpdateBaseline = z.infer<typeof RecoveryPackUpdateBaselineSchema>;

/** Frozen source baseline; destination copies remain usable after source deletion. */
export const RecoveryPackInsertionSchema = z
  .object({
    id: z.string().uuid(),
    packId: z.string().uuid(),
    packVersionId: z.string().uuid(),
    packVersion: z.number().int().positive(),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    diagnosticQuestionId: z.string().uuid(),
    recheckQuestionId: z.string().uuid(),
    originalContent: RecoveryPackContentSchema,
    updateBaseline: RecoveryPackUpdateBaselineSchema.optional(),
  })
  .superRefine((insertion, context) => {
    if (hashParsedRecoveryPackContent(insertion.originalContent) !== insertion.contentHash) {
      context.addIssue({
        code: "custom",
        path: ["contentHash"],
        message: "The Recovery Pack baseline does not match its content hash",
      });
    }
  });
export type RecoveryPackInsertion = z.infer<typeof RecoveryPackInsertionSchema>;

export const RecoveryPackUpdateRoleSchema = z.enum(["diagnostic", "recheck"]);
export type RecoveryPackUpdateRole = z.infer<typeof RecoveryPackUpdateRoleSchema>;
export const RecoveryPackUpdateChoiceSchema = z.object({
  role: RecoveryPackUpdateRoleSchema,
  action: z.enum(["keep_local", "use_latest"]),
});
export type RecoveryPackUpdateChoice = z.infer<typeof RecoveryPackUpdateChoiceSchema>;

export const RecoveryPackUpdatePreviewRequestSchema = z.object({
  quizId: z.string().uuid(),
  insertionId: z.string().uuid(),
});
export type RecoveryPackUpdatePreviewRequest = z.infer<
  typeof RecoveryPackUpdatePreviewRequestSchema
>;

export const RecoveryPackUpdatePreviewSchema = z.object({
  quizId: z.string().uuid(),
  insertionId: z.string().uuid(),
  draftRevision: z.number().int().nonnegative(),
  baselineVersionId: z.string().uuid(),
  baselineVersion: z.number().int().positive(),
  latestVersionId: z.string().uuid(),
  latestVersion: z.number().int().positive(),
  baselineContent: RecoveryPackContentSchema,
  latestContent: RecoveryPackContentSchema,
  items: z
    .array(
      z.object({
        role: RecoveryPackUpdateRoleSchema,
        questionId: z.string().uuid(),
        status: z.enum(["unchanged", "source_changed", "local_changed", "conflict"]),
        baseline: QuestionSchema,
        local: QuestionDraftSchema.nullable(),
        latest: QuestionSchema,
      }),
    )
    .length(2)
    .refine(
      (items) => new Set(items.map((item) => item.role)).size === items.length,
      "Review each question role exactly once",
    ),
  contextChanged: z.boolean(),
});
export type RecoveryPackUpdatePreview = z.infer<typeof RecoveryPackUpdatePreviewSchema>;

export const ApplyRecoveryPackUpdateSchema = z.object({
  quizId: z.string().uuid(),
  insertionId: z.string().uuid(),
  packVersionId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative(),
  mutationId: z.string().uuid(),
  choices: z
    .array(RecoveryPackUpdateChoiceSchema)
    .max(2)
    .refine(
      (choices) => new Set(choices.map((choice) => choice.role)).size === choices.length,
      "Choose one action per question role",
    ),
});
export type ApplyRecoveryPackUpdate = z.infer<typeof ApplyRecoveryPackUpdateSchema>;

/** Presentation IDs belong to the route; comparison and choice semantics are shared with Rounds. */
export const PresentationRecoveryPackUpdatePreviewRequestSchema =
  RecoveryPackUpdatePreviewRequestSchema.omit({ quizId: true }).strict();
export type PresentationRecoveryPackUpdatePreviewRequest = z.infer<
  typeof PresentationRecoveryPackUpdatePreviewRequestSchema
>;

export const PresentationRecoveryPackUpdatePreviewSchema = RecoveryPackUpdatePreviewSchema.omit({
  quizId: true,
}).extend({ presentationId: z.string().uuid() });
export type PresentationRecoveryPackUpdatePreview = z.infer<
  typeof PresentationRecoveryPackUpdatePreviewSchema
>;

export const ApplyPresentationRecoveryPackUpdateSchema = ApplyRecoveryPackUpdateSchema.omit({
  quizId: true,
}).strict();
export type ApplyPresentationRecoveryPackUpdate = z.infer<
  typeof ApplyPresentationRecoveryPackUpdateSchema
>;

export const CreateRecoveryPackSchema = z.object({ draft: RecoveryPackDraftSchema });
export const UpdateRecoveryPackSchema = z.object({
  draft: RecoveryPackDraftSchema,
  expectedRevision: z.number().int().nonnegative(),
  mutationId: z.string().uuid(),
});
export const PublishRecoveryPackSchema = z.object({
  expectedDraftRevision: z.number().int().nonnegative(),
});
export const InsertRecoveryPackSchema = z.object({
  packVersionId: z.string().uuid(),
  quizId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative(),
  mutationId: z.string().uuid(),
});
export const RecoveryPackJsonSchema = z.object({
  format: z.literal("openround-recovery-pack"),
  schemaVersion: z.literal(1),
  content: RecoveryPackContentSchema,
});

export const QuizDraftSchema = z.object({
  title: z.string().trim().max(160),
  description: z.string().trim().max(1_000).default(""),
  category: RoundCategorySchema.default("general"),
  experiencePreset: ExperiencePresetRefSchema.default({ id: "focus", version: 1 }),
  questions: z
    .array(QuestionDraftSchema)
    .max(200)
    .refine(
      (questions) => questions.filter(isTextOpinionQuestion).length <= TEXT_RESPONSE_MAX_QUESTIONS,
      "A Round supports at most ten text opinion checkpoints",
    ),
  recoveryPackInsertions: z.array(RecoveryPackInsertionSchema).max(100).optional(),
});
type ParsedQuizDraft = z.infer<typeof QuizDraftSchema>;
/** Presentation fields stay optional in the TypeScript compatibility shape through v1. */
export type QuizDraft = Omit<ParsedQuizDraft, "category" | "experiencePreset"> & {
  category?: RoundCategory;
  experiencePreset?: ExperiencePresetRef;
};

const PrivateRoundTemplateSummarySchema = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string(),
  questionCount: z.number().int().min(1).max(200),
  createdAt: z.iso.datetime(),
});
export const PrivateRoundTemplateSourceResponseSchema = z.object({
  draft: QuizDraftSchema,
  sourceRevision: z.number().int().nonnegative(),
});
export const PrivateRoundTemplateSaveSchema = z.strictObject({
  id: z.uuid().toLowerCase(),
  sourceId: z.uuid().toLowerCase(),
  sourceRevision: z.number().int().nonnegative(),
});
export const PrivateRoundTemplateSaveResponseSchema = z.object({
  template: PrivateRoundTemplateSummarySchema,
});
export const PrivateRoundTemplateListResponseSchema = z.object({
  templates: z.array(PrivateRoundTemplateSummarySchema).max(100),
});
export const PrivateRoundTemplateDetailResponseSchema = z.object({
  template: z.object({
    id: z.uuid(),
    draft: QuizDraftSchema,
    createdAt: z.iso.datetime(),
  }),
});
export const PrivateRoundTemplateUseSchema = z.strictObject({
  requestId: z.uuid().toLowerCase(),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1_000),
});
export const PrivateRoundTemplateUseResponseSchema = z.object({
  quiz: z.object({ id: z.uuid() }),
});

/** A private starter retains authored design, with no source evidence or media references. */
export function privateRoundTemplateDraft(draft: QuizDraft): QuizDraft {
  return QuizDraftSchema.parse({
    title: draft.title,
    description: draft.description,
    category: draft.category,
    experiencePreset: draft.experiencePreset,
    questions: draft.questions.map((question) => {
      const design = {
        id: question.id,
        type: question.type,
        prompt: question.prompt,
        purpose: question.purpose,
        confidence: question.confidence,
        delivery: question.delivery,
        conceptKeys: question.conceptKeys,
        linkedRecheckQuestionId: question.linkedRecheckQuestionId,
        timeLimitSeconds: question.timeLimitSeconds,
        basePoints: question.basePoints,
        explanation: question.explanation,
        mediaId: null,
        mediaAlt: null,
      };
      if ("choices" in question)
        return {
          ...design,
          choices: question.choices.map(({ id, label, isCorrect, feedback, misconceptionKey }) => ({
            id,
            label,
            isCorrect,
            feedback,
            misconceptionKey,
          })),
          maxSelections: question.maxSelections,
          rankCount: question.rankCount,
        };
      if (question.type === "numeric")
        return {
          ...design,
          correctValue: question.correctValue,
          tolerance: question.tolerance,
          unit: question.unit,
        };
      if (question.type === "rating")
        return {
          ...design,
          min: question.min,
          max: question.max,
          minLabel: question.minLabel,
          maxLabel: question.maxLabel,
        };
      return design;
    }),
  });
}

export const QuizContentSchema = z
  .object({
    title: z.string().trim().min(1, "Enter a quiz title").max(160),
    description: z.string().trim().max(1_000).default(""),
    category: RoundCategorySchema.default("general"),
    experiencePreset: ExperiencePresetRefSchema.default({ id: "focus", version: 1 }),
    questions: z
      .array(QuestionSchema)
      .min(1, "Add at least one question")
      .max(200)
      .refine(
        (questions) =>
          questions.filter(isTextOpinionQuestion).length <= TEXT_RESPONSE_MAX_QUESTIONS,
        "A Round supports at most ten text opinion checkpoints",
      ),
    recoveryPackInsertions: z.array(RecoveryPackInsertionSchema).max(100).optional(),
  })
  .superRefine((quiz, context) => {
    if (!quiz.questions.some((question) => (question.delivery ?? "main") === "main")) {
      context.addIssue({
        code: "custom",
        message: "Add at least one main checkpoint",
        path: ["questions"],
      });
    }
    const seenQuestionIds = new Set<string>();
    for (const [questionIndex, question] of quiz.questions.entries()) {
      if (seenQuestionIds.has(question.id)) {
        context.addIssue({
          code: "custom",
          message: "Checkpoint IDs must be unique",
          path: ["questions", questionIndex, "id"],
        });
      }
      seenQuestionIds.add(question.id);
      if (!("choices" in question)) continue;
      const seenChoiceIds = new Set<string>();
      for (const [choiceIndex, choice] of question.choices.entries()) {
        if (seenChoiceIds.has(choice.id)) {
          context.addIssue({
            code: "custom",
            message: "Answer choice IDs must be unique",
            path: ["questions", questionIndex, "choices", choiceIndex, "id"],
          });
        }
        seenChoiceIds.add(choice.id);
      }
    }
    const byId = new Map(quiz.questions.map((question) => [question.id, question]));
    const indexById = new Map(quiz.questions.map((question, index) => [question.id, index]));
    const linkedSources = new Map<string, number[]>();
    for (const [index, question] of quiz.questions.entries()) {
      if (!question.linkedRecheckQuestionId) continue;
      const linked = byId.get(question.linkedRecheckQuestionId);
      if (!linked) {
        context.addIssue({
          code: "custom",
          message: "Linked recheck checkpoint does not exist",
          path: ["questions", index, "linkedRecheckQuestionId"],
        });
      } else if ((linked.delivery ?? "main") !== "recheck") {
        context.addIssue({
          code: "custom",
          message: "Linked checkpoint must be marked as a recheck",
          path: ["questions", index, "linkedRecheckQuestionId"],
        });
      } else {
        const linkedIndex = indexById.get(linked.id)!;
        if (linkedIndex <= index) {
          context.addIssue({
            code: "custom",
            message: "Place the linked recheck after its diagnostic checkpoint",
            path: ["questions", index, "linkedRecheckQuestionId"],
          });
        }
        const sources = linkedSources.get(linked.id) ?? [];
        sources.push(index);
        linkedSources.set(linked.id, sources);
      }
    }
    for (const [index, question] of quiz.questions.entries()) {
      if ((question.delivery ?? "main") !== "recheck") continue;
      const sources = linkedSources.get(question.id) ?? [];
      if (sources.length === 0) {
        context.addIssue({
          code: "custom",
          message: "Every recheck must be linked from one earlier diagnostic checkpoint",
          path: ["questions", index, "delivery"],
        });
      }
      for (const sharedSourceIndex of sources.slice(1)) {
        context.addIssue({
          code: "custom",
          message: "A recheck cannot be shared by multiple diagnostic checkpoints",
          path: ["questions", sharedSourceIndex, "linkedRecheckQuestionId"],
        });
      }
    }
  });
type ParsedQuizContent = z.infer<typeof QuizContentSchema>;
export type QuizContent = Omit<ParsedQuizContent, "category" | "experiencePreset"> & {
  category?: RoundCategory;
  experiencePreset?: ExperiencePresetRef;
};

export const roundQuestionProposalLimits = {
  questions: 4,
  minChoices: 2,
  maxChoices: 4,
  defaultChoices: 3,
  interventionBody: 600,
  citationQuote: 180,
} as const;

export const RoundTemplateSeedModeSchema = z.enum(["structure", "style", "both"]);
export type RoundTemplateSeedMode = z.infer<typeof RoundTemplateSeedModeSchema>;
export const RoundTemplateSeedStructureSchema = z
  .array(
    z.strictObject({
      purpose: QuestionPurposeSchema.exclude(["opinion"]),
      timeLimitSeconds: ChoiceQuestionSchema.shape.timeLimitSeconds,
      basePoints: ChoiceQuestionSchema.shape.basePoints.min(1),
      confidence: ConfidenceModeSchema,
      // Linked layouts omit delivery so existing reviewed pins retain their shape.
      delivery: z.literal("main").optional(),
      choiceCount: z
        .number()
        .int()
        .min(roundQuestionProposalLimits.minChoices)
        .max(roundQuestionProposalLimits.maxChoices)
        .optional(),
    }),
  )
  .min(1)
  .max(roundQuestionProposalLimits.questions)
  .refine(
    (items) =>
      items.every(({ delivery }) => delivery === "main") ||
      (items.length >= 2 &&
        items.every(({ delivery }) => delivery === undefined) &&
        items
          .slice(0, -1)
          .every(
            ({ purpose }, index) =>
              purpose === (index === items.length - 2 ? "diagnostic" : "practice"),
          )),
  );
const roundTemplateSeedDesignShape = {
  structure: RoundTemplateSeedStructureSchema.optional(),
  experiencePreset: ExperiencePresetRefSchema.optional(),
};
export type RoundTemplateSeedDesign = {
  structure?: z.infer<typeof RoundTemplateSeedStructureSchema>;
  experiencePreset?: ExperiencePresetRef;
};

export function isStandaloneRoundTemplateStructure(
  structure: RoundTemplateSeedDesign["structure"],
) {
  return structure?.[0]?.delivery === "main";
}

const normalizeRoundProposalText = (text: string) =>
  text.normalize("NFC").toLowerCase().trim().replace(/\s+/gu, " ");

const RoundProposalQuestionSchema = ChoiceQuestionSchema.safeExtend({
  type: z.literal("single_select"),
  purpose: QuestionPurposeSchema,
  confidence: ConfidenceModeSchema,
  basePoints: ChoiceQuestionSchema.shape.basePoints.min(1),
  explanation: ChoiceQuestionSchema.shape.explanation.min(1),
  mediaId: z.null(),
  mediaAlt: z.null(),
})
  .superRefine(applyCommonQuestionRules)
  .superRefine(({ choices }, context) => {
    const labels = new Set<string>();
    for (const [index, choice] of choices.entries()) {
      const label = normalizeRoundProposalText(choice.label);
      if (labels.has(label))
        context.addIssue({
          code: "custom",
          path: ["choices", index, "label"],
          message: "Use distinct answer choices",
        });
      labels.add(label);
      if (!choice.isCorrect && !choice.feedback)
        context.addIssue({
          code: "custom",
          path: ["choices", index, "feedback"],
          message: "Explain why this answer is incorrect",
        });
    }
  });

export const RoundQuestionProposalSchema = z
  .strictObject({
    draft: QuizContentSchema.safeExtend({
      questions: z
        .array(RoundProposalQuestionSchema)
        .min(1)
        .max(roundQuestionProposalLimits.questions),
    }),
    templateStructure: z.union([z.literal(true), z.literal("standalone")]).optional(),
    intervention: RecoveryInterventionCardSchema.pick({ title: true, body: true })
      .extend({
        body: RecoveryInterventionCardSchema.shape.body.max(
          roundQuestionProposalLimits.interventionBody,
        ),
      })
      .strict()
      .optional(),
    citations: z
      .array(
        z.strictObject({
          questionId: RoundProposalQuestionSchema.shape.id,
          sourceId: RoundBriefExcerptSectionSchema.shape.id,
          quote: RoundBriefExcerptSectionSchema.shape.text.max(
            roundQuestionProposalLimits.citationQuote,
          ),
        }),
      )
      .max(roundQuestionProposalLimits.questions * roundBriefExcerptLimits.selectedSections),
  })
  .superRefine(({ draft, citations, templateStructure, intervention }, context) => {
    const issue = (path: (string | number)[], message: string) =>
      context.addIssue({ code: "custom", path, message });
    const standalone = templateStructure === "standalone";
    const diagnosticIndex = standalone ? -1 : draft.questions.length - 2;
    const recheckIndex = standalone ? -1 : draft.questions.length - 1;
    if (!templateStructure && draft.questions.length !== roundQuestionProposalLimits.questions)
      issue(["draft", "questions"], "Use four checkpoints when no template structure is approved");
    if (!standalone && draft.questions.length < 2)
      issue(["draft", "questions"], "Include a diagnostic and its linked recheck");
    if (standalone && intervention)
      issue(["intervention"], "Use an intervention only with a linked recheck");
    if (!standalone && !intervention)
      issue(["intervention"], "Include an intervention for the linked recheck");
    const diagnostic = draft.questions[diagnosticIndex];
    const recheck = draft.questions[recheckIndex];
    if (
      diagnostic &&
      recheck &&
      !diagnostic.conceptKeys?.some((key) => recheck.conceptKeys?.includes(key))
    )
      issue(
        ["draft", "questions", recheckIndex, "conceptKeys"],
        "The diagnostic and recheck must share a concept",
      );
    if (draft.recoveryPackInsertions?.length)
      issue(
        ["draft", "recoveryPackInsertions"],
        "Generated checkpoints cannot claim Recovery Pack provenance",
      );

    const prompts = new Set<string>();
    for (const [index, question] of draft.questions.entries()) {
      const path = ["draft", "questions", index];
      const delivery = index === recheckIndex ? "recheck" : "main";
      const purpose = index === diagnosticIndex ? "diagnostic" : "practice";
      if ((question.delivery ?? "main") !== delivery)
        issue([...path, "delivery"], `Use ${delivery} delivery for this checkpoint`);
      if (
        standalone || index === recheckIndex
          ? question.purpose === "opinion"
          : question.purpose !== purpose
      )
        issue([...path, "purpose"], "Use the assigned purpose for this checkpoint");
      if (
        index === diagnosticIndex
          ? question.linkedRecheckQuestionId !== recheck?.id
          : question.linkedRecheckQuestionId
      )
        issue([...path, "linkedRecheckQuestionId"], "Link only the diagnostic to the recheck");
      if (question.sourceCitations?.length || question.recoveryPackSource)
        issue(path, "Use the proposal citations for source references");

      // Periods and exclamation marks can be part of an expression.
      const prompt = normalizeRoundProposalText(question.prompt)
        .replace(/[?？؟。｡]+$/u, "")
        .trimEnd();
      if (prompts.has(prompt))
        issue([...path, "prompt"], "Use a distinct prompt for each checkpoint");
      prompts.add(prompt);
    }

    const questionIds = new Set(draft.questions.map(({ id }) => id));
    const citationKeys = new Set<string>();
    for (const [index, { questionId, sourceId }] of citations.entries()) {
      if (!questionIds.has(questionId))
        issue(["citations", index, "questionId"], "Cite an existing proposed checkpoint");
      const key = JSON.stringify([questionId, sourceId]);
      if (citationKeys.has(key))
        issue(["citations", index], "Cite each source once per checkpoint");
      citationKeys.add(key);
    }
  });
export type RoundQuestionProposal = z.infer<typeof RoundQuestionProposalSchema>;

function matchesRoundTemplateDesign(
  { draft, templateStructure }: RoundQuestionProposal,
  { structure, experiencePreset }: RoundTemplateSeedDesign,
) {
  const expectedPreset = experiencePreset ?? { id: "focus", version: 1 };
  const expectedStructure = structure
    ? isStandaloneRoundTemplateStructure(structure)
      ? "standalone"
      : true
    : undefined;
  return (
    templateStructure === expectedStructure &&
    draft.experiencePreset?.id === expectedPreset.id &&
    draft.experiencePreset.version === expectedPreset.version &&
    (!structure ||
      (structure.length === draft.questions.length &&
        structure.every(
          ({ purpose, timeLimitSeconds, basePoints, confidence, choiceCount }, index) => {
            const question = draft.questions[index];
            return (
              question?.purpose === purpose &&
              question.timeLimitSeconds === timeLimitSeconds &&
              question.basePoints === basePoints &&
              question.confidence === confidence &&
              question.choices.length ===
                (choiceCount ?? roundQuestionProposalLimits.defaultChoices)
            );
          },
        )))
  );
}

export const roundQuestionRevisionLimits = {
  prompt: 220,
  explanation: 220,
  choiceLabel: 100,
  choiceFeedback: 150,
} as const;

export const RoundQuestionRevisionSchema = z.strictObject({
  questionId: z.uuid(),
  prompt: z.string().trim().min(1).max(roundQuestionRevisionLimits.prompt),
  explanation: z.string().trim().min(1).max(roundQuestionRevisionLimits.explanation),
  choices: z
    .array(
      z.strictObject({
        label: z.string().trim().min(1).max(roundQuestionRevisionLimits.choiceLabel),
        isCorrect: z.boolean(),
        feedback: z.string().trim().min(1).max(roundQuestionRevisionLimits.choiceFeedback),
      }),
    )
    .min(roundQuestionProposalLimits.minChoices)
    .max(roundQuestionProposalLimits.maxChoices),
});
export type RoundQuestionRevision = z.infer<typeof RoundQuestionRevisionSchema>;

const RoundQuestionRevisionsSchema = z
  .array(RoundQuestionRevisionSchema)
  .max(roundQuestionProposalLimits.questions)
  .refine(
    (revisions) => new Set(revisions.map(({ questionId }) => questionId)).size === revisions.length,
    "Revise each question at most once",
  );

export const RoundQuestionImageSchema = z.strictObject({
  questionId: z.uuid(),
  mediaId: z.uuid().toLowerCase(),
  mediaAlt: z.string().trim().min(1).max(300).refine(roundBriefDraftText),
});
export type RoundQuestionImage = z.infer<typeof RoundQuestionImageSchema>;

const RoundQuestionImagesSchema = z
  .array(RoundQuestionImageSchema)
  .max(roundQuestionProposalLimits.questions)
  .refine(
    (images) => new Set(images.map(({ questionId }) => questionId)).size === images.length,
    "Attach at most one image to each question",
  );

export const ApplyRoundQuestionProposalSchema = z
  .strictObject({
    requestId: AuthoringRequestIdSchema,
    proposalRevision: AuthoringContentHashSchema,
    questionIds: z
      .array(z.uuid())
      .min(1)
      .max(roundQuestionProposalLimits.questions)
      .refine((ids) => new Set(ids).size === ids.length, "Select each question at most once"),
    questionRevisions: RoundQuestionRevisionsSchema.optional(),
    experiencePresetId: ExperiencePresetIdSchema.optional(),
    questionImages: RoundQuestionImagesSchema.optional(),
  })
  .refine(
    ({ questionIds, questionRevisions }) =>
      !questionRevisions?.some(({ questionId }) => !questionIds.includes(questionId)),
    { path: ["questionRevisions"], message: "Only revise selected questions" },
  )
  .refine(
    ({ questionIds, questionImages }) =>
      !questionImages?.some(({ questionId }) => !questionIds.includes(questionId)),
    { path: ["questionImages"], message: "Only attach images to selected questions" },
  );
export type ApplyRoundQuestionProposal = z.infer<typeof ApplyRoundQuestionProposalSchema>;

function roundProposalStorageSafe(value: unknown): boolean {
  if (typeof value === "string") return roundBriefDraftText(value);
  return (
    value == null ||
    typeof value !== "object" ||
    Object.values(value).every(roundProposalStorageSafe)
  );
}

type RoundProposedQuestion = RoundQuestionProposal["draft"]["questions"][number];

function applyRoundQuestionRevision(
  question: RoundProposedQuestion,
  revision: RoundQuestionRevision,
) {
  return {
    ...question,
    prompt: revision.prompt,
    explanation: revision.explanation,
    choices: question.choices.map((choice, index) => ({ ...choice, ...revision.choices[index] })),
  };
}

/** Validate one question in isolation while keeping the original IDs and delivery metadata. */
export function reviseRoundProposedQuestion(
  question: RoundProposedQuestion,
  revision: RoundQuestionRevision,
): RoundProposedQuestion | null {
  const parsed = RoundQuestionRevisionSchema.safeParse(revision);
  if (
    !parsed.success ||
    parsed.data.questionId !== question.id ||
    parsed.data.choices.length !== question.choices.length ||
    !roundProposalStorageSafe(parsed.data)
  )
    return null;
  const result = RoundProposalQuestionSchema.safeParse(
    applyRoundQuestionRevision(question, parsed.data),
  );
  return result.success ? result.data : null;
}

/** Preview and Apply use the same edits to the original proposal. */
export function reviseRoundQuestionProposal(
  proposal: RoundQuestionProposal,
  revisions: readonly RoundQuestionRevision[],
): RoundQuestionProposal | null {
  const parsed = RoundQuestionRevisionsSchema.safeParse(revisions);
  if (!parsed.success || !roundProposalStorageSafe(parsed.data)) return null;
  if (parsed.data.length === 0) return proposal;

  const originalQuestions = proposal.draft.questions;
  for (const { questionId, choices } of parsed.data) {
    const question = originalQuestions.find(({ id }) => id === questionId);
    if (question?.choices.length !== choices.length) return null;
  }

  const revisionsById = new Map(parsed.data.map((revision) => [revision.questionId, revision]));
  const questions = originalQuestions.map((question) => {
    const revision = revisionsById.get(question.id);
    return revision ? applyRoundQuestionRevision(question, revision) : question;
  });
  const result = RoundQuestionProposalSchema.safeParse({
    ...proposal,
    draft: { ...proposal.draft, questions },
  });
  return result.success ? result.data : null;
}

/** Rehearsal and Apply use the same question order, linkage rules, preset, and reviewed images. */
export function selectRoundQuestionProposalDraft(
  proposal: RoundQuestionProposal,
  questionIds: readonly string[],
  experiencePresetId?: ExperiencePresetId,
  questionImages: readonly RoundQuestionImage[] = [],
): QuizContent | null {
  const selection = new Set(questionIds);
  const questions = proposal.draft.questions.filter(({ id }) => selection.has(id));
  if (questions.length !== questionIds.length) return null;
  const images = RoundQuestionImagesSchema.safeParse(questionImages);
  if (!images.success || images.data.some(({ questionId }) => !selection.has(questionId)))
    return null;
  const imagesByQuestionId = new Map(images.data.map((image) => [image.questionId, image]));
  const content = QuizContentSchema.safeParse({
    ...proposal.draft,
    questions: questions.map((question) => {
      const image = imagesByQuestionId.get(question.id);
      return image ? { ...question, mediaId: image.mediaId, mediaAlt: image.mediaAlt } : question;
    }),
    experiencePreset:
      experiencePresetId === undefined
        ? proposal.draft.experiencePreset
        : { id: experiencePresetId, version: 1 },
  });
  // PostgreSQL stores ordinary Round content as jsonb, which rejects NUL and unpaired surrogates.
  return content.success && roundProposalStorageSafe(content.data) ? content.data : null;
}

export const OpenRoundCheckpointSetExportV1Schema = z.object({
  format: z.literal("openround.checkpoint-set"),
  version: z.literal(1),
  exportedAt: z.string().datetime(),
  checkpointSet: QuizDraftSchema.omit({ category: true, experiencePreset: true }).refine(
    (content) => !requiresExtendedRoundResponses(content),
    "Multiple-selection polls require checkpoint-set format version 5",
  ),
});

export const OpenRoundCheckpointSetExportV2Schema = z.object({
  format: z.literal("openround.checkpoint-set"),
  version: z.literal(2),
  exportedAt: z.string().datetime(),
  checkpointSet: QuizDraftSchema.refine(
    (content) => !requiresExtendedRoundResponses(content),
    "Multiple-selection polls require checkpoint-set format version 5",
  ),
});

/** v3 declares Pack lineage/baselines so older importers fail rather than silently losing them. */
export const OpenRoundCheckpointSetExportV3Schema = OpenRoundCheckpointSetExportV2Schema.extend({
  version: z.literal(3),
});

/** v4 declares accepted Pack update baselines; older importers must not silently discard them. */
export const OpenRoundCheckpointSetExportV4Schema = OpenRoundCheckpointSetExportV3Schema.extend({
  version: z.literal(4),
});

/** v5 preserves multiple-selection opinion poll limits without reinterpreting older formats. */
export const OpenRoundCheckpointSetExportV5Schema = OpenRoundCheckpointSetExportV4Schema.extend({
  version: z.literal(5),
  checkpointSet: QuizDraftSchema.refine(
    (content) => !hasRankingQuestions(content) && !hasTextOpinionQuestions(content),
    "Rankings require checkpoint-set format version 6",
  ),
});

export const OpenRoundCheckpointSetExportV6Schema = OpenRoundCheckpointSetExportV5Schema.extend({
  version: z.literal(6),
  checkpointSet: QuizDraftSchema.refine(
    (content) => !hasTextOpinionQuestions(content),
    "Text opinions require checkpoint-set format version 7",
  ),
});
export const OpenRoundCheckpointSetExportV7Schema = OpenRoundCheckpointSetExportV6Schema.extend({
  version: z.literal(7),
  checkpointSet: QuizDraftSchema,
});

export const OpenRoundCheckpointSetExportSchema = z.union([
  OpenRoundCheckpointSetExportV7Schema,
  OpenRoundCheckpointSetExportV6Schema,
  OpenRoundCheckpointSetExportV5Schema,
  OpenRoundCheckpointSetExportV4Schema,
  OpenRoundCheckpointSetExportV3Schema,
  OpenRoundCheckpointSetExportV2Schema,
  OpenRoundCheckpointSetExportV1Schema,
]);
export type OpenRoundCheckpointSetExport = z.infer<typeof OpenRoundCheckpointSetExportSchema>;

export const CheckpointSetImportUnavailableReasonSchema =
  WorkspaceCapabilityUnavailableReasonSchema;
export type CheckpointSetImportUnavailableReason = z.infer<
  typeof CheckpointSetImportUnavailableReasonSchema
>;

export const CheckpointSetImportRequestSchema = z
  .object({
    format: z.enum(["openround_json", "csv", "bulk", "qti3"]),
    data: z.string().min(1).max(8_000_000),
    encoding: z.enum(["text", "base64"]).default("text"),
    title: z.string().trim().min(1).max(160).optional(),
  })
  .superRefine((input, context) => {
    if (input.format === "qti3" && input.encoding !== "base64") {
      context.addIssue({
        code: "custom",
        path: ["encoding"],
        message: "QTI 3 packages must use base64 encoding",
      });
    }
    if (input.format !== "qti3" && input.encoding !== "text") {
      context.addIssue({
        code: "custom",
        path: ["encoding"],
        message: "This import format must use text encoding",
      });
    }
  });
export type CheckpointSetImportRequest = z.infer<typeof CheckpointSetImportRequestSchema>;

export const CheckpointSetImportCreationContextSchema = z
  .object({
    actorId: z.string().uuid().toLowerCase(),
    workspaceId: z.string().uuid().toLowerCase(),
  })
  .strict();

export const CheckpointSetImportPreviewRequestSchema = CheckpointSetImportRequestSchema.strict();
export const CheckpointSetImportConfirmRequestSchema = CheckpointSetImportRequestSchema.safeExtend({
  previewFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  idempotencyKey: z.string().uuid().toLowerCase(),
  creationContext: CheckpointSetImportCreationContextSchema,
}).strict();

export const ImportValidationIssueSchema = z.object({
  severity: z.enum(["error", "warning"]),
  code: z.string(),
  message: z.string(),
  row: z.number().int().positive().optional(),
  field: z.string().optional(),
});

export const ImportValidationReportSchema = z.object({
  format: z.enum(["openround_json", "csv", "bulk", "qti3"]),
  importedCheckpoints: z.number().int().nonnegative(),
  errors: z.array(ImportValidationIssueSchema),
  warnings: z.array(ImportValidationIssueSchema),
});
export type ImportValidationReport = z.infer<typeof ImportValidationReportSchema>;

export const CheckpointSetImportPreviewResponseSchema = z.object({
  draft: QuizDraftSchema.nullable(),
  validation: ImportValidationReportSchema,
  sourceDigest: CheckpointSetImportConfirmRequestSchema.shape.previewFingerprint,
  previewFingerprint: CheckpointSetImportConfirmRequestSchema.shape.previewFingerprint,
  creationContext: CheckpointSetImportCreationContextSchema,
});
export type CheckpointSetImportPreviewResponse = z.infer<
  typeof CheckpointSetImportPreviewResponseSchema
>;

export const FolderArtifactTypeSchema = z.enum(["round", "presentation", "survey"]);
export type FolderArtifactType = z.infer<typeof FolderArtifactTypeSchema>;

export const FolderSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  artifactType: FolderArtifactTypeSchema,
  parentId: z.string().uuid().nullable(),
  position: z.number().int().nonnegative(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Folder = z.infer<typeof FolderSchema>;

export const CreateFolderSchema = z.object({
  name: z.string().trim().min(1).max(80),
  artifactType: FolderArtifactTypeSchema.default("round"),
  parentId: z.string().uuid().nullable().default(null),
});

export const FolderListQuerySchema = z.object({
  artifactType: FolderArtifactTypeSchema.default("round"),
});

export const UpdateFolderSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    parentId: z.string().uuid().nullable().optional(),
    position: z.number().int().nonnegative().optional(),
  })
  .refine((input) => Object.keys(input).length > 0, "A folder change is required");

export const OrganizeQuizSchema = z.object({
  folderId: z.string().uuid().nullable(),
  tags: z
    .array(z.string().trim().min(1).max(40))
    .max(20)
    .transform((tags) => {
      const unique = new Map<string, string>();
      for (const tag of tags) {
        const normalized = tag.replace(/\s+/g, " ");
        if (!unique.has(normalized.toLocaleLowerCase())) {
          unique.set(normalized.toLocaleLowerCase(), normalized);
        }
      }
      return [...unique.values()];
    })
    .optional(),
});

export function questionPurpose(question: Pick<QuestionDraft, "type" | "purpose">) {
  return (
    question.purpose ??
    (question.type === "poll" ||
    question.type === "rating" ||
    question.type === "ranking" ||
    isTextOpinionQuestion(question)
      ? "opinion"
      : "diagnostic")
  );
}

export function questionConfidence(question: Pick<QuestionDraft, "confidence">) {
  return question.confidence ?? "off";
}

export function questionDelivery(question: Pick<QuestionDraft, "delivery">) {
  return question.delivery ?? "main";
}

export const ScoringModeSchema = z.enum(["accuracy", "speed"]);
export type ScoringMode = z.infer<typeof ScoringModeSchema>;

export const RoundTimeModeSchema = z.enum(["timed", "flex"]);
export type RoundTimeMode = z.infer<typeof RoundTimeModeSchema>;

export const ResultVisibilitySchema = z.enum(["private", "leaderboard"]);
export type ResultVisibility = z.infer<typeof ResultVisibilitySchema>;

export const TrustModeSchema = z.enum(["learning", "verified"]);
export type TrustMode = z.infer<typeof TrustModeSchema>;

export const SessionSettingsSchema = z.object({
  audienceLimit: z.number().int().min(1).max(250),
  timeMode: RoundTimeModeSchema.default("timed"),
  scoringMode: ScoringModeSchema,
  resultVisibility: ResultVisibilitySchema,
  /** Opt-in audience timing. Omission keeps the original automatic display. */
  standingsTiming: z.literal("on_demand").optional(),
  allowLateJoin: z.boolean(),
  nicknamePolicy: z.enum(["custom", "friendly_only"]),
  trustMode: TrustModeSchema.default("learning"),
  /** New rooms default off; omitted retained legacy settings inherit authored collection. */
  confidenceEnabled: z.boolean().optional(),
  /** Frozen room policy. Omitted retained rooms keep approval and reveal gates. */
  wordCloudMode: z.enum(["live", "moderated"]).optional(),
});
/** Input remains source-compatible while parsing always resolves an explicit trust mode. */
export type SessionSettings = z.input<typeof SessionSettingsSchema>;
export type ResolvedSessionSettings = z.output<typeof SessionSettingsSchema>;

/** Live Round collection never requires confidence and never collects it for opinions. */
export function liveQuestionConfidence(
  question: Pick<QuestionDraft, "type" | "purpose" | "confidence">,
  settings: Pick<SessionSettings, "confidenceEnabled">,
): "off" | "optional" {
  if (questionPurpose(question) === "opinion" || settings.confidenceEnabled === false) return "off";
  return settings.confidenceEnabled === true || questionConfidence(question) !== "off"
    ? "optional"
    : "off";
}

export const SessionPhaseSchema = z.enum([
  "lobby",
  "question_open",
  "paused",
  "question_locked",
  "question_reveal",
  "intervention",
  "leaderboard",
  "finished",
]);
export type SessionPhase = z.infer<typeof SessionPhaseSchema>;

export const RoundResponseModerationPageSchema = z
  .object({
    sessionId: z.string().uuid(),
    version: z.number().int().nonnegative(),
    phase: SessionPhaseSchema,
    items: z
      .array(
        z
          .object({
            answerId: z.string().uuid(),
            roundId: z.string().uuid(),
            questionId: z.string().uuid(),
            questionPrompt: z.string().trim().min(1).max(500),
            body: TextResponseValueSchema.nullable(),
            status: TextResponseModerationStatusSchema,
            submittedAt: z.string().datetime(),
            authorAlias: z.string().max(80).nullable(),
          })
          .strict()
          .refine(
            (item) => item.status !== "removed" || item.body === null,
            "Removed responses cannot expose a body",
          ),
      )
      .max(50),
    nextCursor: z.string().max(2_000).nullable(),
  })
  .strict();
export type RoundResponseModerationPage = z.infer<typeof RoundResponseModerationPageSchema>;
export const RoundTextResponseResultsSchema = z
  .object({
    sessionId: z.string().uuid(),
    roundId: z.string().uuid(),
    version: z.number().int().nonnegative(),
    type: z.enum(["open_text", "word_cloud"]),
    visible: z.boolean(),
    approvedRespondents: z.number().int().min(0).max(250),
    items: z
      .array(z.object({ answerId: z.string().uuid(), body: TextResponseValueSchema }).strict())
      .max(50),
    terms: z
      .array(
        z
          .object({
            value: z.string().min(1).max(240),
            label: z.string().min(1).max(240),
            count: z.number().int().positive().max(250),
          })
          .strict(),
      )
      .max(50),
    nextCursor: z.string().max(2_000).nullable(),
  })
  .strict()
  .refine(
    (result) =>
      result.visible
        ? result.approvedRespondents >= 5
        : result.items.length === 0 && result.terms.length === 0 && result.nextCursor === null,
    "Unrevealed or small-sample text results cannot expose bodies",
  );
export type RoundTextResponseResults = z.infer<typeof RoundTextResponseResultsSchema>;

/** Aggregate-only live results; separate from the immutable moderated report contract. */
export const RoundLiveWordCloudResultsSchema = z
  .object({
    sessionId: z.string().uuid(),
    roundId: z.string().uuid(),
    version: z.number().int().nonnegative(),
    mode: z.literal("live"),
    respondents: z.number().int().min(0).max(250),
    totalTerms: z.number().int().min(0).max(250),
    truncated: z.boolean(),
    terms: z
      .array(
        z
          .object({
            value: z.string().min(1).max(240),
            label: z.string().min(1).max(240),
            count: z.number().int().positive().max(250),
          })
          .strict(),
      )
      .max(250),
  })
  .strict()
  .refine(
    (result) =>
      result.terms.length === result.totalTerms &&
      result.truncated === false &&
      result.terms.reduce((total, term) => total + term.count, 0) === result.respondents &&
      (result.respondents > 0 || result.totalTerms === 0) &&
      result.terms.every((term) => term.count <= result.respondents) &&
      new Set(result.terms.map((term) => term.value)).size === result.terms.length,
    "Live cloud frequencies must reconcile with aggregate metadata",
  );
export type RoundLiveWordCloudResults = z.infer<typeof RoundLiveWordCloudResultsSchema>;

export const LIVE_RECOVERY_MIN_PAIRED_RESPONSES = 5;

const liveRecoveryDiagnostic = {
  diagnosticPrompt: z.string().max(500),
  diagnosticExplanation: z.string().max(1_000).optional(),
};

export const LiveRecoveryEvidenceSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("measured"),
      recovered: z.number().int().nonnegative(),
      initiallyIncorrectWithBoth: z.number().int().min(LIVE_RECOVERY_MIN_PAIRED_RESPONSES),
      ...liveRecoveryDiagnostic,
    })
    .strict()
    .refine((value) => value.recovered <= value.initiallyIncorrectWithBoth, {
      message: "Recovered responses cannot exceed the paired response count",
      path: ["recovered"],
    }),
  z.object({ status: z.literal("withheld"), ...liveRecoveryDiagnostic }).strict(),
  z
    .object({
      status: z.literal("unavailable"),
      ...liveRecoveryDiagnostic,
      diagnosticPrompt: liveRecoveryDiagnostic.diagnosticPrompt.optional(),
    })
    .strict(),
]);
export type LiveRecoveryEvidence = z.infer<typeof LiveRecoveryEvidenceSchema>;

export const LiveRecoveryResponseSchema = z
  .object({ evidence: LiveRecoveryEvidenceSchema })
  .strict();
export type LiveRecoveryResponse = z.infer<typeof LiveRecoveryResponseSchema>;

export const AVATAR_IDS = [
  "comet",
  "fox",
  "owl",
  "otter",
  "panda",
  "robot",
  "rocket",
  "star",
  "bear",
  "bunny",
  "cat",
  "dog",
  "koala",
  "lion",
  "penguin",
  "tiger",
  "turtle",
  "dolphin",
  "whale",
  "octopus",
  "butterfly",
  "bee",
  "frog",
  "hedgehog",
] as const;
export const AvatarIdSchema = z.enum(AVATAR_IDS);
export type AvatarId = z.infer<typeof AvatarIdSchema>;

export const ParticipantViewSchema = z.object({
  id: z.string().uuid(),
  nickname: z.string(),
  avatarId: AvatarIdSchema.optional(),
  score: z.number().int(),
  connected: z.boolean(),
  rank: z.number().int().positive().nullable(),
});
export type ParticipantView = z.infer<typeof ParticipantViewSchema>;

/** Released competition results. Never include points from an unrevealed live checkpoint. */
export const CompetitionStandingEntrySchema = z.object({
  id: z.string().uuid(),
  nickname: z.string(),
  avatarId: AvatarIdSchema.optional(),
  score: z.number().int().nonnegative(),
  rank: z.number().int().positive(),
  previousRank: z.number().int().positive().nullable(),
  tied: z.boolean(),
  pointsToLeader: z.number().int().nonnegative(),
  pointsToNextRank: z.number().int().nonnegative().nullable(),
  /** Recognition only; neither field changes scoring or includes an unrevealed answer. */
  lastScoreDelta: z.number().int().nonnegative().optional(),
  correctStreak: z.number().int().nonnegative().optional(),
  connected: z.boolean().optional(),
});
export type CompetitionStandingEntry = z.infer<typeof CompetitionStandingEntrySchema>;

export const CompetitionStandingsSchema = z
  .object({
    status: z.enum(["waiting", "live", "final", "unscored"]),
    entries: z.array(CompetitionStandingEntrySchema),
    totalParticipants: z.number().int().nonnegative(),
    scoringMode: ScoringModeSchema,
    timeMode: RoundTimeModeSchema,
    completedScoredQuestions: z.number().int().nonnegative(),
    totalScoredQuestions: z.number().int().nonnegative(),
    tieBreak: z.enum(["score_correct_time", "score_correct", "score_join_order"]),
  })
  .superRefine((value, context) => {
    if (value.completedScoredQuestions > value.totalScoredQuestions)
      context.addIssue({
        code: "custom",
        message: "Released competition progress cannot exceed scored checkpoints",
        path: ["completedScoredQuestions"],
      });
    if (value.entries.length > value.totalParticipants)
      context.addIssue({
        code: "custom",
        message: "Competition entries cannot exceed the participant population",
        path: ["entries"],
      });
    if (new Set(value.entries.map((entry) => entry.id)).size !== value.entries.length)
      context.addIssue({
        code: "custom",
        message: "Competition participant identities must be unique",
        path: ["entries"],
      });
    if ((value.status === "unscored" || value.status === "waiting") && value.entries.length)
      context.addIssue({
        code: "custom",
        message: "Waiting and unscored competition views cannot declare ranked winners",
        path: ["entries"],
      });
  });
export type CompetitionStandings = z.infer<typeof CompetitionStandingsSchema>;

const LiveQuestionBaseSchema = z.object({
  id: z.string().uuid(),
  type: QuestionTypeSchema.default("single_select"),
  prompt: z.string(),
  confidence: ConfidenceModeSchema.default("off"),
  maxSelections: z.number().int().min(1).max(6).optional(),
  rankCount: z.number().int().min(1).max(6).optional(),
  choices: z
    .array(ChoiceSchema.omit({ isCorrect: true, feedback: true, misconceptionKey: true }))
    .default([]),
  unit: z.string().nullable().optional(),
  rating: z
    .object({
      min: z.number().int(),
      max: z.number().int(),
      minLabel: z.string(),
      maxLabel: z.string(),
    })
    .optional(),
  timeLimitSeconds: z.number().int(),
  basePoints: z.number().int(),
  mediaId: z.string().uuid().nullable(),
  mediaAlt: z.string().nullable(),
});

/** Question fields that are safe to send to a learner in a live Round. */
export const ParticipantQuestionSchema = LiveQuestionBaseSchema.strict();
export type ParticipantQuestion = z.infer<typeof ParticipantQuestionSchema>;

/**
 * The facilitator projection preserves the legacy live/follow-up question contract. Purpose and
 * Recovery Loop availability are authoring/facilitation metadata and must not enter participant
 * question DTOs.
 */
export const FacilitatorQuestionSchema = LiveQuestionBaseSchema.extend({
  purpose: QuestionPurposeSchema.default("diagnostic"),
  linkedRecheckAvailable: z.boolean().default(false),
}).strict();
export type FacilitatorQuestion = z.infer<typeof FacilitatorQuestionSchema>;

/** Backward-compatible name used by host and follow-up surfaces. */
export const PublicQuestionSchema = FacilitatorQuestionSchema;
export type PublicQuestion = z.infer<typeof PublicQuestionSchema>;

/** Role-dependent live wire shape. Facilitator-only fields stay optional on the shared envelope. */
export const LiveQuestionSchema = LiveQuestionBaseSchema.extend({
  purpose: QuestionPurposeSchema.optional(),
  linkedRecheckAvailable: z.boolean().optional(),
}).strict();
export type LiveQuestion = z.infer<typeof LiveQuestionSchema>;

export const RoundKindSchema = z.enum(["main", "linked_recheck", "revote"]);
export type RoundKind = z.infer<typeof RoundKindSchema>;

export const InterventionTypeSchema = z.enum(["peer_discussion", "explain", "example", "break"]);
export type InterventionType = z.infer<typeof InterventionTypeSchema>;

export const InterventionStateSchema = z.object({
  id: z.string().uuid(),
  type: InterventionTypeSchema,
  sourceRoundId: z.string().uuid(),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  recoveryPackCard: RecoveryPackCardReferenceSchema.optional(),
});
export type InterventionState = z.infer<typeof InterventionStateSchema>;

export const InsightActionSchema = z.enum([
  "wait_or_check_access",
  "target_misconception",
  "explain",
  "show_example",
  "peer_discussion",
  "reinforce",
  "continue",
]);
export type InsightAction = z.infer<typeof InsightActionSchema>;

export const CheckpointInsightRecommendationCodeSchema = z.enum([
  "insufficient_sample",
  "low_participation",
  "high_confidence_error",
  "dominant_misconception",
  "low_correctness",
  "split_understanding",
  "correct_but_uncertain",
  "continue",
  "opinion_result",
]);
export type CheckpointInsightRecommendationCode = z.infer<
  typeof CheckpointInsightRecommendationCodeSchema
>;

export const CheckpointInsightSchema = z.object({
  sampleSize: z.number().int().nonnegative(),
  activeParticipantCount: z.number().int().nonnegative(),
  participationPercent: z.number().min(0).max(100),
  correctnessPercent: z.number().min(0).max(100).nullable(),
  highConfidenceWrongPercent: z.number().min(0).max(100).nullable(),
  correctLowConfidencePercent: z.number().min(0).max(100).nullable(),
  dominantMisconception: z
    .object({
      key: z.string(),
      responses: z.number().int().positive(),
      allResponsePercent: z.number().min(0).max(100),
      wrongResponsePercent: z.number().min(0).max(100),
    })
    .nullable(),
  recommendation: z.object({
    code: CheckpointInsightRecommendationCodeSchema,
    action: InsightActionSchema,
    title: z.string(),
    reason: z.string(),
    strong: z.boolean(),
  }),
});
export type CheckpointInsight = z.infer<typeof CheckpointInsightSchema>;

const ChoiceResponseSchema = z.object({
  kind: z.literal("choice"),
  choiceIds: z.array(z.string().uuid()).min(1).max(6),
});

const NumericResponseSchema = z.object({
  kind: z.literal("numeric"),
  value: DecimalStringSchema,
  unit: z.string().trim().max(32).optional(),
});

const RatingResponseSchema = z.object({
  kind: z.literal("rating"),
  value: z.number().int().min(1).max(10),
});

const PollResponseSchema = z.object({
  kind: z.literal("poll"),
  choiceIds: z.array(z.string().uuid()).min(1).max(6),
});
const RankingResponseSchema = z.object({
  kind: z.literal("ranking"),
  choiceIds: z.array(z.string().uuid()).min(1).max(6),
});

const TextResponseSchema = z.object({ kind: z.literal("text"), value: TextResponseValueSchema });
export const PreTextResponsePayloadSchema = z.discriminatedUnion("kind", [
  ChoiceResponseSchema,
  NumericResponseSchema,
  RatingResponseSchema,
  PollResponseSchema,
  RankingResponseSchema,
]);

export const ResponsePayloadSchema = z
  .discriminatedUnion("kind", [
    ChoiceResponseSchema,
    NumericResponseSchema,
    RatingResponseSchema,
    PollResponseSchema,
    RankingResponseSchema,
    TextResponseSchema,
  ])
  .superRefine((response, context) => {
    if (
      (response.kind === "choice" || response.kind === "poll" || response.kind === "ranking") &&
      new Set(response.choiceIds).size !== response.choiceIds.length
    ) {
      context.addIssue({ code: "custom", message: "A choice can only be selected once" });
    }
  });
export type ResponsePayload = z.infer<typeof ResponsePayloadSchema>;

export function canonicalizeResponse(response: ResponsePayload): ResponsePayload {
  if (response.kind === "choice" || response.kind === "poll") {
    return { ...response, choiceIds: [...response.choiceIds].sort() };
  }
  if (response.kind === "numeric") {
    return { ...response, value: normalizeDecimalString(response.value) };
  }
  if (response.kind === "ranking") {
    return { ...response, choiceIds: [...response.choiceIds] };
  }
  if (response.kind === "text")
    return { kind: "text", value: normalizeTextResponse(response.value) };
  return response;
}

const ResponseDistributionBucketSchema = z.object({
  value: z.string().min(1).max(500),
  label: z.string().min(1).max(500),
  count: z.number().int().nonnegative(),
  percent: z.number().min(0).max(100),
});

/**
 * Aggregate response evidence that is safe to expose to authenticated session staff only.
 * It is omitted before lock/reveal and whenever fewer than five people responded.
 */
export const LegacyResponseDistributionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("choice"),
    respondents: z.number().int().min(5),
    totalSelections: z.number().int().nonnegative(),
    percentBasis: z.enum(["responses", "respondents"]),
    buckets: z.array(ResponseDistributionBucketSchema).max(6),
  }),
  z.object({
    kind: z.literal("rating"),
    respondents: z.number().int().min(5),
    buckets: z.array(ResponseDistributionBucketSchema).max(10),
  }),
  z.object({
    kind: z.literal("numeric"),
    respondents: z.number().int().min(5),
    correct: z.number().int().nonnegative(),
    incorrect: z.number().int().nonnegative(),
  }),
]);
export const RankingResponseDistributionSchema = z.object({
  kind: z.literal("ranking"),
  respondents: z.number().int().min(5),
  rankCount: z.number().int().min(1).max(6),
  totalRankings: z.number().int().nonnegative(),
  buckets: z
    .array(
      z.object({
        value: z.string().uuid(),
        label: z.string().min(1).max(500),
        weightedScore: z.number().int().nonnegative(),
        rankedRespondents: z.number().int().nonnegative(),
        averageRank: z.number().min(1).max(6).nullable(),
      }),
    )
    .min(2)
    .max(6),
});
export const PreTextResponseDistributionSchema = z.union([
  LegacyResponseDistributionSchema,
  RankingResponseDistributionSchema,
]);
export type PreTextResponseDistribution = z.infer<typeof PreTextResponseDistributionSchema>;
export const ResponseDistributionSchema = z.union([
  PreTextResponseDistributionSchema,
  TextResponseDistributionSchema,
]);
export type ResponseDistribution = z.infer<typeof ResponseDistributionSchema>;

/** The participant's own results from revealed scored main checkpoints only. */
export const ScoredResponseSummarySchema = z
  .object({
    answeredScoredQuestions: z.number().int().nonnegative(),
    correctScoredQuestions: z.number().int().nonnegative(),
    revealedScoredQuestions: z.number().int().nonnegative(),
    lastResponseStatus: z.enum(["correct", "incorrect", "unanswered"]).optional(),
  })
  .refine(
    (summary) =>
      summary.correctScoredQuestions <= summary.answeredScoredQuestions &&
      summary.answeredScoredQuestions <= summary.revealedScoredQuestions,
    { message: "Scored response counts must follow correct <= answered <= revealed" },
  );
export type ScoredResponseSummary = z.infer<typeof ScoredResponseSummarySchema>;

export const SessionSnapshotSchema = z.object({
  myResponseAccepted: z.boolean().optional(),
  myResponseModerationStatus: TextResponseModerationStatusSchema.nullable().optional(),
  responseModerationCounts: TextResponseModerationCountsSchema.optional(),
  roundProtocol: RoundProtocolSchema.optional(),
  mode: z.literal("live").default("live"),
  uxBeta: z.boolean().optional(),
  stateSchemaVersion: z.number().int().positive().default(1),
  sessionId: z.string().uuid(),
  code: z.string().regex(/^\d{7}$/),
  version: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
  phase: SessionPhaseSchema,
  /**
   * Non-secret signal that the facilitator has revealed this question's result. Participant
   * projections use it to render their own outcome without receiving the answer key.
   */
  answerRevealed: z.boolean().default(false),
  roundId: z.string().uuid().nullable(),
  roundKind: RoundKindSchema.default("main"),
  sourceRoundId: z.string().uuid().nullable().default(null),
  questionIndex: z.number().int().nonnegative().nullable(),
  questionPosition: z.number().int().nonnegative().nullable().optional(),
  questionCount: z.number().int().nonnegative(),
  question: LiveQuestionSchema.nullable(),
  deadline: z.string().datetime().nullable(),
  /** Host-only timestamps recorded when the current checkpoint opens and locks. */
  checkpointTiming: z
    .object({ openedAt: z.string().datetime(), lockedAt: z.string().datetime().nullable() })
    .optional(),
  participants: z.array(ParticipantViewSchema),
  /** Optional for legacy rooms and omitted entirely when public competition is disabled. */
  competitionStandings: CompetitionStandingsSchema.optional(),
  /** Audience-safe signal for a scored Round whose intermediate standings are held. */
  intermediateStandingsHeld: z.literal(true).optional(),
  answerCount: z.number().int().nonnegative(),
  lobbyLocked: z.boolean(),
  settings: SessionSettingsSchema,
  brandTheme: BrandThemeSchema.nullable(),
  experienceTheme: ExperienceThemeSnapshotSchema,
  pausedRemainingMs: z.number().int().nonnegative().nullable(),
  myParticipantId: z.string().uuid().nullable().optional(),
  myAnswerChoiceId: z.string().uuid().nullable().optional(),
  myResponse: PreTextResponsePayloadSchema.nullable().optional(),
  myConfidence: ConfidenceValueSchema.nullable().optional(),
  myCorrect: z.boolean().nullable().optional(),
  /** Private participant projection; omitted when legacy response counts are unknown. */
  myScoredResponseSummary: ScoredResponseSummarySchema.optional(),
  correctChoiceId: z.string().uuid().nullable().optional(),
  correctResponse: PreTextResponsePayloadSchema.nullable().optional(),
  explanation: z.string().nullable().optional(),
  feedback: z.string().nullable().optional(),
  intervention: InterventionStateSchema.nullable().default(null),
  insight: CheckpointInsightSchema.optional(),
  responseDistribution: PreTextResponseDistributionSchema.optional(),
  /** Host-only signal that a frozen live recovery result can no longer be disclosed. */
  liveRecoveryInvalidated: z.literal(true).optional(),
  recoveryPackCards: z.array(RecoveryPackLiveCardSchema).max(5).optional(),
  recoveryPackCard: RecoveryPackLiveCardSchema.optional(),
});
export type ResolvedSessionSnapshot = z.output<typeof SessionSnapshotSchema>;
export type SessionSnapshot = Omit<ResolvedSessionSnapshot, "settings"> & {
  settings: SessionSettings;
};

export const EventEnvelopeSchema = z.object({
  eventId: z.string(),
  sessionId: z.string().uuid(),
  sessionVersion: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
  type: z.string(),
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  serverTime: z.string().datetime(),
  idempotencyKey: z.string().max(160).optional(),
  payload: z.unknown(),
});
export type EventEnvelope<T = unknown> = Omit<z.infer<typeof EventEnvelopeSchema>, "payload"> & {
  payload: T;
};

export const JoinPreflightRequestSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^\d{7}$/),
  })
  .strict();
export type JoinPreflightRequest = z.infer<typeof JoinPreflightRequestSchema>;

/** Exact room credential; spaces are meaningful and are never normalized. */
export const RoomPasswordSchema = z
  .string()
  .min(8)
  .max(128)
  .refine((value) => value.trim().length > 0, "Enter a password that is not only whitespace");

export const JoinPreflightResponseSchema = z
  .object({
    nicknamePolicy: z.enum(["custom", "friendly_only"]),
    artifactType: z.enum(["round", "presentation", "feedback_room"]).default("round"),
    destination: z.string().startsWith("/").default("/join"),
    passwordRequired: z.boolean().default(false),
  })
  .strict();
export type JoinPreflightResponse = z.input<typeof JoinPreflightResponseSchema>;
export type ResolvedJoinPreflightResponse = z.output<typeof JoinPreflightResponseSchema>;

export const JoinRequestSchema = z.object({
  password: z.string().max(128).optional(),
  clientCapabilities: RoundClientCapabilitiesSchema.optional(),
  code: z
    .string()
    .trim()
    .regex(/^\d{7}$/),
  nickname: z.string().trim().min(1).max(32).optional(),
  avatarId: AvatarIdSchema.optional(),
  resumeToken: z.string().min(20).max(1_000).optional(),
});
export type JoinRequest = z.infer<typeof JoinRequestSchema>;

export const JoinResponseSchema = z.object({
  participantId: z.string().uuid(),
  participantToken: z.string(),
  snapshot: SessionSnapshotSchema,
});
export type ResolvedJoinResponse = z.output<typeof JoinResponseSchema>;
export type JoinResponse = Omit<ResolvedJoinResponse, "snapshot"> & {
  snapshot: SessionSnapshot;
};

export const SessionStaffRoleSchema = z.enum(["cohost", "presenter"]);
export type SessionStaffRole = z.infer<typeof SessionStaffRoleSchema>;
export const SessionStaffPurposeSchema = z.enum(["collaboration", "creator_resume"]);
export type SessionStaffPurpose = z.infer<typeof SessionStaffPurposeSchema>;

export const RoundStaffAvailabilitySchema = z.object({
  cohosting: z.boolean().optional(),
  cohostingUnavailableReason: RoundCohostUnavailableReasonSchema.optional().catch(undefined),
  embedOriginsConfigured: z.boolean().optional(),
});
export type RoundStaffAvailability = z.infer<typeof RoundStaffAvailabilitySchema>;

export const CreateSessionStaffCredentialSchema = z.object({
  role: SessionStaffRoleSchema,
  label: z.string().trim().max(80).default(""),
  expiresInMinutes: z
    .number()
    .int()
    .min(5)
    .max(24 * 60)
    .default(240),
});

export const SessionStaffCredentialSchema = z.object({
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  role: SessionStaffRoleSchema,
  purpose: SessionStaffPurposeSchema.default("collaboration"),
  label: z.string(),
  expiresAt: z.string().datetime(),
  revokedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type SessionStaffCredential = z.infer<typeof SessionStaffCredentialSchema>;

export const CreateSessionStaffCredentialResponseSchema = z.object({
  credential: SessionStaffCredentialSchema,
  token: z.string().min(20),
  embedPolicyKey: z.string().min(20).optional(),
  embedAllowedOrigins: z.array(z.string().url()).max(10).optional(),
});
export type CreateSessionStaffCredentialResponse = z.infer<
  typeof CreateSessionStaffCredentialResponseSchema
>;

export const CreatorControlPassResponseSchema = z.object({
  credential: SessionStaffCredentialSchema.extend({
    role: z.literal("cohost"),
    purpose: z.literal("creator_resume"),
  }),
  token: z.string().min(20),
});
export type CreatorControlPassResponse = z.infer<typeof CreatorControlPassResponseSchema>;

const HttpsOriginSchema = z
  .string()
  .trim()
  .url()
  .superRefine((value, context) => {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") {
      context.addIssue({ code: "custom", message: "Embed origins must use HTTPS" });
    }
    if (
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    ) {
      context.addIssue({
        code: "custom",
        message: "Enter an origin only, such as https://learning.example.org",
      });
    }
  })
  .transform((value) => new URL(value).origin);

export const EmbedAllowedOriginsSchema = z.object({
  origins: z
    .array(HttpsOriginSchema)
    .max(10)
    .transform((origins) => [...new Set(origins)]),
});
export type EmbedAllowedOrigins = z.infer<typeof EmbedAllowedOriginsSchema>;

export const EmbedPolicySchema = z.object({
  sessionId: z.string().uuid(),
  allowedOrigins: z.array(HttpsOriginSchema).max(10),
  expiresAt: z.string().datetime(),
});
export type EmbedPolicy = z.infer<typeof EmbedPolicySchema>;

export const WorkspaceRoleSchema = z.enum(["owner", "editor", "viewer"]);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const IdentityRequirementSchema = z.enum(["guest", "optional", "institution"]);
export type IdentityRequirement = z.infer<typeof IdentityRequirementSchema>;

export const InstitutionContractStatusSchema = z.enum(["disabled", "pilot", "active"]);
export type InstitutionContractStatus = z.infer<typeof InstitutionContractStatusSchema>;

export const InstitutionCapabilitiesSchema = z.object({
  oidc: z.boolean(),
  managedSso: z.boolean(),
  scim: z.boolean(),
  lti: z.boolean(),
  nrps: z.boolean(),
  ags: z.boolean(),
  auditExports: z.boolean(),
  residencyControls: z.boolean(),
});
export type InstitutionCapabilities = z.infer<typeof InstitutionCapabilitiesSchema>;

function validateInstitutionPolicy(
  policy: {
    contractStatus: InstitutionContractStatus;
    identityRequirement: IdentityRequirement;
    capabilities: InstitutionCapabilities;
  },
  ctx: z.RefinementCtx,
) {
  const enabledCapabilities = Object.entries(policy.capabilities)
    .filter(([, enabled]) => enabled)
    .map(([name]) => name);
  if (
    policy.contractStatus === "disabled" &&
    (policy.identityRequirement !== "guest" || enabledCapabilities.length > 0)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["contractStatus"],
      message: "A disabled contract must keep guest identity and all capabilities off",
    });
  }
  if (
    (policy.capabilities.nrps || policy.capabilities.ags) &&
    (!policy.capabilities.lti || policy.identityRequirement !== "institution")
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["capabilities"],
      message: "NRPS and AGS require LTI with institution-identified participation",
    });
  }
  if (policy.capabilities.scim && !policy.capabilities.managedSso) {
    ctx.addIssue({
      code: "custom",
      path: ["capabilities", "scim"],
      message: "SCIM requires managed SSO",
    });
  }
}

export const WorkspaceInstitutionPolicySchema = z
  .object({
    workspaceId: z.string().uuid(),
    contractStatus: InstitutionContractStatusSchema,
    identityRequirement: IdentityRequirementSchema,
    capabilities: InstitutionCapabilitiesSchema,
    k12Enabled: z.literal(false),
    updatedAt: z.string().datetime().nullable(),
  })
  .superRefine(validateInstitutionPolicy);
export type WorkspaceInstitutionPolicy = z.infer<typeof WorkspaceInstitutionPolicySchema>;

export const UpdateWorkspaceInstitutionPolicySchema = z
  .object({
    contractStatus: InstitutionContractStatusSchema,
    identityRequirement: IdentityRequirementSchema,
    capabilities: InstitutionCapabilitiesSchema,
    // This release deliberately cannot enable K-12 through an API call.
    k12Enabled: z.literal(false).default(false),
  })
  .superRefine(validateInstitutionPolicy);
export type UpdateWorkspaceInstitutionPolicy = z.infer<
  typeof UpdateWorkspaceInstitutionPolicySchema
>;

export const FederatedIdentitySchema = z.object({
  id: z.string().uuid(),
  provider: z.enum(["oidc", "lti"]),
  issuer: z.string().url(),
  emailHint: z.string().email().nullable(),
  linkedAt: z.string().datetime(),
  lastUsedAt: z.string().datetime().nullable(),
});
export type FederatedIdentity = z.infer<typeof FederatedIdentitySchema>;

export const OidcStartSchema = z.object({
  workspaceId: z.string().uuid(),
  mode: z.enum(["login", "link"]),
});

export const OidcStatusSchema = z.object({
  enabled: z.boolean(),
  providerName: z.string().min(1).max(80).nullable(),
  workspaceId: z.string().uuid(),
  identityRequirement: IdentityRequirementSchema,
});
export type OidcStatus = z.infer<typeof OidcStatusSchema>;

export const LtiRegistrationAvailabilitySchema = z.enum([
  "available",
  "workspace_policy",
  "deployment_disabled",
  "registration_required",
]);
export type LtiRegistrationAvailability = z.infer<typeof LtiRegistrationAvailabilitySchema>;

export const LtiRegistrationStatusSchema = z.enum(["disabled", "active"]);
export const LtiRegistrationSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  name: z.string().min(1).max(120),
  issuer: z.string().url(),
  clientId: z.string().min(1).max(500),
  deploymentId: z.string().min(1).max(500),
  authorizationEndpoint: z.string().url(),
  tokenEndpoint: z.string().url().nullable(),
  jwksUrl: z.string().url(),
  deepLinkReturnOrigins: z.array(z.string().url()).max(10),
  status: LtiRegistrationStatusSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type LtiRegistration = z.infer<typeof LtiRegistrationSchema>;

export const UpsertLtiRegistrationSchema = z.object({
  name: z.string().trim().min(1).max(120),
  issuer: z.string().url().max(2_048),
  clientId: z.string().trim().min(1).max(500),
  deploymentId: z.string().trim().min(1).max(500),
  authorizationEndpoint: z.string().url().max(2_048),
  tokenEndpoint: z.string().url().max(2_048).nullable().default(null),
  jwksUrl: z.string().url().max(2_048),
  deepLinkReturnOrigins: z
    .array(z.string().url().max(2_048))
    .max(10)
    .transform((values) => [...new Set(values.map((value) => new URL(value).origin))]),
  status: LtiRegistrationStatusSchema.default("active"),
});

export const LtiLoginInitiationSchema = z.object({
  iss: z.string().url().max(2_048),
  login_hint: z.string().min(1).max(2_048),
  target_link_uri: z.string().url().max(2_048),
  lti_message_hint: z.string().min(1).max(8_192).optional(),
  client_id: z.string().min(1).max(500).optional(),
  lti_deployment_id: z.string().min(1).max(500).optional(),
});

export const LtiLaunchFormSchema = z.object({
  state: z.string().min(20).max(1_000),
  id_token: z.string().min(20).max(64_000),
});

export const LtiLaunchViewSchema = z.object({
  id: z.string().uuid(),
  messageType: z.enum(["LtiResourceLinkRequest", "LtiDeepLinkingRequest"]),
  role: z.enum(["instructor", "learner"]),
  quizId: z.string().uuid().nullable(),
  expiresAt: z.string().datetime(),
});
export type LtiLaunchView = z.infer<typeof LtiLaunchViewSchema>;

export const LtiDeepLinkSelectionSchema = z.object({ quizId: z.string().uuid() });

export const CreateWorkspaceInvitationSchema = z.object({
  email: z
    .string()
    .trim()
    .email()
    .max(320)
    .transform((value) => value.toLocaleLowerCase()),
  role: WorkspaceRoleSchema.exclude(["owner"]),
});

export const AcceptWorkspaceInvitationSchema = z.object({
  token: z.string().min(20).max(1_000),
  acceptPolicies: z.literal(true),
});

export const UpdateWorkspaceMemberSchema = z.object({
  role: WorkspaceRoleSchema.exclude(["owner"]),
});

export const WorkspaceSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  segment: z.enum(["education", "workplace"]),
  role: WorkspaceRoleSchema,
  homeRegion: z.string(),
  accountType: z.enum(["personal", "organization"]).optional(),
  organizationId: z.string().uuid().optional(),
  organizationName: z.string().optional(),
  organizationRole: z.enum(["owner", "admin", "billing", "member"]).nullable().optional(),
});
export type WorkspaceSummary = z.infer<typeof WorkspaceSummarySchema>;

export const WorkspaceAccountContextSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  accountType: z.enum(["personal", "organization"]),
  licenseUnit: z.enum(["workspace", "user"]),
  planSource: z.enum(["community", "subscription", "free"]),
  sessionPolicy: SessionPolicySchema.default(DEFAULT_SESSION_POLICY),
  organization: z
    .object({
      id: z.string().uuid(),
      name: z.string().min(1).max(120),
      role: z.enum(["owner", "admin", "billing", "member"]).nullable(),
    })
    .nullable(),
  permissions: z.object({
    manageWorkspace: z.boolean(),
    managePeople: z.boolean(),
    manageBilling: z.boolean(),
    manageIntegrations: z.boolean(),
  }),
});
export type WorkspaceAccountContext = z.infer<typeof WorkspaceAccountContextSchema>;

export const UpdateWorkspaceSettingsSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    sessionPolicy: SessionPolicySchema.optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.sessionPolicy !== undefined, {
    message: "At least one workspace setting is required",
  });

export const CustomerOrganizationSetupSchema = z
  .object({
    accountType: z.literal("organization"),
    name: z.string().trim().min(1).max(120),
    workspaceName: z.string().trim().min(1).max(120),
    segment: z.enum(["education", "workplace"]),
  })
  .strict();

export const CustomerSetupSchema = z.discriminatedUnion("accountType", [
  CustomerOrganizationSetupSchema,
  z
    .object({
      accountType: z.literal("personal"),
      workspaceName: z.string().trim().min(1).max(120).optional(),
      segment: z.enum(["education", "workplace"]).default("workplace"),
    })
    .strict(),
]);

export const WorkspaceMemberSchema = z.object({
  userId: z.string().uuid(),
  email: z.string().email(),
  role: WorkspaceRoleSchema,
  joinedAt: z.string().datetime().nullable(),
});
export type WorkspaceMember = z.infer<typeof WorkspaceMemberSchema>;

export const WorkspaceInvitationSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  role: WorkspaceRoleSchema.exclude(["owner"]),
  invitedBy: z.string().uuid(),
  expiresAt: z.string().datetime(),
  acceptedAt: z.string().datetime().nullable(),
  revokedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type WorkspaceInvitation = z.infer<typeof WorkspaceInvitationSchema>;

export const QnaDisplayModeSchema = z.enum(["anonymous_public", "alias_public"]);
export const QnaModerationModeSchema = z.enum(["pre", "post"]);
export const QnaQuestionStatusSchema = z.enum([
  "pending",
  "published",
  "answered",
  "dismissed",
  "removed",
]);
export const QnaReplyStatusSchema = z.enum(["pending", "published", "removed"]);

export const QnaSettingsSchema = z.object({
  enabled: z.boolean(),
  displayMode: QnaDisplayModeSchema,
  moderationMode: QnaModerationModeSchema,
  participantReplies: z.boolean(),
});
export type QnaSettings = z.infer<typeof QnaSettingsSchema>;

export const UpdateQnaSettingsSchema = QnaSettingsSchema.partial().refine(
  (update) => Object.keys(update).length > 0,
  "Provide at least one Q&A setting",
);

export const CreateQnaQuestionSchema = z.object({
  body: z.string().trim().min(1).max(1_000),
});

export const CreateQnaReplySchema = z.object({
  body: z.string().trim().min(1).max(1_000),
});

export const ModerateQnaQuestionSchema = z.object({
  status: QnaQuestionStatusSchema,
  label: z.string().trim().max(80).nullable().optional(),
  banParticipant: z.boolean().default(false),
});

export const ModerateQnaReplySchema = z.object({
  status: QnaReplyStatusSchema,
});

export const QnaReplySchema = z.object({
  id: z.string().uuid(),
  questionId: z.string().uuid(),
  body: z.string(),
  status: QnaReplyStatusSchema,
  author: z.object({
    displayName: z.string(),
    kind: z.enum(["participant", "staff"]),
    mine: z.boolean(),
  }),
  createdAt: z.string().datetime(),
});
export type QnaReply = z.infer<typeof QnaReplySchema>;

export const QnaQuestionSchema = z.object({
  id: z.string().uuid(),
  body: z.string(),
  status: QnaQuestionStatusSchema,
  label: z.string().nullable(),
  author: z.object({
    displayName: z.string(),
    mine: z.boolean(),
  }),
  voteCount: z.number().int().nonnegative(),
  votedByMe: z.boolean(),
  replies: z.array(QnaReplySchema),
  createdAt: z.string().datetime(),
  moderationParticipantId: z.string().uuid().optional(),
});
export type QnaQuestion = z.infer<typeof QnaQuestionSchema>;

export const QnaSpotlightCommandSchema = z
  .object({
    action: z.enum(["show", "hide"]),
    questionId: z.string().uuid(),
  })
  .strict();
export type QnaSpotlightCommand = z.infer<typeof QnaSpotlightCommandSchema>;

const QnaSpotlightSchema = z.object({ questionId: z.string().uuid(), body: z.string() });
export const QnaSpotlightResponseSchema = z.object({ spotlight: QnaSpotlightSchema.nullable() });
export type QnaSpotlightResponse = z.infer<typeof QnaSpotlightResponseSchema>;

export const PresentationQnaSpotlightCommandSchema = z
  .object({
    questionId: z.string().uuid().nullable(),
    expectedQuestionId: z.string().uuid().nullable(),
  })
  .strict();
export type PresentationQnaSpotlightCommand = z.infer<typeof PresentationQnaSpotlightCommandSchema>;
export const PresentationQnaSpotlightResponseSchema = z
  .object({ spotlightQuestionId: z.string().uuid().nullable() })
  .strict();

export const PRESENTATION_QNA_TRANSCRIPT_PAGE_SIZE = 30;
export const PresentationQnaTranscriptQuestionSchema = z
  .object({
    id: z.string().uuid(),
    body: CreateQnaQuestionSchema.shape.body,
    status: QnaQuestionStatusSchema.extract(["published", "answered"]),
    voteCount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    createdAt: z.string().datetime(),
  })
  .strict();
export type PresentationQnaTranscriptQuestion = z.infer<
  typeof PresentationQnaTranscriptQuestionSchema
>;
export const PresentationQnaTranscriptPageSchema = z
  .object({
    schemaVersion: z.literal(1),
    sessionId: z.string().uuid(),
    status: z.enum(["available", "not_enabled", "suppressed"]),
    audienceSeq: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable(),
    questions: z
      .array(PresentationQnaTranscriptQuestionSchema)
      .max(PRESENTATION_QNA_TRANSCRIPT_PAGE_SIZE),
    nextCursor: z.string().min(1).max(256).nullable(),
    canExport: z.boolean(),
  })
  .strict()
  .refine((page) => page.status === "not_enabled" || page.audienceSeq !== null, {
    path: ["audienceSeq"],
    message: "An activated Q&A transcript must include its sequence",
  })
  .refine(
    (page) =>
      page.status === "available" ||
      (page.questions.length === 0 && !page.nextCursor && !page.canExport),
    { message: "Unavailable Q&A transcripts must withhold rows, pagination and export" },
  );
export type PresentationQnaTranscriptPage = z.infer<typeof PresentationQnaTranscriptPageSchema>;

const QnaPageBaseSchema = z.object({
  questions: z.array(QnaQuestionSchema),
  nextCursor: z.string().nullable(),
  settings: QnaSettingsSchema,
});
export const QnaPageSchema = QnaPageBaseSchema.extend({
  spotlightQuestionId: z.string().uuid().nullable().optional(),
});
export type QnaPage = z.infer<typeof QnaPageSchema>;
export const ScopedQnaPageSchema = QnaPageBaseSchema.extend({
  schemaVersion: z.literal(1),
  audienceSeq: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  lifecycle: z.enum(["open", "closed"]),
  spotlightQuestionId: z.string().uuid().nullable().optional(),
}).strict();
export type ScopedQnaPage = z.infer<typeof ScopedQnaPageSchema>;

export const AudienceSignalSchema = z.enum(["got_it", "unsure", "need_example", "too_fast"]);
export type AudienceSignal = z.infer<typeof AudienceSignalSchema>;

export const ChatReactionSchema = z.enum(["like", "love", "insight", "laugh"]);
export type ChatReaction = z.infer<typeof ChatReactionSchema>;

export const InteractionSettingsSchema = z.object({
  signalsEnabled: z.boolean(),
  chatEnabled: z.boolean(),
  chatIdentityMode: z.enum(["alias_public", "alias_private"]),
  slowModeSeconds: z.union([z.literal(0), z.literal(5), z.literal(15), z.literal(30)]),
  presenterFeedMode: z.enum(["off", "pinned", "live"]),
});
export type InteractionSettings = z.infer<typeof InteractionSettingsSchema>;

export const UpdateInteractionSettingsSchema = InteractionSettingsSchema.partial().refine(
  (update) => Object.keys(update).length > 0,
  "Provide at least one interaction setting",
);

export const SetAudienceSignalSchema = z.object({
  signal: AudienceSignalSchema.nullable(),
  idempotencyKey: z.string().min(8).max(160),
});

export const CreateChatMessageSchema = z.object({
  body: z.string().trim().min(1).max(500),
  replyToMessageId: z.string().uuid().nullable().default(null),
  idempotencyKey: z.string().min(8).max(160),
});

export const ModerateChatMessageSchema = z
  .object({
    status: z.enum(["published", "removed"]).optional(),
    pinned: z.boolean().optional(),
  })
  .refine((update) => update.status !== undefined || update.pinned !== undefined, {
    message: "Provide a moderation change",
  });

export const SetChatReactionSchema = z.object({
  reaction: ChatReactionSchema,
});

export const ModerateAudienceParticipantSchema = z.object({
  action: z.enum(["mute", "unmute", "ban", "unban"]),
  durationMinutes: z.union([z.literal(5), z.literal(15), z.literal(60)]).optional(),
});

export const ChatAuthorSchema = z.object({
  displayName: z.string(),
  kind: z.enum(["participant", "staff"]),
  mine: z.boolean(),
});

export const ChatMessageSchema = z.object({
  id: z.string().uuid(),
  audienceSeq: z.number().int().nonnegative(),
  body: z.string(),
  status: z.enum(["published", "removed"]),
  author: ChatAuthorSchema,
  replyToMessageId: z.string().uuid().nullable(),
  pinned: z.boolean(),
  reactions: z.record(ChatReactionSchema, z.number().int().nonnegative()),
  myReaction: ChatReactionSchema.nullable(),
  createdAt: z.string().datetime(),
  moderationParticipantId: z.string().uuid().optional(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const ChatPageSchema = z.object({
  messages: z.array(ChatMessageSchema),
  nextCursor: z.string().nullable(),
  settings: InteractionSettingsSchema,
  audienceSeq: z.number().int().nonnegative(),
});
export type ChatPage = z.infer<typeof ChatPageSchema>;

export const SignalCountsSchema = z.object({
  got_it: z.number().int().nonnegative(),
  unsure: z.number().int().nonnegative(),
  need_example: z.number().int().nonnegative(),
  too_fast: z.number().int().nonnegative(),
});

export const ParticipantInteractionViewSchema = z.object({
  participantId: z.string().uuid(),
  nickname: z.string(),
  avatarId: AvatarIdSchema.optional(),
  connected: z.boolean(),
  answered: z.boolean(),
  currentSignal: AudienceSignalSchema.nullable(),
  lastSignalAt: z.string().datetime().nullable(),
  lastActivityAt: z.string().datetime().nullable(),
  chatMessageCount: z.number().int().nonnegative(),
  mutedUntil: z.string().datetime().nullable(),
  banned: z.boolean(),
});
export type ParticipantInteractionView = z.infer<typeof ParticipantInteractionViewSchema>;

export const InteractionSummarySchema = z.object({
  audienceSeq: z.number().int().nonnegative(),
  contextKey: z.string(),
  connectedParticipants: z.number().int().nonnegative(),
  disconnectedParticipants: z.number().int().nonnegative(),
  answeredParticipants: z.number().int().nonnegative(),
  uniqueSignalers: z.number().int().nonnegative(),
  signalCounts: SignalCountsSchema.nullable(),
  signalsLastMinute: z.number().int().nonnegative(),
  messagesLastMinute: z.number().int().nonnegative(),
  uniqueChatContributors: z.number().int().nonnegative(),
  moderationCount: z.number().int().nonnegative(),
  reportedCount: z.number().int().nonnegative(),
  mySignal: AudienceSignalSchema.nullable().optional(),
  participants: z.array(ParticipantInteractionViewSchema).optional(),
});
export type InteractionSummary = z.infer<typeof InteractionSummarySchema>;

export const AudienceEventEnvelopeSchema = z.object({
  eventId: z.string().uuid(),
  sessionId: z.string().uuid(),
  audienceSeq: z.number().int().nonnegative(),
  schemaVersion: z.literal(1),
  serverTime: z.string().datetime(),
  type: z.string(),
  payload: z.unknown(),
});
export type AudienceEventEnvelope<T = unknown> = Omit<
  z.infer<typeof AudienceEventEnvelopeSchema>,
  "payload"
> & { payload: T };

export const AudienceSyncRequestSchema = z
  .object({
    sessionId: z.string().uuid(),
    participantToken: z.string().min(20).max(1_000).optional(),
    hostToken: z.string().min(20).max(1_000).optional(),
    limit: z.number().int().min(1).max(50).default(50),
  })
  .refine((input) => Boolean(input.participantToken) !== Boolean(input.hostToken), {
    message: "Provide exactly one audience synchronization credential",
  });

export const AnswerSubmitSchema = z
  .object({
    clientCapabilities: RoundClientCapabilitiesSchema.optional(),
    sessionId: z.string().uuid(),
    roundId: z.string().uuid(),
    choiceId: z.string().uuid().optional(),
    response: ResponsePayloadSchema.optional(),
    confidence: ConfidenceValueSchema.optional(),
    participantToken: z.string().min(20),
    idempotencyKey: z.string().min(8).max(160),
  })
  .superRefine((answer, context) => {
    if (Boolean(answer.choiceId) === Boolean(answer.response)) {
      context.addIssue({
        code: "custom",
        message: "Provide either the legacy choiceId or a response payload",
        path: ["response"],
      });
    }
  });
export type AnswerSubmit = z.infer<typeof AnswerSubmitSchema>;

export function responseForAnswer(answer: AnswerSubmit): ResponsePayload {
  return canonicalizeResponse(answer.response ?? { kind: "choice", choiceIds: [answer.choiceId!] });
}

export const AnswerAckSchema = z.object({
  accepted: z.boolean(),
  answerId: z.string().uuid().optional(),
  acceptedAt: z.string().datetime().optional(),
  score: z.number().int().optional(),
  duplicate: z.boolean().default(false),
  code: ErrorCodeSchema.optional(),
});
export type AnswerAck = z.infer<typeof AnswerAckSchema>;

export const HostActionSchema = z.enum([
  "start",
  "pause",
  "resume",
  "lock",
  "reveal",
  "next",
  "show_leaderboard",
  "end",
  "lock_lobby",
  "unlock_lobby",
  "kick",
  "intervention.start",
  "intervention.finish",
  "recheck.open",
  "response.moderate",
  "confidence.set",
]);
export type HostAction = z.infer<typeof HostActionSchema>;

export const HostCommandSchema = z
  .object({
    clientCapabilities: RoundClientCapabilitiesSchema.optional(),
    sessionId: z.string().uuid(),
    hostToken: z.string().min(20),
    commandId: z.string().min(8).max(160),
    expectedVersion: z.number().int().nonnegative(),
    action: HostActionSchema,
    confidenceEnabled: z.boolean().optional(),
    participantId: z.string().uuid().optional(),
    answerId: z.string().uuid().optional(),
    responseStatus: z.enum(["approved", "removed"]).optional(),
    interventionType: InterventionTypeSchema.optional(),
    recheckMode: z.enum(["linked", "revote"]).optional(),
    recheckQuestionId: z.string().uuid().optional(),
    recoveryPackCard: RecoveryPackCardSelectionSchema.optional(),
  })
  .superRefine((command, context) => {
    if ((command.action === "confidence.set") !== (command.confidenceEnabled !== undefined)) {
      context.addIssue({
        code: "custom",
        message: "confidenceEnabled is required only for confidence.set commands",
        path: ["confidenceEnabled"],
      });
    }
    if (
      (command.action === "response.moderate") !==
        Boolean(command.answerId && command.responseStatus) ||
      (command.action !== "response.moderate" && (command.answerId || command.responseStatus))
    ) {
      context.addIssue({
        code: "custom",
        message: "Moderation commands require an answer and approval/removal status",
        path: ["answerId"],
      });
    }
    if (
      command.recoveryPackCard &&
      (command.action !== "intervention.start" ||
        (command.interventionType !== "explain" && command.interventionType !== "example"))
    ) {
      context.addIssue({
        code: "custom",
        message: "Recovery Pack cards can only start an explanation or example intervention",
        path: ["recoveryPackCard"],
      });
    }
    if (command.action === "kick" && !command.participantId) {
      context.addIssue({
        code: "custom",
        message: "participantId is required when kicking a participant",
        path: ["participantId"],
      });
    }
    if (command.action === "intervention.start" && !command.interventionType) {
      context.addIssue({
        code: "custom",
        message: "interventionType is required when starting an intervention",
        path: ["interventionType"],
      });
    }
    if (command.action === "recheck.open" && !command.recheckMode) {
      context.addIssue({
        code: "custom",
        message: "recheckMode is required when opening a recheck",
        path: ["recheckMode"],
      });
    }
  });
export type HostCommand = z.infer<typeof HostCommandSchema>;

export const SyncRequestSchema = z
  .object({
    clientCapabilities: RoundClientCapabilitiesSchema.optional(),
    sessionId: z.string().uuid(),
    role: z.enum(["host", "presenter", "participant"]),
    hostToken: z.string().min(20).max(1_000).optional(),
    participantToken: z.string().min(20).max(1_000).optional(),
    lastSeq: z.number().int().nonnegative().default(0),
  })
  .superRefine((request, context) => {
    if (request.role === "participant" && !request.participantToken) {
      context.addIssue({
        code: "custom",
        message: "participantToken is required for participant synchronization",
        path: ["participantToken"],
      });
    }
    if (request.role !== "participant" && !request.hostToken) {
      context.addIssue({
        code: "custom",
        message: "hostToken is required for host or presenter synchronization",
        path: ["hostToken"],
      });
    }
  });
export type SyncRequest = z.infer<typeof SyncRequestSchema>;

export const SyncResponseSchema = z.object({
  snapshot: SessionSnapshotSchema,
  replay: z.array(EventEnvelopeSchema),
  replayComplete: z.boolean(),
});
export type ResolvedSyncResponse = z.output<typeof SyncResponseSchema>;
export type SyncResponse = Omit<ResolvedSyncResponse, "snapshot"> & {
  snapshot: SessionSnapshot;
};

export const MediaScanStatusSchema = z.enum(["pending", "clean", "rejected"]);
export type MediaScanStatus = z.infer<typeof MediaScanStatusSchema>;

export const MediaUploadRequestSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(10 * 1024 * 1024),
  altText: z.string().trim().min(1).max(300),
});
export type MediaUploadRequest = z.infer<typeof MediaUploadRequestSchema>;

export const MediaUploadTicketSchema = z.object({
  mediaId: z.string().uuid(),
  uploadUrl: z.string().url(),
  expiresInSeconds: z.number().int().positive(),
  scanStatus: z.literal("pending"),
});
export type MediaUploadTicket = z.infer<typeof MediaUploadTicketSchema>;

export const MediaAccessSchema = z.object({
  media: z.object({
    id: z.string().uuid(),
    scanStatus: MediaScanStatusSchema,
    altText: z.string().min(1).max(300),
  }),
  downloadUrl: z.string().url().optional(),
});
export type MediaAccess = z.infer<typeof MediaAccessSchema>;

export const CreateQuizSchema = z.object({
  title: z.string().trim().min(1, "Enter a Round title").max(160),
  description: z.string().trim().max(1_000).default(""),
});

/** Only the approved title and objective cross into the ordinary Round draft. */
export const CreateRoundBriefDraftSchema = CreateQuizSchema.extend({
  requestId: AuthoringRequestIdSchema,
  title: CreateQuizSchema.shape.title.refine(roundBriefDraftText),
  description: z.string().trim().max(roundBriefLimits.objective).refine(roundBriefDraftText),
}).strict();
export type CreateRoundBriefDraft = z.infer<typeof CreateRoundBriefDraftSchema>;

export const CreateRoundBriefDraftResponseSchema = z.object({
  quiz: z.object({ id: AuthoringRequestIdSchema }),
});
export type CreateRoundBriefDraftResponse = z.infer<typeof CreateRoundBriefDraftResponseSchema>;

export const ApplyRoundQuestionProposalResponseSchema = CreateRoundBriefDraftResponseSchema.extend({
  receipt: AuthoringApplyReceiptV1Schema,
}).refine(
  ({ quiz, receipt }) => receipt.destination === "round" && receipt.artifactId === quiz.id,
  "The receipt must identify the saved Round",
);
export type ApplyRoundQuestionProposalResponse = z.infer<
  typeof ApplyRoundQuestionProposalResponseSchema
>;

export const UpdateQuizSchema = QuizDraftSchema;

export const DraftRevisionSchema = z.number().int().nonnegative();
export type DraftRevision = z.infer<typeof DraftRevisionSchema>;

/** Revision-aware replacement payload retained on the legacy PATCH route during migration. */
export const RevisionedUpdateQuizSchema = z.object({
  draft: QuizDraftSchema,
  expectedDraftRevision: DraftRevisionSchema,
});
export type RevisionedUpdateQuiz = z.infer<typeof RevisionedUpdateQuizSchema>;

/** Revision-fenced, idempotent Round draft replacement used by the professional Builder. */
export const RoundDraftMutationSchema = z
  .object({
    draft: QuizDraftSchema,
    expectedRevision: DraftRevisionSchema,
    mutationId: z.string().uuid(),
    schemaVersion: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  })
  .refine(
    (input) =>
      input.schemaVersion >=
      (hasTextOpinionQuestions(input.draft)
        ? 4
        : hasRankingQuestions(input.draft)
          ? 3
          : requiresExtendedRoundResponses(input.draft)
            ? 2
            : 1),
    {
      message: "Declare the Round artifact version required by its response formats",
      path: ["schemaVersion"],
    },
  );
export type RoundDraftMutation = z.infer<typeof RoundDraftMutationSchema>;

export const RestoreRoundDraftHistorySchema = z.object({
  expectedRevision: DraftRevisionSchema,
  mutationId: z.string().uuid(),
});
export type RestoreRoundDraftHistory = z.infer<typeof RestoreRoundDraftHistorySchema>;

export const UpdateQuizRequestSchema = RevisionedUpdateQuizSchema;
export type UpdateQuizRequest = z.infer<typeof UpdateQuizRequestSchema>;

export const PublishQuizRequestSchema = z.object({
  expectedDraftRevision: DraftRevisionSchema,
});
export type PublishQuizRequest = z.infer<typeof PublishQuizRequestSchema>;

export const StarterIdSchema = z.enum([
  "exit-ticket",
  "misconception-check",
  "technical-concept-check",
  "compliance-scenario",
  "new-hire-knowledge-check",
  "icebreaker-poll",
  "retrieval-practice",
  "scientific-reasoning",
  "data-literacy",
  "percentage-check",
  "cybersecurity-basics",
  "api-design",
  "incident-response",
  "accessibility-awareness",
  "project-kickoff",
  "team-retrospective",
  "meeting-priorities",
  "training-feedback",
  "course-pulse",
  "workshop-expectations",
  "change-readiness",
  "customer-discovery",
  "this-or-that",
  "weekend-warmup",
  "source-evaluation",
  "experiment-design",
  "probability-basics",
  "feedback-skills",
  "privacy-by-design",
  "version-control",
  "event-feedback",
  "onboarding-experience",
  "team-collaboration",
  "service-experience",
  "learning-needs",
  "community-planning",
]);
export type StarterId = z.infer<typeof StarterIdSchema>;

export const STARTER_COPY_INTENT_TTL_MS = 24 * 60 * 60 * 1000;
export const STARTER_COPY_INTENT_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const StarterCopyCreationContextSchema = z
  .object({
    actorId: z.string().uuid().toLowerCase(),
    workspaceId: z.string().uuid().toLowerCase(),
  })
  .strict();
export const StarterCopyRequestSchema = z
  .object({
    locale: SupportedLocaleSchema,
    idempotencyKey: z.string().uuid().toLowerCase(),
    creationContext: StarterCopyCreationContextSchema,
    contentVersion: z.string().min(1).max(160),
    expiresAt: z
      .string()
      .datetime()
      .transform((value) => new Date(value).toISOString()),
  })
  .strict();
export type StarterCopyRequest = z.infer<typeof StarterCopyRequestSchema>;
/** Existing callers may still intentionally create an independent copy with every request. */
export const StarterUseRequestSchema = z.union([
  StarterCopyRequestSchema,
  z.object({ locale: SupportedLocaleSchema.default("en-CA") }).strict(),
]);

export const StarterGuideSchema = z.object({
  audience: z.string().trim().min(1).max(300),
  minutes: z.number().int().positive().max(180),
  preparation: z.string().trim().min(1).max(1000),
  facilitation: z.string().trim().min(1).max(1000),
  interpretation: z.string().trim().min(1).max(1000),
  followUp: z.string().trim().min(1).max(1000),
});
export type StarterGuide = z.infer<typeof StarterGuideSchema>;

export const StarterSummarySchema = z.object({
  id: StarterIdSchema,
  title: z.string().min(1).max(160),
  description: z.string().min(1).max(500),
  segment: z.enum(["all", "education", "workplace"]),
  category: RoundCategorySchema,
  experiencePreset: ExperiencePresetRefSchema,
  questionCount: z.number().int().positive(),
  previewPrompt: z.string().min(1).max(2_000).optional(),
  responseTypes: z.array(QuestionTypeSchema).min(1),
  version: z.literal(1),
  roundType: z.enum(["quiz", "poll", "custom"]).default("custom"),
  guide: StarterGuideSchema.optional(),
});
export type StarterSummary = z.infer<typeof StarterSummarySchema>;

export const StartersResponseSchema = z.object({
  starters: z.array(StarterSummarySchema),
});
export type StartersResponse = z.infer<typeof StartersResponseSchema>;

const RoundBriefStarterSelectionSchema = z.strictObject({
  id: StarterIdSchema,
  locale: SupportedLocaleSchema,
});
const RoundBriefRoundRefSchema = z.strictObject({
  id: AuthoringRequestIdSchema,
  revision: z.number().int().nonnegative(),
  digest: AuthoringContentHashSchema,
});
const RoundBriefStarterRefSchema = RoundBriefStarterSelectionSchema.extend({
  contentVersion: StarterCopyRequestSchema.shape.contentVersion,
  digest: AuthoringContentHashSchema,
});

const RoundTemplateSeedSelectionSchema = z.strictObject({
  id: AuthoringRequestIdSchema,
  mode: RoundTemplateSeedModeSchema,
});
const RoundTemplateSeedRefSchema = RoundTemplateSeedSelectionSchema.extend({
  digest: AuthoringContentHashSchema,
});
const RoundTemplateSeedInputSchema = z
  .strictObject({
    ref: RoundTemplateSeedRefSchema,
    title: z.string().trim().min(1).max(roundBriefLimits.title),
    ...roundTemplateSeedDesignShape,
  })
  .refine(
    ({ ref, structure, experiencePreset }) =>
      Boolean(structure) === (ref.mode !== "style") &&
      Boolean(experiencePreset) === (ref.mode !== "structure"),
  );

export const RoundBriefCatalogRefsSchema = z
  .strictObject({
    round: RoundBriefRoundRefSchema.optional(),
    starter: RoundBriefStarterRefSchema.optional(),
    privateTemplate: RoundTemplateSeedRefSchema.optional(),
  })
  .refine((value) => Boolean(value.round || value.starter || value.privateTemplate), {
    message: "Select a Library Round, built-in starter or saved template",
  });
export type RoundBriefCatalogRefs = z.infer<typeof RoundBriefCatalogRefsSchema>;

/** Catalog review uses references only. Catalog metadata is previewed in the browser. */
export const RoundBriefInputRequestSchema = z
  .discriminatedUnion("mode", [
    StarterCopyCreationContextSchema.extend({
      mode: z.literal("resolve"),
      roundId: AuthoringRequestIdSchema.optional(),
      starter: RoundBriefStarterSelectionSchema.optional(),
      privateTemplate: RoundTemplateSeedSelectionSchema.optional(),
    }),
    StarterCopyCreationContextSchema.extend({
      mode: z.literal("verify"),
      round: RoundBriefRoundRefSchema.optional(),
      starter: RoundBriefStarterRefSchema.optional(),
      privateTemplate: RoundTemplateSeedRefSchema.optional(),
    }),
  ])
  .refine(
    (value) =>
      (value.mode === "resolve" ? value.roundId : value.round) ||
      value.starter ||
      value.privateTemplate,
    {
      message: "Select a Library Round, built-in starter or saved template",
    },
  );
export type RoundBriefInputRequest = z.infer<typeof RoundBriefInputRequestSchema>;

const roundBriefSourceText = {
  title: z.string().min(1).max(roundBriefLimits.title),
  description: z.string().max(1_000),
};
export const RoundBriefInputsSchema = z
  .strictObject({
    round: z.strictObject({ ref: RoundBriefRoundRefSchema, ...roundBriefSourceText }).optional(),
    starter: z
      .strictObject({
        ref: RoundBriefStarterRefSchema,
        ...roundBriefSourceText,
        audience: z.string().min(1).max(roundBriefLimits.audience).optional(),
        durationMinutes: z.number().int().min(1).max(roundBriefLimits.durationMinutes).optional(),
      })
      .optional(),
    privateTemplate: RoundTemplateSeedInputSchema.optional(),
  })
  .refine((value) => Boolean(value.round || value.starter || value.privateTemplate), {
    message: "Expected at least one selected input",
  });
export type RoundBriefInputs = z.infer<typeof RoundBriefInputsSchema>;

export function roundBriefCatalogRefs(
  inputs?: RoundBriefInputs,
): RoundBriefCatalogRefs | undefined {
  const round = inputs?.round?.ref;
  const starter = inputs?.starter?.ref;
  const privateTemplate = inputs?.privateTemplate?.ref;
  if (!round && !starter && !privateTemplate) return undefined;
  return {
    ...(round ? { round } : {}),
    ...(starter ? { starter } : {}),
    ...(privateTemplate ? { privateTemplate } : {}),
  };
}

export const RoundFilterOptionSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(160),
});
export type RoundFilterOption = z.infer<typeof RoundFilterOptionSchema>;
export const RoundFilterOptionsResponseSchema = z.object({
  quizzes: z.array(RoundFilterOptionSchema),
});
export type RoundFilterOptionsResponse = z.infer<typeof RoundFilterOptionsResponseSchema>;

export const SessionHistoryStatusSchema = z.enum(["active", "finished", "expired"]);
export type SessionHistoryStatus = z.infer<typeof SessionHistoryStatusSchema>;
export const SessionHistorySearchSchema = z.string().trim().max(160);
export const SessionCountsSchema = z.object({
  rounds: z.number().int().nonnegative(),
  presentations: z.number().int().nonnegative(),
  surveys: z.number().int().nonnegative(),
});
export type SessionCounts = z.infer<typeof SessionCountsSchema>;
export const SessionCountsResponseSchema = z.object({ counts: SessionCountsSchema });
export type SessionCountsResponse = z.infer<typeof SessionCountsResponseSchema>;
export const SessionSummarySchema = z.object({
  id: z.string().uuid(),
  quizId: z.string().uuid(),
  title: z.string().min(1).max(160),
  status: SessionHistoryStatusSchema,
  phase: SessionPhaseSchema,
  code: z.string().regex(/^\d{7}$/),
  participantCount: z.number().int().nonnegative(),
  answerCount: z.number().int().nonnegative(),
  questionCount: z.number().int().nonnegative(),
  questionPosition: z.number().int().positive().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  reportId: z.string().uuid().nullable(),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

const RecoverySummarySchema = z.object({
  recovered: z.number().int().nonnegative(),
  eligible: z.number().int().nonnegative(),
  percent: z.number().min(0).max(100).nullable(),
});

export const FollowupHistoryStatusSchema = z.enum(["scheduled", "open", "closed", "expired"]);
export type FollowupHistoryStatus = z.infer<typeof FollowupHistoryStatusSchema>;
export const FollowupPurposeSchema = z.enum(["recovery", "assignment"]);
export type FollowupPurpose = z.infer<typeof FollowupPurposeSchema>;

export const ReportSummarySchema = z.object({
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  trustMode: TrustModeSchema.default("learning"),
  quizId: z.string().uuid(),
  title: z.string().min(1).max(160),
  status: z.enum(["pending", "ready", "failed"]),
  participantCount: z.number().int().nonnegative(),
  initialAccuracyPercent: z.number().min(0).max(100).nullable(),
  recovery: RecoverySummarySchema,
  unresolvedConceptCount: z.number().int().nonnegative(),
  interventionCount: z.number().int().nonnegative(),
  followupId: z.string().uuid().nullable(),
  followupStatus: FollowupHistoryStatusSchema.nullable(),
  generatedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
});
export type ReportSummary = z.infer<typeof ReportSummarySchema>;

const FollowupSummaryBaseSchema = z.object({
  id: z.string().uuid(),
  trustMode: TrustModeSchema.default("learning"),
  sourceQuizVersionId: z.string().uuid().nullable(),
  quizId: z.string().uuid().nullable(),
  recoveryPackSource: RecoveryPackPracticeSourceSchema.nullable().default(null),
  title: z.string().min(1).max(160),
  status: FollowupHistoryStatusSchema,
  conceptKeys: z.array(ConceptKeySchema),
  checkpointCount: z.number().int().positive(),
  attemptCount: z.number().int().nonnegative(),
  completedAttemptCount: z.number().int().nonnegative(),
  opensAt: z.string().datetime(),
  closesAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  createdAt: z.string().datetime(),
});
export const FollowupSummarySchema = z
  .discriminatedUnion("purpose", [
    FollowupSummaryBaseSchema.extend({
      purpose: z.literal("recovery"),
      sourceSessionId: z.string().uuid(),
      sourceReportId: z.string().uuid(),
      conceptKeys: z.array(ConceptKeySchema).min(1).max(12),
      sourceQuizVersionId: z.string().uuid(),
      quizId: z.string().uuid(),
      recoveryPackSource: z.null().default(null),
    }),
    FollowupSummaryBaseSchema.extend({
      purpose: z.literal("assignment"),
      sourceSessionId: z.null(),
      sourceReportId: z.null(),
      conceptKeys: z.array(ConceptKeySchema).length(0),
    }),
  ])
  .superRefine((input, context) => {
    if (input.purpose !== "assignment") return;
    if (
      input.recoveryPackSource
        ? input.sourceQuizVersionId !== null || input.quizId !== null
        : input.sourceQuizVersionId === null || input.quizId === null
    ) {
      context.addIssue({
        code: "custom",
        path: ["recoveryPackSource"],
        message: "Practice must reference either a Round version or a frozen Recovery Pack source",
      });
    }
    if (
      input.recoveryPackSource &&
      input.checkpointCount !== (input.recoveryPackSource.role === "full_sequence" ? 2 : 1)
    )
      context.addIssue({
        code: "custom",
        path: ["checkpointCount"],
        message: "Pack practice checkpoint count must match its frozen mode",
      });
  });
export type FollowupSummary = z.infer<typeof FollowupSummarySchema>;

export const SessionSummaryPageSchema = z.object({
  items: z.array(SessionSummarySchema),
  nextCursor: z.string().nullable(),
});
export type SessionSummaryPage = z.infer<typeof SessionSummaryPageSchema>;
export const ReportSummaryPageSchema = z.object({
  items: z.array(ReportSummarySchema),
  nextCursor: z.string().nullable(),
});
export type ReportSummaryPage = z.infer<typeof ReportSummaryPageSchema>;
export const ReportHistoryTotalsSchema = z.object({
  ready: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
});
export type ReportHistoryTotals = z.infer<typeof ReportHistoryTotalsSchema>;
export const ReportHistorySourcesSchema = z.object({
  sources: z.array(
    z.object({ id: ReportSummarySchema.shape.quizId, title: ReportSummarySchema.shape.title }),
  ),
});
export type ReportHistorySources = z.infer<typeof ReportHistorySourcesSchema>;
export const REPORT_HISTORY_ACTIVITY_BUCKET_LIMIT = 6;
const HistoryActivityBucketSchema = z.object({
  start: z.iso.date().endsWith("-01"),
  count: z.number().int().positive(),
});
/** The most recent represented UTC calendar buckets in chronological order. */
const HistoryActivitySchema = z.object({
  month: z.array(HistoryActivityBucketSchema).max(REPORT_HISTORY_ACTIVITY_BUCKET_LIMIT),
  quarter: z
    .array(
      HistoryActivityBucketSchema.extend({
        start: z.iso.date().regex(/-(01|04|07|10)-01$/),
      }),
    )
    .max(REPORT_HISTORY_ACTIVITY_BUCKET_LIMIT),
});
export const ReportHistoryAnalyticsSchema = ReportHistoryTotalsSchema.extend({
  participantJoins: z.number().int().nonnegative().optional(),
  activity: HistoryActivitySchema,
});
export type ReportHistoryAnalytics = z.infer<typeof ReportHistoryAnalyticsSchema>;

export const SurveyResultSummarySchema = z.strictObject({
  id: z.string().uuid(),
  surveyId: z.string().uuid(),
  title: z.string(),
  code: z.string().regex(/^\d{7}$/),
  closesAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
});
export type SurveyResultSummary = z.infer<typeof SurveyResultSummarySchema>;

export const SurveyResultsPageSchema = z.strictObject({
  items: z.array(SurveyResultSummarySchema),
  nextCursor: z.string().nullable(),
  sampledAt: z.string().datetime(),
});
export type SurveyResultsPage = z.infer<typeof SurveyResultsPageSchema>;

export const SurveyResultsAnalyticsSchema = z.strictObject({
  rooms: z.number().int().nonnegative(),
  surveys: z.number().int().nonnegative(),
  activity: HistoryActivitySchema,
  refreshAfterMs: z.number().int().nonnegative().nullable(),
});
export type SurveyResultsAnalytics = z.infer<typeof SurveyResultsAnalyticsSchema>;

export const SurveyResultsSourcesSchema = z.strictObject({
  sources: z.array(SurveyResultSummarySchema.pick({ id: true, title: true })),
  refreshAfterMs: z.number().int().nonnegative().nullable(),
});
export type SurveyResultsSources = z.infer<typeof SurveyResultsSourcesSchema>;

export const FollowupHistorySourcesSchema = z.object({
  sources: z.array(RoundFilterOptionSchema),
});
export type FollowupHistorySources = z.infer<typeof FollowupHistorySourcesSchema>;

export const FollowupHistoryAnalyticsSchema = z.object({
  open: z.number().int().nonnegative(),
  scheduled: z.number().int().nonnegative(),
  closed: z.number().int().nonnegative(),
  expired: z.number().int().nonnegative(),
  attemptCount: z.number().int().nonnegative(),
  completedAttemptCount: z.number().int().nonnegative(),
  activity: HistoryActivitySchema,
});
export type FollowupHistoryAnalytics = z.infer<typeof FollowupHistoryAnalyticsSchema>;
export const FollowupSummaryPageSchema = z.object({
  items: z.array(FollowupSummarySchema),
  nextCursor: z.string().nullable(),
});
export type FollowupSummaryPage = z.infer<typeof FollowupSummaryPageSchema>;

export const ReportContextSchema = z.object({
  quizId: z.string().uuid(),
  quizTitle: z.string().min(1).max(160),
  sessionCreatedAt: z.string().datetime(),
  sessionUpdatedAt: z.string().datetime(),
});
export type ReportContext = z.infer<typeof ReportContextSchema>;

export const ProductEventNameSchema = z.enum([
  "creation_started",
  "creation_completed",
  "first_block_created",
  "draft_save_failed",
  "draft_conflict",
  "publish_blocked",
  "creation_abandoned",
  "presentation_host_started",
  "presentation_reconnected",
  "round_published",
  "setup_recipe_selected",
  "host_setup_completed",
  "participant_joined",
  "first_answer_submitted",
  "response_saved_acknowledged",
  "question_locked",
  "insight_shown",
  "intervention_started",
  "recheck_opened",
  "linked_recheck_opened",
  "report_reconciled",
  "report_viewed",
  "followup_shared",
  "practice_assignment_created",
  "practice_assignment_shared",
  "rehearsal_started",
  "rehearsal_completed",
]);
export type ProductEventName = z.infer<typeof ProductEventNameSchema>;
export const ProductEventSchema = z
  .object({
    name: ProductEventNameSchema,
    occurredAt: z.string().datetime(),
    dimensions: z
      .object({
        creationPath: z.enum(["starter", "source", "import", "blank"]).optional(),
        artifactType: z.enum(["round", "presentation"]).optional(),
        recipe: z.enum(["recovery", "friendly_competition", "open_discussion"]).optional(),
        scenario: z.enum(["low_participation", "split_room", "confident_misconception"]).optional(),
        segment: z.enum(["education", "workplace"]).optional(),
        betaVersion: z.literal("p0-2026").optional(),
        durationBucket: z.enum(["under_1m", "1_to_5m", "5_to_15m", "over_15m"]).optional(),
      })
      .strict()
      .default({}),
  })
  .strict()
  .superRefine((event, context) => {
    if (
      (event.name === "creation_started" || event.name === "creation_completed") &&
      !event.dimensions.creationPath
    ) {
      context.addIssue({
        code: "custom",
        path: ["dimensions", "creationPath"],
        message: "Creation events require a creation path",
      });
    }
    if (
      [
        "creation_started",
        "creation_completed",
        "first_block_created",
        "draft_save_failed",
        "draft_conflict",
        "publish_blocked",
        "creation_abandoned",
        "presentation_host_started",
        "presentation_reconnected",
      ].includes(event.name) &&
      !event.dimensions.artifactType
    ) {
      context.addIssue({
        code: "custom",
        path: ["dimensions", "artifactType"],
        message: "Authoring events require an artifact type",
      });
    }
    if (
      (event.name === "presentation_host_started" || event.name === "presentation_reconnected") &&
      event.dimensions.artifactType !== "presentation"
    ) {
      context.addIssue({
        code: "custom",
        path: ["dimensions", "artifactType"],
        message: "Presentation delivery events require the presentation artifact type",
      });
    }
    if (
      (event.name === "linked_recheck_opened" || event.name === "report_reconciled") &&
      !event.dimensions.artifactType
    ) {
      context.addIssue({
        code: "custom",
        path: ["dimensions", "artifactType"],
        message: "Recovery evidence events require an artifact type",
      });
    }
    if (event.name === "setup_recipe_selected" && !event.dimensions.recipe) {
      context.addIssue({
        code: "custom",
        path: ["dimensions", "recipe"],
        message: "Setup recipe selection requires a recipe",
      });
    }
    if (
      (event.name === "rehearsal_started" || event.name === "rehearsal_completed") &&
      !event.dimensions.scenario
    ) {
      context.addIssue({
        code: "custom",
        path: ["dimensions", "scenario"],
        message: "Rehearsal events require a scenario",
      });
    }
    if (event.name === "rehearsal_completed" && !event.dimensions.durationBucket) {
      context.addIssue({
        code: "custom",
        path: ["dimensions", "durationBucket"],
        message: "Completed rehearsals require a duration bucket",
      });
    }
  });
export type ProductEvent = z.infer<typeof ProductEventSchema>;

export const ProductEventBatchSchema = z
  .object({
    events: z.array(ProductEventSchema).min(1).max(20),
  })
  .strict();
export type ProductEventBatch = z.infer<typeof ProductEventBatchSchema>;

const CreateSessionSettingsSchema = SessionSettingsSchema.extend({
  // Older APIs reject this launch choice instead of silently treating it as automatic.
  resultVisibility: ResultVisibilitySchema.or(z.literal("leaderboard_on_demand")),
  standingsTiming: z.never().optional(),
}).transform((settings): ResolvedSessionSettings =>
  settings.resultVisibility === "leaderboard_on_demand"
    ? { ...settings, resultVisibility: "leaderboard", standingsTiming: "on_demand" }
    : { ...settings, resultVisibility: settings.resultVisibility },
);

export const CreateSessionSchema = z.object({
  joinPassword: RoomPasswordSchema.optional(),
  useEventCredit: z.boolean().default(false),
  clientCapabilities: RoundClientCapabilitiesSchema.optional(),
  quizId: z.string().uuid(),
  settings: CreateSessionSettingsSchema,
  experiencePresetOverride: ExperiencePresetIdSchema.optional(),
  presenterSoundEnabled: z.boolean().default(false),
});

export const CreateSessionResponseSchema = z.object({
  sessionId: z.string().uuid(),
  code: z.string().regex(/^\d{7}$/),
  hostToken: z.string(),
  snapshot: SessionSnapshotSchema,
});

function hasControlCharacter(value: string) {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 0x1f || codePoint === 0x7f;
  });
}

export const LocalReturnPathSchema = z
  .string()
  .max(500)
  .refine(
    (value) =>
      value.startsWith("/") &&
      !value.startsWith("//") &&
      !value.includes("\\") &&
      !hasControlCharacter(value),
    "Return path must be a local application path",
  );

export const MagicLinkRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  segment: z.enum(["education", "workplace"]).default("workplace"),
  acceptPolicies: z.literal(true),
  returnTo: LocalReturnPathSchema.optional(),
});

/** Registration verifies email ownership; it never grants a signed-in session. */
export const EmailVerificationRequestSchema = MagicLinkRequestSchema;
export const EmailPinRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  acceptPolicies: z.literal(true),
  returnTo: LocalReturnPathSchema.optional(),
  workspaceId: z.string().uuid().optional(),
});
export const EmailPinVerifySchema = z.object({
  challengeId: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  pin: z.string().regex(/^\d{6}$/, "Enter the six-digit sign-in PIN"),
});

const ReportMetricsSchema = z.object({
  participantCount: z.number().int().nonnegative(),
  completedCount: z.number().int().nonnegative(),
  answerCount: z.number().int().nonnegative(),
  accuracyPercent: z.number().min(0).max(100),
});

const ReportQuestionSchema = z.object({
  questionId: z.string().uuid(),
  prompt: z.string(),
  responses: z.number().int().nonnegative(),
  correct: z.number().int().nonnegative(),
  accuracyPercent: z.number().min(0).max(100),
  difficult: z.boolean(),
  responseDistribution: LegacyResponseDistributionSchema.optional(),
});

const ReportParticipantSchema = z.object({
  participantId: z.string().uuid(),
  nickname: z.string(),
  avatarId: AvatarIdSchema.optional(),
  score: z.number().int(),
  correctCount: z.number().int().nonnegative(),
  answerCount: z.number().int().nonnegative(),
});

const SessionDecisionEventBaseShape = {
  seq: z.number().int().positive(),
  occurredAt: z.string().datetime(),
};

export const SessionDecisionEventSchema = z.discriminatedUnion("type", [
  z
    .object({
      ...SessionDecisionEventBaseShape,
      type: z.literal("insight_shown"),
      roundId: z.string().uuid(),
      questionId: z.string().uuid(),
      sampleSize: z.number().int().nonnegative(),
      activeParticipantCount: z.number().int().nonnegative(),
      recommendationCode: CheckpointInsightRecommendationCodeSchema,
      ruleSetVersion: z.string().regex(/^checkpoint-insight-v[1-9][0-9]*$/),
    })
    .strict(),
  z
    .object({
      ...SessionDecisionEventBaseShape,
      type: z.literal("answer_revealed"),
      roundId: z.string().uuid(),
      questionId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      ...SessionDecisionEventBaseShape,
      type: z.literal("intervention_started"),
      roundId: z.string().uuid(),
      interventionType: InterventionTypeSchema,
      recoveryPackCard: RecoveryPackCardReferenceSchema.optional(),
    })
    .strict(),
  z
    .object({
      ...SessionDecisionEventBaseShape,
      type: z.literal("intervention_finished"),
      roundId: z.string().uuid(),
      interventionType: InterventionTypeSchema,
      recoveryPackCard: RecoveryPackCardReferenceSchema.optional(),
    })
    .strict(),
  z
    .object({
      ...SessionDecisionEventBaseShape,
      type: z.literal("recheck_opened"),
      sourceRoundId: z.string().uuid(),
      roundId: z.string().uuid(),
      questionId: z.string().uuid(),
      kind: z.enum(["linked_recheck", "revote"]),
    })
    .strict(),
  z
    .object({
      ...SessionDecisionEventBaseShape,
      type: z.literal("question_advanced"),
      fromRoundId: z.string().uuid(),
      toRoundId: z.string().uuid(),
      questionId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      ...SessionDecisionEventBaseShape,
      type: z.literal("session_finished"),
      reason: z.enum(["host_ended", "completed"]),
    })
    .strict(),
  z
    .object({
      ...SessionDecisionEventBaseShape,
      type: z.literal("capture_truncated"),
      reason: z.literal("event_limit"),
    })
    .strict(),
]);
export type SessionDecisionEvent = z.infer<typeof SessionDecisionEventSchema>;
export const MAX_SESSION_DECISION_EVENTS = 5_000;

const ReportBaseShape = {
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  trustMode: TrustModeSchema.default("learning"),
  timeMode: RoundTimeModeSchema.default("timed"),
  decisionReplayAvailable: z.boolean().default(false),
  status: z.enum(["pending", "ready", "failed"]),
  generatedAt: z.string().datetime().nullable(),
  expiresAt: z.string().datetime(),
  metrics: ReportMetricsSchema,
  questions: z.array(ReportQuestionSchema),
  participants: z.array(ReportParticipantSchema),
};

export const LegacyReportSchema = z.object({
  ...ReportBaseShape,
  schemaVersion: z.literal(1).optional(),
});

export const ReportV2Schema = z.object({
  ...ReportBaseShape,
  schemaVersion: z.literal(2),
  initialAccuracy: z.object({
    correct: z.number().int().nonnegative(),
    responses: z.number().int().nonnegative(),
    percent: z.number().min(0).max(100),
  }),
  confidenceMatrix: z.array(
    z.object({
      confidence: ConfidenceValueSchema,
      correct: z.number().int().nonnegative(),
      incorrect: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    }),
  ),
  misconceptions: z.array(
    z.object({
      questionId: z.string().uuid(),
      key: z.string(),
      responses: z.number().int().positive(),
      allResponsePercent: z.number().min(0).max(100),
      wrongResponsePercent: z.number().min(0).max(100),
    }),
  ),
  interventions: z.array(
    z.object({
      id: z.string().uuid(),
      type: InterventionTypeSchema,
      sourceRoundId: z.string().uuid(),
      linkedRecheckRoundId: z.string().uuid().nullable(),
      startedAt: z.string().datetime(),
      finishedAt: z.string().datetime().nullable(),
      recoveryPackCard: RecoveryPackCardReferenceSchema.optional(),
    }),
  ),
  recovery: z.array(
    z.object({
      sourceQuestionId: z.string().uuid(),
      recheckQuestionId: z.string().uuid(),
      sourceRoundId: z.string().uuid(),
      recheckRoundId: z.string().uuid(),
      evidenceType: z.enum(["linked_recheck", "revote"]),
      recovered: z.number().int().nonnegative(),
      initiallyIncorrectWithBoth: z.number().int().nonnegative(),
      recoveryPercent: z.number().min(0).max(100).nullable(),
      smallSample: z.boolean(),
    }),
  ),
  unresolvedConcepts: z.array(
    z.object({
      conceptKey: z.string(),
      initiallyIncorrect: z.number().int().nonnegative(),
      recovered: z.number().int().nonnegative(),
      unresolved: z.number().int().nonnegative(),
    }),
  ),
  participation: z.object({
    participants: z.number().int().nonnegative(),
    respondents: z.number().int().nonnegative(),
    percent: z.number().min(0).max(100),
  }),
  responseTime: z.object({
    responses: z.number().int().nonnegative(),
    medianMs: z.number().int().nonnegative().nullable(),
    p95Ms: z.number().int().nonnegative().nullable(),
  }),
  qna: z.object({
    questions: z.number().int().nonnegative(),
    answered: z.number().int().nonnegative(),
    unresolved: z.number().int().nonnegative(),
  }),
  participantFeedback: z.array(
    z.object({
      participantId: z.string().uuid(),
      correct: z.number().int().nonnegative(),
      responses: z.number().int().nonnegative(),
      unresolvedConcepts: z.array(z.string()),
    }),
  ),
  evidenceNote: z.string(),
});

export const ReportV3Schema = ReportV2Schema.extend({
  schemaVersion: z.literal(3),
  experience: z.object({
    category: RoundCategorySchema,
    preset: ExperiencePresetRefSchema,
  }),
  audiencePulse: z.object({
    uniqueParticipants: z.number().int().nonnegative(),
    events: z.number().int().nonnegative(),
    bySignal: SignalCountsSchema,
    contexts: z.array(
      z.object({
        contextKey: z.string(),
        uniqueParticipants: z.number().int().nonnegative(),
        bySignal: SignalCountsSchema,
      }),
    ),
  }),
  conversation: z.object({
    messages: z.number().int().nonnegative(),
    uniqueContributors: z.number().int().nonnegative(),
    reactions: z.number().int().nonnegative(),
    reports: z.number().int().nonnegative(),
    removed: z.number().int().nonnegative(),
    moderationActions: z.number().int().nonnegative(),
    peakMessagesPerMinute: z.number().int().nonnegative(),
    transcriptAvailable: z.boolean(),
  }),
});

export const ReportV4Schema = ReportV3Schema.extend({
  schemaVersion: z.literal(4),
  decisionReplayAvailable: z.boolean(),
  decisionReplayComplete: z.boolean(),
  decisionTimeline: z.array(SessionDecisionEventSchema).max(MAX_SESSION_DECISION_EVENTS + 1),
});

/** Opinion correctness is absent rather than reported as zero-percent understanding. */
export const ReportV5Schema = ReportV4Schema.extend({
  schemaVersion: z.literal(5),
  metrics: ReportMetricsSchema.extend({ accuracyPercent: z.number().min(0).max(100).nullable() }),
  initialAccuracy: ReportV4Schema.shape.initialAccuracy.extend({
    percent: z.number().min(0).max(100).nullable(),
  }),
  questions: z.array(
    ReportQuestionSchema.extend({
      correct: z.number().int().nonnegative().nullable(),
      accuracyPercent: z.number().min(0).max(100).nullable(),
    }),
  ),
});

export const ReportV6Schema = ReportV5Schema.extend({
  schemaVersion: z.literal(6),
  questions: z.array(
    ReportV5Schema.shape.questions.element.extend({
      responseDistribution: PreTextResponseDistributionSchema.optional(),
    }),
  ),
});

export const ReportV7Schema = ReportV6Schema.extend({
  schemaVersion: z.literal(7),
  questions: z.array(
    ReportV6Schema.shape.questions.element.extend({
      responseDistribution: ResponseDistributionSchema.optional(),
    }),
  ),
});
export const ReportSchema = z.union([
  ReportV7Schema,
  ReportV6Schema,
  ReportV5Schema,
  ReportV4Schema,
  ReportV3Schema,
  ReportV2Schema,
  LegacyReportSchema,
]);
/** Input aliases preserve compatibility while schema parsing resolves the trust-mode default. */
export type Report = z.input<typeof ReportSchema>;
export type ReportV2 = z.input<typeof ReportV2Schema>;
export type ReportV3 = z.input<typeof ReportV3Schema>;
export type ReportV4 = z.input<typeof ReportV4Schema>;
export type ReportV5 = z.input<typeof ReportV5Schema>;
export type ReportV6 = z.input<typeof ReportV6Schema>;
export type ReportV7 = z.input<typeof ReportV7Schema>;
export type ResolvedReport = z.output<typeof ReportSchema>;
export type ResolvedReportV2 = z.output<typeof ReportV2Schema>;
export type ResolvedReportV3 = z.output<typeof ReportV3Schema>;
export type ResolvedReportV4 = z.output<typeof ReportV4Schema>;
export type ResolvedReportV5 = z.output<typeof ReportV5Schema>;
export type ResolvedReportV6 = z.output<typeof ReportV6Schema>;
export type ResolvedReportV7 = z.output<typeof ReportV7Schema>;

export const FollowupTimeModeSchema = z.enum(["timed", "flex"]);
export type FollowupTimeMode = z.infer<typeof FollowupTimeModeSchema>;

export const CreateFollowupSchema = z
  .object({
    conceptKeys: z.array(ConceptKeySchema).min(1).max(12),
    title: z.string().trim().min(1).max(160).optional(),
    timeMode: FollowupTimeModeSchema.default("flex"),
    opensAt: z.string().datetime().optional(),
    closesAt: z.string().datetime(),
  })
  .superRefine((input, context) => {
    if (input.opensAt && new Date(input.opensAt) >= new Date(input.closesAt)) {
      context.addIssue({
        code: "custom",
        path: ["closesAt"],
        message: "The follow-up close time must be after its open time",
      });
    }
  });
export type CreateFollowup = z.infer<typeof CreateFollowupSchema>;

const PracticeRecipientLabelSchema = z.string().trim().min(1).max(80);

export const CreatePracticeAssignmentSchema = z
  .object({
    sourceQuizVersionId: z.string().uuid(),
    title: z.string().trim().min(1).max(160).optional(),
    timeMode: FollowupTimeModeSchema.default("flex"),
    opensAt: z.string().datetime().optional(),
    closesAt: z.string().datetime(),
    personalLabels: z.array(PracticeRecipientLabelSchema).max(250).default([]),
  })
  .superRefine((input, context) => {
    if (input.opensAt && new Date(input.opensAt) >= new Date(input.closesAt)) {
      context.addIssue({
        code: "custom",
        path: ["closesAt"],
        message: "The assignment close time must be after its open time",
      });
    }
    const seen = new Set<string>();
    for (const [index, label] of input.personalLabels.entries()) {
      const key = label.toLocaleLowerCase();
      if (seen.has(key)) {
        context.addIssue({
          code: "custom",
          path: ["personalLabels", index],
          message: "Personal link labels must be unique",
        });
      }
      seen.add(key);
    }
  });
export type CreatePracticeAssignment = z.infer<typeof CreatePracticeAssignmentSchema>;

export const CreateRecoveryPackPracticeAssignmentSchema = z
  .object({
    mode: RecoveryPackPracticeModeSchema.default("delayed_probe"),
    sourcePackVersionId: z.string().uuid(),
    mutationId: z.string().uuid(),
    accessSeed: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    title: z.string().trim().min(1).max(160).optional(),
    timeMode: FollowupTimeModeSchema.default("flex"),
    opensAt: z.string().datetime().optional(),
    closesAt: z.string().datetime(),
    personalLabels: z.array(PracticeRecipientLabelSchema).max(250).default([]),
  })
  .strict()
  .superRefine((input, context) => {
    if (input.opensAt && new Date(input.opensAt) >= new Date(input.closesAt)) {
      context.addIssue({
        code: "custom",
        path: ["closesAt"],
        message: "The assignment close time must be after its open time",
      });
    }
    const seen = new Set<string>();
    for (const [index, label] of input.personalLabels.entries()) {
      const key = label.toLocaleLowerCase();
      if (seen.has(key))
        context.addIssue({
          code: "custom",
          path: ["personalLabels", index],
          message: "Personal link labels must be unique",
        });
      seen.add(key);
    }
  });
export type CreateRecoveryPackPracticeAssignment = z.infer<
  typeof CreateRecoveryPackPracticeAssignmentSchema
>;

const FollowupBaseSchema = z.object({
  id: z.string().uuid(),
  trustMode: TrustModeSchema.default("learning"),
  sourceQuizVersionId: z.string().uuid().nullable(),
  recoveryPackSource: RecoveryPackPracticeSourceSchema.nullable().default(null),
  title: z.string(),
  conceptKeys: z.array(ConceptKeySchema),
  checkpointCount: z.number().int().positive(),
  timeMode: FollowupTimeModeSchema,
  opensAt: z.string().datetime(),
  closesAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  closedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export const FollowupSchema = z
  .discriminatedUnion("purpose", [
    FollowupBaseSchema.extend({
      purpose: z.literal("recovery"),
      sourceSessionId: z.string().uuid(),
      sourceReportId: z.string().uuid(),
      conceptKeys: z.array(ConceptKeySchema).min(1).max(12),
      sourceQuizVersionId: z.string().uuid(),
      recoveryPackSource: z.null().default(null),
    }),
    FollowupBaseSchema.extend({
      purpose: z.literal("assignment"),
      sourceSessionId: z.null(),
      sourceReportId: z.null(),
      conceptKeys: z.array(ConceptKeySchema).length(0),
    }),
  ])
  .superRefine((input, context) => {
    if (
      input.purpose === "assignment" &&
      (input.recoveryPackSource
        ? input.sourceQuizVersionId !== null
        : input.sourceQuizVersionId === null)
    ) {
      context.addIssue({
        code: "custom",
        path: ["recoveryPackSource"],
        message: "Practice must reference either a Round version or a frozen Recovery Pack source",
      });
    }
    if (
      input.recoveryPackSource &&
      input.checkpointCount !== (input.recoveryPackSource.role === "full_sequence" ? 2 : 1)
    )
      context.addIssue({
        code: "custom",
        path: ["checkpointCount"],
        message: "Pack practice checkpoint count must match its frozen mode",
      });
  });
export type Followup = z.infer<typeof FollowupSchema>;

export const FollowupContextSchema = z.union([
  z.object({
    sourceType: z.literal("round").default("round"),
    quizId: z.string().uuid(),
    quizTitle: z.string().min(1).max(160),
    version: z.number().int().positive(),
    publishedAt: z.string().datetime(),
  }),
  z
    .object({
      sourceType: z.literal("recovery_pack"),
      packId: z.string().uuid(),
      packTitle: z.string().min(1).max(160),
      version: z.number().int().positive(),
      publishedAt: z.string().datetime(),
    })
    .strict(),
]);
export type FollowupContext = z.infer<typeof FollowupContextSchema>;

export const FollowupAccessKindSchema = z.enum([
  "personal",
  "assignment_personal",
  "accommodation",
]);
export const TimeMultiplierSchema = z.union([z.literal(1), z.literal(1.5), z.literal(2)]);
export type TimeMultiplier = z.infer<typeof TimeMultiplierSchema>;

export const FollowupAccessLinkSchema = z.object({
  id: z.string().uuid(),
  kind: FollowupAccessKindSchema,
  participantId: z.string().uuid().nullable(),
  nickname: z.string().nullable(),
  label: z.string(),
  timeMultiplier: TimeMultiplierSchema,
  expiresAt: z.string().datetime(),
  revokedAt: z.string().datetime().nullable(),
  token: z.string().min(20).optional(),
});
export type FollowupAccessLink = z.infer<typeof FollowupAccessLinkSchema>;

export const CreateAccommodationPassSchema = z.object({
  label: z.string().trim().min(1).max(80),
  timeMultiplier: z.union([z.literal(1.5), z.literal(2)]),
});

export const CreateAssignmentPersonalPassSchema = z.object({
  label: PracticeRecipientLabelSchema,
});

export const StartFollowupSchema = z.object({
  attemptToken: z.string().min(32).max(1_000).optional(),
});

export const FollowupAnswerSubmitSchema = z
  .object({
    idempotencyKey: z.string().min(1).max(160),
    response: ResponsePayloadSchema,
    confidence: ConfidenceValueSchema.optional(),
    questionId: z.string().uuid().optional(),
    expectedVersion: z.number().int().nonnegative().optional(),
  })
  .superRefine((input, context) => {
    if ((input.questionId === undefined) !== (input.expectedVersion === undefined))
      context.addIssue({
        code: "custom",
        path: ["expectedVersion"],
        message: "Checkpoint identity and expected version must be supplied together",
      });
  });
export type FollowupAnswerSubmit = z.infer<typeof FollowupAnswerSubmitSchema>;

/** Empty legacy advances remain accepted; sequence advances require both fields on the server. */
export const FollowupAdvanceSchema = z
  .object({
    idempotencyKey: z.string().uuid().optional(),
    expectedVersion: z.number().int().nonnegative().optional(),
  })
  .strict()
  .superRefine((input, context) => {
    if ((input.idempotencyKey === undefined) !== (input.expectedVersion === undefined))
      context.addIssue({
        code: "custom",
        path: ["expectedVersion"],
        message: "An advance receipt key and expected version must be supplied together",
      });
  })
  .default({});
export type FollowupAdvance = z.infer<typeof FollowupAdvanceSchema>;

export const FollowupInterventionSchema = z
  .object({
    index: z.number().int().min(0).max(4),
    count: z.number().int().min(1).max(5),
    card: RecoveryInterventionCardSchema.strict(),
  })
  .strict()
  .refine((input) => input.index < input.count, {
    path: ["index"],
    message: "The active card must be within the frozen sequence",
  });

export const FollowupSnapshotSchema = z
  .object({
    mode: z.literal("followup"),
    purpose: FollowupPurposeSchema,
    trustMode: TrustModeSchema.default("learning"),
    followupId: z.string().uuid(),
    attemptId: z.string().uuid(),
    version: z.number().int().nonnegative(),
    title: z.string(),
    status: z.enum(["in_progress", "completed"]),
    phase: z.enum(["question_open", "answer_reveal", "intervention", "completed"]),
    practiceMode: RecoveryPackPracticeModeSchema.nullable().default(null),
    intervention: FollowupInterventionSchema.nullable().default(null),
    questionIndex: z.number().int().nonnegative().nullable(),
    questionCount: z.number().int().positive(),
    question: PublicQuestionSchema.nullable(),
    deadline: z.string().datetime().nullable(),
    timeMode: FollowupTimeModeSchema,
    timeMultiplier: TimeMultiplierSchema,
    response: ResponsePayloadSchema.nullable(),
    confidence: ConfidenceValueSchema.nullable(),
    correct: z.boolean().nullable(),
    correctResponse: ResponsePayloadSchema.nullable(),
    explanation: z.string().nullable(),
    feedback: z.string().nullable(),
    completedAt: z.string().datetime().nullable(),
  })
  .superRefine((snapshot, context) => {
    if (snapshot.phase === "intervention") {
      if (
        snapshot.practiceMode !== "full_sequence" ||
        snapshot.purpose !== "assignment" ||
        snapshot.status !== "in_progress" ||
        !snapshot.intervention ||
        snapshot.question !== null ||
        snapshot.deadline !== null ||
        snapshot.response !== null ||
        snapshot.confidence !== null ||
        snapshot.correct !== null ||
        snapshot.correctResponse !== null ||
        snapshot.explanation !== null ||
        snapshot.feedback !== null
      )
        context.addIssue({
          code: "custom",
          path: ["intervention"],
          message: "Only the active intervention card may be delivered during a Pack card stage",
        });
    } else if (snapshot.intervention !== null) {
      context.addIssue({
        code: "custom",
        path: ["intervention"],
        message: "Intervention cards are available only during their authorized stage",
      });
    }
  });
export type FollowupSnapshot = z.infer<typeof FollowupSnapshotSchema>;

export const AuthoringSourceTypeSchema = z.enum(["pasted_text", "pdf", "docx", "pptx"]);
export type AuthoringSourceType = z.infer<typeof AuthoringSourceTypeSchema>;

const PastedAuthoringSourceSchema = z.object({
  requestId: AuthoringRequestIdSchema.optional(),
  sourceType: z.literal("pasted_text"),
  sourceName: z.string().trim().min(1).max(200).default("Pasted source"),
  text: z.string().trim().min(50).max(100_000),
});

const FileAuthoringSourceSchema = AuthoringDocumentSourceSchema.extend({
  requestId: AuthoringRequestIdSchema.optional(),
});

export const CreateAuthoringJobSchema = z
  .discriminatedUnion("sourceType", [PastedAuthoringSourceSchema, FileAuthoringSourceSchema])
  .superRefine((input, context) => {
    if (input.sourceType !== "pasted_text") requireAuthoringDocumentMime(input, context);
  });
export type CreateAuthoringJob = z.infer<typeof CreateAuthoringJobSchema>;

export const CreateLocalizedAuthoringJobSchema = CreateAuthoringJobSchema.and(
  z.object({
    requestId: AuthoringRequestIdSchema,
    outputLocale: PresentationTextLanguageSchema,
  }),
);
export type CreateLocalizedAuthoringJob = z.infer<typeof CreateLocalizedAuthoringJobSchema>;

export const AuthoringCitationSchema = z.object({
  checkpointId: z.string().uuid(),
  locator: z.string().min(1).max(120),
  excerpt: z.string().min(1).max(500),
});

/**
 * A reviewable, source-derived slide proposal. These are intentionally content-only: source
 * conversion does not imply that document media or freeform layout can be reproduced safely.
 */
export const AuthoringContentSlideProposalSchema = z.object({
  id: z.string().uuid(),
  kind: z.literal("content"),
  layout: ContentSlideLayoutSchema.exclude(["media"]),
  title: z.string().trim().min(1).max(160),
  body: z.string().trim().max(4_000),
  citations: z
    .array(
      z.object({
        locator: z.string().trim().min(1).max(120),
        excerpt: z.string().trim().min(1).max(500),
      }),
    )
    .min(1)
    .max(4),
});
export type AuthoringContentSlideProposal = z.infer<typeof AuthoringContentSlideProposalSchema>;

export const AuthoringDraftSchema = z.object({
  schemaVersion: z.literal(1),
  sourceName: z.string(),
  sourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
  checkpointSet: QuizContentSchema,
  citations: z.array(AuthoringCitationSchema).min(2).max(20),
  contentSlideProposals: z.array(AuthoringContentSlideProposalSchema).max(8).optional(),
  generatedAt: z.string().datetime(),
  provider: z.string(),
  model: z.string(),
  modelVersion: z.string().trim().min(1).max(120).optional(),
  conversionNotes: z.array(z.string().trim().min(1).max(300)).max(10).optional(),
});
export type AuthoringDraft = z.infer<typeof AuthoringDraftSchema>;

/** Canonical complete source-output binding, identical after JSON/JSONB round trips. */
export function authoringDraftContentHash(output: unknown): string {
  return bytesToHex(
    sha256(new TextEncoder().encode(JSON.stringify(AuthoringDraftSchema.parse(output)))),
  );
}

const RecoveryPackSourceHashSchema = z.string().regex(/^[a-f0-9]{64}$/);

/** Creator-only review state; never embedded in immutable Pack content or native JSON. */
export const RecoveryPackSourceReviewSchema = z
  .object({
    schemaVersion: z.literal(1),
    authoringJobId: z.string().uuid(),
    sourceName: z.string().trim().min(1).max(200),
    sourceDigest: RecoveryPackSourceHashSchema,
    sourceOutputHash: RecoveryPackSourceHashSchema,
    contentHash: RecoveryPackSourceHashSchema.nullable(),
    approvedContentHash: RecoveryPackSourceHashSchema.nullable(),
    approvedDraftRevision: z.number().int().nonnegative().nullable(),
    approvedAt: z.string().datetime().nullable(),
    approved: z.boolean(),
  })
  .strict();
export type RecoveryPackSourceReview = z.infer<typeof RecoveryPackSourceReviewSchema>;

export const RecoveryPackSourceProposalSchema = z
  .object({
    schemaVersion: z.literal(1),
    authoringJobId: z.string().uuid(),
    sourceName: z.string().trim().min(1).max(200),
    sourceDigest: RecoveryPackSourceHashSchema,
    sourceOutputHash: RecoveryPackSourceHashSchema,
    contentHash: RecoveryPackSourceHashSchema,
    draft: RecoveryPackContentSchema,
    conversionNotes: z.array(z.string().trim().min(1).max(300)).max(10),
  })
  .strict()
  .superRefine((proposal, context) => {
    if (recoveryPackContentHash(proposal.draft) !== proposal.contentHash)
      context.addIssue({
        code: "custom",
        path: ["contentHash"],
        message: "Content hash must match the complete proposal",
      });
  });
export type RecoveryPackSourceProposal = z.infer<typeof RecoveryPackSourceProposalSchema>;

export const ApplySourceRecoveryPackSchema = z
  .object({
    draft: RecoveryPackContentSchema,
    sourceOutputHash: RecoveryPackSourceHashSchema,
    expectedContentHash: RecoveryPackSourceHashSchema,
    mutationId: z.string().uuid(),
  })
  .strict();
export type ApplySourceRecoveryPack = z.infer<typeof ApplySourceRecoveryPackSchema>;

export const ApproveRecoveryPackSourceSchema = z
  .object({
    expectedDraftRevision: z.number().int().nonnegative(),
    expectedContentHash: RecoveryPackSourceHashSchema,
    sourceDigest: RecoveryPackSourceHashSchema,
    sourceOutputHash: RecoveryPackSourceHashSchema,
    mutationId: z.string().uuid(),
    approveContent: z.literal(true),
    approveCitations: z.literal(true),
  })
  .strict();
export type ApproveRecoveryPackSource = z.infer<typeof ApproveRecoveryPackSourceSchema>;

export const AuthoringJobSchema = z.object({
  id: z.string().uuid(),
  requestContract: SourceAuthoringJobRequestV1Schema.optional(),
  // The locale is an additive job field so the strict v1 descriptor stays readable.
  outputLocale: PresentationTextLanguageSchema.optional(),
  sourceType: AuthoringSourceTypeSchema,
  sourceName: z.string(),
  status: z.enum(["pending", "processing", "ready", "failed"]),
  canceledAt: z.string().datetime().optional(),
  attempts: z.number().int().nonnegative(),
  appliedQuizId: z.string().uuid().nullable(),
  output: AuthoringDraftSchema.nullable(),
  error: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type AuthoringJob = z.infer<typeof AuthoringJobSchema>;

export const ApplyAuthoringJobSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    ...authoringApplyBindingFields,
  })
  .superRefine(requireAuthoringApplyBinding);
export type ApplyAuthoringJob = z.infer<typeof ApplyAuthoringJobSchema>;

const AuthoringProposalSelectionFields = {
  selectedContentSlideIds: z
    .array(z.string().uuid())
    .max(8)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: "Select each content-slide proposal only once",
    })
    .optional(),
  selectedQuestionIds: z
    .array(z.string().uuid())
    .max(2)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: "Select each proposed question only once",
    })
    .optional(),
};

function requireAuthoringProposalSelection(
  input: {
    selectedContentSlideIds?: string[];
    selectedQuestionIds?: string[];
  },
  context: z.RefinementCtx,
) {
  if (
    (input.selectedContentSlideIds !== undefined || input.selectedQuestionIds !== undefined) &&
    (input.selectedContentSlideIds?.length ?? 0) + (input.selectedQuestionIds?.length ?? 0) === 0
  ) {
    context.addIssue({
      code: "custom",
      path: ["selectedContentSlideIds"],
      message: "Select at least one content slide or question",
    });
  }
}

export const ApplyPresentationAuthoringJobSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    ...authoringApplyBindingFields,
    ...AuthoringProposalSelectionFields,
  })
  .superRefine(requireAuthoringApplyBinding)
  .superRefine(requireAuthoringProposalSelection);
export type ApplyPresentationAuthoringJob = z.infer<typeof ApplyPresentationAuthoringJobSchema>;

/** Presentation blocks retain their publication and live-session contract across scene versions. */
export const ArtifactTypeSchema = z.enum(["round", "presentation"]);
export type ArtifactType = z.infer<typeof ArtifactTypeSchema>;

const QuestionProvenanceSchema = z.object({
  sourceQuizVersionId: z.string().uuid(),
  sourceQuestionId: z.string().uuid(),
});

const presentationInteractionLabel = z
  .string()
  .max(120)
  .refine(
    (value) =>
      Array.from(value).every(
        (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127,
      ),
    "Use plain interaction labels",
  );
export const PresentationBranchConditionSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("choice_share"),
      choiceId: z.string().uuid(),
      minPercent: z.number().finite().min(0).max(100),
      minResponses: z.number().int().min(1).max(10_000),
    })
    .strict(),
  z
    .object({
      kind: z.literal("correct_share"),
      minPercent: z.number().finite().min(0).max(100),
      minResponses: z.number().int().min(1).max(10_000),
    })
    .strict(),
]);
export type PresentationBranchCondition = z.infer<typeof PresentationBranchConditionSchema>;
export const PresentationBranchSchema = z
  .object({
    id: z.string().uuid(),
    label: presentationInteractionLabel,
    condition: PresentationBranchConditionSchema,
    targetBlockId: z.string().uuid().nullable(),
  })
  .strict();
export type PresentationBranch = z.infer<typeof PresentationBranchSchema>;

export const InteractiveQuestionBlockDraftSchema = z.object({
  id: z.string().uuid(),
  kind: z.literal("question"),
  // Activities stay explicit: hiding only applies to visual content slides.
  hidden: z.never().optional(),
  question: QuestionDraftSchema,
  branches: z.array(PresentationBranchSchema).max(10).optional(),
  provenance: QuestionProvenanceSchema.optional(),
  citations: z.array(PresentationCitationSchema).max(20).optional(),
  sourceDisclosure: PresentationSourceDisclosureSchema.optional(),
});
export type InteractiveQuestionBlockDraft = z.infer<typeof InteractiveQuestionBlockDraftSchema>;

export const InteractiveQuestionBlockSchema = z.object({
  id: z.string().uuid(),
  kind: z.literal("question"),
  // Activities stay explicit: hiding only applies to visual content slides.
  hidden: z.never().optional(),
  question: QuestionSchema,
  branches: z.array(PresentationBranchSchema).max(10).optional(),
  provenance: QuestionProvenanceSchema.optional(),
  citations: z.array(PresentationCitationSchema).max(20).optional(),
  sourceDisclosure: PresentationSourceDisclosureSchema.optional(),
});
export type InteractiveQuestionBlock = z.infer<typeof InteractiveQuestionBlockSchema>;

/** Only a bounded, unscored choice prompt may be authored from the scoped sidecar. */
export const PresentationQuickCheckInputSchema = z
  .object({
    prompt: z.string().trim().min(1, "Enter a Quick Check prompt").max(500),
    choices: z.array(z.string().trim().min(1, "Enter a choice").max(180)).min(2).max(6),
    timeLimitSeconds: z.number().int().min(10).max(300),
  })
  .strict()
  .superRefine(({ choices }, ctx) => {
    const normalized = choices.map((choice) =>
      choice.normalize("NFKC").replace(/\s+/gu, " ").toLowerCase(),
    );
    if (new Set(normalized).size !== normalized.length) {
      ctx.addIssue({
        code: "custom",
        path: ["choices"],
        message: "Use distinct Quick Check choices",
      });
    }
  });
export type PresentationQuickCheckInput = z.infer<typeof PresentationQuickCheckInputSchema>;

/** Session content only: this marker is deliberately absent from authoring drafts. */
export const PresentationLiveQuickCheckSchema = z
  .object({ commandId: z.string().uuid(), blockId: z.string().uuid() })
  .strict();
export type PresentationLiveQuickCheck = z.infer<typeof PresentationLiveQuickCheckSchema>;

/** A scoped sidecar selects an exact retained version, never supplies mutable question content. */
export const PresentationPublishedQuestionSelectionSchema = z
  .object({
    sourceQuizVersionId: z.string().uuid(),
    sourceQuestionId: z.string().uuid(),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type PresentationPublishedQuestionSelection = z.infer<
  typeof PresentationPublishedQuestionSelectionSchema
>;

/** Frozen Round provenance is session-only; authoring drafts do not retain live insertions. */
export const PresentationLivePublishedQuestionSchema =
  PresentationPublishedQuestionSelectionSchema.extend({
    commandId: z.string().uuid(),
    blockId: z.string().uuid(),
    sourceQuizId: z.string().uuid(),
    sourceQuizVersion: z.number().int().positive(),
  }).strict();
export type PresentationLivePublishedQuestion = z.infer<
  typeof PresentationLivePublishedQuestionSchema
>;

export const PresentationBlockDraftSchema = z.discriminatedUnion("kind", [
  ContentSlideDraftSchema,
  InteractiveQuestionBlockDraftSchema,
]);
export type PresentationBlockDraft = z.infer<typeof PresentationBlockDraftSchema>;

export const PresentationBlockSchema = z.discriminatedUnion("kind", [
  ContentSlideSchema,
  InteractiveQuestionBlockSchema,
]);
export type PresentationBlock = z.infer<typeof PresentationBlockSchema>;

/** E04 opinion formats explicitly opt into Presentation document version 9. */
export function isPresentationOpinionResultQuestion(question: {
  type?: QuestionType;
  maxSelections?: number;
}): boolean {
  return (
    question.type === "ranking" || (question.type === "poll" && (question.maxSelections ?? 1) > 1)
  );
}

/** Select v9 only for documents that actually contain an E04 opinion format. */
export function requiresPresentationOpinionFormats(presentation: {
  blocks: ReadonlyArray<{
    kind: string;
    question?: { type?: QuestionType; maxSelections?: number };
  }>;
}): boolean {
  return presentation.blocks.some(
    (block) =>
      block.kind === "question" &&
      block.question &&
      isPresentationOpinionResultQuestion(block.question),
  );
}

export function presentationQuestionSupported(question: { type?: QuestionType }): boolean {
  return [
    "single_select",
    "true_false",
    "multi_select",
    "poll",
    "numeric",
    "rating",
    "ranking",
    "open_text",
    "word_cloud",
  ].includes(question.type ?? "");
}

/** Only E04 identifiers add semantic UUID uniqueness; legacy JSON spelling stays untouched. */
function recordPresentationLogicalId(
  seen: Map<string, boolean>,
  id: string,
  opinionFormat: boolean,
): boolean {
  const logicalId = id.toLowerCase();
  const priorOpinionFormat = seen.get(logicalId);
  const conflict = seen.has(logicalId) && (opinionFormat || priorOpinionFormat === true);
  seen.set(logicalId, opinionFormat || priorOpinionFormat === true);
  return conflict;
}

function applyPresentationTopology(
  presentation: {
    schemaVersion: number;
    blocks: Array<
      | { id: string; kind: "content" }
      | {
          id: string;
          kind: "question";
          question: {
            id: string;
            type?: QuestionType;
            maxSelections?: number;
            purpose?: QuestionPurpose;
            confidence?: ConfidenceMode;
            basePoints: number;
            delivery?: QuestionDelivery;
            linkedRecheckQuestionId?: string | null;
            choices?: Array<{ id: string; isCorrect: boolean }>;
          };
        }
    >;
  },
  ctx: z.RefinementCtx,
  publishReady: boolean,
) {
  const blockIds = new Set<string>();
  const logicalBlockIds = new Map<string, boolean>();
  const logicalQuestionIds = new Map<string, boolean>();
  const logicalChoiceIds = new Map<string, boolean>();
  const questionIds = new Map<
    string,
    { delivery?: QuestionDelivery; linkedRecheckQuestionId?: string | null; blockIndex: number }
  >();
  const choiceIds = new Set<string>();
  for (const [blockIndex, block] of presentation.blocks.entries()) {
    const opinionFormat =
      block.kind === "question" &&
      (isPresentationOpinionResultQuestion(block.question) ||
        isTextOpinionQuestion(block.question));
    const blockUuidConflict = recordPresentationLogicalId(
      logicalBlockIds,
      block.id,
      opinionFormat || presentation.schemaVersion >= 12,
    );
    if (blockIds.has(block.id) || blockUuidConflict) {
      ctx.addIssue({
        code: "custom",
        message: "Every presentation block needs a unique ID",
        path: ["blocks", blockIndex, "id"],
      });
    }
    blockIds.add(block.id);
    if (block.kind !== "question") continue;
    if (isTextOpinionQuestion(block.question) && presentation.schemaVersion < 10) {
      ctx.addIssue({
        code: "custom",
        message: "Text opinions require Presentation schema version 10",
        path: ["schemaVersion"],
      });
    }
    if (
      isPresentationOpinionResultQuestion(block.question) ||
      isTextOpinionQuestion(block.question)
    ) {
      if (presentation.schemaVersion < 9) {
        ctx.addIssue({
          code: "custom",
          message: "Multiple-selection polls and rankings require Presentation schema version 9",
          path: ["schemaVersion"],
        });
      }
      if (
        (block.question.purpose ?? "opinion") !== "opinion" ||
        (block.question.confidence ?? "off") !== "off" ||
        block.question.basePoints !== 0 ||
        (block.question.delivery ?? "main") !== "main" ||
        block.question.linkedRecheckQuestionId ||
        block.question.choices?.some((choice) => choice.isCorrect)
      ) {
        ctx.addIssue({
          code: "custom",
          message:
            "Presentation opinions must be unscored, have no correct answers or confidence, and cannot link rechecks",
          path: ["blocks", blockIndex, "question"],
        });
      }
    }
    const questionUuidConflict = recordPresentationLogicalId(
      logicalQuestionIds,
      block.question.id,
      opinionFormat || presentation.schemaVersion >= 12,
    );
    if (questionIds.has(block.question.id) || questionUuidConflict) {
      ctx.addIssue({
        code: "custom",
        message: "Every presentation question needs a unique ID",
        path: ["blocks", blockIndex, "question", "id"],
      });
    }
    questionIds.set(block.question.id, { ...block.question, blockIndex });
    for (const [choiceIndex, choice] of (block.question.choices ?? []).entries()) {
      const choiceUuidConflict = recordPresentationLogicalId(
        logicalChoiceIds,
        choice.id,
        opinionFormat || presentation.schemaVersion >= 12,
      );
      if (choiceIds.has(choice.id) || choiceUuidConflict) {
        ctx.addIssue({
          code: "custom",
          message: "Every answer choice needs a unique ID",
          path: ["blocks", blockIndex, "question", "choices", choiceIndex, "id"],
        });
      }
      choiceIds.add(choice.id);
    }
  }
  if (
    presentation.blocks.filter(
      (block) => block.kind === "question" && isTextOpinionQuestion(block.question),
    ).length > TEXT_RESPONSE_MAX_QUESTIONS
  ) {
    ctx.addIssue({
      code: "custom",
      message: "A Presentation supports at most ten text opinion checkpoints",
      path: ["blocks"],
    });
  }
  if (!publishReady) return;
  const linkedSources = new Map<string, number[]>();
  for (const [blockIndex, block] of presentation.blocks.entries()) {
    if (block.kind !== "question" || !block.question.linkedRecheckQuestionId) continue;
    const linked = questionIds.get(block.question.linkedRecheckQuestionId);
    if (!linked || (linked.delivery ?? "main") !== "recheck") {
      ctx.addIssue({
        code: "custom",
        message: "Linked recheck must reference a recheck question in this presentation",
        path: ["blocks", blockIndex, "question", "linkedRecheckQuestionId"],
      });
      continue;
    }
    if (linked.blockIndex <= blockIndex) {
      ctx.addIssue({
        code: "custom",
        message: "Place the linked recheck after its diagnostic question",
        path: ["blocks", blockIndex, "question", "linkedRecheckQuestionId"],
      });
    }
    const sources = linkedSources.get(block.question.linkedRecheckQuestionId) ?? [];
    sources.push(blockIndex);
    linkedSources.set(block.question.linkedRecheckQuestionId, sources);
  }
  for (const [questionId, question] of questionIds) {
    if ((question.delivery ?? "main") !== "recheck") continue;
    const sources = linkedSources.get(questionId) ?? [];
    if (sources.length === 0) {
      ctx.addIssue({
        code: "custom",
        message: "Every recheck must be linked from one earlier diagnostic question",
        path: ["blocks", question.blockIndex, "question", "delivery"],
      });
    }
    for (const sharedSourceIndex of sources.slice(1)) {
      ctx.addIssue({
        code: "custom",
        message: "A recheck cannot be shared by multiple diagnostic questions",
        path: ["blocks", sharedSourceIndex, "question", "linkedRecheckQuestionId"],
      });
    }
  }
}

function applyPresentationRecoveryPackRules(
  presentation: {
    schemaVersion: 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18;
    recoveryPackInsertions?: RecoveryPackInsertion[];
  },
  ctx: z.RefinementCtx,
) {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: "custom", path, message });
  if (presentation.schemaVersion === 2) {
    // v2 already retained question-level Pack provenance through shared Question contracts and
    // Round imports. Only the new complete, frozen insertion baselines require embedded v3.
    if (presentation.recoveryPackInsertions?.length) {
      issue(["schemaVersion"], "Recovery Pack baselines require Presentation schema version 3");
    }
    return;
  }

  const insertionIds = new Set<string>();
  const destinationIds = new Set<string>();
  for (const [index, insertion] of (presentation.recoveryPackInsertions ?? []).entries()) {
    const path = ["recoveryPackInsertions", index];
    if (insertionIds.has(insertion.id)) {
      issue([...path, "id"], "Recovery Pack insertion IDs must be unique");
    }
    insertionIds.add(insertion.id);
    for (const field of ["diagnosticQuestionId", "recheckQuestionId"] as const) {
      const id = insertion[field];
      if (destinationIds.has(id)) {
        issue([...path, field], "Recovery Pack destination questions must be distinct");
      }
      destinationIds.add(id);
    }
  }
}

/** Leave room for the mutation envelope under the existing 4 MB request limit. */
export const PRESENTATION_NATIVE_DOCUMENT_MAX_BYTES = 3 * 1024 * 1024;

function applyPresentationSceneRules(
  presentation: {
    schemaVersion: 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18;
    blocks: Array<{
      kind: string;
      scene?: { schemaVersion: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 };
      hidden?: true;
    }>;
  },
  ctx: z.RefinementCtx,
  published = false,
) {
  for (const [index, block] of presentation.blocks.entries()) {
    if (block.kind === "content" && block.hidden) {
      if (presentation.schemaVersion < 6) {
        ctx.addIssue({
          code: "custom",
          path: ["blocks", index, "hidden"],
          message: "Hidden slides require Presentation schema version 6",
        });
      }
      if (published) {
        ctx.addIssue({
          code: "custom",
          path: ["blocks", index, "hidden"],
          message: "Exclude hidden slides before freezing published content",
        });
      }
    }
    if (block.kind === "content" && block.scene && presentation.schemaVersion < 4) {
      ctx.addIssue({
        code: "custom",
        path: ["blocks", index, "scene"],
        message: "Native scenes require Presentation schema version 4 or later",
      });
    }
    if (
      block.kind === "content" &&
      block.scene?.schemaVersion === PRESENTATION_STYLED_SCENE_SCHEMA_VERSION &&
      presentation.schemaVersion < PRESENTATION_STYLED_DOCUMENT_SCHEMA_VERSION
    )
      ctx.addIssue({
        code: "custom",
        path: ["blocks", index, "scene"],
        message: "Styled scenes require Presentation schema version 18",
      });
    if (
      block.kind === "content" &&
      block.scene?.schemaVersion === PRESENTATION_MOTION_BACKGROUND_SCENE_SCHEMA_VERSION &&
      presentation.schemaVersion < PRESENTATION_MOTION_BACKGROUND_DOCUMENT_SCHEMA_VERSION
    )
      ctx.addIssue({
        code: "custom",
        path: ["blocks", index, "scene"],
        message: "Motion background scenes require Presentation schema version 17",
      });
    if (
      block.kind === "content" &&
      block.scene?.schemaVersion === 7 &&
      presentation.schemaVersion < PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION
    )
      ctx.addIssue({
        code: "custom",
        path: ["blocks", index, "scene"],
        message: "Text language scenes require Presentation schema version 16",
      });
    if (
      block.kind === "content" &&
      block.scene?.schemaVersion === 2 &&
      presentation.schemaVersion < 5
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["blocks", index, "scene"],
        message: "Formatted scenes require Presentation schema version 5",
      });
    }
    if (
      block.kind === "content" &&
      block.scene?.schemaVersion === 3 &&
      presentation.schemaVersion < 7
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["blocks", index, "scene"],
        message: "Designed scenes require Presentation schema version 7",
      });
    }
    if (
      block.kind === "content" &&
      block.scene?.schemaVersion === 5 &&
      presentation.schemaVersion < 11
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["blocks", index, "scene"],
        message: "Interactive scenes require Presentation schema version 11",
      });
    }
    if (
      block.kind === "content" &&
      block.scene?.schemaVersion === 4 &&
      presentation.schemaVersion < 8
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["blocks", index, "scene"],
        message: "Composed scenes require Presentation schema version 8",
      });
    }
  }
  if (
    published &&
    presentation.schemaVersion >= 6 &&
    !presentation.blocks.some((block) => block.kind !== "content" || !block.hidden)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["blocks"],
      message: "Show a slide or add an activity before publishing",
    });
  }
  if (
    presentation.schemaVersion >= 4 &&
    new TextEncoder().encode(JSON.stringify(presentation)).byteLength >
      PRESENTATION_NATIVE_DOCUMENT_MAX_BYTES
  ) {
    ctx.addIssue({
      code: "custom",
      message: "This native Presentation exceeds its 3 MiB UTF-8 JSON budget",
    });
  }
}

/** Optional grouping never changes the canonical block sequence. */
export const PresentationSectionSchema = z
  .object({
    id: z.string().uuid(),
    title: z
      .string()
      .trim()
      .max(120)
      .refine(
        (value) =>
          Array.from(value).every(
            (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127,
          ),
        "Use plain section text",
      ),
    blockIds: z.array(z.string().uuid()).max(200),
  })
  .strict();
export type PresentationSection = z.infer<typeof PresentationSectionSchema>;

function applyPresentationSectionRules(
  presentation: {
    schemaVersion: number;
    blocks: Array<{ id: string }>;
    sections?: PresentationSection[];
  },
  ctx: z.RefinementCtx,
  published = false,
) {
  if (
    presentation.schemaVersion >= 12 &&
    new Set(presentation.blocks.map((block) => block.id.toLowerCase())).size !==
      presentation.blocks.length
  )
    ctx.addIssue({
      code: "custom",
      path: ["blocks"],
      message: "Navigation block IDs must be unique UUIDs",
    });
  if (presentation.sections === undefined) return;
  if (presentation.schemaVersion < 12)
    ctx.addIssue({
      code: "custom",
      path: ["sections"],
      message: "Sections require Presentation schema version 12 or later",
    });
  const ids = new Set<string>();
  const members = new Set<string>();
  const blocks = new Set(presentation.blocks.map((block) => block.id.toLowerCase()));
  presentation.sections.forEach((section, index) => {
    if (ids.has(section.id.toLowerCase()))
      ctx.addIssue({
        code: "custom",
        path: ["sections", index, "id"],
        message: "Section IDs must be unique",
      });
    ids.add(section.id.toLowerCase());
    if (published && (!section.title.trim() || !section.blockIds.length))
      ctx.addIssue({
        code: "custom",
        path: ["sections", index],
        message: "Published sections need a title and at least one block",
      });
    section.blockIds.forEach((id, member) => {
      if (!blocks.has(id.toLowerCase()) || members.has(id.toLowerCase()))
        ctx.addIssue({
          code: "custom",
          path: ["sections", index, "blockIds", member],
          message: "A section block must exist and belong to only one section",
        });
      members.add(id.toLowerCase());
    });
  });
}

function applyPresentationAdvancedInteractions(
  presentation: {
    schemaVersion: number;
    blocks: Array<{
      id: string;
      kind: string;
      hidden?: true;
      scene?: { schemaVersion: number; nodes: PresentationSceneNode[] };
      question?: {
        type?: QuestionType;
        delivery?: QuestionDelivery;
        linkedRecheckQuestionId?: string | null;
        choices?: Array<{ id: string }>;
      };
      branches?: PresentationBranch[];
    }>;
  },
  ctx: z.RefinementCtx,
  published = false,
) {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: "custom", path, message });
  const byId = new Map(
    presentation.blocks.map((block, index) => [block.id.toLowerCase(), { block, index }]),
  );
  const pairs = presentation.blocks.flatMap((block, index) => {
    const linked = block.question?.linkedRecheckQuestionId;
    const recheck = linked
      ? presentation.blocks.findIndex(
          (target) => target.question && "id" in target.question && target.question.id === linked,
        )
      : -1;
    return recheck > index ? [{ source: index, recheck }] : [];
  });
  const targetValid = (id: string | null, sourceIndex: number, forward: boolean) => {
    const target = id ? byId.get(id.toLowerCase()) : undefined;
    return Boolean(
      target &&
      !target.block.hidden &&
      target.index !== sourceIndex &&
      (!forward || target.index > sourceIndex) &&
      target.block.question?.delivery !== "recheck" &&
      !pairs.some((pair) => target.index > pair.source && target.index < pair.recheck),
    );
  };
  const branchIds = new Set<string>();
  let broadcastCount = 0;
  presentation.blocks.forEach((block, index) => {
    const advanced = (block.scene?.schemaVersion ?? 0) >= 6 || block.branches !== undefined;
    if (advanced && presentation.schemaVersion < 13)
      issue(["blocks", index], "Advanced interactions require Presentation schema version 13");
    block.scene?.nodes.forEach((node, nodeIndex) => {
      if (node.type === "reveal" && node.scope === "broadcast") broadcastCount++;
      if (published && node.type === "navigation" && !targetValid(node.targetBlockId, index, false))
        issue(
          ["blocks", index, "scene", "nodes", nodeIndex, "targetBlockId"],
          "Choose an existing visible target outside linked rechecks",
        );
    });
    if (!block.branches) return;
    const question = block.question;
    if (!question || (question.delivery ?? "main") !== "main" || question.linkedRecheckQuestionId)
      issue(["blocks", index, "branches"], "Branches require an unlinked main checkpoint");
    block.branches.forEach((branch, branchIndex) => {
      const path = ["blocks", index, "branches", branchIndex];
      if (branchIds.has(branch.id.toLowerCase()))
        issue([...path, "id"], "Branch IDs must be unique");
      branchIds.add(branch.id.toLowerCase());
      if (published && (!branch.label.trim() || !targetValid(branch.targetBlockId, index, true)))
        issue(
          path,
          "Published branches need a label and a forward visible target outside linked rechecks",
        );
      if (branch.condition.kind === "choice_share") {
        const choiceId = branch.condition.choiceId;
        if (
          !question?.type ||
          !["single_select", "true_false", "multi_select", "poll"].includes(question.type) ||
          !question.choices?.some((choice) => choice.id.toLowerCase() === choiceId.toLowerCase())
        )
          issue([...path, "condition"], "Choose an answer in a supported choice checkpoint");
      } else if (!question?.type || !questionTypeDefinition(question.type).scored)
        issue([...path, "condition"], "Correct-answer branches require a scored checkpoint");
    });
  });
  if (broadcastCount > 200)
    issue(["blocks"], "A Presentation supports at most 200 broadcast reveal nodes");
}

function applyPresentationSpatialRules(
  presentation: {
    schemaVersion: number;
    blocks: Array<{ id: string }>;
    spatial?: z.infer<typeof PresentationSpatialLayoutSchema>;
  },
  ctx: z.RefinementCtx,
) {
  if (presentation.spatial === undefined) return;
  if (presentation.schemaVersion < 14)
    ctx.addIssue({
      code: "custom",
      path: ["spatial"],
      message: "Spatial layout requires Presentation schema version 14",
    });
  const ids = new Set(presentation.blocks.map((block) => block.id.toLowerCase()));
  presentation.spatial.frames.forEach((frame, index) => {
    if (!ids.has(frame.blockId.toLowerCase()))
      ctx.addIssue({
        code: "custom",
        path: ["spatial", "frames", index, "blockId"],
        message: "Spatial frames reference an existing presentation block",
      });
  });
}

function applyPresentationTextAssistanceRules(
  presentation: {
    schemaVersion: number;
    blocks: Array<{ kind: string; textAssistance?: { operation: string } }>;
  },
  context: z.RefinementCtx,
) {
  for (const [index, block] of presentation.blocks.entries()) {
    if (block.textAssistance?.operation === "translate" && presentation.schemaVersion < 16)
      context.addIssue({
        code: "custom",
        path: ["blocks", index, "textAssistance"],
        message: "Translation provenance requires Presentation schema version 16",
      });
    if (block.textAssistance !== undefined && presentation.schemaVersion < 15)
      context.addIssue({
        code: "custom",
        path: ["blocks", index, "textAssistance"],
        message: "AI text edit provenance requires Presentation schema version 15",
      });
  }
}

const LegacyPresentationSlideTransitionSchema = z.enum(["rise", "fade", "none"]);
export const PresentationSlideTransitionSchema = z.enum(["rise", "fade", "slide", "none"]);
export type PresentationSlideTransition = z.infer<typeof PresentationSlideTransitionSchema>;

const AuthoredPresentationSlideTransitionSchema = z.object({
  slideTransition: LegacyPresentationSlideTransitionSchema.optional(),
  // Older readers strip this field and fall back to Rise.
  slideTransitionEffect: z.literal("slide").optional(),
});

type AuthoredPresentationSlideTransition = z.infer<
  typeof AuthoredPresentationSlideTransitionSchema
>;

export function authoredPresentationSlideTransition(
  fields: AuthoredPresentationSlideTransition,
): PresentationSlideTransition | undefined {
  return fields.slideTransitionEffect ?? fields.slideTransition;
}

function validatePresentationSlideTransition(
  fields: AuthoredPresentationSlideTransition,
  context: z.RefinementCtx,
) {
  if (fields.slideTransition !== undefined && fields.slideTransitionEffect !== undefined) {
    context.addIssue({
      code: "custom",
      path: ["slideTransitionEffect"],
      message: "Choose one Stage transition",
    });
  }
}

export const PresentationDraftSchema = z
  .object({
    title: z.string().trim().max(160),
    description: z.string().trim().max(1_000).default(""),
    experiencePreset: ExperiencePresetRefSchema.default({ id: "focus", version: 1 }),
    schemaVersion: z
      .union([
        z.literal(2),
        z.literal(3),
        z.literal(4),
        z.literal(5),
        z.literal(6),
        z.literal(7),
        z.literal(8),
        z.literal(9),
        z.literal(10),
        z.literal(11),
        z.literal(12),
        z.literal(13),
        z.literal(14),
        z.literal(15),
        z.literal(16),
        z.literal(PRESENTATION_MOTION_BACKGROUND_DOCUMENT_SCHEMA_VERSION),
        z.literal(PRESENTATION_STYLED_DOCUMENT_SCHEMA_VERSION),
      ])
      .default(2),
    sourceDisclosure: PresentationSourceDisclosureSchema.optional(),
    blocks: z.array(PresentationBlockDraftSchema).max(200),
    sections: z.array(PresentationSectionSchema).max(50).optional(),
    spatial: PresentationSpatialLayoutSchema.optional(),
    recoveryPackInsertions: z.array(RecoveryPackInsertionSchema).max(100).optional(),
    // The stage supplies the default so retained drafts and mutation hashes stay unchanged.
    ...AuthoredPresentationSlideTransitionSchema.shape,
  })
  .superRefine((presentation, ctx) => {
    validatePresentationSlideTransition(presentation, ctx);
    applyPresentationTopology(presentation, ctx, false);
    applyPresentationSectionRules(presentation, ctx);
    applyPresentationSpatialRules(presentation, ctx);
    applyPresentationAdvancedInteractions(presentation, ctx);
    applyPresentationRecoveryPackRules(presentation, ctx);
    applyPresentationSceneRules(presentation, ctx);
    applyPresentationTextAssistanceRules(presentation, ctx);
  });
export type PresentationDraft = z.infer<typeof PresentationDraftSchema>;

/**
 * Compile a validated authoring draft into its visible publication candidate. Hidden source
 * slides stay in drafts/history, while immutable live content cannot carry them or their media.
 * Run PresentationContentSchema on the result; preparation does not replace publication checks.
 */
export function preparePresentationPublication(draft: PresentationDraft): PresentationDraft {
  const blocks = draft.blocks.filter((block) => block.kind !== "content" || !block.hidden);
  const visibleIds = new Set(blocks.map((block) => block.id.toLowerCase()));
  const sections = draft.sections
    ?.map((section) => ({
      ...section,
      blockIds: section.blockIds.filter((id) => visibleIds.has(id.toLowerCase())),
    }))
    .filter((section) => section.blockIds.length);
  const spatial =
    draft.spatial === undefined
      ? undefined
      : {
          ...draft.spatial,
          frames: draft.spatial.frames.filter((frame) =>
            visibleIds.has(frame.blockId.toLowerCase()),
          ),
        };
  return blocks.length === draft.blocks.length &&
    JSON.stringify(sections) === JSON.stringify(draft.sections) &&
    JSON.stringify(spatial) === JSON.stringify(draft.spatial)
    ? draft
    : {
        ...draft,
        blocks,
        ...(sections === undefined ? {} : { sections }),
        ...(spatial === undefined ? {} : { spatial }),
      };
}

export const PresentationContentSchema = z
  .object({
    title: z.string().trim().min(1, "Enter a presentation title").max(160),
    description: z.string().trim().max(1_000).default(""),
    experiencePreset: ExperiencePresetRefSchema.default({ id: "focus", version: 1 }),
    schemaVersion: z.union([
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
      z.literal(6),
      z.literal(7),
      z.literal(8),
      z.literal(9),
      z.literal(10),
      z.literal(11),
      z.literal(12),
      z.literal(13),
      z.literal(14),
      z.literal(15),
      z.literal(16),
      z.literal(PRESENTATION_MOTION_BACKGROUND_DOCUMENT_SCHEMA_VERSION),
      z.literal(PRESENTATION_STYLED_DOCUMENT_SCHEMA_VERSION),
    ]),
    sourceDisclosure: PresentationSourceDisclosureSchema.optional(),
    blocks: z.array(PresentationBlockSchema).min(1).max(200),
    sections: z.array(PresentationSectionSchema).max(50).optional(),
    spatial: PresentationSpatialLayoutSchema.optional(),
    recoveryPackInsertions: z.array(RecoveryPackInsertionSchema).max(100).optional(),
    liveQuickCheck: PresentationLiveQuickCheckSchema.optional(),
    livePublishedQuestions: z
      .array(PresentationLivePublishedQuestionSchema)
      .min(1)
      .max(100)
      .optional(),
    ...AuthoredPresentationSlideTransitionSchema.shape,
  })
  .superRefine((presentation, ctx) => {
    validatePresentationSlideTransition(presentation, ctx);
    applyPresentationTopology(presentation, ctx, true);
    applyPresentationSectionRules(presentation, ctx, true);
    applyPresentationSpatialRules(presentation, ctx);
    applyPresentationAdvancedInteractions(presentation, ctx, true);
    applyPresentationRecoveryPackRules(presentation, ctx);
    applyPresentationSceneRules(presentation, ctx, true);
    applyPresentationTextAssistanceRules(presentation, ctx);
    const liveCommandIds = new Set<string>();
    const liveBlockIds = new Set<string>();
    for (const [index, insertion] of (presentation.livePublishedQuestions ?? []).entries()) {
      const block = presentation.blocks.find((candidate) => candidate.id === insertion.blockId);
      if (
        liveCommandIds.has(insertion.commandId) ||
        liveBlockIds.has(insertion.blockId) ||
        insertion.commandId === presentation.liveQuickCheck?.commandId ||
        insertion.blockId === presentation.liveQuickCheck?.blockId ||
        presentation.recoveryPackInsertions?.some((pack) => pack.id === insertion.commandId) ||
        block?.kind !== "question" ||
        (block.question.delivery ?? "main") !== "main" ||
        block.question.mediaId !== null ||
        block.question.linkedRecheckQuestionId ||
        block.question.recoveryPackSource ||
        block.provenance?.sourceQuizVersionId !== insertion.sourceQuizVersionId ||
        block.provenance.sourceQuestionId !== insertion.sourceQuestionId
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["livePublishedQuestions", index],
          message:
            "Live published questions require unique insertions and matching standalone text-only provenance",
        });
      }
      liveCommandIds.add(insertion.commandId);
      liveBlockIds.add(insertion.blockId);
    }
    if (presentation.liveQuickCheck) {
      const block = presentation.blocks.find(
        (candidate) => candidate.id === presentation.liveQuickCheck!.blockId,
      );
      if (
        block?.kind !== "question" ||
        block.question.type !== "poll" ||
        block.question.purpose !== "opinion" ||
        block.question.confidence !== "off" ||
        block.question.delivery !== "main" ||
        block.question.basePoints !== 0 ||
        block.question.linkedRecheckQuestionId !== null ||
        block.question.conceptKeys?.length ||
        block.question.explanation !== "" ||
        block.question.mediaId !== null ||
        block.question.mediaAlt !== null ||
        block.question.recoveryPackSource ||
        block.question.sourceCitations?.length ||
        block.provenance ||
        block.sourceDisclosure ||
        block.citations?.length ||
        block.question.choices.some(
          (choice) => choice.isCorrect || choice.feedback || choice.misconceptionKey,
        ) ||
        !PresentationQuickCheckInputSchema.safeParse({
          prompt: block.question.prompt,
          choices: block.question.choices.map((choice) => choice.label),
          timeLimitSeconds: block.question.timeLimitSeconds,
        }).success
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["liveQuickCheck"],
          message: "A session-only Quick Check must reference one plain, unscored opinion poll",
        });
      }
    }
    // Content-only decks are publishable. A deck that includes questions still needs a main
    // checkpoint, in addition to the unchanged linked-recheck topology validated above.
    if (
      presentation.blocks.some((block) => block.kind === "question") &&
      !presentation.blocks.some(
        (block) => block.kind === "question" && (block.question.delivery ?? "main") === "main",
      )
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Add at least one main interactive question before publishing",
        path: ["blocks"],
      });
    }
  });
export type PresentationContent = z.infer<typeof PresentationContentSchema>;

const legacyRegionByLayout = {
  title: "middle_center",
  title_body: "middle_center",
  media: "top_center",
  quote: "middle_center",
  section: "middle_center",
  callout: "top_center",
} as const;

/** Shared by persisted artifacts and browser recovery; current version metadata is retained. */
export function migratePresentationV1(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const presentation = value as { blocks?: unknown; [key: string]: unknown };
  if (
    presentation.schemaVersion === 3 ||
    presentation.schemaVersion === 4 ||
    presentation.schemaVersion === 5 ||
    presentation.schemaVersion === 6 ||
    presentation.schemaVersion === 7 ||
    presentation.schemaVersion === 8 ||
    presentation.schemaVersion === 9 ||
    presentation.schemaVersion === 10 ||
    presentation.schemaVersion === 11 ||
    presentation.schemaVersion === 12 ||
    presentation.schemaVersion === 13 ||
    presentation.schemaVersion === 14 ||
    (typeof presentation.schemaVersion === "number" && presentation.schemaVersion > 14)
  )
    return presentation;
  if (!Array.isArray(presentation.blocks)) return { ...presentation, schemaVersion: 2 };
  return {
    ...presentation,
    schemaVersion: 2,
    blocks: presentation.blocks.map((rawBlock) => {
      if (!rawBlock || typeof rawBlock !== "object" || Array.isArray(rawBlock)) return rawBlock;
      const block = rawBlock as {
        id?: unknown;
        kind?: unknown;
        layout?: unknown;
        title?: unknown;
        body?: unknown;
        [key: string]: unknown;
      };
      if (block.kind !== "content" || "textElements" in block) return rawBlock;
      const layout =
        typeof block.layout === "string" && block.layout in legacyRegionByLayout
          ? (block.layout as keyof typeof legacyRegionByLayout)
          : "title_body";
      const blockId = typeof block.id === "string" ? block.id : "legacy-slide";
      const title = typeof block.title === "string" ? block.title : "";
      const body = typeof block.body === "string" ? block.body : "";
      const retained = { ...block };
      delete retained.title;
      delete retained.body;
      const bodyRegion =
        layout === "title_body" || layout === "media" || layout === "callout"
          ? "middle_center"
          : "bottom_center";
      return {
        ...retained,
        textElements: [
          {
            id: `${blockId}:title`,
            role: "title",
            text: title,
            region: legacyRegionByLayout[layout],
            order: 0,
          },
          {
            id: `${blockId}:body`,
            role: "body",
            text: body,
            region: bodyRegion,
            order: bodyRegion === legacyRegionByLayout[layout] ? 1 : 0,
          },
        ],
      };
    }),
  };
}

export const CreatePresentationSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(1_000).default(""),
    initialSlide: z.enum(["native", "classic"]).optional(),
    creationRequestId: z.string().uuid().toLowerCase().optional(),
    creationContext: z
      .object({
        actorId: z.string().uuid().toLowerCase(),
        workspaceId: z.string().uuid().toLowerCase(),
      })
      .strict()
      .optional(),
  })
  .superRefine((request, context) => {
    if ((request.creationRequestId !== undefined) !== (request.creationContext !== undefined))
      context.addIssue({
        code: "custom",
        path: ["creationContext"],
        message: "A stable creation request requires its account and workspace context",
      });
  });

/** Dedicated route contract: older HTTP runtimes cannot silently ignore stable creation fields. */
export const CreateOutlinePresentationSchema = z
  .object({
    title: CreatePresentationSchema.shape.title,
    description: CreatePresentationSchema.shape.description,
    initialSlide: z.literal("native"),
    creationRequestId: CreatePresentationSchema.shape.creationRequestId.unwrap(),
    creationContext: CreatePresentationSchema.shape.creationContext.unwrap(),
  })
  .strict();

export const ReviewedBriefPresentationSlideSchema = z.strictObject({
  title: CreatePresentationSchema.shape.title.refine(roundBriefDraftText),
  body: z.string().trim().min(1).max(roundBriefLimits.objective).refine(roundBriefDraftText),
  speakerNotes: z.string().trim().max(2_000).refine(roundBriefDraftText),
});
export type ReviewedBriefPresentationSlide = z.infer<typeof ReviewedBriefPresentationSlideSchema>;

/** The draft request carries the reviewed copy, language, and selected slides. */
export const CreateReviewedBriefPresentationSchema = CreateOutlinePresentationSchema.omit({
  initialSlide: true,
}).extend({
  title: CreatePresentationSchema.shape.title.refine(roundBriefDraftText),
  description: CreatePresentationSchema.shape.description.refine(roundBriefDraftText),
  language: SupportedLocaleSchema,
  reviewed: z.literal(true),
  slides: z.array(ReviewedBriefPresentationSlideSchema).min(1).max(3),
});
export type CreateReviewedBriefPresentation = z.infer<typeof CreateReviewedBriefPresentationSchema>;

const reviewedBriefLanguages = {
  "en-CA": "en",
  "fr-FR": "fr",
  "de-DE": "de",
  "es-ES": "es",
  "it-IT": "it",
  "pt-PT": "pt",
  "ja-JP": "ja",
  "ko-KR": "ko",
  "zh-CN": "zh-Hans",
  "zh-TW": "zh-Hant",
} as const satisfies Record<SupportedLocale, PresentationTextLanguage>;

/** Use the same native layout and reading order in review and in the saved draft. */
export function createReviewedBriefPresentationScene(
  { title, body }: Pick<ReviewedBriefPresentationSlide, "title" | "body">,
  titleId: string,
  bodyId: string,
  language: SupportedLocale,
  visual?:
    | { chart: SourcePresentationBriefChart; chartId: string }
    | { diagram: SourcePresentationBriefDiagram; diagramId: () => string },
) {
  const scene = createPresentationDesignScene(titleId, bodyId);
  const visualNodes = !visual
    ? []
    : "chart" in visual
      ? [createReviewedBriefPresentationChartNode(visual.chart, visual.chartId)]
      : createReviewedBriefPresentationDiagramNodes(visual.diagram, visual.diagramId);
  const bodyWidth = visual && "diagram" in visual ? 37 : 31;
  const textNodes = scene.nodes.map((node) => {
    if (node.type !== "text") return node;
    const titleNode = node.role === "title";
    return {
      ...node,
      text: titleNode ? title : body,
      lang: reviewedBriefLanguages[language],
      ...(visual && !titleNode ? { frame: { x: 7, y: 31, width: bodyWidth, height: 62 } } : {}),
    };
  });
  return {
    ...scene,
    schemaVersion: PRESENTATION_LANGUAGE_SCENE_SCHEMA_VERSION,
    nodes: [...textNodes, ...visualNodes],
    readingOrder: [...scene.readingOrder, ...visualNodes.map(({ id }) => id)],
  };
}

const SourcePresentationBriefInteractionSchema = z.strictObject({
  prompt: z.string().trim().min(1).max(240).refine(roundBriefDraftText),
  choices: z
    .array(z.string().trim().min(1).max(80).refine(roundBriefDraftText))
    .min(2)
    .max(4)
    .refine(
      (choices) =>
        new Set(
          choices.map((choice) => choice.normalize("NFKC").replace(/\s+/gu, " ").toLowerCase()),
        ).size === choices.length,
      "Use distinct poll choices",
    ),
});
const SourcePresentationBriefSlideSchema = ReviewedBriefPresentationSlideSchema.extend({
  speakerNotes: ReviewedBriefPresentationSlideSchema.shape.speakerNotes.max(400),
  citations: z.array(SourceBriefCitationSchema).max(2),
  interaction: SourcePresentationBriefInteractionSchema.optional(),
  chart: SourcePresentationBriefChartSchema.optional(),
  diagram: SourcePresentationBriefDiagramSchema.optional(),
});

/** Change only the slide bounds, preserving the format's slide shape and refinements. */
export function extendedPresentationBriefModelOutput<Slide extends z.ZodType>(
  schema: z.ZodObject<{ slides: z.ZodArray<Slide> }>,
) {
  const { min, max } = presentationBriefSlideLimits.extended;
  return schema.safeExtend({ slides: z.array(schema.shape.slides.element).min(min).max(max) });
}

const SourcePresentationBriefModelSlideSchema = SourcePresentationBriefSlideSchema.omit({
  chart: true,
  diagram: true,
}).extend({
  citations: z.array(SourceBriefModelCitationSchema).min(1).max(2),
});
export const SourcePresentationBriefModelOutputSchema = z.strictObject({
  slides: z
    .array(SourcePresentationBriefModelSlideSchema)
    .min(1)
    .max(presentationBriefSlideLimits.standard.max),
});

export const SourcePresentationBriefSlidesOnlyModelOutputSchema = z.strictObject({
  slides: z
    .array(SourcePresentationBriefModelSlideSchema.omit({ interaction: true }))
    .min(1)
    .max(presentationBriefSlideLimits.standard.max),
});

const SourcePresentationBriefChartModelSlideSchema = SourcePresentationBriefModelSlideSchema.extend(
  {
    chartSourceId: SourcePresentationBriefChartSourceIdSchema.nullable(),
  },
);

function proposesAtMostOneChart({ slides }: { slides: { chartSourceId: string | null }[] }) {
  return slides.filter(({ chartSourceId }) => chartSourceId !== null).length <= 1;
}

export const SourcePresentationBriefChartModelOutputSchema = z
  .strictObject({
    slides: z
      .array(SourcePresentationBriefChartModelSlideSchema)
      .min(1)
      .max(presentationBriefSlideLimits.standard.max),
  })
  .refine(proposesAtMostOneChart, { path: ["slides"], message: "Propose at most one chart" });

export const SourcePresentationBriefChartSlidesOnlyModelOutputSchema = z
  .strictObject({
    slides: z
      .array(SourcePresentationBriefChartModelSlideSchema.omit({ interaction: true }))
      .min(1)
      .max(presentationBriefSlideLimits.standard.max),
  })
  .refine(proposesAtMostOneChart, { path: ["slides"], message: "Propose at most one chart" });

const PromptPresentationBriefModelSlideSchema = SourcePresentationBriefModelSlideSchema.omit({
  citations: true,
});
export const PromptPresentationBriefModelOutputSchema = z.strictObject({
  slides: z
    .array(PromptPresentationBriefModelSlideSchema)
    .min(1)
    .max(presentationBriefSlideLimits.standard.max),
});
export const PromptPresentationBriefSlidesOnlyModelOutputSchema = z.strictObject({
  slides: z
    .array(PromptPresentationBriefModelSlideSchema.omit({ interaction: true }))
    .min(1)
    .max(presentationBriefSlideLimits.standard.max),
});

function sourcePresentationBriefDiagramsMatchBasis({
  slides,
  basis,
}: {
  slides: z.infer<typeof SourcePresentationBriefSlideSchema>[];
  basis?: "reviewed-brief";
}) {
  const diagramSlides = slides.filter(({ diagram }) => diagram);
  return (
    diagramSlides.length <= (basis ? 0 : 1) &&
    diagramSlides.every(
      ({ chart, diagram, citations }) =>
        !chart &&
        diagram &&
        SourcePresentationBriefDiagramSchema.safeParse(diagram).success &&
        citations.some(
          ({ sourceId, locator, quote }) =>
            sourceId === diagram.sourceId &&
            locator === diagram.locator &&
            diagram.quote.includes(quote),
        ),
    )
  );
}

export const SourcePresentationBriefProposalSchema = z
  .strictObject({
    sourceDigest: AuthoringContentHashSchema,
    provider: z.string().trim().min(1).max(120).refine(roundBriefDraftText),
    model: z.string().trim().min(1).max(120).refine(roundBriefDraftText),
    slides: z
      .array(SourcePresentationBriefSlideSchema)
      .min(1)
      .max(presentationBriefSlideLimits.extended.max),
    basis: z.literal("reviewed-brief").optional(),
  })
  .refine(({ slides, basis }) => sourceBriefCitationsMatchBasis(slides, basis))
  .refine(({ slides, basis }) => slides.filter(({ chart }) => chart).length <= (basis ? 0 : 1), {
    path: ["slides"],
    message: "Offer at most one chart from reviewed sources",
  })
  .refine(sourcePresentationBriefDiagramsMatchBasis, {
    path: ["slides"],
    message: "Offer at most one diagram and cite its reviewed source. Use one visual per slide.",
  });
export type SourcePresentationBriefProposal = z.infer<typeof SourcePresentationBriefProposalSchema>;

type SourcePresentationSlide = SourcePresentationBriefProposal["slides"][number];
export type SourcePresentationBriefTheme = Extract<
  PresentationSceneDesign["theme"],
  "paper" | "ocean" | "sunset"
>;
type SourcePresentationVisual =
  { chart: SourcePresentationBriefChart } | { diagram: SourcePresentationBriefDiagram };
export type SourcePresentationBriefLayout =
  "opening" | "columns" | "focus" | "text" | "chart" | "diagram";

export function sourcePresentationBriefRecommendedTheme(
  slides: readonly SourcePresentationSlide[],
): SourcePresentationBriefTheme {
  if (slides.some(({ chart, diagram, citations }) => chart || diagram || citations.length))
    return "ocean";
  return slides.some(({ interaction }) => interaction) ? "sunset" : "paper";
}

function presentationBriefColumns(body: string) {
  const paragraphs = body.split(/\r?\n[\t ]*\r?\n/u);
  const lines = body.split(/\r?\n/u);
  const parts =
    paragraphs.length > 1
      ? paragraphs
      : lines.every((line) => /^\s*(?:[-*•]|\d{1,2}[.)、])\s+/u.test(line))
        ? lines
        : [];
  return parts.length >= 2 &&
    parts.length <= 3 &&
    parts.every((part) => part.trim() && part.length <= (parts.length === 3 ? 105 : 150))
    ? parts
    : [];
}

/** Native editable frames shared by the proposal preview, draft creation, and insertion. */
export function createSourcePresentationBriefSlideScene(
  slide: ReviewedBriefPresentationSlide,
  {
    index,
    slideCount,
    theme,
    language,
    visual,
    structureSlot,
    imageSlot,
    placeholderText,
  }: {
    index: number;
    slideCount: number;
    theme: SourcePresentationBriefTheme;
    language: SupportedLocale;
    visual?: SourcePresentationVisual;
    structureSlot?: PrivatePresentationTemplateStructureSlot;
    imageSlot?: PrivatePresentationTemplateImageSlot;
    placeholderText?: string;
  },
  id: () => string,
): { scene: PresentationSceneDraft; layout: SourcePresentationBriefLayout } {
  const titleId = id();
  const bodyId = id();
  const scene = createReviewedBriefPresentationScene(
    slide,
    titleId,
    bodyId,
    language,
    visual && ("chart" in visual ? { ...visual, chartId: id() } : { ...visual, diagramId: id }),
  );
  const design = { theme, font: "sans", spacing: "relaxed" } as const;
  if (imageSlot && !visual) {
    const imageId = id();
    const { frame, focalPoint } = imageSlot.image;
    const nodes = scene.nodes.map((node) =>
      node.type === "text" ? { ...node, frame: { ...imageSlot[node.role] } } : node,
    );
    return {
      scene: {
        ...scene,
        design,
        nodes: [
          ...nodes,
          {
            ...imageSlot.image,
            id: imageId,
            type: "image",
            frame: { ...frame },
            ...(focalPoint && { focalPoint: { ...focalPoint } }),
          },
        ],
        readingOrder: [...scene.readingOrder, imageId],
      },
      layout: "text",
    };
  }

  const visualLayout = visual ? ("chart" in visual ? "chart" : "diagram") : undefined;
  const diagramSteps =
    visual && "diagram" in visual
      ? parseSourcePresentationDiagram(visual.diagram.quote)?.length
      : undefined;
  if (
    structureSlot &&
    privatePresentationTemplateStructureSlotMatches(structureSlot, visualLayout, diagramSteps)
  ) {
    const { diagram } = structureSlot;
    let stepIndex = 0;
    let connectorIndex = 0;
    const nodes = scene.nodes.map((node) => {
      if (node.type === "text") return { ...node, frame: { ...structureSlot[node.role] } };
      if (node.type === "chart" && structureSlot.chart)
        return { ...node, frame: { ...structureSlot.chart } };
      if (diagram && node.type === "shape") {
        const frame = diagram.steps[stepIndex++];
        if (frame) return { ...node, frame: { ...frame } };
      }
      if (diagram && node.type === "connector") {
        const anchors = diagram.connectors[connectorIndex++];
        if (anchors)
          return {
            ...node,
            from: { ...node.from, anchor: anchors.from },
            to: { ...node.to, anchor: anchors.to },
          };
      }
      return node;
    });
    const { placeholder } = structureSlot;
    if (placeholder && placeholderText) {
      const placeholderId = id();
      nodes.push({
        id: placeholderId,
        type: "text",
        role: "body",
        text: placeholderText,
        frame: { ...placeholder.frame },
        lang: reviewedBriefLanguages[language],
      });
      return {
        scene: { ...scene, design, nodes, readingOrder: [...scene.readingOrder, placeholderId] },
        layout: "text",
      };
    }
    return { scene: { ...scene, design, nodes }, layout: visualLayout ?? "text" };
  }

  if (visualLayout) return { scene: { ...scene, design }, layout: visualLayout };

  const parts = presentationBriefColumns(slide.body);
  const short = slide.title.length <= 48 && slide.body.length <= 150 && !/[\r\n]/u.test(slide.body);
  const layout = parts.length
    ? "columns"
    : short && index === 0
      ? "opening"
      : short && index === slideCount - 1
        ? "focus"
        : "text";
  const nodes = scene.nodes.flatMap<PresentationSceneNode>((node) => {
    if (node.type !== "text") return [node];
    if (layout === "opening")
      return [
        {
          ...node,
          frame:
            node.role === "title"
              ? { x: 11, y: 23, width: 78, height: 31 }
              : { x: 11, y: 57, width: 72, height: 33 },
        },
      ];
    if (layout === "focus")
      return [
        {
          ...node,
          frame:
            node.role === "title"
              ? { x: 9, y: 30, width: 38, height: 50 }
              : { x: 52, y: 33, width: 40, height: 53 },
        },
      ];
    if (layout !== "columns" || node.role !== "body") return [node];
    const gap = 5;
    const width = (86 - gap * (parts.length - 1)) / parts.length;
    return parts.map((part, partIndex) => ({
      ...node,
      id: partIndex === 0 ? bodyId : id(),
      text: part,
      frame: { x: 7 + partIndex * (width + gap), y: 33, width, height: 59 },
    }));
  });
  return { scene: { ...scene, design, nodes, readingOrder: nodes.map(({ id }) => id) }, layout };
}

type SourcePresentationBriefSource = Pick<RoundBriefExcerptSection, "id" | "locator" | "text">;

export function isSourcePresentationBriefCatalogSafe(catalog: RoundBriefInputs) {
  return (
    RoundBriefInputsSchema.safeParse(catalog).success &&
    (!catalog.round || Boolean(catalog.round.title.trim())) &&
    (!catalog.starter || Boolean(catalog.starter.title.trim())) &&
    roundProposalStorageSafe(catalog)
  );
}

/** Only reviewed text reaches the model. The catalog namespace is reserved for server sources. */
export function sourcePresentationBriefSources(
  excerpts: readonly SourcePresentationBriefSource[],
  catalog?: RoundBriefInputs,
): SourcePresentationBriefSource[] {
  const sources = excerpts.map(({ id, locator, text }) => ({ id, locator, text }));
  const add = (id: string, locator: string, text?: string) => {
    if (text?.trim()) sources.push({ id: `catalog:${id}`, locator, text });
  };
  add("round:title", "Library Round title", catalog?.round?.title);
  add("round:description", "Library Round description", catalog?.round?.description);
  add("starter:title", "Built-in starter title", catalog?.starter?.title);
  add("starter:description", "Built-in starter description", catalog?.starter?.description);
  add("starter:audience", "Built-in starter audience", catalog?.starter?.audience);
  const duration = catalog?.starter?.durationMinutes;
  if (duration !== undefined)
    add("starter:duration", "Built-in starter duration (minutes)", String(duration));
  return sources;
}

export function sourcePresentationBriefExcerptsDigest(
  excerpts: readonly SourcePresentationBriefSource[],
) {
  const selection = sourcePresentationBriefSources(excerpts);
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(selection))));
}

export function sourcePresentationBriefSourceDigest(
  excerpts: readonly SourcePresentationBriefSource[],
  catalog?: RoundBriefInputs,
) {
  if (!catalog) return sourcePresentationBriefExcerptsDigest(excerpts);
  const selection = [
    "source-presentation-catalog-v1",
    RoundBriefCatalogRefsSchema.parse(roundBriefCatalogRefs(catalog)),
    sourcePresentationBriefSources(excerpts, catalog),
  ];
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(selection))));
}

// All sourced artifacts use the same approved catalog fields and source digest.
export const isSourceSurveyBriefCatalogSafe = isSourcePresentationBriefCatalogSafe;
export const sourceSurveyBriefSources = sourcePresentationBriefSources;
export const sourceSurveyBriefSourceDigest = sourcePresentationBriefSourceDigest;
export const isSourceIdeaBoardBriefCatalogSafe = isSourcePresentationBriefCatalogSafe;
export const sourceIdeaBoardBriefSources = sourcePresentationBriefSources;
export const sourceIdeaBoardBriefSourceDigest = sourcePresentationBriefSourceDigest;

export function presentationBriefProposalRevision(proposal: SourcePresentationBriefProposal) {
  const parsed = SourcePresentationBriefProposalSchema.parse(proposal);
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(parsed))));
}

const sourcePresentationBriefIndex = z
  .number()
  .int()
  .min(0)
  .max(presentationBriefSlideLimits.extended.max - 1);
const sourcePresentationBriefIndices = z
  .array(sourcePresentationBriefIndex)
  .max(presentationBriefSlideLimits.extended.max);
const SourcePresentationBriefSlideIndicesSchema = sourcePresentationBriefIndices
  .min(1)
  .refine((indices) => new Set(indices).size === indices.length, "Select each slide once");

const SourcePresentationBriefReviewSchema = z.strictObject({
  slideIndices: SourcePresentationBriefSlideIndicesSchema,
  interactionIndices: sourcePresentationBriefIndices
    .refine((indices) => new Set(indices).size === indices.length, "Approve each poll once")
    .optional(),
  chartSlideIndex: sourcePresentationBriefIndex.optional(),
  diagramSlideIndex: sourcePresentationBriefIndex.optional(),
});

function requireSourcePresentationBriefApprovals(
  {
    slideIndices,
    interactionIndices,
    chartSlideIndex,
    diagramSlideIndex,
  }: z.infer<typeof SourcePresentationBriefReviewSchema>,
  context: z.RefinementCtx,
) {
  if (interactionIndices?.some((index) => !slideIndices.includes(index)))
    context.addIssue({
      code: "custom",
      path: ["interactionIndices"],
      message: "Approve the slide before including its poll",
    });
  if (chartSlideIndex !== undefined && !slideIndices.includes(chartSlideIndex))
    context.addIssue({
      code: "custom",
      path: ["chartSlideIndex"],
      message: "Approve the slide before including its chart",
    });
  if (
    diagramSlideIndex !== undefined &&
    (!slideIndices.includes(diagramSlideIndex) || diagramSlideIndex === chartSlideIndex)
  )
    context.addIssue({
      code: "custom",
      path: ["diagramSlideIndex"],
      message: "Select the diagram’s slide and approve one visual on that slide",
    });
}
const SourcePresentationBriefSelectionSchema = SourcePresentationBriefReviewSchema.superRefine(
  requireSourcePresentationBriefApprovals,
);

const SourcePresentationBriefDraftSchema = SourcePresentationBriefReviewSchema.extend({
  creationRequestId: CreateOutlinePresentationSchema.shape.creationRequestId,
  creationContext: CreateOutlinePresentationSchema.shape.creationContext,
  jobId: AuthoringRequestIdSchema,
  proposalRevision: AuthoringContentHashSchema,
  reviewed: z.literal(true),
});
export const CreateSourcePresentationBriefDraftSchema = SourcePresentationBriefDraftSchema.extend({
  templateStyle: z.lazy(() => PrivatePresentationTemplateStyleRefSchema).optional(),
  templateStructure: z.lazy(() => PrivatePresentationTemplateStructureRefSchema).optional(),
  templateSections: z.lazy(() => PrivatePresentationTemplateSectionsRefSchema).optional(),
  templatePolls: z.lazy(() => PrivatePresentationTemplatePollsRefSchema).optional(),
  templateImages: z.lazy(() => PrivatePresentationTemplateImagesRefSchema).optional(),
  templateFills: z
    .array(
      z.strictObject({
        slideIndex: sourcePresentationBriefIndex,
        text: z.lazy(() => PrivatePresentationTemplateFillTextSchema),
      }),
    )
    .max(presentationBriefSlideLimits.extended.max)
    .optional(),
})
  .superRefine(requireSourcePresentationBriefApprovals)
  .refine(
    ({
      templateFills,
      templateStructure,
      templateImages,
      slideIndices,
      chartSlideIndex,
      diagramSlideIndex,
    }) =>
      !templateFills?.length ||
      (Boolean(templateStructure) &&
        new Set(templateFills.map(({ slideIndex }) => slideIndex)).size === templateFills.length &&
        templateFills.every(
          ({ slideIndex }) =>
            slideIndices.includes(slideIndex) &&
            slideIndex !== chartSlideIndex &&
            slideIndex !== diagramSlideIndex &&
            !templateImages?.slideIndices.includes(slideIndex),
        )),
    {
      path: ["templateFills"],
      message: "Fill each selected text-only template slide at most once",
    },
  )
  .refine(
    ({ templateStyle, templateStructure }) =>
      !templateStyle || !templateStructure || templateStyle.id === templateStructure.id,
    { path: ["templateStructure", "id"], message: "Use the same template for style and layout" },
  )
  .refine(
    ({ templateStyle, templateStructure, templateSections }) => {
      const templateId = templateStyle?.id ?? templateStructure?.id;
      return !templateSections || !templateId || templateSections.id === templateId;
    },
    { path: ["templateSections", "id"], message: "Use the same template for section grouping" },
  )
  .refine(
    ({ templateStyle, templateStructure, templateSections, templatePolls }) => {
      const templateId = templateStyle?.id ?? templateStructure?.id ?? templateSections?.id;
      return !templatePolls || !templateId || templatePolls.id === templateId;
    },
    { path: ["templatePolls", "id"], message: "Use the same template for poll settings" },
  )
  .refine(
    ({ templateImages, templateStyle, templateStructure, templateSections, templatePolls }) => {
      const templateId =
        templateStyle?.id ?? templateStructure?.id ?? templateSections?.id ?? templatePolls?.id;
      return !templateImages || !templateId || templateImages.id === templateId;
    },
    { path: ["templateImages", "id"], message: "Use the same template for image placements" },
  )
  .refine(
    ({ templateImages, slideIndices, chartSlideIndex, diagramSlideIndex }) =>
      !templateImages ||
      templateImages.slideIndices.every(
        (index) =>
          slideIndices.includes(index) && index !== chartSlideIndex && index !== diagramSlideIndex,
      ),
    {
      path: ["templateImages", "slideIndices"],
      message: "Select the image’s slide and approve one visual on that slide",
    },
  );
export type CreateSourcePresentationBriefDraft = z.infer<
  typeof CreateSourcePresentationBriefDraftSchema
>;

export const InsertSourcePresentationBriefSlidesSchema = SourcePresentationBriefDraftSchema.omit({
  creationRequestId: true,
})
  .extend({
    mutationId: AuthoringRequestIdSchema,
    expectedRevision: z.number().int().nonnegative(),
    afterBlockId: AuthoringRequestIdSchema.nullable(),
  })
  .superRefine(requireSourcePresentationBriefApprovals);
export type InsertSourcePresentationBriefSlides = z.infer<
  typeof InsertSourcePresentationBriefSlidesSchema
>;

/** Older drafts can be valid with ID spellings that the language-aware schema rejects. */
export function sourcePresentationBriefDestinationVersion(draft: PresentationDraft) {
  if (draft.schemaVersion >= PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION)
    return draft.schemaVersion;
  const candidate = {
    ...draft,
    schemaVersion: PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
  };
  return PresentationDraftSchema.safeParse(candidate).success ? candidate.schemaVersion : null;
}

export const sourcePresentationBriefPollTimerSeconds = 20;

/** Build the approved subset in the proposal's order. Citations and cues use private draft fields. */
export function createSourcePresentationBriefDraft(
  brief: RoundBrief,
  proposal: SourcePresentationBriefProposal,
  slideIndices: readonly number[],
  id: () => string,
  interactionIndices: readonly number[] = [],
  chartSlideIndex?: number,
  diagramSlideIndex?: number,
  structure?: PrivatePresentationTemplateStructure,
  grouping?: PrivatePresentationTemplateSections,
  polls?: PrivatePresentationTemplatePolls,
  templateImageSlots?: readonly (PrivatePresentationTemplateImageSlot | null)[],
  templateFills: NonNullable<CreateSourcePresentationBriefDraft["templateFills"]> = [],
): PresentationDraft {
  const review = SourcePresentationBriefSelectionSchema.parse({
    slideIndices,
    interactionIndices,
    chartSlideIndex,
    diagramSlideIndex,
  });
  const selectedSlides = new Set(review.slideIndices);
  const selectedInteractions = new Set(review.interactionIndices);
  const placeholderTextBySlide = new Map(
    templateFills.map(({ slideIndex, text }) => [slideIndex, text]),
  );
  if (
    slideIndices.some((index) => !proposal.slides[index]) ||
    interactionIndices.some((index) => !proposal.slides[index]?.interaction) ||
    (chartSlideIndex !== undefined && !proposal.slides[chartSlideIndex]?.chart) ||
    (diagramSlideIndex !== undefined && !proposal.slides[diagramSlideIndex]?.diagram) ||
    !sourcePresentationBriefDiagramsMatchBasis(proposal)
  )
    throw new Error("Select slides, polls, charts, and diagrams from the reviewed proposal");
  const sourceDisclosure = {
    sourceName: proposal.basis === "reviewed-brief" ? "Reviewed brief" : "Reviewed brief sources",
    sourceDigest: proposal.sourceDigest,
    provider: proposal.provider,
    model: proposal.model,
  };
  const theme = sourcePresentationBriefRecommendedTheme(proposal.slides);
  const slideBlocks = proposal.slides.map<PresentationBlockDraft[]>((slide, index) => {
    if (!selectedSlides.has(index)) return [];
    const chart = index === chartSlideIndex ? slide.chart : undefined;
    const diagram = index === diagramSlideIndex ? slide.diagram : undefined;
    const visual = chart ?? diagram;
    const citations = slide.citations.map(({ locator, quote }) => ({ locator, excerpt: quote }));
    if (
      visual &&
      !citations.some(
        ({ locator, excerpt }) => locator === visual.locator && excerpt === visual.quote,
      )
    )
      citations.push({ locator: visual.locator, excerpt: visual.quote });
    const content: PresentationBlockDraft = {
      id: id(),
      kind: "content",
      layout: "title_body",
      textElements: [],
      mediaId: null,
      mediaAlt: null,
      speakerNotes: slide.speakerNotes,
      citations,
      sourceDisclosure,
      scene: createSourcePresentationBriefSlideScene(
        slide,
        {
          index,
          slideCount: proposal.slides.length,
          theme,
          language: brief.language,
          visual: chart ? { chart } : diagram ? { diagram } : undefined,
          structureSlot: structure?.slots[index] ?? undefined,
          imageSlot: templateImageSlots?.[index] ?? undefined,
          placeholderText: placeholderTextBySlide.get(index),
        },
        id,
      ).scene,
    };
    const interaction = slide.interaction;
    if (!interaction || !selectedInteractions.has(index)) return [content];
    const pollSlot = privatePresentationTemplatePollSlot(polls, index, interaction.choices.length);
    return [
      content,
      {
        id: id(),
        kind: "question",
        question: {
          id: id(),
          type: "poll",
          prompt: interaction.prompt,
          choices: interaction.choices.map((label) => ({ id: id(), label, isCorrect: false })),
          maxSelections: 1,
          purpose: "opinion",
          confidence: "off",
          delivery: "main",
          linkedRecheckQuestionId: null,
          timeLimitSeconds: pollSlot?.timeLimitSeconds ?? sourcePresentationBriefPollTimerSeconds,
          basePoints: 0,
          explanation: "",
          mediaId: null,
          mediaAlt: null,
        },
      },
    ];
  });
  const sections = reviewPrivatePresentationTemplateSections(
    grouping,
    proposal.slides,
    slideIndices,
  ).map(({ title, slideIndices }) => ({
    id: id(),
    title,
    blockIds: slideIndices.flatMap((index) => slideBlocks[index]!.map(({ id }) => id)),
  }));
  return PresentationDraftSchema.parse({
    title: brief.title,
    description: brief.objective,
    experiencePreset: { id: "pops", version: 1 },
    schemaVersion: PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
    blocks: slideBlocks.flat(),
    ...(sections.length ? { sections } : {}),
  });
}

export const PresentationDraftMutationSchema = z
  .object({
    draft: PresentationDraftSchema,
    expectedRevision: z.number().int().nonnegative(),
    mutationId: z.string().uuid(),
    schemaVersion: z.union([z.literal(2), z.literal(3)]),
  })
  .superRefine(({ draft, schemaVersion }, context) => {
    if (draft.slideTransitionEffect === "slide" && schemaVersion !== 3) {
      context.addIssue({
        code: "custom",
        path: ["schemaVersion"],
        message: "Slide in requires draft save request version 3",
      });
    }
  });
export type PresentationDraftMutation = z.infer<typeof PresentationDraftMutationSchema>;

export const PublishPresentationSchema = z.union([
  z.object({ expectedDraftRevision: z.number().int().nonnegative() }),
  // Omit the legacy required key so older APIs cannot publish a stripped draft.
  z
    .object({ schemaVersion: z.literal(3), expectedRevision: z.number().int().nonnegative() })
    .transform(({ expectedRevision }) => ({ expectedDraftRevision: expectedRevision })),
]);

export const CopyRoundQuestionsToPresentationSchema = z.object({
  sourceQuizVersionId: z.string().uuid(),
  questionIds: z
    .array(z.string().uuid())
    .min(1)
    .max(50)
    .refine((questionIds) => new Set(questionIds).size === questionIds.length, {
      message: "Select each source question only once",
    }),
  afterBlockId: z.string().uuid().nullable().default(null),
  expectedRevision: z.number().int().nonnegative(),
  mutationId: z.string().uuid(),
});

export const InsertRecoveryPackIntoPresentationSchema = z.object({
  packVersionId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative(),
  mutationId: z.string().uuid(),
  afterBlockId: z.string().uuid().nullable().default(null),
});
export type InsertRecoveryPackIntoPresentation = z.infer<
  typeof InsertRecoveryPackIntoPresentationSchema
>;

export const InsertAuthoringProposalsIntoPresentationSchema = z
  .object({
    authoringJobId: z.string().uuid(),
    proposalHash: AuthoringContentHashSchema.optional(),
    ...AuthoringProposalSelectionFields,
    afterBlockId: z.string().uuid().nullable().default(null),
    expectedRevision: z.number().int().nonnegative(),
    mutationId: z.string().uuid(),
  })
  .superRefine(requireAuthoringProposalSelection);
export type InsertAuthoringProposalsIntoPresentation = z.infer<
  typeof InsertAuthoringProposalsIntoPresentationSchema
>;

export const PresentationSessionPhaseSchema = z.enum([
  "lobby",
  "content",
  "question_open",
  "question_reveal",
  "intervention",
  "finished",
]);
export type PresentationSessionPhase = z.infer<typeof PresentationSessionPhaseSchema>;

export const PresentationInteractionEventSchema = z
  .object({ blockId: z.string().uuid(), nodeId: z.string().min(1).max(200), revealed: z.boolean() })
  .strict();
export type PresentationInteractionEvent = z.infer<typeof PresentationInteractionEventSchema>;
export const PresentationInteractionStateSchema = z
  .object({ reveals: z.array(PresentationInteractionEventSchema).max(200) })
  .strict()
  .superRefine((state, ctx) => {
    if (
      new Set(
        state.reveals.map((entry) => JSON.stringify([entry.blockId.toLowerCase(), entry.nodeId])),
      ).size !== state.reveals.length
    )
      ctx.addIssue({
        code: "custom",
        path: ["reveals"],
        message: "Broadcast reveal state must have unique frozen node identities",
      });
  });
export type PresentationInteractionState = z.infer<typeof PresentationInteractionStateSchema>;
export const PresentationBranchEventSchema = z
  .object({
    branchId: z.string().uuid(),
    sourceBlockId: z.string().uuid(),
    targetBlockId: z.string().uuid(),
    denominator: z.number().int().min(1).max(10_000),
    matchedResponses: z.number().int().nonnegative().max(10_000),
  })
  .strict()
  .refine((event) => event.matchedResponses <= event.denominator, {
    message: "Matched responses cannot exceed the branch denominator",
  });
export type PresentationBranchEvent = z.infer<typeof PresentationBranchEventSchema>;
export const PresentationBranchAvailabilitySchema = z
  .object({
    id: z.string().uuid(),
    label: presentationInteractionLabel,
    targetBlockId: z.string().uuid(),
    targetTitle: z.string().max(160),
    available: z.boolean(),
    blockedReason: z.string().max(500).nullable(),
  })
  .strict();
export type PresentationBranchAvailability = z.infer<typeof PresentationBranchAvailabilitySchema>;

export const PresentationNavigationProgressPhaseSchema = z.enum([
  "content",
  "question_open",
  "question_reveal",
  "intervention",
]);
export type PresentationNavigationProgressPhase = z.infer<
  typeof PresentationNavigationProgressPhaseSchema
>;
export const PresentationNavigationBlockStateSchema = z
  .object({
    blockId: z.string().uuid(),
    phase: PresentationNavigationProgressPhaseSchema,
    questionOpenedAt: z.string().datetime().nullable(),
    questionClosesAt: z.string().datetime().nullable(),
    recoveryPackIntervention: PresentationRecoveryPackInterventionSchema.nullable().optional(),
  })
  .strict();
export const PresentationNavigationStateSchema = z
  .object({
    returnBlockId: z.string().uuid().nullable(),
    blocks: z.array(PresentationNavigationBlockStateSchema).max(200),
  })
  .strict()
  .superRefine((state, ctx) => {
    if (
      new Set(state.blocks.map((block) => block.blockId.toLowerCase())).size !== state.blocks.length
    )
      ctx.addIssue({
        code: "custom",
        path: ["blocks"],
        message: "Navigation progress must have unique block IDs",
      });
    state.blocks.forEach((block, index) => {
      if (
        (block.questionClosesAt !== null &&
          (block.questionOpenedAt === null ||
            Date.parse(block.questionClosesAt) < Date.parse(block.questionOpenedAt))) ||
        (block.phase === "content" &&
          (block.questionOpenedAt !== null || block.questionClosesAt !== null)) ||
        (block.phase !== "content" && block.questionOpenedAt === null) ||
        (block.phase !== "intervention" && block.recoveryPackIntervention != null)
      )
        ctx.addIssue({
          code: "custom",
          path: ["blocks", index],
          message:
            "Navigation progress must retain a valid original question window and intervention",
        });
    });
  });
export type PresentationNavigationState = z.infer<typeof PresentationNavigationStateSchema>;
export type PresentationNavigationBlockState = z.infer<
  typeof PresentationNavigationBlockStateSchema
>;
export const PresentationNavigationEventSchema = z
  .object({
    fromBlockId: z.string().uuid().nullable(),
    toBlockId: z.string().uuid(),
    returnBlockId: z.string().uuid().nullable(),
    restored: z.boolean(),
  })
  .strict();
export type PresentationNavigationEvent = z.infer<typeof PresentationNavigationEventSchema>;
export const PresentationNavigationSnapshotSchema = z
  .object({
    entries: z
      .array(
        z
          .object({
            blockId: z.string().uuid(),
            title: z.string().max(160),
            kind: z.enum(["content", "question"]),
            sectionId: z.string().uuid().nullable(),
            sectionTitle: z.string().max(120).nullable(),
            status: z.enum(["current", "visited", "not_visited"]),
            phase: PresentationNavigationProgressPhaseSchema.nullable(),
            canJump: z.boolean(),
            blockedReason: z.string().max(500).nullable(),
          })
          .strict(),
      )
      .max(200),
    returnTarget: z
      .object({ blockId: z.string().uuid(), title: z.string().max(160) })
      .strict()
      .nullable(),
    canReturn: z.boolean(),
    blockedReason: z.string().max(500).nullable(),
  })
  .strict();
export type PresentationNavigationSnapshot = z.infer<typeof PresentationNavigationSnapshotSchema>;

export const PresentationSessionStatusSchema = z.enum(["active", "finished"]);
export type PresentationSessionStatus = z.infer<typeof PresentationSessionStatusSchema>;

export const PresentationTimeModeSchema = z.enum(["timed", "flex"]);
export type PresentationTimeMode = z.infer<typeof PresentationTimeModeSchema>;

export const PresentationSessionSettingsSchema = z
  .object({
    timeMode: PresentationTimeModeSchema.default("timed"),
    trustMode: TrustModeSchema.default("learning"),
    recoveryPackCardsEnabled: z.boolean().optional(),
  })
  .strict();
export type PresentationSessionSettings = z.input<typeof PresentationSessionSettingsSchema>;
export type ResolvedPresentationSessionSettings = z.output<
  typeof PresentationSessionSettingsSchema
>;

function validatePresentationLiveQuestion(
  question: {
    type: QuestionType;
    maxSelections?: number;
    rankCount?: number;
    confidence: ConfidenceMode;
    basePoints: number;
    choices: Array<{ id: string }>;
  },
  ctx: z.RefinementCtx,
) {
  if (!presentationQuestionSupported(question)) {
    ctx.addIssue({
      code: "custom",
      message: "Text opinions are not supported in Presentations",
      path: ["type"],
    });
  }
  if (
    (isPresentationOpinionResultQuestion(question) || isTextOpinionQuestion(question)) &&
    (question.confidence !== "off" ||
      question.basePoints !== 0 ||
      (question.type === "poll" && (question.maxSelections ?? 1) > question.choices.length) ||
      (question.rankCount ?? question.choices.length) > question.choices.length)
  ) {
    ctx.addIssue({ code: "custom", message: "Presentation opinion settings are invalid" });
  }
}

export const PresentationParticipantQuestionSchema = ParticipantQuestionSchema.superRefine(
  validatePresentationLiveQuestion,
);
export const PresentationFacilitatorQuestionSchema = FacilitatorQuestionSchema.superRefine(
  validatePresentationLiveQuestion,
);

/** Learner and companion question projection. It intentionally excludes answer and authoring data. */
export const PresentationParticipantQuestionBlockSchema = z
  .object({
    id: z.string().uuid(),
    kind: z.literal("question"),
    question: PresentationParticipantQuestionSchema,
    design: PresentationSceneDesignSchema.optional(),
  })
  .strict();
export type PresentationParticipantQuestionBlock = z.infer<
  typeof PresentationParticipantQuestionBlockSchema
>;

/** Host answer material is a separate phase-fenced projection and excludes source metadata. */
export const PresentationRevealedAnswerSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("choice"),
      correctChoiceIds: z.array(z.string().uuid()).min(1).max(6),
      explanation: z.string().max(1_000),
    })
    .strict(),
  z
    .object({
      kind: z.literal("numeric"),
      correctValue: z.string().max(64),
      tolerance: z.string().max(64),
      unit: z.string().max(32).nullable(),
      explanation: z.string().max(1_000),
    })
    .strict(),
  z
    .object({
      kind: z.literal("unscored"),
      explanation: z.string().max(1_000),
    })
    .strict(),
]);
export type PresentationRevealedAnswer = z.infer<typeof PresentationRevealedAnswerSchema>;

export const PresentationHostQuestionBlockSchema = z
  .object({
    id: z.string().uuid(),
    kind: z.literal("question"),
    question: PresentationFacilitatorQuestionSchema,
    design: PresentationSceneDesignSchema.optional(),
    revealedAnswer: PresentationRevealedAnswerSchema.nullable().default(null),
  })
  .strict();
export type PresentationHostQuestionBlock = z.infer<typeof PresentationHostQuestionBlockSchema>;

export const PresentationParticipantCurrentBlockSchema = z.discriminatedUnion("kind", [
  PresentationLiveContentBlockSchema,
  PresentationParticipantQuestionBlockSchema,
]);
export type PresentationParticipantCurrentBlock = z.infer<
  typeof PresentationParticipantCurrentBlockSchema
>;

export const PresentationHostCurrentBlockSchema = z.discriminatedUnion("kind", [
  PresentationLiveContentBlockSchema,
  PresentationHostQuestionBlockSchema,
]);
export type PresentationHostCurrentBlock = z.infer<typeof PresentationHostCurrentBlockSchema>;

export const PresentationRoomStatusSchema = z
  .object({
    sessionId: z.string().uuid(),
    joinedCount: z.number().int().nonnegative(),
    connectedCount: z.number().int().nonnegative(),
    notCurrentlyConnectedCount: z.number().int().nonnegative(),
    responseCount: z.number().int().nonnegative(),
    sampledAt: z.string().datetime(),
  })
  .strict()
  .superRefine((status, ctx) => {
    if (status.connectedCount + status.notCurrentlyConnectedCount !== status.joinedCount) {
      ctx.addIssue({
        code: "custom",
        message: "Connected and disconnected counts must equal the joined count",
        path: ["connectedCount"],
      });
    }
    if (status.responseCount > status.joinedCount) {
      ctx.addIssue({
        code: "custom",
        message: "Response count cannot exceed the joined count",
        path: ["responseCount"],
      });
    }
  });
export type PresentationRoomStatus = z.infer<typeof PresentationRoomStatusSchema>;

const PresentationOpinionSummaryBaseFields = {
  blockId: z.string().uuid(),
  responseCount: z.number().int().nonnegative(),
};
const PresentationOpinionChoiceBaseFields = {
  choiceId: z.string().uuid(),
  label: z.string().min(1).max(500),
};

/** Anonymous result evidence; response ordering and participant identities never enter this DTO. */
export const PresentationOpinionResultSummarySchema = z
  .discriminatedUnion("kind", [
    z
      .object({
        ...PresentationOpinionSummaryBaseFields,
        kind: z.literal("poll"),
        maxSelections: z.number().int().min(2).max(6),
        totalSelections: z.number().int().nonnegative(),
        choices: z
          .array(
            z
              .object({
                ...PresentationOpinionChoiceBaseFields,
                count: z.number().int().nonnegative(),
                percentOfRespondents: z.number().min(0).max(100),
              })
              .strict(),
          )
          .min(2)
          .max(6),
      })
      .strict(),
    z
      .object({
        ...PresentationOpinionSummaryBaseFields,
        kind: z.literal("ranking"),
        rankCount: z.number().int().min(1).max(6),
        totalRankings: z.number().int().nonnegative(),
        choices: z
          .array(
            z
              .object({
                ...PresentationOpinionChoiceBaseFields,
                weightedScore: z.number().int().nonnegative(),
                rankedRespondents: z.number().int().nonnegative(),
                averageRank: z.number().min(1).max(6).nullable(),
                rankCounts: z.array(z.number().int().nonnegative()).min(1).max(6),
              })
              .strict(),
          )
          .min(2)
          .max(6),
      })
      .strict(),
  ])
  .superRefine((summary, ctx) => {
    if (new Set(summary.choices.map((choice) => choice.choiceId)).size !== summary.choices.length) {
      ctx.addIssue({
        code: "custom",
        message: "Opinion choices must be unique",
        path: ["choices"],
      });
    }
    if (summary.kind === "poll") {
      if (
        summary.maxSelections > summary.choices.length ||
        summary.totalSelections !==
          summary.choices.reduce((total, choice) => total + choice.count, 0) ||
        summary.totalSelections < summary.responseCount ||
        summary.totalSelections > summary.responseCount * summary.maxSelections ||
        summary.choices.some(
          (choice) =>
            choice.count > summary.responseCount ||
            Math.abs(
              choice.percentOfRespondents -
                (summary.responseCount ? (choice.count / summary.responseCount) * 100 : 0),
            ) > 0.011,
        )
      )
        ctx.addIssue({
          code: "custom",
          message: "Poll aggregate counts must match the respondent population",
          path: ["choices"],
        });
    } else {
      if (
        summary.rankCount > summary.choices.length ||
        summary.totalRankings !== summary.responseCount * summary.rankCount ||
        summary.choices.some((choice) => {
          const ranked = choice.rankCounts.reduce((total, count) => total + count, 0);
          const weighted = choice.rankCounts.reduce(
            (total, count, index) => total + count * (summary.choices.length - index),
            0,
          );
          const average = ranked
            ? choice.rankCounts.reduce((total, count, index) => total + count * (index + 1), 0) /
              ranked
            : null;
          return (
            choice.rankCounts.length !== summary.rankCount ||
            ranked !== choice.rankedRespondents ||
            ranked > summary.responseCount ||
            weighted !== choice.weightedScore ||
            (average === null
              ? choice.averageRank !== null
              : choice.averageRank === null || Math.abs(choice.averageRank - average) > 0.011)
          );
        }) ||
        Array.from({ length: summary.rankCount }, (_, index) =>
          summary.choices.reduce((total, choice) => total + (choice.rankCounts[index] ?? 0), 0),
        ).some((count) => count !== summary.responseCount)
      )
        ctx.addIssue({
          code: "custom",
          message: "Ranking aggregates must match the submitted rank positions",
          path: ["choices"],
        });
    }
  });
export type PresentationOpinionResultSummary = z.infer<
  typeof PresentationOpinionResultSummarySchema
>;

function validatePresentationOpinionSummary(
  snapshot: {
    phase: PresentationSessionPhase;
    acceptingResponses: boolean;
    currentBlock: {
      id: string;
      kind: string;
      question?: {
        type: QuestionType;
        maxSelections?: number;
        rankCount?: number;
        choices: Array<{ id: string }>;
      };
    } | null;
    opinionSummary?: PresentationOpinionResultSummary;
  },
  ctx: z.RefinementCtx,
) {
  const summary = snapshot.opinionSummary;
  if (!summary) return;
  const block = snapshot.currentBlock;
  const question = block?.question;
  if (
    !["question_reveal", "intervention", "finished"].includes(snapshot.phase) ||
    snapshot.acceptingResponses ||
    block?.kind !== "question" ||
    block.id !== summary.blockId ||
    !question ||
    question.type !== summary.kind ||
    !isPresentationOpinionResultQuestion(question) ||
    question.choices.length !== summary.choices.length ||
    summary.choices.some(
      (choice) => !question.choices.some((candidate) => candidate.id === choice.choiceId),
    ) ||
    (summary.kind === "poll" && summary.maxSelections !== (question.maxSelections ?? 1)) ||
    (summary.kind === "ranking" &&
      summary.rankCount !== (question.rankCount ?? question.choices.length))
  )
    ctx.addIssue({
      code: "custom",
      message: "Opinion results require the current revealed opinion question",
      path: ["opinionSummary"],
    });
}

const PresentationSnapshotBaseFields = {
  sessionId: z.string().uuid(),
  artifactType: z.literal("presentation"),
  presentationId: z.string().uuid(),
  presentationVersionId: z.string().uuid(),
  title: z.string().min(1).max(160),
  code: z.string().regex(/^\d{7}$/),
  status: PresentationSessionStatusSchema,
  phase: PresentationSessionPhaseSchema,
  currentBlockIndex: z.number().int().min(-1),
  blockCount: z.number().int().nonnegative(),
  revision: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
  serverTime: z.string().datetime(),
  questionOpenedAt: z.string().datetime().nullable(),
  questionClosesAt: z.string().datetime().nullable(),
  acceptingResponses: z.boolean(),
  interactionState: PresentationInteractionStateSchema.optional(),
  spatial: PresentationSpatialSnapshotSchema.optional(),
  settings: PresentationSessionSettingsSchema,
  recoveryPackIntervention: PresentationRecoveryPackPlaybackSchema.optional(),
  opinionSummary: PresentationOpinionResultSummarySchema.optional(),
};

function validatePresentationSpatialSnapshot(
  snapshot: {
    blockCount: number;
    spatial?: z.infer<typeof PresentationSpatialSnapshotSchema>;
  },
  ctx: z.RefinementCtx,
) {
  if (snapshot.spatial && snapshot.spatial.frames.length !== snapshot.blockCount)
    ctx.addIssue({
      code: "custom",
      path: ["spatial", "frames"],
      message: "Spatial geometry must describe every canonical block exactly once",
    });
}

function validatePresentationRecoveryPackPlayback(
  snapshot: {
    phase: PresentationSessionPhase;
    recoveryPackIntervention?: z.infer<typeof PresentationRecoveryPackPlaybackSchema>;
    recoveryPackCards?: Array<Pick<RecoveryPackLiveCard, "reference" | "title">>;
  },
  ctx: z.RefinementCtx,
) {
  if (snapshot.recoveryPackIntervention !== undefined && snapshot.phase !== "intervention") {
    ctx.addIssue({
      code: "custom",
      message: "A Recovery Pack card can be delivered only during its active intervention",
      path: ["recoveryPackIntervention"],
    });
  }
  if (snapshot.recoveryPackCards !== undefined && snapshot.phase !== "question_reveal") {
    ctx.addIssue({
      code: "custom",
      message: "Recovery Pack previews cannot be delivered before question reveal",
      path: ["recoveryPackCards"],
    });
  }
}

export const PresentationHostParticipantSchema = z
  .object({
    id: z.string().uuid(),
    nickname: z.string().min(1).max(32),
    joinedAt: z.string().datetime(),
    score: z.number().int().nonnegative(),
    rank: z.number().int().positive(),
  })
  .strict();
export type PresentationHostParticipant = z.infer<typeof PresentationHostParticipantSchema>;

/** Private delivery aids from the immutable version used by this live session. */
export const PresentationPresenterSnapshotSchema = z
  .object({
    speakerNotes: z.string().max(2_000),
    nextBlock: PresentationParticipantCurrentBlockSchema.nullable(),
  })
  .strict();

export const PresentationHostSnapshotSchema = z
  .object({
    ...PresentationSnapshotBaseFields,
    projection: z.literal("host"),
    branches: z.array(PresentationBranchAvailabilitySchema).max(10).optional(),
    navigation: PresentationNavigationSnapshotSchema.optional(),
    presenter: PresentationPresenterSnapshotSchema.optional(),
    recoveryPackCards: z.array(RecoveryPackLiveCardSchema).min(1).max(5).optional(),
    currentBlock: PresentationHostCurrentBlockSchema.nullable(),
    textModerationAvailable: z.literal(true).optional(),
    participantCount: z.number().int().nonnegative(),
    responseCount: z.number().int().nonnegative(),
    participants: z.array(PresentationHostParticipantSchema),
    competitionStandings: CompetitionStandingsSchema.optional(),
    roomStatus: PresentationRoomStatusSchema,
    finishedAt: z.string().datetime().nullable(),
  })
  .strict()
  .superRefine(validatePresentationSpatialSnapshot)
  .superRefine((snapshot, ctx) => {
    validatePresentationRecoveryPackPlayback(snapshot, ctx);
    validatePresentationOpinionSummary(snapshot, ctx);
    if (
      snapshot.currentBlock?.kind === "question" &&
      !["question_reveal", "intervention", "finished"].includes(snapshot.phase) &&
      snapshot.currentBlock.revealedAnswer !== null
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Answer material cannot be delivered before reveal",
        path: ["currentBlock", "revealedAnswer"],
      });
    }
  });
export type PresentationHostSnapshot = z.infer<typeof PresentationHostSnapshotSchema>;

export const PRESENTATION_SINGLE_CHOICE_POLL_MIN_RESPONSES = 5;
export const PRESENTATION_STAGE_FINAL_STANDINGS_MIN_RESPONDENTS = 5;

export const PresentationStageFinalStandingsSchema = z
  .object({
    entries: z
      .array(
        z
          .object({
            rank: z.literal([1, 2, 3]),
            score: z.number().int().positive(),
            tied: z.boolean(),
          })
          .strict(),
      )
      .min(1)
      .max(3),
  })
  .strict()
  .refine(
    ({ entries }) =>
      entries[0]?.rank === 1 &&
      entries.every((entry, index) => {
        const previous = entries[index - 1];
        return (
          !previous ||
          (previous.score > entry.score && entry.rank === previous.rank + (previous.tied ? 2 : 1))
        );
      }),
    { message: "Final standings must show descending score groups in competition rank order" },
  );
export type PresentationStageFinalStandings = z.infer<typeof PresentationStageFinalStandingsSchema>;

/** A display-only projection: no private presenter, participant or moderation state. */
export const PresentationStageSnapshotSchema = z
  .object({
    ...PresentationSnapshotBaseFields,
    projection: z.literal("stage"),
    qnaSpotlight: QnaSpotlightSchema.strict().optional(),
    slideTransition: PresentationSlideTransitionSchema.optional(),
    currentBlock: PresentationParticipantCurrentBlockSchema.nullable(),
    revealedAnswer: PresentationRevealedAnswerSchema.nullable(),
    participantCount: z.number().int().nonnegative(),
    responseCount: z.number().int().nonnegative(),
    singleChoicePollSummary: z
      .object({
        blockId: z.string().uuid(),
        responseCount: z.number().int().min(PRESENTATION_SINGLE_CHOICE_POLL_MIN_RESPONSES),
        choiceCounts: z
          .array(
            z
              .object({ choiceId: z.string().uuid(), count: z.number().int().nonnegative() })
              .strict(),
          )
          .min(2)
          .max(6),
      })
      .strict()
      .optional(),
    finalStandings: PresentationStageFinalStandingsSchema.optional(),
    finishedAt: z.string().datetime().nullable(),
  })
  .strict()
  .superRefine(validatePresentationSpatialSnapshot)
  .superRefine((snapshot, ctx) => {
    validatePresentationRecoveryPackPlayback(snapshot, ctx);
    validatePresentationOpinionSummary(snapshot, ctx);
    if (snapshot.qnaSpotlight && (snapshot.status !== "active" || snapshot.phase === "finished")) {
      ctx.addIssue({
        code: "custom",
        message: "A Q&A spotlight is available only during an active Presentation",
        path: ["qnaSpotlight"],
      });
    }
    if (
      snapshot.finalStandings &&
      (snapshot.status !== "finished" ||
        snapshot.phase !== "finished" ||
        !snapshot.finishedAt ||
        snapshot.acceptingResponses ||
        snapshot.settings.trustMode !== "learning" ||
        snapshot.participantCount < PRESENTATION_STAGE_FINAL_STANDINGS_MIN_RESPONDENTS)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Stage final standings are available only for eligible finished sessions",
        path: ["finalStandings"],
      });
    }
    const summary = snapshot.singleChoicePollSummary;
    const block = snapshot.currentBlock;
    if (
      summary &&
      (snapshot.status !== "active" ||
        !["question_reveal", "intervention"].includes(snapshot.phase) ||
        snapshot.acceptingResponses ||
        block?.kind !== "question" ||
        block.id !== summary.blockId ||
        block.question.type !== "poll" ||
        (block.question.maxSelections ?? 1) !== 1 ||
        block.question.basePoints !== 0 ||
        block.question.confidence !== "off" ||
        summary.responseCount !== snapshot.responseCount ||
        summary.responseCount > snapshot.participantCount ||
        summary.choiceCounts.length !== block.question.choices.length ||
        new Set(summary.choiceCounts.map(({ choiceId }) => choiceId)).size !==
          summary.choiceCounts.length ||
        summary.choiceCounts.some(
          ({ choiceId }, index) => choiceId !== block.question.choices[index]?.id,
        ) ||
        summary.choiceCounts.reduce((total, { count }) => total + count, 0) !==
          summary.responseCount)
    ) {
      ctx.addIssue({
        code: "custom",
        message:
          "Stage poll results require complete counts for the current revealed single-choice poll",
        path: ["singleChoicePollSummary"],
      });
    }
    if (
      snapshot.revealedAnswer !== null &&
      (snapshot.currentBlock?.kind !== "question" ||
        !["question_reveal", "intervention", "finished"].includes(snapshot.phase))
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Stage answer material is available only for the current revealed question",
        path: ["revealedAnswer"],
      });
    }
  });
export type PresentationStageSnapshot = z.infer<typeof PresentationStageSnapshotSchema>;

export const PresentationResponseReceiptSchema = z
  .object({
    responseId: z.string().uuid(),
    blockId: z.string().uuid(),
    idempotencyKey: z.string().min(1).max(160),
    acceptedAt: z.string().datetime(),
  })
  .strict();
export type PresentationResponseReceipt = z.infer<typeof PresentationResponseReceiptSchema>;

function validatePresentationOwnTextResponse(
  snapshot: {
    ownTextResponse?: { blockId: string };
    currentBlock: { id: string; kind: string; question?: { type?: string } } | null;
  },
  ctx: z.RefinementCtx,
) {
  if (
    snapshot.ownTextResponse &&
    (snapshot.currentBlock?.kind !== "question" ||
      !isTextOpinionQuestion(snapshot.currentBlock.question) ||
      snapshot.currentBlock.id.toLowerCase() !== snapshot.ownTextResponse.blockId.toLowerCase())
  )
    ctx.addIssue({
      code: "custom",
      message: "Own text status must describe the current text checkpoint",
      path: ["ownTextResponse"],
    });
}
export const PresentationParticipantSnapshotSchema = z
  .object({
    ...PresentationSnapshotBaseFields,
    projection: z.literal("participant"),
    participantId: z.string().uuid(),
    currentBlock: PresentationParticipantCurrentBlockSchema.nullable(),
    participantCount: z.number().int().nonnegative(),
    responseSubmitted: z.boolean(),
    responseReceipt: PresentationResponseReceiptSchema.nullable().optional(),
    ownTextResponse: PresentationTextResponseMetadataSchema.optional(),
    standing: z
      .object({
        rank: z.number().int().positive(),
        score: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
    responseResult: z
      .object({
        correct: z.boolean().nullable(),
        score: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
    finishedAt: z.string().datetime().nullable(),
  })
  .strict()
  .superRefine(validatePresentationSpatialSnapshot)
  .superRefine(validatePresentationRecoveryPackPlayback)
  .superRefine(validatePresentationOpinionSummary)
  .superRefine(validatePresentationOwnTextResponse);
export type PresentationParticipantSnapshot = z.infer<typeof PresentationParticipantSnapshotSchema>;

const PresentationRestSnapshotAliasFields = {
  id: z.string().uuid(),
  eventSeq: z.number().int().nonnegative(),
  trustMode: TrustModeSchema,
};

const PresentationRestV1RatingAliasFields = {
  min: z.number().int().min(1).max(9).optional(),
  max: z.number().int().min(2).max(10).optional(),
  minLabel: z.string().max(80).optional(),
  maxLabel: z.string().max(80).optional(),
};

function validatePresentationRestV1RatingAliases(
  question: {
    type: PresentationParticipantQuestionBlock["question"]["type"];
    rating?: { min: number; max: number; minLabel: string; maxLabel: string };
    min?: number;
    max?: number;
    minLabel?: string;
    maxLabel?: string;
  },
  ctx: z.RefinementCtx,
) {
  const aliases = [question.min, question.max, question.minLabel, question.maxLabel];
  if (question.type !== "rating") {
    if (aliases.some((value) => value !== undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "Legacy rating aliases are valid only for rating questions",
        path: ["min"],
      });
    }
    return;
  }
  if (
    !question.rating ||
    question.min !== question.rating.min ||
    question.max !== question.rating.max ||
    question.minLabel !== question.rating.minLabel ||
    question.maxLabel !== question.rating.maxLabel
  ) {
    ctx.addIssue({
      code: "custom",
      message: "Legacy rating aliases must match the canonical rating fields",
      path: ["min"],
    });
  }
}

export const PresentationRestV1ParticipantQuestionSchema = z
  .object({
    ...ParticipantQuestionSchema.shape,
    ...PresentationRestV1RatingAliasFields,
  })
  .strict()
  .superRefine(validatePresentationRestV1RatingAliases)
  .superRefine(validatePresentationLiveQuestion);

export const PresentationRestV1HostQuestionSchema = z
  .object({
    ...FacilitatorQuestionSchema.shape,
    ...PresentationRestV1RatingAliasFields,
  })
  .strict()
  .superRefine(validatePresentationRestV1RatingAliases)
  .superRefine(validatePresentationLiveQuestion);

export const PresentationRestV1ParticipantCurrentBlockSchema = z.discriminatedUnion("kind", [
  PresentationLiveContentBlockSchema,
  z
    .object({
      id: z.string().uuid(),
      kind: z.literal("question"),
      question: PresentationRestV1ParticipantQuestionSchema,
      design: PresentationSceneDesignSchema.optional(),
    })
    .strict(),
]);

export const PresentationRestV1HostCurrentBlockSchema = z.discriminatedUnion("kind", [
  PresentationLiveContentBlockSchema,
  z
    .object({
      id: z.string().uuid(),
      kind: z.literal("question"),
      question: PresentationRestV1HostQuestionSchema,
      design: PresentationSceneDesignSchema.optional(),
      revealedAnswer: PresentationRevealedAnswerSchema.nullable(),
    })
    .strict(),
]);

function validatePresentationRestV1SnapshotAliases(
  snapshot: {
    id: string;
    sessionId: string;
    eventSeq: number;
    seq: number;
    trustMode: TrustMode;
    settings: { trustMode: TrustMode };
  },
  ctx: z.RefinementCtx,
) {
  if (snapshot.id !== snapshot.sessionId) {
    ctx.addIssue({ code: "custom", message: "REST session ID alias must match", path: ["id"] });
  }
  if (snapshot.eventSeq !== snapshot.seq) {
    ctx.addIssue({
      code: "custom",
      message: "REST event sequence alias must match",
      path: ["eventSeq"],
    });
  }
  if (snapshot.trustMode !== snapshot.settings.trustMode) {
    ctx.addIssue({
      code: "custom",
      message: "REST trust mode alias must match",
      path: ["trustMode"],
    });
  }
}

/**
 * Version-1 REST compatibility projection retained while existing Presentation clients migrate
 * to the canonical realtime contracts. The canonical snapshot is validated before aliases and
 * legacy rating fields are added, so the current block is intentionally opaque at this layer.
 */
export const PresentationRestV1HostSnapshotSchema = z
  .object({
    ...PresentationHostSnapshotSchema.shape,
    ...PresentationRestSnapshotAliasFields,
    currentBlock: PresentationRestV1HostCurrentBlockSchema.nullable(),
    leaderboard: z.array(PresentationHostParticipantSchema),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict()
  .superRefine(validatePresentationSpatialSnapshot)
  .superRefine((snapshot, ctx) => {
    validatePresentationRestV1SnapshotAliases(snapshot, ctx);
    validatePresentationRecoveryPackPlayback(snapshot, ctx);
    validatePresentationOpinionSummary(snapshot, ctx);
    if (
      snapshot.currentBlock?.kind === "question" &&
      !["question_reveal", "intervention", "finished"].includes(snapshot.phase) &&
      snapshot.currentBlock.revealedAnswer !== null
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Answer material cannot be delivered before reveal",
        path: ["currentBlock", "revealedAnswer"],
      });
    }
    if (
      snapshot.participants.length !== snapshot.leaderboard.length ||
      snapshot.participants.some((participant, index) => {
        const legacy = snapshot.leaderboard[index];
        return (
          !legacy ||
          participant.id !== legacy.id ||
          participant.nickname !== legacy.nickname ||
          participant.joinedAt !== legacy.joinedAt ||
          participant.score !== legacy.score ||
          participant.rank !== legacy.rank
        );
      })
    ) {
      ctx.addIssue({
        code: "custom",
        message: "REST leaderboard alias must match participants",
        path: ["leaderboard"],
      });
    }
  });
export type PresentationRestV1HostSnapshot = z.infer<typeof PresentationRestV1HostSnapshotSchema>;

export const PresentationRestV1ParticipantSnapshotSchema = z
  .object({
    ...PresentationParticipantSnapshotSchema.shape,
    ...PresentationRestSnapshotAliasFields,
    currentBlock: PresentationRestV1ParticipantCurrentBlockSchema.nullable(),
  })
  .strict()
  .superRefine(validatePresentationSpatialSnapshot)
  .superRefine((snapshot, ctx) => {
    validatePresentationRestV1SnapshotAliases(snapshot, ctx);
    validatePresentationRecoveryPackPlayback(snapshot, ctx);
    validatePresentationOpinionSummary(snapshot, ctx);
    validatePresentationOwnTextResponse(snapshot, ctx);
  });
export type PresentationRestV1ParticipantSnapshot = z.infer<
  typeof PresentationRestV1ParticipantSnapshotSchema
>;

/** Compatibility exports retained for code written before the REST contract acquired a name. */
export const PresentationHostRestSnapshotSchema = PresentationRestV1HostSnapshotSchema;
export type PresentationHostRestSnapshot = PresentationRestV1HostSnapshot;
export const PresentationParticipantRestSnapshotSchema =
  PresentationRestV1ParticipantSnapshotSchema;
export type PresentationParticipantRestSnapshot = PresentationRestV1ParticipantSnapshot;

export const PresentationRestV1HostSnapshotResponseSchema = z
  .object({ snapshot: PresentationRestV1HostSnapshotSchema })
  .strict();
export const PresentationRestV1ParticipantSnapshotResponseSchema = z
  .object({ snapshot: PresentationRestV1ParticipantSnapshotSchema })
  .strict();

/** Exact legacy list item returned by `GET /v1/presentation-sessions`. */
export const PresentationRestV1SessionListItemSchema = z
  .object({
    id: z.string().uuid(),
    artifactType: z.literal("presentation"),
    presentationId: z.string().uuid(),
    presentationVersionId: z.string().uuid(),
    title: z.string().min(1).max(160),
    code: z.string().regex(/^\d{7}$/),
    status: PresentationSessionStatusSchema,
    phase: PresentationSessionPhaseSchema,
    currentBlockIndex: z.number().int().min(-1),
    blockCount: z.number().int().nonnegative(),
    revision: z.number().int().nonnegative(),
    settings: PresentationSessionSettingsSchema,
    trustMode: TrustModeSchema,
    eventSeq: z.number().int().nonnegative(),
    currentBlock: PresentationRestV1HostCurrentBlockSchema.nullable(),
    opinionSummary: PresentationOpinionResultSummarySchema.optional(),
    questionOpenedAt: z.string().datetime().nullable(),
    questionClosesAt: z.string().datetime().nullable(),
    acceptingResponses: z.boolean(),
    participantCount: z.number().int().nonnegative(),
    responseCount: z.number().int().nonnegative(),
    participants: z.array(PresentationHostParticipantSchema),
    leaderboard: z.array(PresentationHostParticipantSchema),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    finishedAt: z.string().datetime().nullable(),
    liveExpiresAt: z.string().datetime().optional(),
  })
  .strict()
  .superRefine((snapshot, ctx) => {
    validatePresentationOpinionSummary(snapshot, ctx);
    if (snapshot.trustMode !== snapshot.settings.trustMode) {
      ctx.addIssue({
        code: "custom",
        message: "REST trust mode alias must match",
        path: ["trustMode"],
      });
    }
    if (
      snapshot.participants.length !== snapshot.leaderboard.length ||
      snapshot.participants.some((participant, index) => {
        const legacy = snapshot.leaderboard[index];
        return !legacy || participant.id !== legacy.id || participant.joinedAt !== legacy.joinedAt;
      })
    ) {
      ctx.addIssue({
        code: "custom",
        message: "REST leaderboard alias must match participants",
        path: ["leaderboard"],
      });
    }
  });
export type PresentationRestV1SessionListItem = z.infer<
  typeof PresentationRestV1SessionListItemSchema
>;
export const PresentationRestV1SessionListResponseSchema = z
  .object({ sessions: z.array(PresentationRestV1SessionListItemSchema) })
  .strict();

/** Shareable counts only: never includes an answer key or a learner's response/identity. */
export const PresentationCompanionResultSummarySchema = z
  .object({
    blockId: z.string().uuid(),
    responseCount: z.number().int().nonnegative(),
    choiceCounts: z
      .array(
        z.object({ choiceId: z.string().uuid(), count: z.number().int().nonnegative() }).strict(),
      )
      .max(10),
  })
  .strict()
  .superRefine((summary, ctx) => {
    const choiceIds = new Set<string>();
    summary.choiceCounts.forEach((choice, index) => {
      if (choiceIds.has(choice.choiceId) || choice.count > summary.responseCount) {
        ctx.addIssue({
          code: "custom",
          message: "Choice counts must be unique and cannot exceed the response count",
          path: ["choiceCounts", index],
        });
      }
      choiceIds.add(choice.choiceId);
    });
  });
export type PresentationCompanionResultSummary = z.infer<
  typeof PresentationCompanionResultSummarySchema
>;

/** A sidecar's published Pack catalog contains no checkpoint, card, or source content. */
export const PresentationCompanionPublishedRecoveryPackSchema = z
  .object({
    packId: z.string().uuid(),
    packVersionId: z.string().uuid(),
    packVersion: z.number().int().positive(),
    title: z.string().trim().min(1).max(160),
  })
  .strict();
export type PresentationCompanionPublishedRecoveryPack = z.infer<
  typeof PresentationCompanionPublishedRecoveryPackSchema
>;
export const PresentationCompanionRecoveryPackCatalogSchema = z
  .object({ packs: z.array(PresentationCompanionPublishedRecoveryPackSchema).max(100) })
  .strict()
  .superRefine(({ packs }, ctx) => {
    if (new Set(packs.map((pack) => pack.packVersionId)).size !== packs.length) {
      ctx.addIssue({
        code: "custom",
        message: "Published Pack versions must be unique",
        path: ["packs"],
      });
    }
  });
export type PresentationCompanionRecoveryPackCatalog = z.infer<
  typeof PresentationCompanionRecoveryPackCatalogSchema
>;

/** Catalog metadata excludes keys, choices, explanations, concepts, citations, and media. */
export const PresentationCompanionPublishedQuestionSchema =
  PresentationPublishedQuestionSelectionSchema.extend({
    sourceQuizId: z.string().uuid(),
    sourceQuizVersion: z.number().int().positive(),
    title: z.string().trim().min(1).max(160),
    prompt: z.string().trim().min(1).max(500),
    type: z.enum([
      "single_select",
      "true_false",
      "multi_select",
      "poll",
      "numeric",
      "rating",
      "ranking",
      "open_text",
      "word_cloud",
      "open_text",
      "word_cloud",
    ]),
  }).strict();
export type PresentationCompanionPublishedQuestion = z.infer<
  typeof PresentationCompanionPublishedQuestionSchema
>;
export const PresentationCompanionPublishedQuestionCatalogSchema = z
  .object({
    questions: z.array(PresentationCompanionPublishedQuestionSchema).max(100),
    hasMore: z.boolean(),
  })
  .strict()
  .superRefine(({ questions }, ctx) => {
    const identities = questions.map(
      (question) => `${question.sourceQuizVersionId}:${question.sourceQuestionId}`,
    );
    if (new Set(identities).size !== identities.length) {
      ctx.addIssue({
        code: "custom",
        message: "Published question references must be unique",
        path: ["questions"],
      });
    }
  });
export type PresentationCompanionPublishedQuestionCatalog = z.infer<
  typeof PresentationCompanionPublishedQuestionCatalogSchema
>;

/** Titles are available after reveal; only the explicitly selected card may include a body. */
export const PresentationCompanionRecoveryPackCardSchema = z
  .object({
    reference: RecoveryPackCardReferenceSchema,
    title: z.string().trim().min(1).max(160),
  })
  .strict();
export type PresentationCompanionRecoveryPackCard = z.infer<
  typeof PresentationCompanionRecoveryPackCardSchema
>;

export const PresentationCompanionSnapshotSchema = z
  .object({
    ...PresentationSnapshotBaseFields,
    projection: z.literal("companion"),
    branches: z.array(PresentationBranchAvailabilitySchema).max(10).optional(),
    navigation: PresentationNavigationSnapshotSchema.optional(),
    currentBlock: PresentationParticipantCurrentBlockSchema.nullable(),
    roomStatus: PresentationRoomStatusSchema,
    primaryAction: z.enum(["advance", "none"]),
    canInsertRecoveryPack: z.boolean().optional(),
    canInsertQuickCheck: z.boolean().optional(),
    canInsertPublishedQuestion: z.boolean().optional(),
    recoveryPackCards: z
      .array(PresentationCompanionRecoveryPackCardSchema)
      .min(1)
      .max(5)
      .optional(),
    resultSummary: PresentationCompanionResultSummarySchema.nullable().optional(),
    finishedAt: z.string().datetime().nullable(),
  })
  .strict()
  .superRefine(validatePresentationSpatialSnapshot)
  .superRefine((snapshot, ctx) => {
    validatePresentationRecoveryPackPlayback(snapshot, ctx);
    validatePresentationOpinionSummary(snapshot, ctx);
    if (
      snapshot.canInsertPublishedQuestion &&
      (snapshot.status !== "active" ||
        !["lobby", "content", "question_reveal"].includes(snapshot.phase) ||
        snapshot.acceptingResponses)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["canInsertPublishedQuestion"],
        message: "Published question insertion requires an active room at a closed, safe boundary",
      });
    }
    if (
      snapshot.canInsertQuickCheck &&
      (snapshot.status !== "active" ||
        !["lobby", "content", "question_reveal"].includes(snapshot.phase) ||
        snapshot.acceptingResponses)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["canInsertQuickCheck"],
        message: "Quick Check insertion requires an active room at a closed, safe boundary",
      });
    }
    if (
      snapshot.canInsertRecoveryPack &&
      (snapshot.status !== "active" ||
        !["lobby", "content", "question_reveal"].includes(snapshot.phase) ||
        snapshot.acceptingResponses ||
        !snapshot.settings.recoveryPackCardsEnabled)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Pack insertion requires an eligible room at a closed, safe boundary",
        path: ["canInsertRecoveryPack"],
      });
    }
    if (snapshot.recoveryPackCards) {
      const ids = snapshot.recoveryPackCards.map(
        ({ reference }) => `${reference.insertionId}:${reference.cardId}`,
      );
      if (
        snapshot.currentBlock?.kind !== "question" ||
        snapshot.acceptingResponses ||
        !snapshot.settings.recoveryPackCardsEnabled ||
        new Set(ids).size !== ids.length
      ) {
        ctx.addIssue({
          code: "custom",
          message: "Companion card choices require a revealed diagnostic and unique references",
          path: ["recoveryPackCards"],
        });
      }
    }
    if (!snapshot.resultSummary) return;
    const block = snapshot.currentBlock;
    if (
      !["question_reveal", "intervention", "finished"].includes(snapshot.phase) ||
      snapshot.acceptingResponses ||
      block?.kind !== "question" ||
      block.id !== snapshot.resultSummary.blockId
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Companion results may only describe the current question after reveal",
        path: ["resultSummary"],
      });
      return;
    }
    const choiceIds = new Set(
      "choices" in block.question ? block.question.choices.map((choice) => choice.id) : [],
    );
    if (snapshot.resultSummary.choiceCounts.some((choice) => !choiceIds.has(choice.choiceId))) {
      ctx.addIssue({
        code: "custom",
        message: "Companion result choices must belong to the current question",
        path: ["resultSummary", "choiceCounts"],
      });
    }
  });
export type PresentationCompanionSnapshot = z.infer<typeof PresentationCompanionSnapshotSchema>;

export const PresentationRoleSnapshotSchema = z.discriminatedUnion("projection", [
  PresentationHostSnapshotSchema,
  PresentationParticipantSnapshotSchema,
  PresentationCompanionSnapshotSchema,
]);
export type PresentationRoleSnapshot = z.infer<typeof PresentationRoleSnapshotSchema>;

export const PresentationSocketEventNameSchema = z.enum([
  "presentation.join",
  "presentation.sync.request",
  "presentation.command",
  "presentation.response.submit",
  "presentation.session.updated",
  "presentation.room-status.updated",
]);
export type PresentationSocketEventName = z.infer<typeof PresentationSocketEventNameSchema>;

export const PresentationEventEnvelopeSchema = z
  .object({
    eventId: z.string().uuid(),
    sessionId: z.string().uuid(),
    revision: z.number().int().nonnegative(),
    seq: z.number().int().nonnegative(),
    type: z.enum(["presentation.session.updated", "presentation.room-status.updated"]),
    serverTime: z.string().datetime(),
    payload: z.unknown(),
  })
  .strict();
export type PresentationEventEnvelope<T = unknown> = Omit<
  z.infer<typeof PresentationEventEnvelopeSchema>,
  "payload"
> & { payload: T };

const PresentationSyncFenceFields = {
  sessionId: z.string().uuid(),
  afterSeq: z.number().int().nonnegative().default(0),
};
const PresentationCredentialSchema = z.string().min(32).max(1_000);

export const PresentationStagePassResponseSchema = z
  .object({
    credentialId: z.string().uuid(),
    stageToken: PresentationCredentialSchema,
    expiresAt: z.string().datetime(),
  })
  .strict();
export type PresentationStagePassResponse = z.infer<typeof PresentationStagePassResponseSchema>;

export const PresentationCompanionPassResponseSchema = z
  .object({
    credentialId: z.string().uuid(),
    companionToken: PresentationCredentialSchema,
    expiresAt: z.string().datetime(),
  })
  .strict();
export type PresentationCompanionPassResponse = z.infer<
  typeof PresentationCompanionPassResponseSchema
>;

export const PresentationRestV1CreateSessionResponseSchema = z
  .object({
    snapshot: PresentationRestV1HostSnapshotSchema,
    controlToken: PresentationCredentialSchema,
    controlCredentialId: z.string().uuid(),
  })
  .strict();
export type PresentationRestV1CreateSessionResponse = z.infer<
  typeof PresentationRestV1CreateSessionResponseSchema
>;

export const PresentationRestV1JoinSessionResponseSchema = z
  .object({
    participantToken: PresentationCredentialSchema,
    snapshot: PresentationRestV1ParticipantSnapshotSchema,
  })
  .strict();
export type PresentationRestV1JoinSessionResponse = z.infer<
  typeof PresentationRestV1JoinSessionResponseSchema
>;

export const PresentationSyncRequestSchema = z.discriminatedUnion("projection", [
  z
    .object({
      ...PresentationSyncFenceFields,
      projection: z.literal("host"),
      controlToken: PresentationCredentialSchema,
    })
    .strict(),
  z
    .object({
      ...PresentationSyncFenceFields,
      projection: z.literal("participant"),
      participantToken: PresentationCredentialSchema,
    })
    .strict(),
  z
    .object({
      ...PresentationSyncFenceFields,
      projection: z.literal("companion"),
      companionToken: PresentationCredentialSchema,
    })
    .strict(),
]);
export type PresentationSyncRequest = z.input<typeof PresentationSyncRequestSchema>;

export const PresentationSyncResponseSchema = z
  .object({
    resetRequired: z.boolean(),
    events: z.array(PresentationEventEnvelopeSchema).max(1_000),
    snapshot: PresentationRoleSnapshotSchema,
  })
  .strict();
export type PresentationSyncResponse = z.infer<typeof PresentationSyncResponseSchema>;

const PresentationCommandFields = {
  sessionId: z.string().uuid(),
  controlToken: PresentationCredentialSchema,
  commandId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative(),
};
export const PresentationCommandSchema = z.discriminatedUnion("action", [
  z.object({ ...PresentationCommandFields, action: z.literal("advance") }).strict(),
  z
    .object({
      ...PresentationCommandFields,
      action: z.literal("set_reveal"),
      blockId: z.string().uuid(),
      nodeId: z.string().min(1).max(200),
      revealed: z.boolean(),
    })
    .strict(),
  z
    .object({
      ...PresentationCommandFields,
      action: z.literal("navigate_scene"),
      blockId: z.string().uuid(),
      nodeId: z.string().min(1).max(200),
    })
    .strict(),
  z
    .object({
      ...PresentationCommandFields,
      action: z.literal("follow_branch"),
      blockId: z.string().uuid(),
      branchId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      ...PresentationCommandFields,
      action: z.literal("jump_to_block"),
      targetBlockId: z.string().uuid(),
    })
    .strict(),
  z.object({ ...PresentationCommandFields, action: z.literal("return_to_path") }).strict(),
  z
    .object({
      ...PresentationCommandFields,
      action: z.literal("start_recovery_card"),
      recoveryPackCard: RecoveryPackCardSelectionSchema,
      interventionType: z.enum(["explain", "example"]),
    })
    .strict(),
]);
export type PresentationCommand = z.infer<typeof PresentationCommandSchema>;

const PresentationCompanionCommandFields = {
  sessionId: z.string().uuid(),
  companionToken: PresentationCredentialSchema,
  commandId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative(),
};
/** Scoped live controls only; no creator, settings, identity, or host authority. */
export const PresentationCompanionCommandSchema = z.discriminatedUnion("action", [
  z.object({ ...PresentationCompanionCommandFields, action: z.literal("advance") }).strict(),
  z
    .object({
      ...PresentationCompanionCommandFields,
      action: z.literal("set_reveal"),
      blockId: z.string().uuid(),
      nodeId: z.string().min(1).max(200),
      revealed: z.boolean(),
    })
    .strict(),
  z
    .object({
      ...PresentationCompanionCommandFields,
      action: z.literal("navigate_scene"),
      blockId: z.string().uuid(),
      nodeId: z.string().min(1).max(200),
    })
    .strict(),
  z
    .object({
      ...PresentationCompanionCommandFields,
      action: z.literal("follow_branch"),
      blockId: z.string().uuid(),
      branchId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      ...PresentationCompanionCommandFields,
      action: z.literal("jump_to_block"),
      targetBlockId: z.string().uuid(),
    })
    .strict(),
  z.object({ ...PresentationCompanionCommandFields, action: z.literal("return_to_path") }).strict(),
  z
    .object({
      ...PresentationCompanionCommandFields,
      action: z.literal("insert_published_question"),
      publishedQuestion: PresentationPublishedQuestionSelectionSchema,
    })
    .strict(),
  z
    .object({
      ...PresentationCompanionCommandFields,
      action: z.literal("insert_quick_check"),
      quickCheck: PresentationQuickCheckInputSchema,
    })
    .strict(),
  z
    .object({
      ...PresentationCompanionCommandFields,
      action: z.literal("insert_recovery_pack"),
      packVersionId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      ...PresentationCompanionCommandFields,
      action: z.literal("start_recovery_card"),
      recoveryPackCard: RecoveryPackCardSelectionSchema,
      interventionType: z.enum(["explain", "example"]),
    })
    .strict(),
]);
export type PresentationCompanionCommand = z.infer<typeof PresentationCompanionCommandSchema>;
export const PresentationControlCommandSchema = z.union([
  PresentationCommandSchema,
  PresentationCompanionCommandSchema,
]);
export type PresentationControlCommand = z.infer<typeof PresentationControlCommandSchema>;

export const CreatePresentationSessionSchema = z.object({
  joinPassword: RoomPasswordSchema.optional(),
  useEventCredit: z.boolean().default(false),
  presentationId: z.string().uuid(),
  timeMode: PresentationTimeModeSchema.default("timed"),
  showStageFinalStandings: z.literal(true).optional(),
});

export const AdvancePresentationSessionSchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
});

export const JoinPresentationSessionSchema = z.object({
  password: z.string().max(128).optional(),
  code: z.string().regex(/^\d{7}$/, "Enter a seven-digit presentation code"),
  nickname: z.string().trim().min(1).max(32),
});

export const PresentationSessionResponseSchema = z
  .object({
    choiceIds: z.array(z.string().uuid()).max(10).optional(),
    orderedChoiceIds: z.array(z.string().uuid()).min(1).max(6).optional(),
    textValue: TextResponseValueSchema.optional(),
    numericValue: z.string().trim().max(100).optional(),
    ratingValue: z.number().int().optional(),
    confidence: ConfidenceValueSchema.nullable().optional(),
  })
  .refine(
    (response) =>
      response.choiceIds !== undefined ||
      response.orderedChoiceIds !== undefined ||
      response.textValue !== undefined ||
      response.numericValue !== undefined ||
      response.ratingValue !== undefined,
    { message: "Add a response before submitting" },
  )
  .superRefine((response, ctx) => {
    if (
      response.textValue !== undefined &&
      (response.choiceIds !== undefined ||
        response.orderedChoiceIds !== undefined ||
        response.numericValue !== undefined ||
        response.ratingValue !== undefined ||
        response.confidence != null)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Submit only a text response without confidence",
        path: ["textValue"],
      });
    }
    if (
      response.orderedChoiceIds !== undefined &&
      (new Set(response.orderedChoiceIds).size !== response.orderedChoiceIds.length ||
        response.choiceIds !== undefined ||
        response.numericValue !== undefined ||
        response.ratingValue !== undefined ||
        response.confidence != null)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Rank each choice once and submit only an ordered ranking without confidence",
        path: ["orderedChoiceIds"],
      });
    }
  });
export type PresentationSessionResponse = z.infer<typeof PresentationSessionResponseSchema>;

const PresentationResponseFenceFields = {
  participantToken: PresentationCredentialSchema,
  blockId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative(),
  idempotencyKey: z.string().min(1).max(160),
  response: PresentationSessionResponseSchema,
};

export const PresentationResponseSubmitSchema = z
  .object({
    sessionId: z.string().uuid(),
    ...PresentationResponseFenceFields,
  })
  .strict();
export type PresentationResponseSubmit = z.infer<typeof PresentationResponseSubmitSchema>;

/** REST compatibility shape: the session ID continues to come from the route parameter. */
export const SubmitPresentationSessionResponseSchema = z
  .object(PresentationResponseFenceFields)
  .strict();
export type SubmitPresentationSessionResponse = z.infer<
  typeof SubmitPresentationSessionResponseSchema
>;

/**
 * Read-only compatibility contract for pre-realtime `/v1` clients. The server derives the live
 * block/revision fence and a block-scoped idempotency key before entering the authoritative path.
 */
export const LegacySubmitPresentationSessionResponseSchema = z
  .object({
    participantToken: PresentationCredentialSchema,
    response: PresentationSessionResponseSchema,
  })
  .strict();
export type LegacySubmitPresentationSessionResponse = z.infer<
  typeof LegacySubmitPresentationSessionResponseSchema
>;

export const PresentationRestResponseSubmitSchema = z.union([
  SubmitPresentationSessionResponseSchema,
  LegacySubmitPresentationSessionResponseSchema,
]);
export type PresentationRestResponseSubmit = z.infer<typeof PresentationRestResponseSubmitSchema>;

export const PresentationResponseAckSchema = z
  .object({
    sessionId: z.string().uuid(),
    blockId: z.string().uuid(),
    idempotencyKey: z.string().min(1).max(160),
    accepted: z.boolean(),
    duplicate: z.boolean(),
    responseId: z.string().uuid(),
    acceptedAt: z.string().datetime(),
    snapshot: PresentationParticipantSnapshotSchema,
  })
  .strict()
  .superRefine((ack, ctx) => {
    if (!ack.accepted && ack.duplicate) {
      ctx.addIssue({
        code: "custom",
        message: "A duplicate acknowledgement must reference an accepted response",
        path: ["duplicate"],
      });
    }
    if (ack.snapshot.sessionId !== ack.sessionId) {
      ctx.addIssue({
        code: "custom",
        message: "The acknowledgement snapshot must belong to the acknowledged session",
        path: ["snapshot", "sessionId"],
      });
    }
    const receipt = ack.snapshot.responseReceipt;
    if (
      receipt &&
      (receipt.responseId !== ack.responseId ||
        receipt.blockId !== ack.blockId ||
        receipt.idempotencyKey !== ack.idempotencyKey ||
        receipt.acceptedAt !== ack.acceptedAt)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "The acknowledgement must match its durable response receipt",
        path: ["snapshot", "responseReceipt"],
      });
    }
  });
export type PresentationResponseAck = z.infer<typeof PresentationResponseAckSchema>;

/** Version-1 REST acknowledgement with legacy timestamp/revision aliases. */
export const PresentationRestV1ResponseAckSchema = z
  .object({
    sessionId: z.string().uuid(),
    blockId: z.string().uuid(),
    idempotencyKey: z.string().min(1).max(160),
    accepted: z.boolean(),
    duplicate: z.boolean(),
    responseId: z.string().uuid(),
    acceptedAt: z.string().datetime(),
    snapshot: PresentationRestV1ParticipantSnapshotSchema,
    revision: z.number().int().nonnegative(),
    submittedAt: z.string().datetime(),
  })
  .strict()
  .superRefine((ack, ctx) => {
    const receipt = ack.snapshot.responseReceipt;
    if (
      ack.snapshot.sessionId !== ack.sessionId ||
      ack.submittedAt !== ack.acceptedAt ||
      (receipt &&
        (receipt.responseId !== ack.responseId ||
          receipt.blockId !== ack.blockId ||
          receipt.idempotencyKey !== ack.idempotencyKey ||
          receipt.acceptedAt !== ack.acceptedAt))
    ) {
      ctx.addIssue({
        code: "custom",
        message: "The REST acknowledgement must match its durable response receipt",
        path: ["snapshot", "responseReceipt"],
      });
    }
  });
export type PresentationRestV1ResponseAck = z.infer<typeof PresentationRestV1ResponseAckSchema>;

/** Compatibility exports retained for existing imports of the original unversioned name. */
export const PresentationRestResponseAckSchema = PresentationRestV1ResponseAckSchema;
export type PresentationRestResponseAck = PresentationRestV1ResponseAck;

export const PresentationReportStatusSchema = z.enum(["pending", "ready", "failed"]);
export type PresentationReportStatus = z.infer<typeof PresentationReportStatusSchema>;

export const PresentationRestV1SessionListWithReportStatusResponseSchema = z
  .object({
    sessions: z.array(
      PresentationRestV1SessionListItemSchema.safeExtend({
        reportStatus: PresentationReportStatusSchema.nullable(),
      }),
    ),
  })
  .strict();

export const PresentationResultSummarySchema = z
  .object(PresentationRestV1SessionListItemSchema.shape)
  .pick({
    id: true,
    presentationId: true,
    title: true,
    status: true,
    phase: true,
    participantCount: true,
    responseCount: true,
    blockCount: true,
    createdAt: true,
    finishedAt: true,
  })
  .extend({
    finishedAt: PresentationRestV1SessionListItemSchema.shape.finishedAt.optional(),
    reportStatus: PresentationReportStatusSchema.nullable(),
  });
export type PresentationResultSummary = z.infer<typeof PresentationResultSummarySchema>;

export const PresentationResultsPageSchema = z.object({
  items: z.array(PresentationResultSummarySchema),
  nextCursor: z.string().nullable(),
});
export type PresentationResultsPage = z.infer<typeof PresentationResultsPageSchema>;

export const PresentationResultsAnalyticsSchema = z.object({
  active: z.number().int().nonnegative(),
  finished: z.number().int().nonnegative(),
  participantJoins: z.number().int().nonnegative(),
  activity: HistoryActivitySchema,
});
export type PresentationResultsAnalytics = z.infer<typeof PresentationResultsAnalyticsSchema>;

export const PresentationResultsSourcesSchema = z.object({
  sources: z.array(PresentationResultSummarySchema.pick({ id: true, title: true })),
});
export type PresentationResultsSources = z.infer<typeof PresentationResultsSourcesSchema>;

export const PresentationReportTimelineEventTypeSchema = z.enum([
  "presentation.started",
  "content.presented",
  "question.launched",
  "question.revealed",
  "intervention.presented",
  "presentation.finished",
]);
export type PresentationReportTimelineEventType = z.infer<
  typeof PresentationReportTimelineEventTypeSchema
>;

const PresentationReportEvidenceSchema = z.discriminatedUnion("kind", [
  z
    .object({
      blockId: z.string().uuid(),
      blockIndex: z.number().int().nonnegative(),
      kind: z.literal("content"),
      title: z.string().max(160),
      assessmentStatus: z.literal("not_assessed"),
    })
    .strict(),
  z
    .object({
      blockId: z.string().uuid(),
      blockIndex: z.number().int().nonnegative(),
      kind: z.literal("question"),
      questionId: z.string().uuid(),
      prompt: z.string().max(2_000),
      questionType: QuestionTypeSchema,
      questionTypeLabel: z.string().min(1).max(120),
      delivery: QuestionDeliverySchema,
      respondents: z.number().int().nonnegative(),
      correct: z.number().int().nonnegative().nullable(),
      accuracyPercent: z.number().min(0).max(100).nullable(),
      totalScore: z.number().int().nonnegative(),
      averageResponseMs: z.number().int().nonnegative().nullable(),
    })
    .strict(),
]);

const PresentationReportQuickCheckEvidenceSchema = z.discriminatedUnion("kind", [
  PresentationReportEvidenceSchema.options[0],
  PresentationReportEvidenceSchema.options[1]
    .extend({ sessionOnly: z.literal("quick_check").optional() })
    .superRefine((evidence, ctx) => {
      if (
        evidence.sessionOnly &&
        (evidence.questionType !== "poll" ||
          evidence.delivery !== "main" ||
          evidence.correct !== null ||
          evidence.accuracyPercent !== null ||
          evidence.totalScore !== 0)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["sessionOnly"],
          message: "Session-only Quick Checks report participation, not scored learning evidence",
        });
      }
    }),
]);

/** Immutable, aggregate-only evidence produced from one finished Presentation session. */
export const PresentationReportV1Schema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    sessionId: z.string().uuid(),
    artifactType: z.literal("presentation"),
    presentationId: z.string().uuid(),
    presentationVersionId: z.string().uuid(),
    title: z.string().min(1).max(160),
    status: z.literal("finished"),
    trustMode: TrustModeSchema.default("learning"),
    participantCount: z.number().int().nonnegative(),
    responseCount: z.number().int().nonnegative(),
    leaderboard: z.array(
      z
        .object({
          id: z.string().uuid(),
          nickname: z.string().min(1).max(32),
          score: z.number().int().nonnegative(),
          rank: z.number().int().positive(),
        })
        .strict(),
    ),
    evidence: z.array(PresentationReportEvidenceSchema),
    recovery: z.array(
      z
        .object({
          sourceQuestionId: z.string().uuid(),
          recheckQuestionId: z.string().uuid(),
          eligible: z.number().int().nonnegative(),
          recovered: z.number().int().nonnegative(),
          recoveryPercent: z.number().min(0).max(100).nullable(),
        })
        .strict(),
    ),
    timeline: z.array(
      z
        .object({
          sequence: z.number().int().nonnegative(),
          type: PresentationReportTimelineEventTypeSchema,
          blockIndex: z.number().int().nonnegative().nullable(),
          blockId: z.string().uuid().nullable(),
          occurredAt: z.string().datetime(),
        })
        .strict(),
    ),
    evidenceNote: z.string().min(1).max(500),
    createdAt: z.string().datetime(),
    finishedAt: z.string().datetime(),
  })
  .strict();
export type PresentationReportV1 = z.infer<typeof PresentationReportV1Schema>;

/** New evidence preserves the exact selected immutable Pack/card reference, never its body. */
export const PresentationReportV2Schema = PresentationReportV1Schema.extend({
  schemaVersion: z.literal(2),
  timeline: z.array(
    PresentationReportV1Schema.shape.timeline.element
      .extend({ recoveryPackIntervention: PresentationRecoveryPackInterventionSchema.optional() })
      .superRefine((event, ctx) => {
        if (event.recoveryPackIntervention && event.type !== "intervention.presented") {
          ctx.addIssue({
            code: "custom",
            message: "Pack attribution is valid only for a presented intervention",
            path: ["recoveryPackIntervention"],
          });
        }
      }),
  ),
});
export type PresentationReportV2 = z.infer<typeof PresentationReportV2Schema>;
/** Session-only evidence is separately versioned; legacy V1/V2 stay strict and unchanged. */
export const PresentationReportV3Schema = PresentationReportV2Schema.extend({
  schemaVersion: z.literal(3),
  evidence: z.array(PresentationReportQuickCheckEvidenceSchema),
});
export type PresentationReportV3 = z.infer<typeof PresentationReportV3Schema>;
/** E04 adds immutable anonymous opinion distributions without changing older report documents. */
export const PresentationReportV4Schema = PresentationReportV3Schema.extend({
  schemaVersion: z.literal(4),
  evidence: z.array(
    z.discriminatedUnion("kind", [
      PresentationReportEvidenceSchema.options[0],
      PresentationReportEvidenceSchema.options[1]
        .extend({
          sessionOnly: z.literal("quick_check").optional(),
          opinionSummary: PresentationOpinionResultSummarySchema.optional(),
        })
        .superRefine((evidence, ctx) => {
          if (
            evidence.sessionOnly &&
            (evidence.questionType !== "poll" ||
              evidence.delivery !== "main" ||
              evidence.correct !== null ||
              evidence.accuracyPercent !== null ||
              evidence.totalScore !== 0 ||
              evidence.opinionSummary)
          ) {
            ctx.addIssue({
              code: "custom",
              message: "Quick Checks remain unscored participation evidence",
              path: ["sessionOnly"],
            });
          }
          if (
            evidence.opinionSummary &&
            (evidence.blockId !== evidence.opinionSummary.blockId ||
              evidence.questionType !== evidence.opinionSummary.kind ||
              evidence.respondents !== evidence.opinionSummary.responseCount ||
              evidence.delivery !== "main" ||
              evidence.correct !== null ||
              evidence.accuracyPercent !== null ||
              evidence.totalScore !== 0)
          ) {
            ctx.addIssue({
              code: "custom",
              message: "Opinion evidence must match an unscored checkpoint",
              path: ["opinionSummary"],
            });
          }
        }),
    ]),
  ),
});
export type PresentationReportV4 = z.infer<typeof PresentationReportV4Schema>;
export const PresentationReportV5Schema = PresentationReportV4Schema.extend({
  schemaVersion: z.literal(5),
  evidence: z.array(
    z.discriminatedUnion("kind", [
      PresentationReportEvidenceSchema.options[0],
      PresentationReportEvidenceSchema.options[1]
        .extend({
          sessionOnly: z.literal("quick_check").optional(),
          opinionSummary: PresentationOpinionResultSummarySchema.optional(),
          textResults: TextResponseDistributionSchema.optional(),
        })
        .superRefine((evidence, ctx) => {
          const priorEvidence = { ...evidence };
          delete priorEvidence.textResults;
          const prior = PresentationReportV4Schema.shape.evidence.element.safeParse(priorEvidence);
          if (!prior.success) for (const issue of prior.error.issues) ctx.addIssue({ ...issue });
          if (
            isTextOpinionQuestion({ type: evidence.questionType }) &&
            (evidence.correct !== null ||
              evidence.accuracyPercent !== null ||
              evidence.totalScore !== 0 ||
              evidence.delivery !== "main" ||
              evidence.sessionOnly ||
              evidence.opinionSummary)
          ) {
            ctx.addIssue({
              code: "custom",
              message: "Text checkpoints are unscored main opinions",
            });
          }
          if (
            evidence.textResults &&
            (evidence.questionType !== evidence.textResults.kind ||
              evidence.correct !== null ||
              evidence.accuracyPercent !== null ||
              evidence.totalScore !== 0 ||
              evidence.delivery !== "main" ||
              evidence.sessionOnly ||
              evidence.opinionSummary ||
              evidence.textResults.respondents > evidence.respondents)
          ) {
            ctx.addIssue({
              code: "custom",
              message: "Text results require unscored matching approved evidence",
              path: ["textResults"],
            });
          }
        }),
    ]),
  ),
}).superRefine((report, ctx) => {
  report.evidence.forEach((entry, index) => {
    if (
      entry.kind === "question" &&
      entry.textResults &&
      !report.timeline.some(
        (event) =>
          event.type === "question.revealed" &&
          event.blockId?.toLowerCase() === entry.blockId.toLowerCase(),
      )
    )
      ctx.addIssue({
        code: "custom",
        message: "Text report results require the actual block reveal",
        path: ["evidence", index, "textResults"],
      });
  });
});
export type PresentationReportV5 = z.infer<typeof PresentationReportV5Schema>;
export const PresentationNavigationReportSchema = z
  .object({
    blocks: z
      .array(
        z
          .object({
            blockId: z.string().uuid(),
            sectionId: z.string().uuid().nullable(),
            sectionTitle: z.string().max(120).nullable(),
            status: z.enum(["presented", "skipped"]),
            phase: PresentationNavigationProgressPhaseSchema.nullable(),
          })
          .strict(),
      )
      .max(200),
    jumpCount: z.number().int().nonnegative(),
    returnCount: z.number().int().nonnegative(),
  })
  .strict();
export type PresentationNavigationReport = z.infer<typeof PresentationNavigationReportSchema>;
function validatePresentationNavigationReport(
  report: {
    navigation: PresentationNavigationReport;
    evidence: z.infer<typeof PresentationReportV5Schema>["evidence"];
    timeline: Array<{ type: string; blockId: string | null }>;
  },
  ctx: z.RefinementCtx,
) {
  const ids = new Set(report.navigation.blocks.map((block) => block.blockId.toLowerCase()));
  const evidenceIds = new Set(report.evidence.map((block) => block.blockId.toLowerCase()));
  if (
    ids.size !== report.navigation.blocks.length ||
    evidenceIds.size !== report.evidence.length ||
    ids.size !== evidenceIds.size ||
    [...ids].some((id) => !evidenceIds.has(id))
  )
    ctx.addIssue({
      code: "custom",
      path: ["navigation", "blocks"],
      message: "Navigation must describe each evidence block exactly once",
    });
  report.navigation.blocks.forEach((block, index) => {
    const evidence = report.evidence.find(
      (entry) => entry.blockId.toLowerCase() === block.blockId.toLowerCase(),
    );
    if (
      (block.status === "skipped") !== (block.phase === null) ||
      (block.status === "skipped" &&
        evidence?.kind === "question" &&
        (evidence.respondents !== 0 ||
          evidence.correct !== null ||
          evidence.accuracyPercent !== null ||
          evidence.totalScore !== 0 ||
          evidence.opinionSummary ||
          evidence.textResults))
    )
      ctx.addIssue({
        code: "custom",
        path: ["navigation", "blocks", index],
        message: "Skipped blocks cannot claim responses or result summaries",
      });
  });
  report.evidence.forEach((entry, index) => {
    if (
      entry.kind === "question" &&
      entry.textResults &&
      !report.timeline.some(
        (event) =>
          event.type === "question.revealed" &&
          event.blockId?.toLowerCase() === entry.blockId.toLowerCase(),
      )
    )
      ctx.addIssue({
        code: "custom",
        path: ["evidence", index, "textResults"],
        message: "Text report results require the actual block reveal",
      });
  });
}
export const PresentationReportV6Schema = z
  .object({
    ...PresentationReportV5Schema.shape,
    schemaVersion: z.literal(6),
    timeline: z.array(
      z
        .object({
          ...PresentationReportV2Schema.shape.timeline.element.shape,
          type: z.enum([
            ...PresentationReportTimelineEventTypeSchema.options,
            "navigation.jumped",
            "navigation.returned",
            "navigation.revisited",
          ]),
          navigation: PresentationNavigationEventSchema.optional(),
        })
        .superRefine((event, ctx) => {
          if (event.recoveryPackIntervention && event.type !== "intervention.presented")
            ctx.addIssue({
              code: "custom",
              path: ["recoveryPackIntervention"],
              message: "Pack attribution requires an intervention event",
            });
          if (
            event.navigation &&
            !["navigation.jumped", "navigation.returned", "navigation.revisited"].includes(
              event.type,
            )
          )
            ctx.addIssue({
              code: "custom",
              path: ["navigation"],
              message: "Navigation metadata requires a navigation event",
            });
          if (
            event.navigation &&
            event.blockId?.toLowerCase() !== event.navigation.toBlockId.toLowerCase()
          )
            ctx.addIssue({
              code: "custom",
              path: ["navigation"],
              message: "Navigation target must match the presented block",
            });
        }),
    ),
    navigation: PresentationNavigationReportSchema,
  })
  .strict()
  .superRefine(validatePresentationNavigationReport);
export type PresentationReportV6 = z.infer<typeof PresentationReportV6Schema>;

export const PresentationReportV7Schema = z
  .object({
    ...PresentationReportV6Schema.shape,
    schemaVersion: z.literal(7),
    timeline: z.array(
      z
        .object({
          ...PresentationReportV2Schema.shape.timeline.element.shape,
          type: z.enum([
            ...PresentationReportTimelineEventTypeSchema.options,
            "navigation.jumped",
            "navigation.returned",
            "navigation.revisited",
            "navigation.branched",
            "scene.reveal_changed",
          ]),
          navigation: PresentationNavigationEventSchema.optional(),
          interaction: PresentationInteractionEventSchema.optional(),
          branch: PresentationBranchEventSchema.optional(),
        })
        .strict()
        .superRefine((event, ctx) => {
          if (event.recoveryPackIntervention && event.type !== "intervention.presented")
            ctx.addIssue({
              code: "custom",
              path: ["recoveryPackIntervention"],
              message: "Pack attribution requires an intervention event",
            });
          if (
            event.navigation &&
            (!event.type.startsWith("navigation.") ||
              event.navigation.toBlockId.toLowerCase() !== event.blockId?.toLowerCase())
          )
            ctx.addIssue({
              code: "custom",
              path: ["navigation"],
              message: "Navigation metadata must match the presented target",
            });
          if (
            (event.type === "scene.reveal_changed") !== Boolean(event.interaction) ||
            (event.interaction &&
              event.interaction.blockId.toLowerCase() !== event.blockId?.toLowerCase())
          )
            ctx.addIssue({
              code: "custom",
              path: ["interaction"],
              message: "Reveal metadata requires its current frozen block",
            });
          if (
            (event.type === "navigation.branched") !== Boolean(event.branch) ||
            (event.branch &&
              (event.branch.targetBlockId.toLowerCase() !== event.blockId?.toLowerCase() ||
                !event.navigation ||
                event.navigation.fromBlockId?.toLowerCase() !==
                  event.branch.sourceBlockId.toLowerCase()))
          )
            ctx.addIssue({
              code: "custom",
              path: ["branch"],
              message: "Branch metadata requires its accepted source and target",
            });
        }),
    ),
    interactionSummary: z
      .object({
        revealChangeCount: z.number().int().nonnegative(),
        branchCount: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict()
  .superRefine(validatePresentationNavigationReport);
export type PresentationReportV7 = z.infer<typeof PresentationReportV7Schema>;

export const PresentationReportSchema = z.discriminatedUnion("schemaVersion", [
  PresentationReportV1Schema,
  PresentationReportV2Schema,
  PresentationReportV3Schema,
  PresentationReportV4Schema,
  PresentationReportV5Schema,
  PresentationReportV6Schema,
  PresentationReportV7Schema,
]);
export type PresentationReport = z.infer<typeof PresentationReportSchema>;

export const PresentationReportEnvelopeSchema = z
  .object({
    reportStatus: PresentationReportStatusSchema,
    report: PresentationReportSchema.nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.reportStatus === "ready" && value.report === null) {
      context.addIssue({
        code: "custom",
        path: ["report"],
        message: "A ready Presentation report must include its immutable evidence",
      });
    }
    if (value.reportStatus === "failed" && value.report !== null) {
      context.addIssue({
        code: "custom",
        path: ["report"],
        message: "A failed Presentation report cannot include evidence",
      });
    }
  });
export type PresentationReportEnvelope = z.infer<typeof PresentationReportEnvelopeSchema>;

/** Opt-in session context keeps the persisted V1 report and original REST envelope unchanged. */
export const PresentationReportWithSessionContextEnvelopeSchema =
  PresentationReportEnvelopeSchema.safeExtend({
    sessionContext: z.object({ timeMode: PresentationTimeModeSchema }).strict(),
  });
export type PresentationReportWithSessionContextEnvelope = z.infer<
  typeof PresentationReportWithSessionContextEnvelopeSchema
>;

export * from "./recovery-pack-exports";
export * from "./feedback";
export * from "./idea-boards";

export * from "./private-presentation-templates";
export * from "./presentation-sharing";

export * from "./presentation-static-export";
export * from "./presentation-session-insights";
export * from "./presentation-review-feedback";
export * from "./presentation-assignments";
export * from "./presentation-reading-reports";
export * from "./presentation-practice";
export * from "./library-sharing";
export * from "./collaboration-groups";
export * from "./round-session-debrief";
