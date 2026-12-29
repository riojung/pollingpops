import { createHash, randomUUID } from "node:crypto";
import {
  AuthoringDraftSchema,
  CreatePresentationSchema,
  CreateSourcePresentationBriefDraftSchema,
  InsertSourcePresentationBriefSlidesSchema,
  PresentationDraftSchema,
  PresentationSlideTransitionSchema,
  PrivatePresentationTemplateUseSchema,
  PRESENTATION_NATIVE_DOCUMENT_MAX_BYTES,
  applyPrivatePresentationTemplateStyle,
  authoringDraftContentHash,
  authoredPresentationSlideTransition,
  createSourcePresentationBriefDraft,
  parseSourcePresentationDiagram,
  privatePresentationTemplateDraft,
  privatePresentationTemplateImages,
  privatePresentationTemplateLimit,
  privatePresentationTemplatePollSlot,
  privatePresentationTemplatePolls,
  privatePresentationTemplateSections,
  privatePresentationTemplateStructure,
  privatePresentationTemplateStructureSlotMatches,
  privatePresentationTemplateStyle,
  sourcePresentationBriefDestinationVersion,
  type AuthoringDraft,
  type PresentationDraft,
  type PrivatePresentationTemplateImages,
  type PrivatePresentationTemplatePolls,
  type PrivatePresentationTemplateSections,
  type PrivatePresentationTemplateSlotRange,
  type PrivatePresentationTemplateStructure,
  type PrivatePresentationTemplateStructureRef,
  type PrivatePresentationTemplateStyle,
  type PrivatePresentationTemplateStyleRef,
  type SourcePresentationBriefProposal,
} from "@openround/contracts";
import type { PoolClient, QueryResultRow } from "pg";
import {
  MemoryRepository,
  type MemoryRepositoryLifecycleContext,
  type MemoryRepositoryLifecycleExtension,
} from "./memory.js";
import { PostgresRepository } from "./postgres.js";
import { getMemoryPlatformRepository } from "./platform-memory.js";
import { stablePlatformJson } from "./platform-service.js";
import {
  assertPresentationBriefCreationUnexpired,
  readMemoryPresentationBriefForCreation,
  readPostgresPresentationBriefForCreation,
} from "./round-brief-jobs.js";
import { assertMemoryPresentationVisualImportReady } from "./presentation-visual-imports.js";
import { PresentationVisualImportError } from "./presentation-visual-import-types.js";
import { assertMemoryPresentationAssistanceReady } from "./presentation-assistance.js";
import {
  isMemoryAuthoringWorkspaceActive,
  lockActivePostgresAuthoringWorkspace,
} from "./authoring-workspace-state.js";
import { PresentationAssistanceError } from "./presentation-assistance-types.js";
import {
  assertMemoryPresentationTextAssistanceReady,
  assertPresentationTextAssistanceSource,
} from "./presentation-text-assistance.js";
import { PresentationTextAssistanceError } from "./presentation-text-assistance-types.js";
import {
  assertMemoryPresentationQuestionSuggestionsReady,
  assertPresentationQuestionSuggestionsSource,
  assertPresentationQuestionSuggestionsInsertion,
} from "./presentation-question-suggestions.js";
import { PresentationQuestionSuggestionsError } from "./presentation-question-suggestions-types.js";
import { lockPresentationAssistanceActors } from "./presentation-assistance-identity.js";
import {
  AuthoringJobCanceledError,
  FolderError,
  type AuditEventRecord,
  type AuthoringJobRecord,
  type LibraryArtifactDeletionResult,
  type Repository,
} from "./types.js";
import { presentationMediaIds } from "./media-references.js";
import {
  PRESENTATION_CONTENT_SCHEMA_VERSION,
  PRESENTATION_DRAFT_SCHEMA_VERSION,
  upcastPresentationContent,
  upcastPresentationDraft,
} from "./artifact-schemas.js";
import {
  PresentationArchivedError,
  PresentationDraftConflictError,
  PresentationMutationConflictError,
  PresentationCreationError,
  PresentationSourceProposalError,
  PrivatePresentationTemplateError,
  type PresentationBriefCreation,
  type PresentationBriefInsertion,
  type PresentationCreationIntent,
  type PresentationDraftMutationIdentity,
  type PresentationDraftUpdate,
  type PresentationHistoryRecord,
  type PresentationRecord,
  type PresentationRepository,
  type PresentationSourceCreation,
  type PresentationSourceProposalDraftRecovery,
  type PresentationSourceProposalDraftResult,
  type PresentationSourceProposalDraftUpdate,
  type PresentationSummaryRecord,
  type PresentationVersionRecord,
  type PrivatePresentationTemplateRecord,
  type PrivatePresentationTemplateScope,
  type PrivatePresentationTemplateSummary,
  type SavePrivatePresentationTemplateInput,
  type UsePrivatePresentationTemplateInput,
} from "./presentation-types.js";

interface PresentationMutationReceipt {
  workspaceId: string;
  presentationId: string;
  expectedRevision: number;
  resultingRevision: number;
  draftHash: string;
  recoveryPackUpdateSourceRevision: number | null;
  sourceProposalInsertedBlockIds?: string[] | null;
  sourceProposalHash?: string | null;
  createdAt: Date;
}

type DraftUpdate = PresentationDraftUpdate &
  Partial<
    Pick<PresentationSourceProposalDraftUpdate, "sourceProposal" | "requestedSourceProposalHash">
  >;
type BriefDraftUpdate = Omit<DraftUpdate, "draft"> & { sourceBrief: PresentationBriefInsertion };
type DraftRecovery = PresentationDraftMutationIdentity &
  Partial<
    Pick<
      PresentationSourceProposalDraftRecovery,
      "sourceProposalEditorId" | "requestedSourceProposalHash"
    >
  >;

interface PresentationCreationReceipt {
  workspaceId: string;
  presentationId: string;
  intentHash: string;
}

type PresentationCreationIdentity = { requestId: string; intentHash: string };

interface PrivatePresentationTemplateRow {
  id: string;
  requestHash: string;
  draft: PresentationDraft | null;
  createdAt: Date;
}

function privatePresentationTemplateKey(scope: PrivatePresentationTemplateScope, id: string) {
  return `${scope.workspaceId}:${scope.actorId}:${id.toLowerCase()}`;
}

export function privatePresentationTemplateStyleDigest(style: PrivatePresentationTemplateStyle) {
  return createHash("sha256")
    .update(stablePlatformJson(["private-presentation-template-style-v1", style]))
    .digest("hex");
}

export function privatePresentationTemplateStructureDigest(
  structure: PrivatePresentationTemplateStructure,
  format?: PrivatePresentationTemplateStructureRef["format"],
) {
  const domain = `private-presentation-template${format ? `-${format}` : ""}-structure-v1`;
  return createHash("sha256")
    .update(stablePlatformJson([domain, structure]))
    .digest("hex");
}

export function privatePresentationTemplateSectionsDigest(
  sections: PrivatePresentationTemplateSections,
) {
  return createHash("sha256")
    .update(stablePlatformJson(["private-presentation-template-sections-v1", sections]))
    .digest("hex");
}

export function privatePresentationTemplatePollsDigest(polls: PrivatePresentationTemplatePolls) {
  return createHash("sha256")
    .update(stablePlatformJson(["private-presentation-template-polls-v1", polls]))
    .digest("hex");
}

export function privatePresentationTemplateImagesDigest(images: PrivatePresentationTemplateImages) {
  return createHash("sha256")
    .update(stablePlatformJson(["private-presentation-template-images-v1", images]))
    .digest("hex");
}

function matchPrivatePresentationTemplateProjection<Projection>(
  draft: PresentationDraft | null | undefined,
  digest: string,
  project: (
    draft: PresentationDraft,
    range: PrivatePresentationTemplateSlotRange,
  ) => Projection | null,
  projectionDigest: (projection: Projection) => string,
) {
  if (!draft) return undefined;
  // A legacy pin approves only the standard projection, even on a longer proposal.
  for (const range of ["standard", "extended"] as const) {
    const projection = project(draft, range);
    if (projection && projectionDigest(projection) === digest) return projection;
  }
}

function resolvePrivatePresentationTemplateImages(
  { templateImages }: PresentationBriefCreation,
  row: PrivatePresentationTemplateRow | undefined,
) {
  if (!templateImages) return undefined;
  const images = matchPrivatePresentationTemplateProjection(
    row?.draft,
    templateImages.digest,
    privatePresentationTemplateImages,
    privatePresentationTemplateImagesDigest,
  );
  if (!images || templateImages.slideIndices.some((index) => images.slots[index] == null))
    throw new PresentationCreationError("TEMPLATE_IMAGES_UNAVAILABLE");
  return images.slots.map((slot, index) =>
    templateImages.slideIndices.includes(index) ? slot : null,
  );
}

function resolvePrivatePresentationTemplatePolls(
  input: PresentationBriefCreation,
  proposal: SourcePresentationBriefProposal,
  row: PrivatePresentationTemplateRow | undefined,
) {
  const pin = input.templatePolls;
  if (!pin) return undefined;
  const polls = matchPrivatePresentationTemplateProjection(
    row?.draft,
    pin.digest,
    privatePresentationTemplatePolls,
    privatePresentationTemplatePollsDigest,
  );
  if (
    !polls ||
    !input.interactionIndices?.some((index) => {
      const interaction = proposal.slides[index]?.interaction;
      return (
        interaction && privatePresentationTemplatePollSlot(polls, index, interaction.choices.length)
      );
    })
  )
    throw new PresentationCreationError("TEMPLATE_POLLS_UNAVAILABLE");
  return polls;
}

function resolvePrivatePresentationTemplateSections(
  input: PresentationBriefCreation,
  row: PrivatePresentationTemplateRow | undefined,
) {
  const pin = input.templateSections;
  if (!pin) return undefined;
  const sections = matchPrivatePresentationTemplateProjection(
    row?.draft,
    pin.digest,
    privatePresentationTemplateSections,
    privatePresentationTemplateSectionsDigest,
  );
  if (!sections || !input.slideIndices.some((index) => sections.slots[index] != null))
    throw new PresentationCreationError("TEMPLATE_SECTIONS_UNAVAILABLE");
  return sections;
}

function resolvePrivatePresentationTemplateStructure(
  input: PresentationBriefCreation,
  proposal: SourcePresentationBriefProposal,
  row: PrivatePresentationTemplateRow | undefined,
) {
  const pin = input.templateStructure;
  if (!pin) return undefined;
  const structure = matchPrivatePresentationTemplateProjection(
    row?.draft,
    pin.digest,
    (draft, range) => privatePresentationTemplateStructure(draft, pin.format, range),
    (projection) => privatePresentationTemplateStructureDigest(projection, pin.format),
  );
  const diagram =
    pin.format === "diagram" && input.diagramSlideIndex !== undefined
      ? proposal.slides[input.diagramSlideIndex]?.diagram
      : undefined;
  const diagramSteps = diagram && parseSourcePresentationDiagram(diagram.quote)?.length;
  if (
    !structure ||
    !input.slideIndices.some((index) =>
      privatePresentationTemplateStructureSlotMatches(
        structure.slots[index],
        index === input.chartSlideIndex
          ? "chart"
          : index === input.diagramSlideIndex
            ? "diagram"
            : undefined,
        index === input.diagramSlideIndex ? diagramSteps : undefined,
      ),
    ) ||
    // A layout can fall back on other slides, but every reviewed fill must have its frame.
    input.templateFills?.some(
      ({ slideIndex }) =>
        !structure.slots[slideIndex]?.placeholder ||
        slideIndex === input.chartSlideIndex ||
        slideIndex === input.diagramSlideIndex,
    )
  )
    throw new PresentationCreationError("TEMPLATE_STRUCTURE_UNAVAILABLE");
  return structure;
}

function resolvePrivatePresentationTemplateStyle(
  pin: PrivatePresentationTemplateStyleRef,
  row: PrivatePresentationTemplateRow | undefined,
) {
  if (!row?.draft) throw new PresentationCreationError("TEMPLATE_STYLE_UNAVAILABLE");
  const style = privatePresentationTemplateStyle(row.draft);
  if (privatePresentationTemplateStyleDigest(style) !== pin.digest)
    throw new PresentationCreationError("TEMPLATE_STYLE_UNAVAILABLE");
  return style;
}

function privatePresentationTemplateSaveHash(input: SavePrivatePresentationTemplateInput) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "private-presentation-template-save-v1",
        input.sourceId.toLowerCase(),
        input.sourceRevision,
      ]),
    )
    .digest("hex");
}

function privatePresentationTemplateSummary(
  id: string,
  draft: PresentationDraft,
  createdAt: Date,
): PrivatePresentationTemplateSummary {
  return {
    id,
    title: draft.title,
    description: draft.description,
    blockCount: draft.blocks.length,
    createdAt: new Date(createdAt),
  };
}

function privatePresentationTemplateRecord(
  id: string,
  draft: PresentationDraft,
  createdAt: Date,
): PrivatePresentationTemplateRecord {
  return { ...privatePresentationTemplateSummary(id, draft, createdAt), draft: clone(draft) };
}

function recoverPrivatePresentationTemplateSave(
  prior: PrivatePresentationTemplateRow,
  requestHash: string,
) {
  if (prior.requestHash !== requestHash)
    throw new PrivatePresentationTemplateError("IDEMPOTENCY_CONFLICT");
  if (!prior.draft) throw new PrivatePresentationTemplateError("TEMPLATE_UNAVAILABLE");
  return {
    status: "duplicate" as const,
    template: privatePresentationTemplateRecord(prior.id, prior.draft, prior.createdAt),
  };
}

function snapshotPrivatePresentationTemplate(source: PresentationRecord, revision: number) {
  if (source.draftRevision !== revision)
    throw new PrivatePresentationTemplateError("SOURCE_CHANGED");
  const draft = privatePresentationTemplateDraft(source.draft);
  if (!draft) throw new PrivatePresentationTemplateError("SOURCE_UNAVAILABLE");
  return draft;
}

function privatePresentationTemplateUse(input: UsePrivatePresentationTemplateInput) {
  const parsed = PrivatePresentationTemplateUseSchema.safeParse({
    requestId: input.requestId,
    title: input.title,
    description: input.description,
  });
  if (!parsed.success) throw new PrivatePresentationTemplateError("IDEMPOTENCY_CONFLICT");
  const { requestId, title, description } = parsed.data;
  return {
    title,
    description,
    identity: {
      requestId,
      intentHash: createHash("sha256")
        .update(
          JSON.stringify([
            "private-presentation-template-use-v1",
            input.workspaceId,
            input.actorId,
            input.id.toLowerCase(),
            title,
            description,
          ]),
        )
        .digest("hex"),
    },
  };
}

function presentationFromPrivateTemplate(
  scope: PrivatePresentationTemplateScope,
  draft: PresentationDraft,
  { title, description }: Pick<UsePrivatePresentationTemplateInput, "title" | "description">,
): PresentationRecord {
  const createdAt = new Date();
  return {
    id: randomUUID(),
    workspaceId: scope.workspaceId,
    title,
    description,
    status: "draft",
    draft: { ...draft, title, description },
    draftSchemaVersion: draft.schemaVersion,
    draftRevision: 0,
    currentVersionId: null,
    publishedDraftRevision: null,
    lastEditedBy: scope.actorId,
    folderId: null,
    createdAt,
    updatedAt: createdAt,
  };
}

function privatePresentationTemplateCreationAudit(
  input: UsePrivatePresentationTemplateInput,
  presentation: PresentationRecord,
): AuditEventRecord {
  return {
    id: randomUUID(),
    workspaceId: input.workspaceId,
    actorId: input.actorId,
    action: "presentation.create",
    targetType: "presentation",
    targetId: presentation.id,
    requestId: input.auditRequestId ?? input.requestId.toLowerCase(),
    metadata: { source: "private_presentation_template" },
    createdAt: presentation.createdAt,
  };
}

function privatePresentationTemplateMediaUnavailable(error: unknown) {
  return (
    error instanceof Error &&
    (error as { constraint?: string }).constraint ===
      "private_presentation_template_media_available"
  );
}

