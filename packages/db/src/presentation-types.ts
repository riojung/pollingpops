import type {
  ApplyPresentationAuthoringJob,
  AuthoringDraft,
  CreateSourcePresentationBriefDraft,
  PresentationContent,
  PresentationDraft,
  PresentationBlockDraft,
  PresentationSlideTransition,
  PresentationTextLanguage,
  PrivatePresentationTemplateImagesRef,
  PrivatePresentationTemplatePollsRef,
  PrivatePresentationTemplateSectionsRef,
  PrivatePresentationTemplateStructureRef,
  PrivatePresentationTemplateStyleRef,
} from "@openround/contracts";
import type { LibraryArtifactDeletionResult } from "./types.js";

export interface PresentationRecord {
  id: string;
  workspaceId: string;
  title: string;
  description: string;
  status: "draft" | "published" | "archived";
  draft: PresentationDraft;
  draftRevision: number;
  draftSchemaVersion: number;
  currentVersionId: string | null;
  folderId: string | null;
  publishedDraftRevision: number | null;
  lastEditedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PresentationVersionRecord {
  id: string;
  workspaceId: string;
  presentationId: string;
  version: number;
  content: PresentationContent;
  /** Contract version used to validate and upcast immutable published content. */
  contentSchemaVersion?: number;
  contentHash: string;
  sourceDraftRevision: number;
  publishedAt: Date;
}

export interface PresentationSummaryRecord extends Omit<PresentationRecord, "draft"> {
  blockCount: number;
  /** Creator-only first visible slide for Library recognition; no separate draft fetch. */
  previewBlock?: PresentationBlockDraft | null;
}

export interface PresentationHistoryRecord {
  id: string;
  workspaceId: string;
  presentationId: string;
  revision: number;
  draft: PresentationDraft;
  /** Contract version used to validate and upcast this recovery snapshot. */
  draftSchemaVersion?: number;
  savedBy: string | null;
  mutationId: string | null;
  createdAt: Date;
}

export interface PresentationDraftUpdate {
  workspaceId: string;
  presentationId: string;
  draft: PresentationDraft;
  expectedRevision: number;
  mutationId: string;
  editorId: string;
  draftHash: string;
  /** Retain the pre-update draft while this accepted Recovery Pack update is current. */
  recoveryPackUpdateSourceRevision?: number | null;
  /** Serialize visual insertion with cancellation and preview expiry. */
  visualImportId?: string;
  /** Serialize reviewed AI insertion with source erasure, role changes and expiry. */
  assistanceJobId?: string;
  assistanceProposalHash?: string;
  /** Bind a reviewed single-node text replacement inside the locked draft transaction. */
  textAssistanceJobId?: string;
  textAssistanceProposalHash?: string;
  textAssistanceSourceDigest?: string;
  textAssistanceBlockId?: string;
  textAssistanceNodeId?: string;
  textAssistanceTargetLanguage?: PresentationTextLanguage;
  textAssistanceSourceLanguage?: PresentationTextLanguage | null;
  /** Serialize reviewed question insertion with exact saved source and private proposal authority. */
  questionSuggestionsJobId?: string;
  questionSuggestionsProposalHash?: string;
  questionSuggestionsSourceDigest?: string;
  questionSuggestionsBlockId?: string;
  questionSuggestionsSuggestionId?: string;
}

export type PresentationDraftMutationIdentity = Pick<
  PresentationDraftUpdate,
  "workspaceId" | "presentationId" | "expectedRevision" | "mutationId" | "draftHash"
> & {
  /** Recheck current edit access in the receipt lookup for in-deck authoring. */
  authoringEditorId?: string;
};

export interface PresentationSourceProposalDraftUpdate extends PresentationDraftUpdate {
  sourceProposal: { jobId: string; proposalHash: string; requestId: string };
  requestedSourceProposalHash?: string;
}

export interface PresentationSourceProposalDraftRecovery extends PresentationDraftMutationIdentity {
  sourceProposalEditorId: string;
  requestedSourceProposalHash?: string;
}

export interface PresentationSourceProposalDraftResult {
  presentation: PresentationRecord;
  insertedBlockIds: string[];
}

export interface PrivatePresentationTemplateScope {
  workspaceId: string;
  actorId: string;
}

export interface PrivatePresentationTemplateSummary {
  id: string;
  title: string;
  description: string;
  blockCount: number;
  createdAt: Date;
}

export interface PrivatePresentationTemplateRecord extends PrivatePresentationTemplateSummary {
  draft: PresentationDraft;
}

export interface SavePrivatePresentationTemplateInput extends PrivatePresentationTemplateScope {
  id: string;
  sourceId: string;
  sourceRevision: number;
}

export interface UsePrivatePresentationTemplateInput extends PrivatePresentationTemplateScope {
  id: string;
  requestId: string;
  auditRequestId?: string;
  title: string;
  description: string;
}

const privatePresentationTemplateMessages = {
  UNAUTHORIZED: "Your workspace role does not allow this action",
  AUTHORING_UNAVAILABLE: "Presentation authoring is unavailable for this workspace",
  SOURCE_UNAVAILABLE: "The source Presentation is unavailable",
  SOURCE_CHANGED: "The source Presentation changed. Preview the current draft before saving.",
  TEMPLATE_UNAVAILABLE: "The private Presentation template is unavailable",
  MEDIA_UNAVAILABLE: "A Presentation image is unavailable for this template",
  TEMPLATE_LIMIT: "Remove a private Presentation template before saving another",
  IDEMPOTENCY_CONFLICT: "This request was already used for a different template operation",
  IMPORT_TARGET_UNAVAILABLE: "The Presentation created from this template is unavailable",
};

export class PrivatePresentationTemplateError extends Error {
  constructor(readonly code: keyof typeof privatePresentationTemplateMessages) {
    super(privatePresentationTemplateMessages[code]);
    this.name = "PrivatePresentationTemplateError";
  }
}

export interface PresentationRepository {
  listPresentations(
    workspaceId: string,
    includeArchived?: boolean,
  ): Promise<PresentationSummaryRecord[]>;
  listPrivatePresentationTemplates(
    scope: PrivatePresentationTemplateScope,
  ): Promise<PrivatePresentationTemplateSummary[]>;
  getPrivatePresentationTemplate(
    scope: PrivatePresentationTemplateScope,
    id: string,
  ): Promise<PrivatePresentationTemplateRecord | null>;
  privatePresentationTemplateImagesAvailable(
    workspaceId: string,
    draft: PresentationDraft,
  ): Promise<boolean>;
  savePrivatePresentationTemplate(
    input: SavePrivatePresentationTemplateInput,
    allowNewSave?: boolean,
  ): Promise<{ status: "created" | "duplicate"; template: PrivatePresentationTemplateRecord }>;
  deletePrivatePresentationTemplate(
    scope: PrivatePresentationTemplateScope,
    id: string,
  ): Promise<boolean>;
  usePrivatePresentationTemplate(
    input: UsePrivatePresentationTemplateInput,
    allowNewCreation?: boolean,
  ): Promise<{ status: "created" | "duplicate"; presentationId: string }>;
  createPresentation(input: PresentationRecord): Promise<PresentationRecord>;
  /** A closed creation gate still permits authorized recovery of an accepted receipt. */
  createPresentationIdempotently(
    input: PresentationRecord,
    intent: PresentationCreationIntent,
    allowNewCreation?: boolean,
  ): Promise<{ status: "created" | "duplicate"; presentation: PresentationRecord }>;
  createPresentationFromAuthoringJob(
    input: PresentationSourceCreation,
    buildDraft: (output: AuthoringDraft) => PresentationDraft,
  ): Promise<{ status: "created" | "duplicate"; presentation: PresentationRecord }>;
  createPresentationFromBriefProposal(
    input: PresentationBriefCreation,
  ): Promise<{ status: "created" | "duplicate"; presentation: PresentationRecord }>;
  insertPresentationBriefProposal(
    input: PresentationBriefInsertion,
  ): Promise<PresentationRecord | null>;
  getPresentation(workspaceId: string, presentationId: string): Promise<PresentationRecord | null>;
  updatePresentationDraft(
    input: PresentationSourceProposalDraftUpdate,
  ): Promise<PresentationSourceProposalDraftResult | null>;
  updatePresentationDraft(input: PresentationDraftUpdate): Promise<PresentationRecord | null>;
  recoverPresentationDraftMutation(
    input: PresentationSourceProposalDraftRecovery,
  ): Promise<PresentationSourceProposalDraftResult | null>;
  recoverPresentationDraftMutation(
    input: PresentationDraftMutationIdentity,
  ): Promise<PresentationRecord | null>;
  publishPresentation(
    input: PresentationVersionRecord,
    expectedDraftRevision: number,
  ): Promise<PresentationVersionRecord>;
  getPresentationVersion(
    workspaceId: string,
    versionId: string,
  ): Promise<PresentationVersionRecord | null>;
  getPresentationVersionSlideTransition(
    workspaceId: string,
    presentationId: string,
    versionId: string,
  ): Promise<PresentationSlideTransition | undefined>;
  listPresentationHistory(
    workspaceId: string,
    presentationId: string,
    limit?: number,
  ): Promise<PresentationHistoryRecord[]>;
  restorePresentationHistory(input: {
    workspaceId: string;
    presentationId: string;
    historyRevision: number;
    expectedRevision: number;
    mutationId: string;
    editorId: string;
  }): Promise<PresentationRecord | null>;
  organizePresentation(
    workspaceId: string,
    presentationId: string,
    folderId: string | null,
  ): Promise<PresentationRecord | null>;
  deletePresentation(
    workspaceId: string,
    presentationId: string,
  ): Promise<LibraryArtifactDeletionResult>;
  archivePresentation(
    workspaceId: string,
    presentationId: string,
    archived: boolean,
  ): Promise<PresentationRecord | null>;
}

export class PresentationCreationError extends Error {
  constructor(
    readonly code:
      | "CONFLICT"
      | "DELETED"
      | "UNAUTHORIZED"
      | "UNAVAILABLE"
      | "BRIEF_PROPOSAL_UNAVAILABLE"
      | "TEMPLATE_IMAGES_UNAVAILABLE"
      | "TEMPLATE_POLLS_UNAVAILABLE"
      | "TEMPLATE_SECTIONS_UNAVAILABLE"
      | "TEMPLATE_STRUCTURE_UNAVAILABLE"
      | "TEMPLATE_STYLE_UNAVAILABLE"
      | "SOURCE_NOT_FOUND"
      | "SOURCE_PAUSED"
      | "SOURCE_CONFLICT"
      | "INSERTION_ANCHOR_NOT_FOUND"
      | "INSERTION_TARGET_INCOMPATIBLE"
      | "INSERTION_LIMIT",
  ) {
    super("This presentation creation request is unavailable");
    this.name = "PresentationCreationError";
  }
}

export class PresentationSourceProposalError extends Error {
  constructor(readonly code: "SOURCE_NOT_FOUND" | "SOURCE_CONFLICT" | "RECOVERY_UNAVAILABLE") {
    super("This presentation source proposal insertion is unavailable");
    this.name = "PresentationSourceProposalError";
  }
}

export type PresentationSourceCreation = ApplyPresentationAuthoringJob & {
  workspaceId: string;
  actorId: string;
  jobId: string;
  requestId: string;
};

export interface PresentationBriefProposalAccess {
  workspaceId: string;
  actorId: string;
  sessionId: string;
  jobId: string;
  proposalRevision: string;
  slideIndices: number[];
  interactionIndices?: number[];
  chartSlideIndex?: number;
  diagramSlideIndex?: number;
  allowNewCreation: boolean;
  now: Date;
  auditRequestId?: string;
  featurePolicyRevision?: number;
}

export interface PresentationBriefCreation extends PresentationBriefProposalAccess {
  creationRequestId: string;
  templateStyle?: PrivatePresentationTemplateStyleRef;
  templateStructure?: PrivatePresentationTemplateStructureRef;
  templateSections?: PrivatePresentationTemplateSectionsRef;
  templatePolls?: PrivatePresentationTemplatePollsRef;
  templateImages?: PrivatePresentationTemplateImagesRef;
  templateFills?: CreateSourcePresentationBriefDraft["templateFills"];
}

export interface PresentationBriefInsertion extends PresentationBriefProposalAccess {
  presentationId: string;
  mutationId: string;
  expectedRevision: number;
  afterBlockId: string | null;
}

export interface PresentationCreationIntent {
  creationRequestId: string;
  creationContext: { actorId: string; workspaceId: string };
  initialSlide?: "native" | "classic";
  /** Internal digest of the reviewed language and ordered, normalized slide text and notes. */
  reviewedBriefSlidesDigest?: string;
}

export class PresentationDraftConflictError extends Error {
  constructor(
    public readonly expectedRevision: number,
    public readonly currentRevision: number,
    public readonly currentEditorId: string | null,
  ) {
    super("The presentation was changed in another editor");
    this.name = "PresentationDraftConflictError";
  }
}

export class PresentationMutationConflictError extends Error {
  constructor(public readonly mutationId: string) {
    super("The presentation mutation ID was already used for another change");
    this.name = "PresentationMutationConflictError";
  }
}

export class PresentationArchivedError extends Error {
  constructor() {
    super("Archived presentations cannot be published");
    this.name = "PresentationArchivedError";
  }
}