async function lockPostgresPrivatePresentationTemplateMedia(
  client: PoolClient,
  workspaceId: string,
  draft: PresentationDraft,
) {
  const mediaIds = presentationMediaIds(draft);
  if (mediaIds.length)
    await client.query("SELECT openround_assert_private_presentation_template_media($1, $2)", [
      workspaceId,
      mediaIds,
    ]);
}

function privatePresentationTemplateError(error: unknown): never {
  if (error instanceof PresentationCreationError) {
    switch (error.code) {
      case "UNAUTHORIZED":
        throw new PrivatePresentationTemplateError("UNAUTHORIZED");
      case "CONFLICT":
        throw new PrivatePresentationTemplateError("IDEMPOTENCY_CONFLICT");
      case "DELETED":
        throw new PrivatePresentationTemplateError("IMPORT_TARGET_UNAVAILABLE");
    }
  }
  if (privatePresentationTemplateMediaUnavailable(error)) {
    throw new PrivatePresentationTemplateError("MEDIA_UNAVAILABLE");
  }
  throw error;
}

function draftWriteContent(input: DraftUpdate | BriefDraftUpdate) {
  return "sourceBrief" in input
    ? { sourceBrief: input.sourceBrief, suppliedDraft: null }
    : {
        sourceBrief: null,
        suppliedDraft: upcastPresentationDraft(input.draft, input.draft.schemaVersion),
      };
}

function briefProposalCreationWrite(input: PresentationBriefCreation) {
  const parsed = CreateSourcePresentationBriefDraftSchema.safeParse({
    creationRequestId: input.creationRequestId,
    creationContext: { actorId: input.actorId, workspaceId: input.workspaceId },
    jobId: input.jobId,
    proposalRevision: input.proposalRevision,
    slideIndices: input.slideIndices,
    interactionIndices: input.interactionIndices,
    chartSlideIndex: input.chartSlideIndex,
    diagramSlideIndex: input.diagramSlideIndex,
    templateStyle: input.templateStyle,
    templateStructure: input.templateStructure,
    templateSections: input.templateSections,
    templatePolls: input.templatePolls,
    templateImages: input.templateImages,
    templateFills: input.templateFills,
    reviewed: true,
  });
  if (!parsed.success || !Number.isFinite(input.now.getTime()))
    throw new PresentationCreationError("SOURCE_CONFLICT");
  const {
    creationContext,
    creationRequestId,
    jobId,
    proposalRevision,
    chartSlideIndex,
    diagramSlideIndex,
    templateStyle,
    templateStructure,
    templateSections,
    templatePolls,
  } = parsed.data;
  const templateImages = parsed.data.templateImages && {
    ...parsed.data.templateImages,
    slideIndices: parsed.data.templateImages.slideIndices.toSorted((left, right) => left - right),
  };
  const slideIndices = parsed.data.slideIndices.toSorted((left, right) => left - right);
  const interactionIndices = (parsed.data.interactionIndices ?? []).toSorted(
    (left, right) => left - right,
  );
  const templateFills = parsed.data.templateFills?.toSorted(
    (left, right) => left.slideIndex - right.slideIndex,
  );
  return {
    input: {
      ...input,
      slideIndices,
      interactionIndices,
      chartSlideIndex,
      diagramSlideIndex,
      templateStyle,
      templateStructure,
      templateSections,
      templatePolls,
      templateImages,
      templateFills,
    },
    templateId:
      templateStructure?.id ??
      templateStyle?.id ??
      templateSections?.id ??
      templatePolls?.id ??
      templateImages?.id,
    identity: {
      requestId: creationRequestId,
      intentHash: createHash("sha256")
        .update(
          JSON.stringify([
            "presentation-source-brief-creation-v1",
            creationContext,
            jobId,
            proposalRevision,
            slideIndices,
            // Keep existing receipts valid for slide-only approvals.
            ...(interactionIndices.length ? [interactionIndices] : []),
            ...(chartSlideIndex === undefined ? [] : [{ chartSlideIndex }]),
            ...(diagramSlideIndex === undefined ? [] : [{ diagramSlideIndex }]),
            ...(templateStyle === undefined ? [] : [{ templateStyle }]),
            ...(templateStructure === undefined ? [] : [{ templateStructure }]),
            ...(templateSections === undefined ? [] : [{ templateSections }]),
            ...(templatePolls === undefined ? [] : [{ templatePolls }]),
            ...(templateImages === undefined ? [] : [{ templateImages }]),
            ...(templateFills?.length ? [{ templateFills }] : []),
          ]),
        )
        .digest("hex"),
    },
  };
}

function briefProposalPresentationRecord(
  input: PresentationBriefCreation,
  source: Awaited<ReturnType<typeof readPostgresPresentationBriefForCreation>>,
  template?: PrivatePresentationTemplateRow,
): PresentationRecord {
  const structure = resolvePrivatePresentationTemplateStructure(input, source.proposal, template);
  const style = input.templateStyle
    ? resolvePrivatePresentationTemplateStyle(input.templateStyle, template)
    : undefined;
  const sections = resolvePrivatePresentationTemplateSections(input, template);
  const polls = resolvePrivatePresentationTemplatePolls(input, source.proposal, template);
  const images = resolvePrivatePresentationTemplateImages(input, template);
  const reviewedDraft = createSourcePresentationBriefDraft(
    source.brief,
    source.proposal,
    input.slideIndices,
    randomUUID,
    input.interactionIndices,
    input.chartSlideIndex,
    input.diagramSlideIndex,
    structure,
    sections,
    polls,
    images,
    input.templateFills,
  );
  const draft = style ? applyPrivatePresentationTemplateStyle(reviewedDraft, style) : reviewedDraft;
  return {
    id: randomUUID(),
    workspaceId: input.workspaceId,
    title: draft.title,
    description: draft.description,
    status: "draft",
    draft,
    draftRevision: 0,
    draftSchemaVersion: draft.schemaVersion,
    currentVersionId: null,
    folderId: null,
    publishedDraftRevision: null,
    lastEditedBy: input.actorId,
    createdAt: source.now,
    updatedAt: source.now,
  };
}

function briefProposalCreationAudit(
  input: PresentationBriefCreation,
  presentation: PresentationRecord,
  proposal: SourcePresentationBriefProposal,
): AuditEventRecord {
  return {
    id: randomUUID(),
    workspaceId: input.workspaceId,
    actorId: input.actorId,
    action: "presentation.create",
    targetType: "presentation",
    targetId: presentation.id,
    requestId: input.auditRequestId ?? input.creationRequestId,
    metadata: {
      source:
        proposal.basis === "reviewed-brief"
          ? "reviewed_presentation_brief"
          : "source_presentation_brief",
    },
    createdAt: presentation.createdAt,
  };
}

function briefProposalDraftUpdate(input: PresentationBriefInsertion): BriefDraftUpdate {
  const parsed = InsertSourcePresentationBriefSlidesSchema.safeParse({
    mutationId: input.mutationId,
    creationContext: { actorId: input.actorId, workspaceId: input.workspaceId },
    jobId: input.jobId,
    proposalRevision: input.proposalRevision,
    slideIndices: input.slideIndices,
    interactionIndices: input.interactionIndices,
    chartSlideIndex: input.chartSlideIndex,
    diagramSlideIndex: input.diagramSlideIndex,
    reviewed: true,
    expectedRevision: input.expectedRevision,
    afterBlockId: input.afterBlockId,
  });
  const id = InsertSourcePresentationBriefSlidesSchema.shape.mutationId;
  const target = id.safeParse(input.presentationId);
  const session = id.safeParse(input.sessionId);
  if (
    !parsed.success ||
    !target.success ||
    !session.success ||
    !Number.isFinite(input.now.getTime())
  )
    throw new PresentationCreationError("SOURCE_CONFLICT");
  const {
    creationContext,
    mutationId,
    jobId,
    proposalRevision,
    expectedRevision,
    afterBlockId,
    chartSlideIndex,
    diagramSlideIndex,
  } = parsed.data;
  const slideIndices = parsed.data.slideIndices.toSorted((left, right) => left - right);
  const interactionIndices = (parsed.data.interactionIndices ?? []).toSorted(
    (left, right) => left - right,
  );
  const { workspaceId, actorId } = creationContext;
  const presentationId = target.data;
  return {
    workspaceId,
    presentationId,
    expectedRevision,
    mutationId,
    editorId: actorId,
    draftHash: createHash("sha256")
      .update(
        JSON.stringify([
          "presentation-source-brief-insert-v1",
          creationContext,
          jobId,
          proposalRevision,
          slideIndices,
          afterBlockId,
          ...(interactionIndices.length ? [interactionIndices] : []),
          ...(chartSlideIndex === undefined ? [] : [{ chartSlideIndex }]),
          ...(diagramSlideIndex === undefined ? [] : [{ diagramSlideIndex }]),
        ]),
      )
      .digest("hex"),
    sourceBrief: {
      ...input,
      workspaceId,
      actorId,
      sessionId: session.data,
      presentationId,
      mutationId,
      jobId,
      proposalRevision,
      slideIndices,
      interactionIndices,
      chartSlideIndex,
      diagramSlideIndex,
      expectedRevision,
      afterBlockId,
    },
  };
}

function insertBriefProposalBlocks(
  input: PresentationBriefInsertion,
  draft: PresentationDraft,
  { brief, proposal }: Awaited<ReturnType<typeof readPostgresPresentationBriefForCreation>>,
) {
  const schemaVersion = sourcePresentationBriefDestinationVersion(draft);
  if (schemaVersion === null) throw new PresentationCreationError("INSERTION_TARGET_INCOMPATIBLE");
  const blocks = [...draft.blocks];
  const anchorIndex = blocks.findIndex(({ id }) => id.toLowerCase() === input.afterBlockId);
  if (input.afterBlockId !== null && anchorIndex < 0)
    throw new PresentationCreationError("INSERTION_ANCHOR_NOT_FOUND");
  const inserted = createSourcePresentationBriefDraft(
    brief,
    proposal,
    input.slideIndices,
    randomUUID,
    input.interactionIndices,
    input.chartSlideIndex,
    input.diagramSlideIndex,
  );
  if (blocks.length + inserted.blocks.length > 200)
    throw new PresentationCreationError("INSERTION_LIMIT");
  blocks.splice(anchorIndex + 1, 0, ...inserted.blocks);
  const next = { ...draft, schemaVersion, blocks };
  if (Buffer.byteLength(JSON.stringify(next), "utf8") > PRESENTATION_NATIVE_DOCUMENT_MAX_BYTES)
    throw new PresentationCreationError("INSERTION_LIMIT");
  return PresentationDraftSchema.parse(next);
}

function briefProposalInsertionAudit(
  input: PresentationBriefInsertion,
  presentation: PresentationRecord,
  count: number,
  proposal: SourcePresentationBriefProposal,
): AuditEventRecord {
  return {
    id: randomUUID(),
    workspaceId: input.workspaceId,
    actorId: input.actorId,
    action:
      proposal.basis === "reviewed-brief"
        ? "presentation.reviewed_brief.insert"
        : "presentation.source_brief.insert",
    targetType: "presentation",
    targetId: presentation.id,
    requestId: input.auditRequestId ?? input.mutationId,
    metadata: { count },
    createdAt: presentation.updatedAt,
  };
}

function creationIdentity(input: PresentationRecord, intent: PresentationCreationIntent) {
  const { reviewedBriefSlidesDigest, ...creation } = intent;
  const request = CreatePresentationSchema.parse({
    title: input.title,
    description: input.description,
    ...creation,
  });
  if (
    request.creationContext?.actorId !== input.lastEditedBy?.toLowerCase() ||
    request.creationContext?.workspaceId !== input.workspaceId.toLowerCase()
  )
    throw new PresentationCreationError("CONFLICT");
  if (
    !input.lastEditedBy ||
    input.status !== "draft" ||
    input.draftRevision !== 0 ||
    input.currentVersionId !== null ||
    input.publishedDraftRevision !== null ||
    input.folderId !== null ||
    !Number.isFinite(input.createdAt.getTime()) ||
    presentationMediaIds(input.draft).length ||
    (reviewedBriefSlidesDigest !== undefined &&
      (request.initialSlide !== "native" || !/^[a-f0-9]{64}$/u.test(reviewedBriefSlidesDigest)))
  )
    throw new PresentationCreationError("CONFLICT");
  return {
    requestId: request.creationRequestId!,
    intentHash: createHash("sha256")
      .update(
        JSON.stringify({
          kind:
            reviewedBriefSlidesDigest === undefined
              ? "presentation-creation-v1"
              : "presentation-reviewed-brief-creation-v1",
          actorId: input.lastEditedBy.toLowerCase(),
          workspaceId: input.workspaceId.toLowerCase(),
          creationContext: request.creationContext,
          title: request.title,
          description: request.description,
          initialSlide: request.initialSlide ?? "classic",
          reviewedBriefSlidesDigest,
        }),
      )
      .digest("hex"),
  };
}

function sourceCreationIdentity(
  input: PresentationSourceCreation,
): PresentationCreationIdentity | null {
  if (input.mutationId === undefined && input.proposalHash === undefined) return null;
  if (!input.mutationId || !input.proposalHash) throw new PresentationCreationError("CONFLICT");
  // Derive a scoped key for the existing UUID receipt column. The request ID stays stable
  // when the client changes job, title, or selection, so those changes conflict on reuse.
  const key = createHash("sha256")
    .update(
      `presentation-source-apply-v1:${input.workspaceId}:${input.actorId}:${input.mutationId.toLowerCase()}`,
    )
    .digest();
  key[6] = (key[6]! & 0x0f) | 0x80;
  key[8] = (key[8]! & 0x3f) | 0x80;
  const hex = key.subarray(0, 16).toString("hex");
  return {
    requestId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
    intentHash: createHash("sha256")
      .update(
        JSON.stringify({
          kind: "presentation-source-apply-v1",
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          jobId: input.jobId,
          proposalHash: input.proposalHash,
          title: input.title,
          // The proposal's own order determines the deck order. Omission uses the default selection.
          selectedContentSlideIds: input.selectedContentSlideIds?.toSorted(),
          selectedQuestionIds: input.selectedQuestionIds?.toSorted(),
        }),
      )
      .digest("hex"),
  };
}

function sourcePresentationRecord(
  input: PresentationSourceCreation,
  output: unknown,
  buildDraft: (output: AuthoringDraft) => PresentationDraft,
): PresentationRecord {
  const reviewed = AuthoringDraftSchema.safeParse(output);
  if (
    !reviewed.success ||
    (input.proposalHash && input.proposalHash !== authoringDraftContentHash(reviewed.data))
  )
    throw new PresentationCreationError("SOURCE_CONFLICT");
  const draft = buildDraft(reviewed.data);
  // These legacy source jobs produce text and question blocks with no uploaded media.
  if (presentationMediaIds(draft).length) throw new PresentationCreationError("SOURCE_CONFLICT");
  const now = new Date();
  return normalizePresentationRecord({
    id: randomUUID(),
    workspaceId: input.workspaceId,
    title: draft.title,
    description: draft.description,
    status: "draft",
    draft,
    draftRevision: 0,
    draftSchemaVersion: draft.schemaVersion,
    currentVersionId: null,
    folderId: null,
    publishedDraftRevision: null,
    lastEditedBy: input.actorId,
    createdAt: now,
    updatedAt: now,
  });
}

function sourcePresentationAudit(
  input: PresentationSourceCreation,
  presentation: PresentationRecord,
  source: Pick<AuthoringJobRecord, "sourceType" | "sourceDigest">,
): AuditEventRecord {
  return {
    id: randomUUID(),
    workspaceId: input.workspaceId,
    actorId: input.actorId,
    action: "presentation.source_proposal.apply",
    targetType: "presentation",
    targetId: presentation.id,
    requestId: input.requestId,
    metadata: {
      authoringJobId: input.jobId,
      sourceType: source.sourceType,
      sourceDigest: source.sourceDigest,
    },
    createdAt: presentation.createdAt,
  };
}

function sourceProposalInsertionAudit(
  input: Pick<
    PresentationSourceProposalDraftUpdate,
    "workspaceId" | "presentationId" | "editorId" | "sourceProposal"
  >,
  source: Pick<AuthoringJobRecord, "sourceType" | "sourceDigest">,
  result: PresentationSourceProposalDraftResult,
): AuditEventRecord {
  return {
    id: randomUUID(),
    workspaceId: input.workspaceId,
    actorId: input.editorId,
    action: "presentation.source_proposal.insert",
    targetType: "presentation",
    targetId: input.presentationId,
    requestId: input.sourceProposal.requestId,
    metadata: {
      authoringJobId: input.sourceProposal.jobId,
      sourceType: source.sourceType,
      sourceDigest: source.sourceDigest,
      count: result.insertedBlockIds.length,
    },
    createdAt: result.presentation.updatedAt,
  };
}

function addedPresentationBlockIds(previous: PresentationDraft, accepted: PresentationDraft) {
  const previousIds = new Set(previous.blocks.map(({ id }) => id));
  return accepted.blocks.filter(({ id }) => !previousIds.has(id)).map(({ id }) => id);
}

function sourceProposalInsertionIds(previous: PresentationDraft, draft: PresentationDraft) {
  const insertedBlockIds = addedPresentationBlockIds(previous, draft);
  if (!insertedBlockIds.length) throw new PresentationSourceProposalError("SOURCE_CONFLICT");
  return insertedBlockIds;
}

function sourceProposalReplay(
  presentation: PresentationRecord,
  receipt: PresentationMutationReceipt,
  previous?: PresentationDraft,
): PresentationSourceProposalDraftResult {
  const insertedBlockIds =
    receipt.sourceProposalInsertedBlockIds ??
    (receipt.resultingRevision === receipt.expectedRevision
      ? []
      : previous && addedPresentationBlockIds(previous, presentation.draft));
  if (!insertedBlockIds) throw new PresentationSourceProposalError("RECOVERY_UNAVAILABLE");
  return { presentation, insertedBlockIds: [...insertedBlockIds] };
}

function assertReviewedSourceProposal(
  job: { status: AuthoringJobRecord["status"]; output: unknown; canceledAt?: Date | null },
  proposalHash: string,
  ownerCanEdit: boolean,
  requestedHash?: string,
) {
  if (ownerCanEdit && job.canceledAt) throw new AuthoringJobCanceledError();
  const output = AuthoringDraftSchema.safeParse(job.output);
  if (
    !ownerCanEdit ||
    job.status !== "ready" ||
    !output.success ||
    (requestedHash !== undefined && requestedHash !== proposalHash) ||
    authoringDraftContentHash(output.data) !== proposalHash
  )
    throw new PresentationSourceProposalError("SOURCE_CONFLICT");
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function normalizePresentationRecord(input: PresentationRecord): PresentationRecord {
  const draftSchemaVersion = input.draftSchemaVersion ?? input.draft.schemaVersion;
  const draft = upcastPresentationDraft(input.draft, draftSchemaVersion);
  return {
    ...input,
    title: draft.title,
    description: draft.description,
    draft,
    draftSchemaVersion,
  };
}

function normalizePresentationVersion(input: PresentationVersionRecord): PresentationVersionRecord {
  const contentSchemaVersion = input.contentSchemaVersion ?? input.content.schemaVersion;
  return {
    ...input,
    content: upcastPresentationContent(input.content, contentSchemaVersion),
    contentSchemaVersion,
  };
}

function normalizePresentationHistory(
  input: PresentationHistoryRecord,
  fallbackSchemaVersion = PRESENTATION_DRAFT_SCHEMA_VERSION,
): PresentationHistoryRecord {
  const draftSchemaVersion = input.draftSchemaVersion ?? fallbackSchemaVersion;
  return {
    ...input,
    draft: upcastPresentationDraft(input.draft, draftSchemaVersion),
    draftSchemaVersion,
  };
}

function presentationAtDraftRevision(
  current: PresentationRecord,
  snapshot: PresentationHistoryRecord,
): PresentationRecord {
  const normalized = normalizePresentationHistory(snapshot);
  return normalizePresentationRecord({
    ...current,
    title: normalized.draft.title,
    description: normalized.draft.description,
    draft: clone(normalized.draft),
    draftRevision: normalized.revision,
    draftSchemaVersion: normalized.draftSchemaVersion ?? PRESENTATION_DRAFT_SCHEMA_VERSION,
    lastEditedBy: normalized.savedBy,
    updatedAt: normalized.createdAt,
  });
}

function mutationKey(workspaceId: string, mutationId: string) {
  return `${workspaceId}:${mutationId}`;
}

function assertMutationMatches(
  receipt: PresentationMutationReceipt,
  input: DraftRecovery & Pick<PresentationDraftUpdate, "recoveryPackUpdateSourceRevision">,
) {
  if (
    receipt.workspaceId !== input.workspaceId ||
    receipt.presentationId !== input.presentationId ||
    receipt.expectedRevision !== input.expectedRevision ||
    receipt.draftHash !== input.draftHash ||
    receipt.recoveryPackUpdateSourceRevision !== (input.recoveryPackUpdateSourceRevision ?? null) ||
    // Historical writers have no reviewed hash. Requests omitting it can still use the old binding.
    (receipt.sourceProposalHash != null &&
      input.requestedSourceProposalHash !== undefined &&
      receipt.sourceProposalHash !== input.requestedSourceProposalHash)
  ) {
    throw new PresentationMutationConflictError(input.mutationId);
  }
}

function assertRecoveryPackUpdateSource(
  input: Pick<
    PresentationDraftUpdate,
    "recoveryPackUpdateSourceRevision" | "expectedRevision" | "mutationId"
  >,
) {
  if (
    input.recoveryPackUpdateSourceRevision != null &&
    (!Number.isSafeInteger(input.recoveryPackUpdateSourceRevision) ||
      input.recoveryPackUpdateSourceRevision < 0 ||
      input.recoveryPackUpdateSourceRevision !== input.expectedRevision)
  ) {
    throw new PresentationMutationConflictError(input.mutationId);
  }
}

function mapPresentation(row: QueryResultRow): PresentationRecord {
  const draftSchemaVersion = Number(row.draft_schema_version ?? PRESENTATION_DRAFT_SCHEMA_VERSION);
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    title: String(row.title),
    description: String(row.description),
    status: row.status,
    draft: upcastPresentationDraft(row.draft, draftSchemaVersion),
    draftRevision: Number(row.draft_revision),
    draftSchemaVersion,
    currentVersionId: row.current_version_id ? String(row.current_version_id) : null,
    folderId: row.folder_id ? String(row.folder_id) : null,
    publishedDraftRevision:
      row.published_draft_revision == null ? null : Number(row.published_draft_revision),
    lastEditedBy: row.last_edited_by ? String(row.last_edited_by) : null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(String(row.created_at)),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(String(row.updated_at)),
  };
}

function mapPresentationVersion(row: QueryResultRow): PresentationVersionRecord {
  const contentSchemaVersion = Number(
    row.content_schema_version ?? PRESENTATION_CONTENT_SCHEMA_VERSION,
  );
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    presentationId: String(row.presentation_id),
    version: Number(row.version),
    content: upcastPresentationContent(row.content, contentSchemaVersion),
    contentSchemaVersion,
    contentHash: String(row.content_hash),
    sourceDraftRevision: Number(row.source_draft_revision),
    publishedAt:
      row.published_at instanceof Date ? row.published_at : new Date(String(row.published_at)),
  };
}

function mapPresentationSummary(row: QueryResultRow): PresentationSummaryRecord {
  const draftSchemaVersion = Number(row.draft_schema_version ?? PRESENTATION_DRAFT_SCHEMA_VERSION);
  const draft = upcastPresentationDraft(row.draft, draftSchemaVersion);
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    title: String(row.title),
    description: String(row.description),
    status: row.status,
    draftRevision: Number(row.draft_revision),
    draftSchemaVersion,
    currentVersionId: row.current_version_id ? String(row.current_version_id) : null,
    folderId: row.folder_id ? String(row.folder_id) : null,
    publishedDraftRevision:
      row.published_draft_revision == null ? null : Number(row.published_draft_revision),
    lastEditedBy: row.last_edited_by ? String(row.last_edited_by) : null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(String(row.created_at)),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(String(row.updated_at)),
    blockCount: draft.blocks.length,
    previewBlock: presentationLibraryPreview(draft),
  };
}

function presentationLibraryPreview(draft: PresentationDraft) {
  const block = draft.blocks.find((item) => !item.hidden);
  if (!block) return null;
  return block.kind === "content"
    ? {
        ...block,
        speakerNotes: "",
        citations: [],
        sourceDisclosure: undefined,
        textAssistance: undefined,
      }
    : block;
}

function mapPresentationHistory(row: QueryResultRow): PresentationHistoryRecord {
  const draftSchemaVersion = Number(row.draft_schema_version ?? PRESENTATION_DRAFT_SCHEMA_VERSION);
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    presentationId: String(row.presentation_id),
    revision: Number(row.revision),
    draft: upcastPresentationDraft(row.draft, draftSchemaVersion),
    draftSchemaVersion,
    savedBy: row.saved_by ? String(row.saved_by) : null,
    mutationId: row.mutation_id ? String(row.mutation_id) : null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(String(row.created_at)),
  };
}

function mapMutationReceipt(row: QueryResultRow): PresentationMutationReceipt {
  return {
    workspaceId: String(row.workspace_id),
    presentationId: String(row.presentation_id),
    expectedRevision: Number(row.expected_revision),
    resultingRevision: Number(row.resulting_revision),
    draftHash: String(row.draft_hash),
    recoveryPackUpdateSourceRevision:
      row.recovery_pack_update_source_revision == null
        ? null
        : Number(row.recovery_pack_update_source_revision),
    sourceProposalInsertedBlockIds: row.source_proposal_inserted_block_ids ?? null,
    sourceProposalHash: row.source_proposal_hash ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(String(row.created_at)),
  };
}

export class MemoryPresentationRepository
  implements PresentationRepository, MemoryRepositoryLifecycleExtension
{
  readonly presentations = new Map<string, PresentationRecord>();
  readonly versions = new Map<string, PresentationVersionRecord>();
  readonly history = new Map<string, PresentationHistoryRecord>();
  private readonly mutations = new Map<string, PresentationMutationReceipt>();
  private readonly creations = new Map<string, PresentationCreationReceipt>();
  private readonly privateTemplates = new Map<
    string,
    PrivatePresentationTemplateScope & PrivatePresentationTemplateRow & { mediaOwnerId: string }
  >();
  private readonly creationLocks = new Map<string, Promise<void>>();
  private readonly erasedTemplateActors = new Set<string>();
  private readonly erasedTemplateWorkspaces = new Set<string>();

  constructor(
    private readonly repository?: Pick<
      MemoryRepository,
      | "listFolders"
      | "folders"
      | "replaceMediaReferences"
      | "replaceMediaReferencesState"
      | "validateMediaReferences"
      | "hasCleanSharedMedia"
      | "isLibraryArtifactReferenced"
      | "markLibraryArtifactDeleted"
      | "deleteLibraryArtifactMetadata"
      | "removeMediaReferencesForOwners"
      | "users"
      | "workspaceMembers"
      | "workspaces"
      | "workspaceMediaDeletionClaims"
      | "authoringJobs"
      | "audits"
    >,
  ) {}

  hasLibraryArtifact(
    workspaceId: string,
    artifactType: "round" | "presentation",
    artifactId: string,
  ) {
    return (
      artifactType === "presentation" &&
      this.presentations.get(artifactId)?.workspaceId === workspaceId
    );
  }

  exportAccount({ ownedWorkspaceIds }: MemoryRepositoryLifecycleContext) {
    return {
      presentations: [...this.presentations.values()]
        .filter((presentation) => ownedWorkspaceIds.has(presentation.workspaceId))
        .map((presentation) => clone(normalizePresentationRecord(presentation))),
      presentationVersions: [...this.versions.values()]
        .filter((version) => ownedWorkspaceIds.has(version.workspaceId))
        .map((version) => clone(normalizePresentationVersion(version))),
      presentationDraftHistory: [...this.history.values()]
        .filter((snapshot) => ownedWorkspaceIds.has(snapshot.workspaceId))
        .map((snapshot) => clone(normalizePresentationHistory(snapshot))),
    };
  }

  deleteAccount({ userId, ownedWorkspaceIds }: MemoryRepositoryLifecycleContext) {
    // Other lifecycle extensions can still be erasing data when this collection has been cleared.
    this.erasedTemplateActors.add(userId);
    for (const workspaceId of ownedWorkspaceIds) this.erasedTemplateWorkspaces.add(workspaceId);
    for (const [key, template] of this.privateTemplates) {
      if (template.actorId === userId || ownedWorkspaceIds.has(template.workspaceId)) {
        this.releasePrivateTemplateMedia(template);
        this.privateTemplates.delete(key);
      }
    }
    for (const [requestId, receipt] of this.creations)
      if (ownedWorkspaceIds.has(receipt.workspaceId)) this.creations.delete(requestId);
    for (const [id, presentation] of this.presentations) {
      if (ownedWorkspaceIds.has(presentation.workspaceId)) this.presentations.delete(id);
    }
    for (const [id, version] of this.versions) {
      if (ownedWorkspaceIds.has(version.workspaceId)) this.versions.delete(id);
    }
    for (const [id, snapshot] of this.history) {
      if (ownedWorkspaceIds.has(snapshot.workspaceId)) this.history.delete(id);
    }
    for (const [id, mutation] of this.mutations) {
      if (ownedWorkspaceIds.has(mutation.workspaceId)) this.mutations.delete(id);
    }
  }

  deleteFolderMetadata(workspaceId: string, folderId: string) {
    for (const presentation of this.presentations.values()) {
      if (presentation.workspaceId === workspaceId && presentation.folderId === folderId) {
        presentation.folderId = null;
        presentation.updatedAt = new Date();
      }
    }
  }

  async listPresentations(workspaceId: string, includeArchived = false) {
    const folderIds = new Set(
      (await this.repository?.listFolders(workspaceId, "presentation"))?.map(
        (folder) => folder.id,
      ) ?? [],
    );
    return [...this.presentations.values()]
      .filter(
        (presentation) =>
          presentation.workspaceId === workspaceId &&
          (includeArchived || presentation.status !== "archived"),
      )
      .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
      .map((presentation) => {
        const normalized = normalizePresentationRecord(presentation);
        if (presentation.folderId && !folderIds.has(presentation.folderId)) {
          presentation.folderId = null;
          normalized.folderId = null;
        }
        const { draft, ...summary } = clone(normalized);
        return {
          ...summary,
          blockCount: draft.blocks.length,
          previewBlock: presentationLibraryPreview(draft),
        };
      });
  }

  private insertPresentation(input: PresentationRecord) {
    const created = clone(normalizePresentationRecord(input));
    if (created.folderId) {
      const folder = this.repository?.folders.get(created.folderId);
      if (
        !folder ||
        folder.workspaceId !== created.workspaceId ||
        folder.artifactType !== "presentation"
      )
        throw new FolderError("NOT_FOUND", "Selected folder not found in this content library");
    }
    const mediaIds = presentationMediaIds(created.draft);
    this.repository?.validateMediaReferences(created.workspaceId, mediaIds);
    const historyId = randomUUID();
    this.repository?.replaceMediaReferencesState(
      created.workspaceId,
      "presentation_draft",
      created.id,
      mediaIds,
      created.createdAt,
    );
    this.repository?.replaceMediaReferencesState(
      created.workspaceId,
      "presentation_history",
      historyId,
      mediaIds,
      created.createdAt,
    );
    this.presentations.set(input.id, created);
    this.history.set(`${input.id}:0`, {
      id: historyId,
      workspaceId: input.workspaceId,
      presentationId: input.id,
      revision: 0,
      draft: clone(created.draft),
      draftSchemaVersion: created.draftSchemaVersion,
      savedBy: input.lastEditedBy,
      mutationId: null,
      createdAt: input.createdAt,
    });
    return created;
  }

  async createPresentation(input: PresentationRecord) {
    return clone(this.insertPresentation(input));
  }

  private async serializeCreation<T>(requestId: string, work: () => T): Promise<Awaited<T>> {
    const previous = this.creationLocks.get(requestId) ?? Promise.resolve();
    let release!: () => void;
    const lock = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.creationLocks.set(requestId, lock);
    await previous;
    try {
      return await work();
    } finally {
      release();
      if (this.creationLocks.get(requestId) === lock) this.creationLocks.delete(requestId);
    }
  }

  private canCreatePresentation(workspaceId: string, actorId: string) {
    const actor = this.repository?.users.get(actorId);
    const member = this.repository?.workspaceMembers.get(`${workspaceId}:${actorId}`);
    return !!actor && !actor.deletedAt && !!member && ["owner", "editor"].includes(member.role);
  }

  private assertPresentationCreationActor(workspaceId: string, actorId: string) {
    if (
      !this.canCreatePresentation(workspaceId, actorId) ||
      !this.repository?.workspaces.has(workspaceId) ||
      this.repository.workspaceMediaDeletionClaims.has(workspaceId)
    )
      throw new PresentationCreationError("UNAUTHORIZED");
  }

  private recoverCreatedPresentation(workspaceId: string, identity: PresentationCreationIdentity) {
    const prior = this.creations.get(identity.requestId);
    if (!prior) return null;
    if (prior.workspaceId !== workspaceId || prior.intentHash !== identity.intentHash)
      throw new PresentationCreationError("CONFLICT");
    const presentation = this.presentations.get(prior.presentationId);
    if (!presentation) throw new PresentationCreationError("DELETED");
    return {
      status: "duplicate" as const,
      presentation: clone(normalizePresentationRecord(presentation)),
    };
  }

  private recordCreatedPresentation(
    identity: PresentationCreationIdentity,
    presentation: PresentationRecord,
  ) {
    this.creations.set(identity.requestId, {
      workspaceId: presentation.workspaceId,
      presentationId: presentation.id,
      intentHash: identity.intentHash,
    });
  }

  async createPresentationIdempotently(
    input: PresentationRecord,
    intent: PresentationCreationIntent,
    allowNewCreation = true,
  ) {
    const identity = creationIdentity(input, intent);
    return this.serializeCreation(identity.requestId, async () => {
      this.assertPresentationCreationActor(input.workspaceId, input.lastEditedBy!);
      const prior = this.recoverCreatedPresentation(input.workspaceId, identity);
      if (prior) return prior;
      if (!allowNewCreation) throw new PresentationCreationError("UNAVAILABLE");
      if (this.presentations.has(input.id)) throw new PresentationCreationError("CONFLICT");
      const presentation = await this.createPresentation(input);
      this.recordCreatedPresentation(identity, presentation);
      return { status: "created" as const, presentation };
    });
  }

  private assertPrivatePresentationTemplateNotErasing({
    actorId,
    workspaceId,
  }: PrivatePresentationTemplateScope) {
    if (this.erasedTemplateActors.has(actorId) || this.erasedTemplateWorkspaces.has(workspaceId))
      throw new PresentationCreationError("UNAUTHORIZED");
  }

  private async withPrivatePresentationTemplateAuthority<T>(
    { workspaceId, actorId }: PrivatePresentationTemplateScope,
    work: () => T,
  ) {
    const repository = this.repository;
    if (!(repository instanceof MemoryRepository))
      throw new PrivatePresentationTemplateError("UNAUTHORIZED");
    return getMemoryPlatformRepository(repository)
      .memoryStore.read(() => {
        this.assertPrivatePresentationTemplateNotErasing({ workspaceId, actorId });
        this.assertPresentationCreationActor(workspaceId, actorId);
        if (!isMemoryAuthoringWorkspaceActive(repository, workspaceId))
          throw new PrivatePresentationTemplateError("AUTHORING_UNAVAILABLE");
        return work();
      })
      .catch(privatePresentationTemplateError);
  }

  private activePrivateTemplates({ workspaceId, actorId }: PrivatePresentationTemplateScope) {
    return [...this.privateTemplates.values()].flatMap((template) =>
      template.workspaceId === workspaceId && template.actorId === actorId && template.draft
        ? [privatePresentationTemplateSummary(template.id, template.draft, template.createdAt)]
        : [],
    );
  }

  private releasePrivateTemplateMedia(template: { workspaceId: string; mediaOwnerId: string }) {
    this.repository?.removeMediaReferencesForOwners(template.workspaceId, [
      { ownerType: "private_presentation_template", ownerId: template.mediaOwnerId },
    ]);
  }

  expireMemberPresentationTemplatesWithMedia(workspaceId: string, userId: string) {
    for (const template of this.privateTemplates.values()) {
      if (
        template.workspaceId === workspaceId &&
        template.actorId === userId &&
        template.draft &&
        presentationMediaIds(template.draft).length
      ) {
        this.releasePrivateTemplateMedia(template);
        template.draft = null;
      }
    }
  }

  async listPrivatePresentationTemplates(scope: PrivatePresentationTemplateScope) {
    return this.withPrivatePresentationTemplateAuthority(scope, () =>
      this.activePrivateTemplates(scope).sort(
        (left, right) =>
          right.createdAt.getTime() - left.createdAt.getTime() || right.id.localeCompare(left.id),
      ),
    );
  }

  async getPrivatePresentationTemplate(scope: PrivatePresentationTemplateScope, id: string) {
    return this.withPrivatePresentationTemplateAuthority(scope, () => {
      const row = this.privateTemplates.get(privatePresentationTemplateKey(scope, id));
      return row?.draft
        ? privatePresentationTemplateRecord(row.id, row.draft, row.createdAt)
        : null;
    });
  }

  async privatePresentationTemplateImagesAvailable(workspaceId: string, draft: PresentationDraft) {
    const mediaIds = presentationMediaIds(draft);
    return this.repository?.hasCleanSharedMedia(workspaceId, mediaIds) ?? mediaIds.length === 0;
  }

  async savePrivatePresentationTemplate(
    input: SavePrivatePresentationTemplateInput,
    allowNewSave = true,
  ) {
    return this.withPrivatePresentationTemplateAuthority(input, () => {
      const { workspaceId, actorId } = input;
      const id = input.id.toLowerCase();
      const key = privatePresentationTemplateKey(input, id);
      const requestHash = privatePresentationTemplateSaveHash(input);
      const prior = this.privateTemplates.get(key);
      if (prior) return recoverPrivatePresentationTemplateSave(prior, requestHash);
      if (!allowNewSave) throw new PrivatePresentationTemplateError("AUTHORING_UNAVAILABLE");
      const source = this.presentations.get(input.sourceId.toLowerCase());
      if (!source || source.workspaceId !== workspaceId || source.status === "archived")
        throw new PrivatePresentationTemplateError("SOURCE_UNAVAILABLE");
      const draft = snapshotPrivatePresentationTemplate(
        normalizePresentationRecord(source),
        input.sourceRevision,
      );
      if (this.activePrivateTemplates(input).length >= privatePresentationTemplateLimit)
        throw new PrivatePresentationTemplateError("TEMPLATE_LIMIT");
      const mediaIds = presentationMediaIds(draft);
      if (!this.repository!.hasCleanSharedMedia(workspaceId, mediaIds))
        throw new PrivatePresentationTemplateError("MEDIA_UNAVAILABLE");
      const createdAt = new Date();
      const mediaOwnerId = randomUUID();
      this.repository!.replaceMediaReferencesState(
        workspaceId,
        "private_presentation_template",
        mediaOwnerId,
        mediaIds,
        createdAt,
      );
      this.privateTemplates.set(key, {
        workspaceId,
        actorId,
        id,
        requestHash,
        draft,
        createdAt,
        mediaOwnerId,
      });
      return {
        status: "created" as const,
        template: privatePresentationTemplateRecord(id, draft, createdAt),
      };
    });
  }

  async deletePrivatePresentationTemplate(scope: PrivatePresentationTemplateScope, id: string) {
    return this.withPrivatePresentationTemplateAuthority(scope, () => {
      const row = this.privateTemplates.get(privatePresentationTemplateKey(scope, id));
      if (!row?.draft) return false;
      this.releasePrivateTemplateMedia(row);
      row.draft = null;
      return true;
    });
  }

  async usePrivatePresentationTemplate(
    input: UsePrivatePresentationTemplateInput,
    allowNewCreation = true,
  ) {
    const { identity, ...metadata } = privatePresentationTemplateUse(input);
    return this.serializeCreation(identity.requestId, () =>
      this.withPrivatePresentationTemplateAuthority(input, () => {
        const receipt = this.creations.get(identity.requestId);
        if (receipt?.workspaceId === input.workspaceId) {
          const prior = this.recoverCreatedPresentation(input.workspaceId, identity)!;
          return { status: prior.status, presentationId: prior.presentation.id };
        }
        if (!allowNewCreation) throw new PrivatePresentationTemplateError("AUTHORING_UNAVAILABLE");
        const row = this.privateTemplates.get(privatePresentationTemplateKey(input, input.id));
        if (!row?.draft) throw new PrivatePresentationTemplateError("TEMPLATE_UNAVAILABLE");
        // Match the database's workspace-scoped lookup and globally unique receipt insert.
        if (receipt) throw new PrivatePresentationTemplateError("IDEMPOTENCY_CONFLICT");
        if (
          !this.repository!.hasCleanSharedMedia(input.workspaceId, presentationMediaIds(row.draft))
        )
          throw new PrivatePresentationTemplateError("MEDIA_UNAVAILABLE");
        const record = presentationFromPrivateTemplate(input, row.draft, metadata);
        const audit = privatePresentationTemplateCreationAudit(input, record);
        const created = this.insertPresentation(record);
        this.recordCreatedPresentation(identity, created);
        this.repository!.audits.push(audit);
        return { status: "created" as const, presentationId: created.id };
      }),
    );
  }

  async createPresentationFromAuthoringJob(
    input: PresentationSourceCreation,
    buildDraft: (output: AuthoringDraft) => PresentationDraft,
  ) {
    const identity = sourceCreationIdentity(input);
    const apply = () => {
      this.assertActiveAuthoringEditor(input.workspaceId, input.actorId);
      const prior = identity && this.recoverCreatedPresentation(input.workspaceId, identity);
      if (prior) return prior;
      const job = this.repository?.authoringJobs.get(input.jobId);
      if (!job || job.workspaceId !== input.workspaceId || job.expiresAt.getTime() <= Date.now())
        throw new PresentationCreationError("SOURCE_NOT_FOUND");
      if (!job.createdBy || !this.canCreatePresentation(input.workspaceId, job.createdBy))
        throw new PresentationCreationError("SOURCE_CONFLICT");
      if (job.canceledAt) throw new AuthoringJobCanceledError();
      if (job.status !== "ready" || !job.output)
        throw new PresentationCreationError("SOURCE_CONFLICT");
      const record = sourcePresentationRecord(input, job.output, buildDraft);
      if (job.expiresAt.getTime() <= Date.now())
        throw new PresentationCreationError("SOURCE_NOT_FOUND");
      const presentation = this.insertPresentation(record);
      if (identity) this.recordCreatedPresentation(identity, presentation);
      this.repository!.audits.push(sourcePresentationAudit(input, presentation, job));
      return { status: "created" as const, presentation: clone(presentation) };
    };
    return identity ? this.serializeCreation(identity.requestId, apply) : apply();
  }

  async createPresentationFromBriefProposal(confirmation: PresentationBriefCreation) {
    const { identity, input, templateId } = briefProposalCreationWrite(confirmation);
    return this.serializeCreation(identity.requestId, () => {
      if (!(this.repository instanceof MemoryRepository))
        throw new PresentationCreationError("UNAUTHORIZED");
      const repository = this.repository;
      const { memoryStore } = getMemoryPlatformRepository(repository);
      return memoryStore.read(() => {
        if (templateId) this.assertPrivatePresentationTemplateNotErasing(input);
        this.assertActiveAuthoringEditor(input.workspaceId, input.actorId);
        const prior = this.recoverCreatedPresentation(input.workspaceId, identity);
        if (prior) return prior;
        if (!input.allowNewCreation) throw new PresentationCreationError("UNAVAILABLE");
        const source = readMemoryPresentationBriefForCreation(repository, input);
        const template = templateId
          ? this.privateTemplates.get(privatePresentationTemplateKey(input, templateId))
          : undefined;
        const record = briefProposalPresentationRecord(input, source, template);
        if (
          input.templateImages &&
          !repository.hasCleanSharedMedia(input.workspaceId, presentationMediaIds(record.draft))
        )
          throw new PresentationCreationError("TEMPLATE_IMAGES_UNAVAILABLE");
        assertPresentationBriefCreationUnexpired(source, new Date());
        const presentation = this.insertPresentation(record);
        this.recordCreatedPresentation(identity, presentation);
        repository.audits.push(briefProposalCreationAudit(input, presentation, source.proposal));
        return { status: "created" as const, presentation: clone(presentation) };
      });
    });
  }

  private assertActiveAuthoringEditor(workspaceId: string, actorId: string) {
    this.assertPresentationCreationActor(workspaceId, actorId);
    if (
      !(this.repository instanceof MemoryRepository) ||
      !isMemoryAuthoringWorkspaceActive(this.repository, workspaceId)
    )
      throw new PresentationCreationError("UNAUTHORIZED");
  }

  async insertPresentationBriefProposal(input: PresentationBriefInsertion) {
    if (!(this.repository instanceof MemoryRepository))
      throw new PresentationCreationError("UNAUTHORIZED");
    const update = briefProposalDraftUpdate(input);
    const repository = this.repository;
    const { memoryStore } = getMemoryPlatformRepository(repository);
    return memoryStore.read(() => {
      this.assertActiveAuthoringEditor(update.workspaceId, update.editorId);
      return this.writePresentationDraft(update);
    });
  }

  async getPresentation(workspaceId: string, presentationId: string) {
    const presentation = this.presentations.get(presentationId);
    if (!presentation || presentation.workspaceId !== workspaceId) return null;
    if (presentation.folderId) {
      const folders = await this.repository?.listFolders(workspaceId, "presentation");
      if (!folders?.some((folder) => folder.id === presentation.folderId)) {
        presentation.folderId = null;
      }
    }
    return clone(normalizePresentationRecord(presentation));
  }

  async updatePresentationDraft(
    input: PresentationSourceProposalDraftUpdate,
  ): Promise<PresentationSourceProposalDraftResult | null>;
  async updatePresentationDraft(input: PresentationDraftUpdate): Promise<PresentationRecord | null>;
  async updatePresentationDraft(input: DraftUpdate) {
    return this.writePresentationDraft(input);
  }

  private writePresentationDraft(input: BriefDraftUpdate): Promise<PresentationRecord | null>;
  private writePresentationDraft(
    input: DraftUpdate,
  ): Promise<PresentationRecord | PresentationSourceProposalDraftResult | null>;
  private async writePresentationDraft(input: DraftUpdate | BriefDraftUpdate) {
    const { sourceBrief, suppliedDraft } = draftWriteContent(input);
    const presentation = this.presentations.get(input.presentationId);
    if (!presentation || presentation.workspaceId !== input.workspaceId) {
      return null;
    }
    assertRecoveryPackUpdateSource(input);
    const sourceProposal = input.sourceProposal;
    if (sourceProposal) {
      this.assertActiveAuthoringEditor(input.workspaceId, input.editorId);
      if (presentation.status === "archived") throw new PresentationArchivedError();
    }
    if (
      (input.assistanceJobId || input.textAssistanceJobId || input.questionSuggestionsJobId) &&
      this.repository instanceof MemoryRepository
    ) {
      const editor = this.repository.users.get(input.editorId),
        member = this.repository.workspaceMembers.get(`${input.workspaceId}:${input.editorId}`);
      if (
        !editor ||
        editor.deletedAt ||
        !member ||
        !["owner", "editor"].includes(member.role) ||
        !isMemoryAuthoringWorkspaceActive(this.repository, input.workspaceId)
      )
        throw input.questionSuggestionsJobId
          ? new PresentationQuestionSuggestionsError("CONFLICT")
          : input.textAssistanceJobId
            ? new PresentationTextAssistanceError("CONFLICT")
            : new PresentationAssistanceError("CONFLICT");
    }
    const key = mutationKey(input.workspaceId, input.mutationId);
    const retry = this.mutations.get(key);
    if (retry) {
      assertMutationMatches(retry, input);
      // Reviewed brief confirmation opens the latest draft after an accepted insertion.
      if (sourceBrief) return clone(normalizePresentationRecord(presentation));
      const recovered = this.replayPresentationDraftMutation(presentation, retry);
      return sourceProposal ? this.replaySourceProposal(recovered, retry) : recovered;
    }
    if (presentation.status === "archived") {
      if (sourceBrief) throw new PresentationArchivedError();
      return null;
    }
    if (input.visualImportId && this.repository instanceof MemoryRepository) {
      assertMemoryPresentationVisualImportReady(
        this.repository,
        input.workspaceId,
        input.presentationId,
        input.visualImportId,
      );
    }
    if (input.assistanceJobId && this.repository instanceof MemoryRepository) {
      assertMemoryPresentationAssistanceReady(
        this.repository,
        input.workspaceId,
        input.presentationId,
        input.assistanceJobId,
        input.assistanceProposalHash ?? "",
      );
    }
    if (input.textAssistanceJobId && this.repository instanceof MemoryRepository) {
      assertMemoryPresentationTextAssistanceReady(
        this.repository,
        input.workspaceId,
        input.presentationId,
        input.textAssistanceJobId,
        input.textAssistanceProposalHash ?? "",
        input.textAssistanceSourceDigest ?? "",
        input.textAssistanceBlockId ?? "",
        input.textAssistanceNodeId ?? "",
        normalizePresentationRecord(presentation).draft,
        input.textAssistanceTargetLanguage,
        input.textAssistanceSourceLanguage,
      );
    }
    if (
      input.questionSuggestionsJobId &&
      suppliedDraft &&
      this.repository instanceof MemoryRepository
    ) {
      assertMemoryPresentationQuestionSuggestionsReady(
        this.repository,
        input.workspaceId,
        input.presentationId,
        input.questionSuggestionsJobId,
        input.questionSuggestionsProposalHash ?? "",
        input.questionSuggestionsSourceDigest ?? "",
        input.questionSuggestionsBlockId ?? "",
        input.questionSuggestionsSuggestionId ?? "",
        normalizePresentationRecord(presentation).draft,
        suppliedDraft,
        input.mutationId,
      );
    }
    if (presentation.draftRevision !== input.expectedRevision) {
      throw new PresentationDraftConflictError(
        input.expectedRevision,
        presentation.draftRevision,
        presentation.lastEditedBy,
      );
    }
    const currentDraft = normalizePresentationRecord(presentation).draft;
    let briefSource: ReturnType<typeof readMemoryPresentationBriefForCreation> | undefined;
    let draft: PresentationDraft;
    if (sourceBrief) {
      if (!sourceBrief.allowNewCreation) throw new PresentationCreationError("UNAVAILABLE");
      if (!(this.repository instanceof MemoryRepository))
        throw new PresentationCreationError("UNAUTHORIZED");
      briefSource = readMemoryPresentationBriefForCreation(this.repository, sourceBrief);
      draft = insertBriefProposalBlocks(sourceBrief, currentDraft, briefSource);
    } else {
      draft = suppliedDraft;
    }
    const meaningful = JSON.stringify(currentDraft) !== JSON.stringify(draft);
    if (input.recoveryPackUpdateSourceRevision != null && !meaningful) {
      throw new PresentationMutationConflictError(input.mutationId);
    }
    if (meaningful) {
      this.repository?.validateMediaReferences(input.workspaceId, presentationMediaIds(draft));
    }
    const source = sourceProposal && this.repository?.authoringJobs.get(sourceProposal.jobId);
    if (sourceProposal) {
      if (
        !source ||
        source.workspaceId !== input.workspaceId ||
        source.expiresAt.getTime() <= Date.now()
      )
        throw new PresentationSourceProposalError("SOURCE_NOT_FOUND");
      assertReviewedSourceProposal(
        source,
        sourceProposal.proposalHash,
        !!source.createdBy && this.canCreatePresentation(input.workspaceId, source.createdBy),
        input.requestedSourceProposalHash,
      );
      if (source.expiresAt.getTime() <= Date.now())
        throw new PresentationSourceProposalError("SOURCE_NOT_FOUND");
    }
    const insertedBlockIds = sourceProposal
      ? sourceProposalInsertionIds(currentDraft, draft)
      : null;
    const finish = (record: PresentationRecord) => {
      if (!sourceProposal || !source || !insertedBlockIds) return record;
      const result = { presentation: record, insertedBlockIds: [...insertedBlockIds] };
      this.repository!.audits.push(
        sourceProposalInsertionAudit({ ...input, sourceProposal }, source, result),
      );
      return result;
    };
    const revision = meaningful ? presentation.draftRevision + 1 : presentation.draftRevision;
    const updatedAt = new Date();
    if (briefSource) assertPresentationBriefCreationUnexpired(briefSource, updatedAt);
    this.mutations.set(key, {
      workspaceId: input.workspaceId,
      presentationId: input.presentationId,
      expectedRevision: input.expectedRevision,
      resultingRevision: revision,
      draftHash: input.draftHash,
      recoveryPackUpdateSourceRevision: input.recoveryPackUpdateSourceRevision ?? null,
      sourceProposalInsertedBlockIds: insertedBlockIds,
      sourceProposalHash: sourceProposal?.proposalHash ?? null,
      createdAt: updatedAt,
    });
    if (!meaningful) return clone(normalizePresentationRecord(presentation));

    const updated: PresentationRecord = {
      ...presentation,
      title: draft.title,
      description: draft.description,
      draft: clone(draft),
      draftRevision: revision,
      draftSchemaVersion: draft.schemaVersion,
      lastEditedBy: input.editorId,
      updatedAt,
    };
    this.presentations.set(updated.id, updated);
    const historyId = randomUUID();
    this.history.set(`${updated.id}:${revision}`, {
      id: historyId,
      workspaceId: updated.workspaceId,
      presentationId: updated.id,
      revision,
      draft: clone(updated.draft),
      draftSchemaVersion: updated.draftSchemaVersion,
      savedBy: input.editorId,
      mutationId: input.mutationId,
      createdAt: updated.updatedAt,
    });
    const result = finish(clone(normalizePresentationRecord(updated)));
    if (sourceBrief && briefSource)
      this.repository!.audits.push(
        briefProposalInsertionAudit(
          sourceBrief,
          updated,
          draft.blocks.length - currentDraft.blocks.length,
          briefSource.proposal,
        ),
      );
    await this.repository?.replaceMediaReferences(
      updated.workspaceId,
      "presentation_draft",
      updated.id,
      presentationMediaIds(updated.draft),
      updated.updatedAt,
    );
    await this.repository?.replaceMediaReferences(
      updated.workspaceId,
      "presentation_history",
      historyId,
      presentationMediaIds(updated.draft),
      updated.updatedAt,
    );
    await this.pruneHistory(updated.id, updated.updatedAt);
    return result;
  }

  async recoverPresentationDraftMutation(
    input: PresentationSourceProposalDraftRecovery,
  ): Promise<PresentationSourceProposalDraftResult | null>;
  async recoverPresentationDraftMutation(
    input: PresentationDraftMutationIdentity,
  ): Promise<PresentationRecord | null>;
  async recoverPresentationDraftMutation(input: DraftRecovery) {
    const presentation = this.presentations.get(input.presentationId);
    if (!presentation || presentation.workspaceId !== input.workspaceId) return null;
    const authoringEditor = input.sourceProposalEditorId ?? input.authoringEditorId;
    if (authoringEditor) {
      this.assertActiveAuthoringEditor(input.workspaceId, authoringEditor);
      if (presentation.status === "archived") throw new PresentationArchivedError();
    }
    const receipt = this.mutations.get(mutationKey(input.workspaceId, input.mutationId));
    if (!receipt) return null;
    assertMutationMatches(receipt, input);
    const recovered = this.replayPresentationDraftMutation(presentation, receipt);
    return input.sourceProposalEditorId ? this.replaySourceProposal(recovered, receipt) : recovered;
  }

  private replaySourceProposal(
    presentation: PresentationRecord,
    receipt: PresentationMutationReceipt,
  ) {
    if (
      receipt.sourceProposalInsertedBlockIds ||
      receipt.resultingRevision === receipt.expectedRevision
    )
      return sourceProposalReplay(presentation, receipt);
    const previous = this.history.get(`${receipt.presentationId}:${receipt.expectedRevision}`);
    return sourceProposalReplay(
      presentation,
      receipt,
      previous && normalizePresentationHistory(previous).draft,
    );
  }

  private replayPresentationDraftMutation(
    current: PresentationRecord,
    receipt: PresentationMutationReceipt,
  ): PresentationRecord {
    if (current.draftRevision === receipt.resultingRevision) {
      return clone(normalizePresentationRecord(current));
    }
    const snapshot = this.history.get(`${receipt.presentationId}:${receipt.resultingRevision}`);
    if (snapshot && snapshot.workspaceId === receipt.workspaceId) {
      return clone(presentationAtDraftRevision(current, snapshot));
    }
    throw new PresentationDraftConflictError(
      receipt.resultingRevision,
      current.draftRevision,
      current.lastEditedBy,
    );
  }

  private async pruneHistory(presentationId: string, now: Date) {
    const currentRevision = this.presentations.get(presentationId)?.draftRevision;
    const protectedSourceRevisions = new Set(
      [...this.mutations.values()]
        .filter(
          (receipt) =>
            receipt.presentationId === presentationId &&
            receipt.resultingRevision === currentRevision &&
            receipt.recoveryPackUpdateSourceRevision != null,
        )
        .map((receipt) => receipt.recoveryPackUpdateSourceRevision!),
    );
    const snapshots = [...this.history.entries()]
      .filter(([, item]) => item.presentationId === presentationId)
      .sort((left, right) => right[1].revision - left[1].revision);
    const cutoff = now.getTime() - 30 * 24 * 60 * 60 * 1_000;
    for (const [index, [key, snapshot]] of snapshots.entries()) {
      if (protectedSourceRevisions.has(snapshot.revision)) continue;
      if (index >= 20 || snapshot.createdAt.getTime() < cutoff) {
        this.history.delete(key);
        await this.repository?.replaceMediaReferences(
          snapshot.workspaceId,
          "presentation_history",
          snapshot.id,
          [],
          now,
        );
      }
    }
    for (const [key, receipt] of this.mutations) {
      if (
        receipt.presentationId === presentationId &&
        receipt.createdAt.getTime() < cutoff &&
        !(
          receipt.recoveryPackUpdateSourceRevision != null &&
          receipt.resultingRevision === currentRevision
        )
      ) {
        this.mutations.delete(key);
      }
    }
  }

  async publishPresentation(input: PresentationVersionRecord, expectedDraftRevision: number) {
    const presentation = this.presentations.get(input.presentationId);
    if (!presentation || presentation.workspaceId !== input.workspaceId) {
      throw new Error("Presentation not found");
    }
    if (presentation.status === "archived") throw new PresentationArchivedError();
    if (presentation.draftRevision !== expectedDraftRevision) {
      throw new PresentationDraftConflictError(
        expectedDraftRevision,
        presentation.draftRevision,
        presentation.lastEditedBy,
      );
    }
    const normalizedInput = normalizePresentationVersion(input);
    const existing = [...this.versions.values()].find(
      (version) =>
        version.presentationId === normalizedInput.presentationId &&
        version.contentHash === normalizedInput.contentHash,
    );
    const version = existing ? normalizePresentationVersion(existing) : clone(normalizedInput);
    this.repository?.validateMediaReferences(
      input.workspaceId,
      presentationMediaIds(version.content),
    );
    this.versions.set(version.id, version);
    Object.assign(presentation, {
      status: "published",
      currentVersionId: version.id,
      publishedDraftRevision: expectedDraftRevision,
      updatedAt: new Date(),
    });
    await this.repository?.replaceMediaReferences(
      version.workspaceId,
      "presentation_version",
      version.id,
      presentationMediaIds(version.content),
      version.publishedAt,
    );
    return clone(version);
  }

  async getPresentationVersion(workspaceId: string, versionId: string) {
    const version = this.versions.get(versionId);
    return version?.workspaceId === workspaceId
      ? clone(normalizePresentationVersion(version))
      : null;
  }

  async getPresentationVersionSlideTransition(
    workspaceId: string,
    presentationId: string,
    versionId: string,
  ) {
    const version = this.versions.get(versionId);
    return version?.workspaceId === workspaceId && version.presentationId === presentationId
      ? authoredPresentationSlideTransition(version.content)
      : undefined;
  }

  async listPresentationHistory(workspaceId: string, presentationId: string, limit = 20) {
    return [...this.history.values()]
      .filter(
        (snapshot) =>
          snapshot.workspaceId === workspaceId && snapshot.presentationId === presentationId,
      )
      .sort((left, right) => right.revision - left.revision)
      .slice(0, limit)
      .map((snapshot) => clone(normalizePresentationHistory(snapshot)));
  }

  async restorePresentationHistory(input: {
    workspaceId: string;
    presentationId: string;
    historyRevision: number;
    expectedRevision: number;
    mutationId: string;
    editorId: string;
  }) {
    const presentation = this.presentations.get(input.presentationId);
    if (!presentation || presentation.workspaceId !== input.workspaceId) return null;
    const draftHash = `restore:${input.historyRevision}`;
    const retry = this.mutations.get(mutationKey(input.workspaceId, input.mutationId));
    if (retry) {
      assertMutationMatches(retry, { ...input, draftHash });
      return this.replayPresentationDraftMutation(presentation, retry);
    }
    const snapshot = this.history.get(`${input.presentationId}:${input.historyRevision}`);
    if (!snapshot || snapshot.workspaceId !== input.workspaceId) return null;
    return this.updatePresentationDraft({
      ...input,
      draft: normalizePresentationHistory(snapshot).draft,
      draftHash,
    });
  }

  async organizePresentation(workspaceId: string, presentationId: string, folderId: string | null) {
    const presentation = this.presentations.get(presentationId);
    if (!presentation || presentation.workspaceId !== workspaceId) return null;
    if (folderId) {
      const folder = this.repository?.folders.get(folderId);
      if (!folder || folder.workspaceId !== workspaceId || folder.artifactType !== "presentation")
        return null;
    }
    presentation.folderId = folderId;
    presentation.updatedAt = new Date();
    return clone(normalizePresentationRecord(presentation));
  }

  async deletePresentation(
    workspaceId: string,
    presentationId: string,
  ): Promise<LibraryArtifactDeletionResult> {
    const presentation = this.presentations.get(presentationId);
    if (!presentation || presentation.workspaceId !== workspaceId) return "not_found";
    if (presentation.status !== "archived") return "not_archived";
    if (this.repository?.isLibraryArtifactReferenced(workspaceId, "presentation", presentationId))
      return "in_use";

    const versionIds = new Set<string>();
    const historyIds = new Set<string>();
    for (const [id, version] of this.versions) {
      if (version.workspaceId === workspaceId && version.presentationId === presentationId) {
        versionIds.add(id);
        this.versions.delete(id);
      }
    }
    for (const [key, snapshot] of this.history) {
      if (snapshot.workspaceId === workspaceId && snapshot.presentationId === presentationId) {
        historyIds.add(snapshot.id);
        this.history.delete(key);
      }
    }
    for (const [key, mutation] of this.mutations) {
      if (mutation.workspaceId === workspaceId && mutation.presentationId === presentationId)
        this.mutations.delete(key);
    }
    this.repository?.removeMediaReferencesForOwners(workspaceId, [
      { ownerType: "presentation_draft", ownerId: presentationId },
      ...[...versionIds].map((ownerId) => ({
        ownerType: "presentation_version" as const,
        ownerId,
      })),
      ...[...historyIds].map((ownerId) => ({
        ownerType: "presentation_history" as const,
        ownerId,
      })),
    ]);
    this.presentations.delete(presentationId);
    this.repository?.markLibraryArtifactDeleted(workspaceId, "presentation", presentationId);
    this.repository?.deleteLibraryArtifactMetadata(workspaceId, "presentation", presentationId);
    return "deleted";
  }

  async archivePresentation(workspaceId: string, presentationId: string, archived: boolean) {
    const presentation = this.presentations.get(presentationId);
    if (!presentation || presentation.workspaceId !== workspaceId) return null;
    presentation.status = archived
      ? "archived"
      : presentation.currentVersionId
        ? "published"
        : "draft";
    presentation.updatedAt = new Date();
    return clone(normalizePresentationRecord(presentation));
  }
}

export class PostgresPresentationRepository implements PresentationRepository {
  constructor(private readonly repository: PostgresRepository) {}

  private async transaction<T>(workspaceId: string, work: (client: PoolClient) => Promise<T>) {
    const client = await this.repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async replayPresentationDraftMutation(
    client: PoolClient,
    input: Pick<PresentationDraftUpdate, "workspaceId" | "presentationId">,
    receipt: PresentationMutationReceipt,
    currentRow?: QueryResultRow,
  ): Promise<PresentationRecord | null> {
    const currentResult = currentRow
      ? null
      : await client.query("SELECT * FROM presentations WHERE workspace_id = $1 AND id = $2", [
          input.workspaceId,
          input.presentationId,
        ]);
    const row = currentRow ?? currentResult?.rows[0];
    if (!row) return null;
    const current = mapPresentation(row);
    if (current.draftRevision === receipt.resultingRevision) return current;

    const history = await client.query(
      `SELECT * FROM presentation_draft_history
       WHERE workspace_id = $1 AND presentation_id = $2 AND revision = $3`,
      [input.workspaceId, input.presentationId, receipt.resultingRevision],
    );
    if (history.rows[0]) {
      return presentationAtDraftRevision(current, mapPresentationHistory(history.rows[0]));
    }
    throw new PresentationDraftConflictError(
      receipt.resultingRevision,
      current.draftRevision,
      current.lastEditedBy,
    );
  }

  async recoverPresentationDraftMutation(
    input: PresentationSourceProposalDraftRecovery,
  ): Promise<PresentationSourceProposalDraftResult | null>;
  async recoverPresentationDraftMutation(
    input: PresentationDraftMutationIdentity,
  ): Promise<PresentationRecord | null>;
  async recoverPresentationDraftMutation(input: DraftRecovery) {
    return this.transaction(input.workspaceId, async (client) => {
      const authoringEditor = input.sourceProposalEditorId ?? input.authoringEditorId;
      if (authoringEditor)
        await this.lockAuthoringEditors(client, input.workspaceId, authoringEditor, {
          requireActiveWorkspace: true,
        });
      const current = await client.query(
        "SELECT * FROM presentations WHERE workspace_id=$1 AND id=$2 FOR SHARE",
        [input.workspaceId, input.presentationId],
      );
      if (!current.rows[0]) return null;
      if (authoringEditor && current.rows[0].status === "archived")
        throw new PresentationArchivedError();
      const stored = await client.query(
        "SELECT * FROM presentation_draft_mutations WHERE workspace_id=$1 AND mutation_id=$2",
        [input.workspaceId, input.mutationId],
      );
      if (!stored.rows[0]) return null;
      const receipt = mapMutationReceipt(stored.rows[0]);
      assertMutationMatches(receipt, input);
      const recovered = await this.replayPresentationDraftMutation(
        client,
        input,
        receipt,
        current.rows[0],
      );
      if (!recovered || !input.sourceProposalEditorId) return recovered;
      return this.replaySourceProposal(client, recovered, receipt);
    });
  }

  private async replaySourceProposal(
    client: PoolClient,
    presentation: PresentationRecord,
    receipt: PresentationMutationReceipt,
  ) {
    if (
      receipt.sourceProposalInsertedBlockIds ||
      receipt.resultingRevision === receipt.expectedRevision
    )
      return sourceProposalReplay(presentation, receipt);
    const previous = await client.query(
      `SELECT * FROM presentation_draft_history
       WHERE workspace_id=$1 AND presentation_id=$2 AND revision=$3`,
      [receipt.workspaceId, receipt.presentationId, receipt.expectedRevision],
    );
    return sourceProposalReplay(
      presentation,
      receipt,
      previous.rows[0] && mapPresentationHistory(previous.rows[0]).draft,
    );
  }

  async listPresentations(workspaceId: string, includeArchived = false) {
    return this.transaction(workspaceId, async (client) => {
      const result = await client.query(
        `SELECT id, workspace_id, title, description, status, draft, draft_revision,
                draft_schema_version, current_version_id, folder_id, published_draft_revision,
                last_edited_by, created_at, updated_at
         FROM presentations
         WHERE workspace_id = $1 AND ($2::boolean OR status <> 'archived')
         ORDER BY updated_at DESC`,
        [workspaceId, includeArchived],
      );
      return result.rows.map(mapPresentationSummary);
    });
  }

  private async insertPresentation(client: PoolClient, normalized: PresentationRecord) {
    const result = await client.query(
      `INSERT INTO presentations
           (id, workspace_id, title, description, status, draft, draft_revision,
            draft_schema_version, current_version_id, folder_id, published_draft_revision,
            last_edited_by, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [
        normalized.id,
        normalized.workspaceId,
        normalized.title,
        normalized.description,
        normalized.status,
        JSON.stringify(normalized.draft),
        normalized.draftRevision,
        normalized.draftSchemaVersion,
        normalized.currentVersionId,
        normalized.folderId,
        normalized.publishedDraftRevision,
        normalized.lastEditedBy,
        normalized.createdAt,
        normalized.updatedAt,
      ],
    );
    await client.query(
      `INSERT INTO presentation_draft_history
           (id, workspace_id, presentation_id, revision, draft, draft_schema_version,
            saved_by, mutation_id, created_at)
         VALUES ($1,$2,$3,0,$4,$5,$6,NULL,$7)`,
      [
        randomUUID(),
        normalized.workspaceId,
        normalized.id,
        JSON.stringify(normalized.draft),
        normalized.draftSchemaVersion,
        normalized.lastEditedBy,
        normalized.createdAt,
      ],
    );
    return mapPresentation(result.rows[0]!);
  }

  async createPresentation(input: PresentationRecord) {
    const normalized = normalizePresentationRecord(input);
    return this.transaction(normalized.workspaceId, (client) =>
      this.insertPresentation(client, normalized),
    );
  }

  private async lockCreationKey(client: PoolClient, requestId: string) {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `presentation-creation:${requestId}`,
    ]);
  }

  private async lockAuthoringEditors(
    client: PoolClient,
    workspaceId: string,
    actorId: string,
    options: { sourceOwnerId?: string | null; requireActiveWorkspace?: boolean } = {},
  ) {
    const { sourceOwnerId, requireActiveWorkspace } = options;
    const actorIds = [...new Set([actorId, ...(sourceOwnerId ? [sourceOwnerId] : [])])].sort();
    const active = await lockPresentationAssistanceActors(client, actorIds);
    const workspaceAccessible = requireActiveWorkspace
      ? await lockActivePostgresAuthoringWorkspace(client, workspaceId)
      : (
          await client.query(
            `SELECT id FROM workspaces WHERE id=$1 AND deletion_started_at IS NULL
           AND NOT EXISTS(SELECT 1 FROM workspace_media_deletion_jobs deletion WHERE deletion.workspace_id=workspaces.id)
           FOR SHARE`,
            [workspaceId],
          )
        ).rowCount === 1;
    const members = await client.query<{ user_id: string }>(
      `SELECT user_id FROM workspace_members
       WHERE workspace_id=$1 AND user_id=ANY($2::uuid[]) AND role IN('owner','editor')
       ORDER BY user_id FOR SHARE`,
      [workspaceId, actorIds],
    );
    const canCreate = (id: string) =>
      active.rows.some((row) => row.id === id) && members.rows.some((row) => row.user_id === id);
    if (!workspaceAccessible || !canCreate(actorId))
      throw new PresentationCreationError("UNAUTHORIZED");
    return sourceOwnerId != null && canCreate(sourceOwnerId);
  }

  private async lockAuthoringSource(client: PoolClient, workspaceId: string, jobId: string) {
    const source = await client.query<{
      created_by: string | null;
      source_type: AuthoringJobRecord["sourceType"];
      source_digest: string;
      status: AuthoringJobRecord["status"];
      canceled_at: Date | null;
      output: unknown;
      unexpired: boolean;
    }>(
      `WITH source AS MATERIALIZED (
         SELECT created_by, source_type, source_digest, status, canceled_at, output, expires_at
         FROM authoring_jobs WHERE workspace_id=$1 AND id=$2 FOR SHARE
       ) SELECT *, expires_at > clock_timestamp() AS unexpired FROM source`,
      [workspaceId, jobId],
    );
    return source.rows[0];
  }

  private async sourceUnexpired(client: PoolClient, workspaceId: string, jobId: string) {
    const live = await client.query(
      "SELECT id FROM authoring_jobs WHERE workspace_id=$1 AND id=$2 AND expires_at>clock_timestamp()",
      [workspaceId, jobId],
    );
    return live.rowCount === 1;
  }

  private async findCreatedPresentationReceipt(
    client: PoolClient,
    workspaceId: string,
    requestId: string,
  ) {
    const result = await client.query<{ presentation_id: string; intent_hash: string }>(
      "SELECT presentation_id,intent_hash FROM presentation_creation_receipts WHERE workspace_id=$1 AND request_id=$2",
      [workspaceId, requestId],
    );
    return result.rows[0] ?? null;
  }

  private async recoverCreatedPresentation(
    client: PoolClient,
    workspaceId: string,
    identity: PresentationCreationIdentity,
    prior: { presentation_id: string; intent_hash: string },
  ) {
    if (prior.intent_hash !== identity.intentHash) throw new PresentationCreationError("CONFLICT");
    const current = await client.query(
      "SELECT * FROM presentations WHERE workspace_id=$1 AND id=$2 FOR SHARE",
      [workspaceId, prior.presentation_id],
    );
    if (!current.rows[0]) throw new PresentationCreationError("DELETED");
    return { status: "duplicate" as const, presentation: mapPresentation(current.rows[0]) };
  }

  private async recordCreatedPresentation(
    client: PoolClient,
    identity: PresentationCreationIdentity,
    presentation: PresentationRecord,
  ) {
    const receipt = await client.query(
      `INSERT INTO presentation_creation_receipts(request_id,workspace_id,presentation_id,intent_hash,created_at)
       VALUES($1,$2,$3,$4,$5) ON CONFLICT(request_id) DO NOTHING RETURNING request_id`,
      [
        identity.requestId,
        presentation.workspaceId,
        presentation.id,
        identity.intentHash,
        presentation.createdAt,
      ],
    );
    if (receipt.rowCount !== 1) throw new PresentationCreationError("CONFLICT");
  }

  async createPresentationIdempotently(
    input: PresentationRecord,
    intent: PresentationCreationIntent,
    allowNewCreation = true,
  ) {
    const identity = creationIdentity(input, intent);
    try {
      return await this.transaction(input.workspaceId, async (client) => {
        await this.lockCreationKey(client, identity.requestId);
        await this.lockAuthoringEditors(
          client,
          input.workspaceId,
          input.lastEditedBy!.toLowerCase(),
        );
        const prior = await this.findCreatedPresentationReceipt(
          client,
          input.workspaceId,
          identity.requestId,
        );
        if (prior)
          return this.recoverCreatedPresentation(client, input.workspaceId, identity, prior);
        if (!allowNewCreation) throw new PresentationCreationError("UNAVAILABLE");
        const presentation = await this.insertPresentation(
          client,
          normalizePresentationRecord(input),
        );
        await this.recordCreatedPresentation(client, identity, presentation);
        return { status: "created" as const, presentation };
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new PresentationCreationError("CONFLICT");
      throw error;
    }
  }

  private withPrivatePresentationTemplateAuthority<T>(
    { workspaceId, actorId }: PrivatePresentationTemplateScope,
    work: (client: PoolClient) => Promise<T>,
    creationRequestId?: string,
  ) {
    return this.transaction(workspaceId, async (client) => {
      if (creationRequestId) await this.lockCreationKey(client, creationRequestId);
      await this.lockAuthoringEditors(client, workspaceId, actorId);
      if (!(await lockActivePostgresAuthoringWorkspace(client, workspaceId)))
        throw new PrivatePresentationTemplateError("AUTHORING_UNAVAILABLE");
      await client.query("SELECT set_config('app.user_id', $1, true)", [actorId]);
      return work(client);
    }).catch(privatePresentationTemplateError);
  }

  private async readPrivatePresentationTemplate(
    client: PoolClient,
    { workspaceId, actorId }: PrivatePresentationTemplateScope,
    id: string,
  ) {
    const { rows } = await client.query<PrivatePresentationTemplateRow>(
      `SELECT id, request_hash AS "requestHash", draft, created_at AS "createdAt"
       FROM private_presentation_templates WHERE workspace_id = $1 AND actor_id = $2 AND id = $3
       FOR SHARE`,
      [workspaceId, actorId, id],
    );
    return rows[0];
  }

  async listPrivatePresentationTemplates(scope: PrivatePresentationTemplateScope) {
    return this.withPrivatePresentationTemplateAuthority(scope, async (client) => {
      const { rows } = await client.query<PrivatePresentationTemplateSummary>(
        `SELECT id, draft->>'title' AS title, draft->>'description' AS description,
           jsonb_array_length(draft->'blocks') AS "blockCount", created_at AS "createdAt"
         FROM private_presentation_templates
         WHERE workspace_id = $1 AND actor_id = $2 AND draft IS NOT NULL
         ORDER BY created_at DESC, id DESC LIMIT $3`,
        [scope.workspaceId, scope.actorId, privatePresentationTemplateLimit],
      );
      return rows;
    });
  }

  async getPrivatePresentationTemplate(scope: PrivatePresentationTemplateScope, id: string) {
    return this.withPrivatePresentationTemplateAuthority(scope, async (client) => {
      const row = await this.readPrivatePresentationTemplate(client, scope, id);
      return row?.draft
        ? privatePresentationTemplateRecord(row.id, row.draft, row.createdAt)
        : null;
    });
  }

  async privatePresentationTemplateImagesAvailable(workspaceId: string, draft: PresentationDraft) {
    const mediaIds = presentationMediaIds(draft);
    if (!mediaIds.length) return true;
    return this.transaction(workspaceId, async (client) => {
      const { rows } = await client.query<{ available: boolean }>(
        "SELECT openround_private_presentation_template_media_available($1, $2) AS available",
        [workspaceId, mediaIds],
      );
      return rows[0]!.available;
    });
  }

  async savePrivatePresentationTemplate(
    input: SavePrivatePresentationTemplateInput,
    allowNewSave = true,
  ) {
    return this.withPrivatePresentationTemplateAuthority(input, async (client) => {
      const { id, workspaceId, actorId, sourceId, sourceRevision } = input;
      // Serialize saves for the same collection to make the active template cap atomic.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `private-presentation-template-save:${workspaceId}:${actorId}`,
      ]);
      const requestHash = privatePresentationTemplateSaveHash(input);
      const prior = await this.readPrivatePresentationTemplate(client, input, id);
      if (prior) return recoverPrivatePresentationTemplateSave(prior, requestHash);
      if (!allowNewSave) throw new PrivatePresentationTemplateError("AUTHORING_UNAVAILABLE");

      const { rows } = await client.query(
        `SELECT * FROM presentations
         WHERE workspace_id = $1 AND id = $2 AND status <> 'archived' FOR SHARE`,
        [workspaceId, sourceId],
      );
      if (!rows[0]) throw new PrivatePresentationTemplateError("SOURCE_UNAVAILABLE");
      const draft = snapshotPrivatePresentationTemplate(mapPresentation(rows[0]), sourceRevision);
      const count = await client.query<{ count: number }>(
        `SELECT count(*)::int FROM private_presentation_templates
         WHERE workspace_id = $1 AND actor_id = $2 AND draft IS NOT NULL`,
        [workspaceId, actorId],
      );
      if (count.rows[0]!.count >= privatePresentationTemplateLimit)
        throw new PrivatePresentationTemplateError("TEMPLATE_LIMIT");
      const created = await client.query<{ id: string; createdAt: Date }>(
        `INSERT INTO private_presentation_templates (workspace_id, actor_id, id, request_hash, draft, created_at)
         VALUES ($1, $2, $3, $4, $5, clock_timestamp()) RETURNING id, created_at AS "createdAt"`,
        [workspaceId, actorId, id, requestHash, JSON.stringify(draft)],
      );
      const row = created.rows[0]!;
      return {
        status: "created" as const,
        template: privatePresentationTemplateRecord(row.id, draft, row.createdAt),
      };
    });
  }

  async deletePrivatePresentationTemplate(scope: PrivatePresentationTemplateScope, id: string) {
    return this.withPrivatePresentationTemplateAuthority(scope, async (client) => {
      const result = await client.query(
        `UPDATE private_presentation_templates SET draft = NULL
         WHERE workspace_id = $1 AND actor_id = $2 AND id = $3 AND draft IS NOT NULL`,
        [scope.workspaceId, scope.actorId, id],
      );
      return result.rowCount === 1;
    });
  }

  async usePrivatePresentationTemplate(
    input: UsePrivatePresentationTemplateInput,
    allowNewCreation = true,
  ) {
    const { identity, ...metadata } = privatePresentationTemplateUse(input);
    return this.withPrivatePresentationTemplateAuthority(
      input,
      async (client) => {
        const prior = await this.findCreatedPresentationReceipt(
          client,
          input.workspaceId,
          identity.requestId,
        );
        if (prior) {
          const { status, presentation } = await this.recoverCreatedPresentation(
            client,
            input.workspaceId,
            identity,
            prior,
          );
          return { status, presentationId: presentation.id };
        }
        if (!allowNewCreation) throw new PrivatePresentationTemplateError("AUTHORING_UNAVAILABLE");
        const row = await this.readPrivatePresentationTemplate(client, input, input.id);
        if (!row?.draft) throw new PrivatePresentationTemplateError("TEMPLATE_UNAVAILABLE");
        await lockPostgresPrivatePresentationTemplateMedia(client, input.workspaceId, row.draft);
        const record = presentationFromPrivateTemplate(input, row.draft, metadata);
        const presentation = await this.insertPresentation(
          client,
          normalizePresentationRecord(record),
        );
        await this.recordCreatedPresentation(client, identity, presentation);
        await this.repository.insertAuditEvent(
          client,
          privatePresentationTemplateCreationAudit(input, presentation),
        );
        return { status: "created" as const, presentationId: presentation.id };
      },
      identity.requestId,
    );
  }

  async createPresentationFromAuthoringJob(
    input: PresentationSourceCreation,
    buildDraft: (output: AuthoringDraft) => PresentationDraft,
  ) {
    const identity = sourceCreationIdentity(input);
    return this.transaction(input.workspaceId, async (client) => {
      if (identity) {
        await this.lockCreationKey(client, identity.requestId);
        const prior = await this.findCreatedPresentationReceipt(
          client,
          input.workspaceId,
          identity.requestId,
        );
        if (prior) {
          await this.lockAuthoringEditors(client, input.workspaceId, input.actorId, {
            requireActiveWorkspace: true,
          });
          return this.recoverCreatedPresentation(client, input.workspaceId, identity, prior);
        }
      }
      // Read only the principal before locking actors in order. Recheck it with the locked source.
      const params = [input.workspaceId, input.jobId];
      const ownership = await client.query<{ created_by: string | null }>(
        "SELECT created_by FROM authoring_jobs WHERE workspace_id=$1 AND id=$2",
        params,
      );
      const owner = ownership.rows[0]?.created_by;
      const sourceOwnerReady = await this.lockAuthoringEditors(
        client,
        input.workspaceId,
        input.actorId,
        { sourceOwnerId: owner, requireActiveWorkspace: true },
      );
      const job = await this.lockAuthoringSource(client, input.workspaceId, input.jobId);
      if (!job?.unexpired) throw new PresentationCreationError("SOURCE_NOT_FOUND");
      if (!sourceOwnerReady || job.created_by !== owner)
        throw new PresentationCreationError("SOURCE_CONFLICT");
      if (job.canceled_at) throw new AuthoringJobCanceledError();
      if (job.status !== "ready" || !job.output)
        throw new PresentationCreationError("SOURCE_CONFLICT");
      const record = sourcePresentationRecord(input, job.output, buildDraft);
      if (!(await this.sourceUnexpired(client, input.workspaceId, input.jobId)))
        throw new PresentationCreationError("SOURCE_NOT_FOUND");
      const presentation = await this.insertPresentation(client, record);
      if (identity) await this.recordCreatedPresentation(client, identity, presentation);
      await this.repository.insertAuditEvent(
        client,
        sourcePresentationAudit(input, presentation, {
          sourceType: job.source_type,
          sourceDigest: job.source_digest,
        }),
      );
      return { status: "created" as const, presentation };
    });
  }

  async createPresentationFromBriefProposal(confirmation: PresentationBriefCreation) {
    const { identity, input, templateId } = briefProposalCreationWrite(confirmation);
    return this.transaction(input.workspaceId, async (client) => {
      await this.lockCreationKey(client, identity.requestId);
      await this.lockAuthoringEditors(client, input.workspaceId, input.actorId, {
        requireActiveWorkspace: true,
      });
      const prior = await this.findCreatedPresentationReceipt(
        client,
        input.workspaceId,
        identity.requestId,
      );
      if (prior) return this.recoverCreatedPresentation(client, input.workspaceId, identity, prior);
      if (!input.allowNewCreation) throw new PresentationCreationError("UNAVAILABLE");
      const source = await readPostgresPresentationBriefForCreation(client, input);
      let template: PrivatePresentationTemplateRow | undefined;
      if (templateId) {
        await client.query("SELECT set_config('app.user_id', $1, true)", [input.actorId]);
        template = await this.readPrivatePresentationTemplate(client, input, templateId);
      }
      const record = briefProposalPresentationRecord(input, source, template);
      if (input.templateImages)
        await lockPostgresPrivatePresentationTemplateMedia(
          client,
          input.workspaceId,
          record.draft,
        ).catch((error: unknown) => {
          if (privatePresentationTemplateMediaUnavailable(error))
            throw new PresentationCreationError("TEMPLATE_IMAGES_UNAVAILABLE");
          throw error;
        });
      const presentation = await this.insertPresentation(client, record);
      await this.recordCreatedPresentation(client, identity, presentation);
      await this.repository.insertAuditEvent(
        client,
        briefProposalCreationAudit(input, presentation, source.proposal),
      );
      const {
        rows: [clock],
      } = await client.query<{ now: Date }>("SELECT clock_timestamp() AS now");
      assertPresentationBriefCreationUnexpired(source, clock!.now);
      return { status: "created" as const, presentation };
    });
  }

  async getPresentation(workspaceId: string, presentationId: string) {
    return this.transaction(workspaceId, async (client) => {
      const result = await client.query(
        "SELECT * FROM presentations WHERE workspace_id = $1 AND id = $2",
        [workspaceId, presentationId],
      );
      return result.rows[0] ? mapPresentation(result.rows[0]) : null;
    });
  }

  async insertPresentationBriefProposal(input: PresentationBriefInsertion) {
    return this.writePresentationDraft(briefProposalDraftUpdate(input));
  }

  async updatePresentationDraft(
    input: PresentationSourceProposalDraftUpdate,
  ): Promise<PresentationSourceProposalDraftResult | null>;
  async updatePresentationDraft(input: PresentationDraftUpdate): Promise<PresentationRecord | null>;
  async updatePresentationDraft(input: DraftUpdate) {
    return this.writePresentationDraft(input);
  }

  private writePresentationDraft(input: BriefDraftUpdate): Promise<PresentationRecord | null>;
  private writePresentationDraft(
    input: DraftUpdate,
  ): Promise<PresentationRecord | PresentationSourceProposalDraftResult | null>;
  private async writePresentationDraft(input: DraftUpdate | BriefDraftUpdate) {
    const { sourceBrief, suppliedDraft } = draftWriteContent(input);
    return this.transaction(input.workspaceId, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        mutationKey(input.workspaceId, input.mutationId),
      ]);
      const sourceProposal = input.sourceProposal;
      if (sourceBrief)
        await this.lockAuthoringEditors(client, input.workspaceId, input.editorId, {
          requireActiveWorkspace: true,
        });
      let sourceOwner: string | null | undefined;
      let sourceOwnerReady = false;
      if (sourceProposal) {
        const owner = await client.query<{ created_by: string | null }>(
          "SELECT created_by FROM authoring_jobs WHERE workspace_id=$1 AND id=$2",
          [input.workspaceId, sourceProposal.jobId],
        );
        sourceOwner = owner.rows[0]?.created_by;
        sourceOwnerReady = await this.lockAuthoringEditors(
          client,
          input.workspaceId,
          input.editorId,
          { sourceOwnerId: sourceOwner, requireActiveWorkspace: true },
        );
      }
      let assistanceActorsReady = false;
      let assistanceEditorReady = false;
      if (input.assistanceJobId || input.textAssistanceJobId || input.questionSuggestionsJobId) {
        const source = await client.query<{ created_by: string | null }>(
          `SELECT created_by FROM ${input.questionSuggestionsJobId ? "presentation_question_suggestions_jobs" : input.textAssistanceJobId ? "presentation_text_assistance_jobs" : "presentation_assistance_jobs"} WHERE workspace_id=$1 AND presentation_id=$2 AND id=$3`,
          [
            input.workspaceId,
            input.presentationId,
            input.questionSuggestionsJobId ?? input.textAssistanceJobId ?? input.assistanceJobId,
          ],
        );
        const creator = source.rows[0]?.created_by;
        const actors = [...new Set([input.editorId, ...(creator ? [creator] : [])])].sort();
        const activeActors = await lockPresentationAssistanceActors(client, actors);
        const workspaceActive = await lockActivePostgresAuthoringWorkspace(
          client,
          input.workspaceId,
        );
        const members = await client.query(
          "SELECT user_id FROM workspace_members WHERE workspace_id=$1 AND user_id=ANY($2::uuid[]) AND role IN('owner','editor') ORDER BY user_id FOR SHARE",
          [input.workspaceId, actors],
        );
        assistanceActorsReady =
          !!creator &&
          activeActors.rowCount === actors.length &&
          workspaceActive &&
          members.rowCount === actors.length;
        assistanceEditorReady =
          workspaceActive &&
          activeActors.rows.some((actor) => actor.id === input.editorId) &&
          members.rows.some((member) => member.user_id === input.editorId);
      }
      if (input.visualImportId) {
        await client.query("SELECT id FROM workspaces WHERE id=$1 FOR SHARE", [input.workspaceId]);
      }
      const locked = await client.query(
        "SELECT * FROM presentations WHERE workspace_id = $1 AND id = $2 FOR UPDATE",
        [input.workspaceId, input.presentationId],
      );
      if (!locked.rows[0]) return null;
      assertRecoveryPackUpdateSource(input);
      if (sourceProposal && locked.rows[0].status === "archived")
        throw new PresentationArchivedError();
      if (
        (input.assistanceJobId || input.textAssistanceJobId || input.questionSuggestionsJobId) &&
        !assistanceEditorReady
      )
        throw input.questionSuggestionsJobId
          ? new PresentationQuestionSuggestionsError("CONFLICT")
          : input.textAssistanceJobId
            ? new PresentationTextAssistanceError("CONFLICT")
            : new PresentationAssistanceError("CONFLICT");
      const retried = await client.query(
        `SELECT * FROM presentation_draft_mutations
         WHERE workspace_id = $1 AND mutation_id = $2`,
        [input.workspaceId, input.mutationId],
      );
      if (retried.rows[0]) {
        const receipt = mapMutationReceipt(retried.rows[0]);
        assertMutationMatches(receipt, input);
        if (sourceBrief) return mapPresentation(locked.rows[0]);
        const recovered = await this.replayPresentationDraftMutation(
          client,
          input,
          receipt,
          locked.rows[0],
        );
        if (!recovered || !sourceProposal) return recovered;
        return this.replaySourceProposal(client, recovered, receipt);
      }
      if (locked.rows[0].status === "archived") {
        if (sourceBrief) throw new PresentationArchivedError();
        return null;
      }
      if (input.assistanceJobId) {
        const source = await client.query(
          "SELECT id FROM presentation_assistance_jobs WHERE workspace_id=$1 AND presentation_id=$2 AND id=$3 FOR SHARE",
          [input.workspaceId, input.presentationId, input.assistanceJobId],
        );
        const ready = await client.query(
          "SELECT id FROM presentation_assistance_jobs WHERE workspace_id=$1 AND presentation_id=$2 AND id=$3 AND status='ready' AND proposal_hash=$4 AND expires_at>clock_timestamp()",
          [
            input.workspaceId,
            input.presentationId,
            input.assistanceJobId,
            input.assistanceProposalHash ?? "",
          ],
        );
        if (!assistanceActorsReady || source.rowCount !== 1 || ready.rowCount !== 1)
          throw new PresentationAssistanceError(
            "CONFLICT",
            "This reviewed proposal is no longer available to insert",
          );
      }
      if (input.textAssistanceJobId) {
        if (
          !input.textAssistanceProposalHash ||
          !input.textAssistanceSourceDigest ||
          !input.textAssistanceBlockId ||
          !input.textAssistanceNodeId
        )
          throw new PresentationTextAssistanceError("CONFLICT");
        const ready = await client.query(
          "SELECT role,operation,target_language,source_language FROM presentation_text_assistance_jobs WHERE workspace_id=$1 AND presentation_id=$2 AND id=$3 AND status='ready' AND proposal_hash=$4 AND source_digest=$5 AND block_id=$6 AND node_id=$7 AND expires_at>clock_timestamp() FOR SHARE",
          [
            input.workspaceId,
            input.presentationId,
            input.textAssistanceJobId,
            input.textAssistanceProposalHash ?? "",
            input.textAssistanceSourceDigest ?? "",
            input.textAssistanceBlockId,
            input.textAssistanceNodeId ?? "",
          ],
        );
        if (
          !assistanceActorsReady ||
          ready.rowCount !== 1 ||
          (ready.rows[0].operation === "translate"
            ? ready.rows[0].target_language !== input.textAssistanceTargetLanguage ||
              ready.rows[0].source_language !== input.textAssistanceSourceLanguage
            : input.textAssistanceTargetLanguage !== undefined ||
              input.textAssistanceSourceLanguage !== undefined)
        )
          throw new PresentationTextAssistanceError(
            "CONFLICT",
            "This reviewed text proposal is no longer available to apply",
          );
        const current = mapPresentation(locked.rows[0]);
        assertPresentationTextAssistanceSource(
          current.draft,
          input.textAssistanceBlockId ?? "",
          input.textAssistanceNodeId ?? "",
          input.textAssistanceSourceDigest ?? "",
          ready.rows[0].role,
          undefined,
          ready.rows[0].operation === "translate" ? ready.rows[0].source_language : undefined,
        );
      }
      if (input.questionSuggestionsJobId && suppliedDraft) {
        if (
          !input.questionSuggestionsProposalHash ||
          !input.questionSuggestionsSourceDigest ||
          !input.questionSuggestionsBlockId ||
          !input.questionSuggestionsSuggestionId
        )
          throw new PresentationQuestionSuggestionsError("CONFLICT");
        const ready = await client.query(
          "SELECT proposal FROM presentation_question_suggestions_jobs WHERE workspace_id=$1 AND presentation_id=$2 AND id=$3 AND status='ready' AND proposal_hash=$4 AND source_digest=$5 AND block_id=$6 AND expires_at>clock_timestamp() FOR SHARE",
          [
            input.workspaceId,
            input.presentationId,
            input.questionSuggestionsJobId,
            input.questionSuggestionsProposalHash,
            input.questionSuggestionsSourceDigest,
            input.questionSuggestionsBlockId,
          ],
        );
        if (!assistanceActorsReady || ready.rowCount !== 1)
          throw new PresentationQuestionSuggestionsError("CONFLICT");
        const current = mapPresentation(locked.rows[0]);
        assertPresentationQuestionSuggestionsSource(
          current.draft,
          input.questionSuggestionsBlockId,
          input.questionSuggestionsSourceDigest,
          ready.rows[0].proposal.source,
        );
        assertPresentationQuestionSuggestionsInsertion({
          draft: suppliedDraft,
          current: current.draft,
          proposal: ready.rows[0].proposal,
          jobId: input.questionSuggestionsJobId,
          suggestionId: input.questionSuggestionsSuggestionId,
          mutationId: input.mutationId,
        });
      }
      if (input.visualImportId) {
        await client.query(
          "SELECT id FROM presentation_visual_imports WHERE workspace_id=$1 AND presentation_id=$2 AND id=$3 FOR SHARE",
          [input.workspaceId, input.presentationId, input.visualImportId],
        );
        const ready = await client.query(
          "SELECT id FROM presentation_visual_imports WHERE workspace_id=$1 AND presentation_id=$2 AND id=$3 AND status='ready' AND expires_at>clock_timestamp()",
          [input.workspaceId, input.presentationId, input.visualImportId],
        );
        if (!ready.rows.length)
          throw new PresentationVisualImportError(
            "CONFLICT",
            "This conversion was canceled or expired. Upload the source again.",
          );
      }
      const currentRevision = Number(locked.rows[0].draft_revision);
      if (currentRevision !== input.expectedRevision) {
        throw new PresentationDraftConflictError(
          input.expectedRevision,
          currentRevision,
          locked.rows[0].last_edited_by ? String(locked.rows[0].last_edited_by) : null,
        );
      }
      let briefSource:
        Awaited<ReturnType<typeof readPostgresPresentationBriefForCreation>> | undefined;
      let briefInsertionCount = 0;
      let draft: PresentationDraft;
      if (sourceBrief) {
        if (!sourceBrief.allowNewCreation) throw new PresentationCreationError("UNAVAILABLE");
        briefSource = await readPostgresPresentationBriefForCreation(client, sourceBrief);
        const currentDraft = mapPresentation(locked.rows[0]).draft;
        draft = insertBriefProposalBlocks(sourceBrief, currentDraft, briefSource);
        briefInsertionCount = draft.blocks.length - currentDraft.blocks.length;
      } else {
        draft = suppliedDraft;
      }
      const comparison = await client.query<{ meaningful: boolean }>(
        "SELECT $1::jsonb <> $2::jsonb AS meaningful",
        [JSON.stringify(locked.rows[0].draft), JSON.stringify(draft)],
      );
      const meaningful = comparison.rows[0]?.meaningful ?? true;
      if (input.recoveryPackUpdateSourceRevision != null && !meaningful) {
        throw new PresentationMutationConflictError(input.mutationId);
      }
      const source =
        sourceProposal &&
        (await this.lockAuthoringSource(client, input.workspaceId, sourceProposal.jobId));
      if (sourceProposal) {
        if (!source?.unexpired) throw new PresentationSourceProposalError("SOURCE_NOT_FOUND");
        assertReviewedSourceProposal(
          { ...source, canceledAt: source.canceled_at },
          sourceProposal.proposalHash,
          sourceOwnerReady && source.created_by === sourceOwner,
          input.requestedSourceProposalHash,
        );
        if (!(await this.sourceUnexpired(client, input.workspaceId, sourceProposal.jobId)))
          throw new PresentationSourceProposalError("SOURCE_NOT_FOUND");
      }
      const insertedBlockIds = sourceProposal
        ? sourceProposalInsertionIds(mapPresentation(locked.rows[0]).draft, draft)
        : null;
      const finish = async (record: PresentationRecord) => {
        if (!sourceProposal || !source || !insertedBlockIds) return record;
        const result = { presentation: record, insertedBlockIds };
        await this.repository.insertAuditEvent(
          client,
          sourceProposalInsertionAudit(
            { ...input, sourceProposal },
            { sourceType: source.source_type, sourceDigest: source.source_digest },
            result,
          ),
        );
        return result;
      };
      const revision = meaningful ? currentRevision + 1 : currentRevision;
      await client.query(
        `INSERT INTO presentation_draft_mutations
           (mutation_id, workspace_id, presentation_id, expected_revision, resulting_revision,
            draft_hash, recovery_pack_update_source_revision, source_proposal_inserted_block_ids,
            source_proposal_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          input.mutationId,
          input.workspaceId,
          input.presentationId,
          input.expectedRevision,
          revision,
          input.draftHash,
          input.recoveryPackUpdateSourceRevision ?? null,
          insertedBlockIds,
          sourceProposal?.proposalHash ?? null,
        ],
      );
      if (!meaningful) return mapPresentation(locked.rows[0]);

      const updated = await client.query(
        `UPDATE presentations SET title = $3, description = $4, draft = $5,
           draft_revision = $6, draft_schema_version = $7, last_edited_by = $8,
           updated_at = now()
         WHERE workspace_id = $1 AND id = $2 RETURNING *`,
        [
          input.workspaceId,
          input.presentationId,
          draft.title,
          draft.description,
          JSON.stringify(draft),
          revision,
          draft.schemaVersion,
          input.editorId,
        ],
      );
      await client.query(
        `INSERT INTO presentation_draft_history
           (id, workspace_id, presentation_id, revision, draft, draft_schema_version,
            saved_by, mutation_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          randomUUID(),
          input.workspaceId,
          input.presentationId,
          revision,
          JSON.stringify(draft),
          draft.schemaVersion,
          input.editorId,
          input.mutationId,
        ],
      );
      await this.pruneHistory(client, input.workspaceId, input.presentationId);
      const record = mapPresentation(updated.rows[0]!);
      if (sourceBrief && briefSource) {
        await this.repository.insertAuditEvent(
          client,
          briefProposalInsertionAudit(
            sourceBrief,
            record,
            briefInsertionCount,
            briefSource.proposal,
          ),
        );
        const {
          rows: [clock],
        } = await client.query<{ now: Date }>("SELECT clock_timestamp() AS now");
        assertPresentationBriefCreationUnexpired(briefSource, clock!.now);
      }
      return finish(record);
    });
  }

  private async pruneHistory(client: PoolClient, workspaceId: string, presentationId: string) {
    await client.query(
      `DELETE FROM presentation_draft_history history
       WHERE history.workspace_id = $1 AND history.presentation_id = $2
         AND (history.created_at < now() - interval '30 days' OR history.id NOT IN (
           SELECT kept.id FROM presentation_draft_history kept
           WHERE kept.workspace_id = $1 AND kept.presentation_id = $2
           ORDER BY kept.revision DESC LIMIT 20
         ))
         AND NOT EXISTS (
           SELECT 1 FROM presentation_draft_mutations mutation
           JOIN presentations presentation
             ON presentation.workspace_id = mutation.workspace_id
            AND presentation.id = mutation.presentation_id
           WHERE mutation.workspace_id = history.workspace_id
             AND mutation.presentation_id = history.presentation_id
             AND mutation.recovery_pack_update_source_revision = history.revision
             AND mutation.resulting_revision = presentation.draft_revision
         )`,
      [workspaceId, presentationId],
    );
    await client.query(
      `DELETE FROM presentation_draft_mutations mutation
       WHERE mutation.workspace_id = $1 AND mutation.presentation_id = $2
         AND mutation.created_at < now() - interval '30 days'
         AND NOT EXISTS (
           SELECT 1 FROM presentations presentation
           WHERE presentation.workspace_id = mutation.workspace_id
             AND presentation.id = mutation.presentation_id
             AND mutation.recovery_pack_update_source_revision IS NOT NULL
             AND mutation.resulting_revision = presentation.draft_revision
         )`,
      [workspaceId, presentationId],
    );
  }

  async publishPresentation(input: PresentationVersionRecord, expectedDraftRevision: number) {
    return this.transaction(input.workspaceId, async (client) => {
      const locked = await client.query(
        "SELECT * FROM presentations WHERE workspace_id = $1 AND id = $2 FOR UPDATE",
        [input.workspaceId, input.presentationId],
      );
      if (!locked.rows[0]) throw new Error("Presentation not found");
      if (locked.rows[0].status === "archived") throw new PresentationArchivedError();
      const currentRevision = Number(locked.rows[0].draft_revision);
      if (currentRevision !== expectedDraftRevision) {
        throw new PresentationDraftConflictError(
          expectedDraftRevision,
          currentRevision,
          locked.rows[0].last_edited_by ? String(locked.rows[0].last_edited_by) : null,
        );
      }
      const normalized = normalizePresentationVersion(input);
      const existing = await client.query(
        `SELECT * FROM presentation_versions
         WHERE workspace_id = $1 AND presentation_id = $2 AND content_hash = $3`,
        [normalized.workspaceId, normalized.presentationId, normalized.contentHash],
      );
      let version = existing.rows[0] ? mapPresentationVersion(existing.rows[0]) : null;
      if (!version) {
        const inserted = await client.query(
          `INSERT INTO presentation_versions
             (id, workspace_id, presentation_id, version, content, content_schema_version,
              content_hash, source_draft_revision, published_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [
            normalized.id,
            normalized.workspaceId,
            normalized.presentationId,
            normalized.version,
            JSON.stringify(normalized.content),
            normalized.contentSchemaVersion,
            normalized.contentHash,
            normalized.sourceDraftRevision,
            normalized.publishedAt,
          ],
        );
        version = mapPresentationVersion(inserted.rows[0]!);
      }
      await client.query(
        `UPDATE presentations SET status = 'published', current_version_id = $3,
           published_draft_revision = $4, updated_at = now()
         WHERE workspace_id = $1 AND id = $2`,
        [normalized.workspaceId, normalized.presentationId, version.id, expectedDraftRevision],
      );
      return version;
    });
  }

  async getPresentationVersion(workspaceId: string, versionId: string) {
    return this.transaction(workspaceId, async (client) => {
      const result = await client.query(
        "SELECT * FROM presentation_versions WHERE workspace_id = $1 AND id = $2",
        [workspaceId, versionId],
      );
      return result.rows[0] ? mapPresentationVersion(result.rows[0]) : null;
    });
  }

  async getPresentationVersionSlideTransition(
    workspaceId: string,
    presentationId: string,
    versionId: string,
  ) {
    return this.transaction(workspaceId, async (client) => {
      const result = await client.query<{ slide_transition: unknown }>(
        `SELECT COALESCE(content ->> 'slideTransitionEffect', content ->> 'slideTransition')
           AS slide_transition
         FROM presentation_versions WHERE workspace_id = $1 AND presentation_id = $2 AND id = $3`,
        [workspaceId, presentationId, versionId],
      );
      return PresentationSlideTransitionSchema.safeParse(result.rows[0]?.slide_transition).data;
    });
  }

  async listPresentationHistory(workspaceId: string, presentationId: string, limit = 20) {
    return this.transaction(workspaceId, async (client) => {
      const result = await client.query(
        `SELECT * FROM presentation_draft_history
         WHERE workspace_id = $1 AND presentation_id = $2
         ORDER BY revision DESC LIMIT $3`,
        [workspaceId, presentationId, limit],
      );
      return result.rows.map(mapPresentationHistory);
    });
  }

  async restorePresentationHistory(input: {
    workspaceId: string;
    presentationId: string;
    historyRevision: number;
    expectedRevision: number;
    mutationId: string;
    editorId: string;
  }) {
    const draftHash = `restore:${input.historyRevision}`;
    const replayReceipt = () =>
      this.transaction(input.workspaceId, async (client) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
          mutationKey(input.workspaceId, input.mutationId),
        ]);
        const current = await client.query(
          "SELECT * FROM presentations WHERE workspace_id = $1 AND id = $2 FOR UPDATE",
          [input.workspaceId, input.presentationId],
        );
        if (!current.rows[0]) return { handled: true as const, presentation: null };
        const receipt = await client.query(
          `SELECT * FROM presentation_draft_mutations
           WHERE workspace_id = $1 AND mutation_id = $2`,
          [input.workspaceId, input.mutationId],
        );
        if (!receipt.rows[0]) return { handled: false as const, presentation: null };
        const mappedReceipt = mapMutationReceipt(receipt.rows[0]);
        assertMutationMatches(mappedReceipt, { ...input, draftHash });
        return {
          handled: true as const,
          presentation: await this.replayPresentationDraftMutation(
            client,
            input,
            mappedReceipt,
            current.rows[0],
          ),
        };
      });
    const replayed = await replayReceipt();
    if (replayed.handled) return replayed.presentation;
    const snapshot = await this.transaction(input.workspaceId, async (client) => {
      const history = await client.query(
        `SELECT * FROM presentation_draft_history
         WHERE workspace_id = $1 AND presentation_id = $2 AND revision = $3`,
        [input.workspaceId, input.presentationId, input.historyRevision],
      );
      return history.rows[0] ? mapPresentationHistory(history.rows[0]) : null;
    });
    if (!snapshot) {
      const racedReplay = await replayReceipt();
      return racedReplay.handled ? racedReplay.presentation : null;
    }
    return this.updatePresentationDraft({
      ...input,
      draft: snapshot.draft,
      draftHash,
    });
  }

  async organizePresentation(workspaceId: string, presentationId: string, folderId: string | null) {
    return this.transaction(workspaceId, async (client) => {
      const result = await client.query(
        `UPDATE presentations SET folder_id = $3, updated_at = now()
         WHERE workspace_id = $1 AND id = $2
           AND ($3::uuid IS NULL OR EXISTS (
             SELECT 1 FROM folders WHERE workspace_id = $1 AND id = $3 AND artifact_type = 'presentation'
           ))
         RETURNING *`,
        [workspaceId, presentationId, folderId],
      );
      return result.rows[0] ? mapPresentation(result.rows[0]) : null;
    });
  }

  async deletePresentation(
    workspaceId: string,
    presentationId: string,
  ): Promise<LibraryArtifactDeletionResult> {
    try {
      return await this.transaction(workspaceId, async (client) => {
        const current = await client.query(
          "SELECT status FROM presentations WHERE workspace_id = $1 AND id = $2 FOR UPDATE",
          [workspaceId, presentationId],
        );
        if (!current.rows[0]) return "not_found";
        if (current.rows[0].status !== "archived") return "not_archived";
        const referenced = await client.query(
          `SELECT 1 FROM presentation_live_sessions
           WHERE workspace_id = $1 AND presentation_id = $2 LIMIT 1`,
          [workspaceId, presentationId],
        );
        if (referenced.rows[0]) return "in_use";
        // Cascades run with the parent table owner's privileges, preserving version immutability grants.
        await client.query("DELETE FROM presentations WHERE workspace_id = $1 AND id = $2", [
          workspaceId,
          presentationId,
        ]);
        return "deleted";
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23503") return "in_use";
      throw error;
    }
  }

  async archivePresentation(workspaceId: string, presentationId: string, archived: boolean) {
    return this.transaction(workspaceId, async (client) => {
      const result = await client.query(
        `UPDATE presentations
         SET status = CASE
               WHEN $3 THEN 'archived'
               WHEN current_version_id IS NOT NULL THEN 'published'
               ELSE 'draft'
             END,
             archived_at = CASE WHEN $3 THEN now() ELSE NULL END,
             updated_at = now()
         WHERE workspace_id = $1 AND id = $2
         RETURNING *`,
        [workspaceId, presentationId, archived],
      );
      return result.rows[0] ? mapPresentation(result.rows[0]) : null;
    });
  }
}

export function createPresentationRepository(repository: Repository): PresentationRepository {
  if (repository instanceof PostgresRepository)
    return new PostgresPresentationRepository(repository);
  if (repository instanceof MemoryRepository) {
    return repository.getOrCreateLifecycleExtension(
      "presentations",
      () => new MemoryPresentationRepository(repository),
    );
  }
  return new MemoryPresentationRepository();
}
