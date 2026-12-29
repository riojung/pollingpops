import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  ApplyPresentationAuthoringJobSchema,
  AuthoringDraftSchema,
  authoringDraftContentHash,
  CopyRoundQuestionsToPresentationSchema,
  CreatePresentationSchema,
  CreateOutlinePresentationSchema,
  CreateReviewedBriefPresentationSchema,
  CreateSourcePresentationBriefDraftSchema,
  createPresentationDesignScene,
  createReviewedBriefPresentationScene,
  InsertAuthoringProposalsIntoPresentationSchema,
  InsertSourcePresentationBriefSlidesSchema,
  PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
  PresentationContentSchema,
  PresentationDraftSchema,
  PresentationDraftMutationSchema,
  preparePresentationPublication,
  presentationQuestionSupported,
  requiresPresentationOpinionFormats,
  requiresPresentationTextOpinions,
  PublishPresentationSchema,
  type AuthoringApplyReceiptV1,
  type AuthoringDraft,
  type ContentSlideRegion,
  type PresentationBlockDraft,
  type PresentationDraft,
  type QuestionDraft,
  type ReviewedBriefPresentationSlide,
} from "@openround/contracts";
import {
  presentationMediaReferences,
  PresentationArchivedError,
  PresentationDraftConflictError,
  PresentationMutationConflictError,
  PresentationCreationError,
  PresentationSourceProposalError,
  type CreatorContext,
  type PresentationRecord,
  type PresentationRepository,
  type PresentationSourceProposalDraftResult,
  type PresentationSummaryRecord,
  type Repository,
} from "@openround/db";
import type { AuthService } from "./auth.js";
import type { AuthoringAiGenerationDecision } from "./authoring-ai-policy.js";
import { presentationAuthoringApplyResult } from "./presentation-authoring-apply-result.js";
import { recoverCanceledAuthoringApply } from "./authoring-apply-recovery.js";
import type { ProductEventDispatcher } from "./product-events.js";
import { sendRoundBriefResultPaused } from "./round-brief-access.js";
import { professionalFeatureUnavailable } from "./workspace-rollout.js";

const IdParamsSchema = z.object({ id: z.string().uuid() });
const HistoryParamsSchema = z.object({
  id: z.string().uuid(),
  revision: z.coerce.number().int().nonnegative(),
});
const PresentationListQuerySchema = z.object({
  archived: z.enum(["true", "false"]).optional(),
});
const RestoreHistorySchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
  mutationId: z.string().uuid(),
});
const ApplySourceJobParamsSchema = z.object({ jobId: z.string().uuid() });

function apiError(
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
  requestId: string,
) {
  return reply.code(status).send({ error: { code, message, requestId } });
}

function initialTextElements(id: string, layout: string, title: string, body: string) {
  const titleRegion: ContentSlideRegion =
    layout === "title" || layout === "quote" || layout === "section"
      ? "middle_center"
      : layout === "title_body"
        ? "middle_center"
        : "top_center";
  const bodyRegion: ContentSlideRegion =
    layout === "quote" || layout === "section" || layout === "title"
      ? "bottom_center"
      : "middle_center";
  return [
    { id: `${id}:title`, role: "title" as const, text: title, region: titleRegion, order: 0 },
    {
      id: `${id}:body`,
      role: "body" as const,
      text: body,
      region: bodyRegion,
      order: titleRegion === bodyRegion ? 1 : 0,
    },
  ];
}

interface PresentationPublishIssue {
  artifactType: "presentation";
  artifactId: string;
  blockId: string | null;
  questionId?: string;
  field: string;
  path: string;
  message: string;
}

function presentationPublishIssue(
  presentationId: string,
  draft: PresentationDraft,
  path: readonly PropertyKey[],
  message: string,
): PresentationPublishIssue {
  const blockIndex = path[0] === "blocks" && typeof path[1] === "number" ? path[1] : -1;
  const block = blockIndex >= 0 ? draft.blocks[blockIndex] : undefined;
  const field = [...path].reverse().find((part) => typeof part === "string");
  return {
    artifactType: "presentation",
    artifactId: presentationId,
    blockId: block?.id ?? null,
    ...(block?.kind === "question" ? { questionId: block.question.id } : {}),
    field: typeof field === "string" ? field : "artifact",
    path: path.map(String).join("."),
    message,
  };
}

function publishValidationError(
  reply: FastifyReply,
  requestId: string,
  issues: PresentationPublishIssue[],
) {
  return reply.code(422).send({
    error: {
      code: "VALIDATION_ERROR",
      message: "This presentation has publish blockers. Review every issue and try again.",
      requestId,
      details: { issues },
    },
    validation: { issues },
  });
}

function requireEditor(creator: CreatorContext, reply: FastifyReply, requestId: string) {
  return creator.role === "owner" || creator.role === "editor"
    ? true
    : apiError(
        reply,
        403,
        "UNAUTHORIZED",
        "Your workspace role does not allow this action",
        requestId,
      );
}

function presentationView(presentation: PresentationRecord) {
  return {
    ...presentation,
    hasUnpublishedChanges:
      presentation.currentVersionId === null ||
      presentation.publishedDraftRevision !== presentation.draftRevision,
  };
}

function presentationSummaryView(presentation: PresentationSummaryRecord) {
  return {
    ...presentation,
    hasUnpublishedChanges:
      presentation.currentVersionId === null ||
      presentation.publishedDraftRevision !== presentation.draftRevision,
  };
}

function conflict(
  reply: FastifyReply,
  requestId: string,
  presentationId: string,
  error: PresentationDraftConflictError,
) {
  return reply.code(409).send({
    error: {
      code: "STALE_DRAFT",
      message: "This presentation changed since you opened it. Reload before saving or publishing.",
      requestId,
      details: {
        presentationId,
        expectedDraftRevision: error.expectedRevision,
        currentDraftRevision: error.currentRevision,
        currentEditorId: error.currentEditorId,
      },
    },
  });
}

function mutationConflict(
  reply: FastifyReply,
  requestId: string,
  presentationId: string,
  error: PresentationMutationConflictError,
) {
  return reply.code(409).send({
    error: {
      code: "CONFLICT",
      message: "This mutation ID was already used for another presentation change.",
      requestId,
      details: { presentationId, mutationId: error.mutationId },
    },
  });
}

function archivedConflict(reply: FastifyReply, requestId: string) {
  return apiError(
    reply,
    409,
    "CONFLICT",
    "Restore this presentation before publishing it.",
    requestId,
  );
}

function deterministicUuid(seed: string) {
  const characters = createHash("sha256").update(seed).digest("hex").slice(0, 32).split("");
  characters[12] = "5";
  characters[16] = (8 + (Number.parseInt(characters[16]!, 16) & 3)).toString(16);
  const value = characters.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function jsonHash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function freshQuestionCopy(
  source: QuestionDraft,
  questionIdMap: Map<string, string>,
  mutationId: string,
): QuestionDraft {
  const copied = structuredClone(source);
  copied.id = questionIdMap.get(source.id) ?? randomUUID();
  copied.linkedRecheckQuestionId = source.linkedRecheckQuestionId
    ? (questionIdMap.get(source.linkedRecheckQuestionId) ?? null)
    : null;
  if ("choices" in copied) {
    copied.choices = copied.choices.map((choice) => ({
      ...choice,
      id: deterministicUuid(`${mutationId}:choice:${source.id}:${choice.id}`),
    }));
  }
  return copied;
}

type AuthoringProposalSelection = {
  selectedContentSlideIds?: string[];
  selectedQuestionIds?: string[];
};

class SourceProposalSelectionError extends Error {}

type SelectedSourceProposals = {
  contentSlides: NonNullable<AuthoringDraft["contentSlideProposals"]>;
  questions: QuestionDraft[];
};

function sourceDisclosure(output: AuthoringDraft) {
  return {
    sourceName: output.sourceName,
    sourceDigest: output.sourceDigest,
    provider: output.provider,
    model: output.model,
    conversionNotes: output.conversionNotes,
  };
}

function selectedSourceProposals(
  output: AuthoringDraft,
  input: AuthoringProposalSelection,
): SelectedSourceProposals | { error: string } {
  const proposals = output.contentSlideProposals ?? [];
  const proposalById = new Map(proposals.map((proposal) => [proposal.id, proposal]));
  const questions = output.checkpointSet.questions;
  const questionById = new Map(questions.map((question) => [question.id, question]));
  const requestedContentIds = input.selectedContentSlideIds ?? proposals.map(({ id }) => id);
  const requestedQuestionIds =
    input.selectedQuestionIds ?? questions.map((question) => question.id);
  const unknownContentId = requestedContentIds.find((id) => !proposalById.has(id));
  if (unknownContentId) {
    return {
      error: "One or more selected content slides are not in this source proposal",
    };
  }
  const unknownQuestionId = requestedQuestionIds.find((id) => !questionById.has(id));
  if (unknownQuestionId) {
    return { error: "One or more selected questions are not in this source proposal" };
  }

  // A Recovery pair is one reviewable unit. Expanding either half preserves a complete topology
  // while still allowing a facilitator to select content-only proposals.
  const selectedQuestionIds = new Set(requestedQuestionIds);
  for (const question of questions) {
    if (selectedQuestionIds.has(question.id) && question.linkedRecheckQuestionId) {
      selectedQuestionIds.add(question.linkedRecheckQuestionId);
    }
    if (
      question.linkedRecheckQuestionId &&
      selectedQuestionIds.has(question.linkedRecheckQuestionId)
    ) {
      selectedQuestionIds.add(question.id);
    }
  }

  return {
    contentSlides: proposals.filter((proposal) => requestedContentIds.includes(proposal.id)),
    questions: questions.filter((question) => selectedQuestionIds.has(question.id)),
  };
}

function sourceProposalBlocks(
  output: AuthoringDraft,
  selection: SelectedSourceProposals,
  mutationId: string,
  deterministic: boolean,
): PresentationBlockDraft[] {
  const disclosure = sourceDisclosure(output);
  const blockId = (kind: string, sourceId: string) =>
    deterministic
      ? deterministicUuid(`${mutationId}:source-block:${kind}:${sourceId}`)
      : randomUUID();
  const contentBlocks: PresentationBlockDraft[] = selection.contentSlides.map((proposal) => {
    const id = blockId("content", proposal.id);
    return {
      id,
      kind: "content",
      layout: proposal.layout,
      textElements: initialTextElements(id, proposal.layout, proposal.title, proposal.body),
      mediaId: null,
      mediaAlt: null,
      speakerNotes: "",
      citations: proposal.citations.map((citation) => ({ ...citation })),
      sourceDisclosure: disclosure,
    };
  });
  const questionIdMap = new Map(
    selection.questions.map((question) => [
      question.id,
      deterministic
        ? deterministicUuid(`${mutationId}:source-question:${question.id}`)
        : randomUUID(),
    ]),
  );
  const questionBlocks: PresentationBlockDraft[] = selection.questions.map((question) => ({
    id: blockId("question", question.id),
    kind: "question",
    question: freshQuestionCopy(question, questionIdMap, mutationId),
    citations: output.citations
      .filter((citation) => citation.checkpointId === question.id)
      .map(({ locator, excerpt }) => ({ locator, excerpt })),
    sourceDisclosure: disclosure,
  }));

  if (!contentBlocks.length) return questionBlocks;
  if (!questionBlocks.length) return contentBlocks;
  const main = questionBlocks.filter(
    (block) => block.kind === "question" && (block.question.delivery ?? "main") !== "recheck",
  );
  const rechecks = questionBlocks.filter(
    (block) => block.kind === "question" && (block.question.delivery ?? "main") === "recheck",
  );
  return [contentBlocks[0]!, ...main, ...contentBlocks.slice(1), ...rechecks];
}

function legacyIntroductionBlock(
  output: AuthoringDraft,
  mutationId: string,
  deterministic: boolean,
): PresentationBlockDraft {
  const id = deterministic
    ? deterministicUuid(`${mutationId}:source-block:legacy-introduction`)
    : randomUUID();
  return {
    id,
    kind: "content",
    layout: "title_body",
    textElements: initialTextElements(
      id,
      "title_body",
      output.checkpointSet.title,
      output.checkpointSet.description,
    ),
    mediaId: null,
    mediaAlt: null,
    speakerNotes: "",
    citations: output.citations.slice(0, 6).map(({ locator, excerpt }) => ({ locator, excerpt })),
    sourceDisclosure: sourceDisclosure(output),
  };
}

export async function registerPresentationRoutes(
  app: FastifyInstance,
  dependencies: {
    repository: Repository;
    presentations: PresentationRepository;
    auth: AuthService;
    workspaceEnabled: (workspaceId: string) => boolean | Promise<boolean>;
    reviewedBriefWorkspaceAccess: (creator: CreatorContext) => Promise<{
      builderEnabled: boolean;
      presentationsEnabled: boolean;
      featurePolicyRevision: number;
    } | null>;
    sourceBriefResultDecision: (workspaceId: string) => Promise<AuthoringAiGenerationDecision>;
    productEvents?: ProductEventDispatcher;
    productEventsEnabled?: (workspaceId: string) => boolean | Promise<boolean>;
  },
) {
  const {
    repository,
    presentations,
    auth,
    workspaceEnabled,
    reviewedBriefWorkspaceAccess,
    sourceBriefResultDecision,
    productEvents,
    productEventsEnabled,
  } = dependencies;
  const requirePresentationWorkspace = async (
    creator: CreatorContext,
    reply: FastifyReply,
    requestId: string,
  ) =>
    (await workspaceEnabled(creator.workspaceId))
      ? true
      : professionalFeatureUnavailable(reply, requestId, "Presentation not found");

  app.get("/v1/presentations", async (request, reply) => {
    reply.header("cache-control", "private, no-store").header("pragma", "no-cache");
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    const query = PresentationListQuerySchema.parse(request.query);
    const list = await presentations.listPresentations(
      creator.workspaceId,
      query.archived === "true",
    );
    return { presentations: list.map(presentationSummaryView) };
  });

  const createPresentation = async (
    request: FastifyRequest,
    reply: FastifyReply,
    method: "blank" | "outline" | "reviewed-brief" = "blank",
  ) => {
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    if ((await requirePresentationWorkspace(creator, reply, request.id)) !== true) return;
    if (requireEditor(creator, reply, request.id) !== true) return;
    const schema = {
      blank: CreatePresentationSchema,
      outline: CreateOutlinePresentationSchema,
      "reviewed-brief": CreateReviewedBriefPresentationSchema,
    }[method];
    const input = schema.parse(request.body);
    if (
      input.creationContext &&
      (input.creationContext.actorId !== creator.userId.toLowerCase() ||
        input.creationContext.workspaceId !== creator.workspaceId.toLowerCase())
    )
      return apiError(
        reply,
        409,
        method === "reviewed-brief" ? "PRESENTATION_BRIEF_IDENTITY_CHANGED" : "CONFLICT",
        "This creation request belongs to a different account or workspace",
        request.id,
      );
    const now = new Date();
    const reviewedBrief = "slides" in input ? input : undefined;
    const access = reviewedBrief ? await reviewedBriefWorkspaceAccess(creator) : undefined;
    if (reviewedBrief && !access)
      return professionalFeatureUnavailable(reply, request.id, "Presentation not found");
    const initialSlide = "slides" in input ? "native" : input.initialSlide;
    const contentBlock = (slide?: ReviewedBriefPresentationSlide): PresentationBlockDraft => {
      const id = randomUUID();
      return {
        id,
        kind: "content",
        layout: "title_body",
        textElements:
          initialSlide === "native" ? [] : initialTextElements(id, "title_body", "", ""),
        mediaId: null,
        mediaAlt: null,
        speakerNotes: slide?.speakerNotes ?? "",
        ...(initialSlide === "native"
          ? {
              scene:
                slide && reviewedBrief
                  ? createReviewedBriefPresentationScene(
                      slide,
                      randomUUID(),
                      randomUUID(),
                      reviewedBrief.language,
                    )
                  : createPresentationDesignScene(randomUUID(), randomUUID()),
            }
          : {}),
      };
    };
    const draft: PresentationDraft = {
      title: input.title,
      description: input.description,
      experiencePreset: { id: "pops", version: 1 },
      schemaVersion: reviewedBrief
        ? PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION
        : initialSlide === "native"
          ? 7
          : 2,
      blocks: reviewedBrief ? reviewedBrief.slides.map(contentBlock) : [contentBlock()],
    };
    const record: PresentationRecord = {
      id: randomUUID(),
      workspaceId: creator.workspaceId,
      title: input.title,
      description: input.description,
      status: "draft",
      draft,
      draftRevision: 0,
      draftSchemaVersion: draft.schemaVersion,
      currentVersionId: null,
      folderId: null,
      publishedDraftRevision: null,
      lastEditedBy: creator.userId,
      createdAt: now,
      updatedAt: now,
    };
    let presentation: PresentationRecord;
    let created = true;
    if (input.creationRequestId && input.creationContext) {
      reply.header("cache-control", "private, no-store").header("pragma", "no-cache");
      try {
        // Resolve rollout before entering the transaction. The repository applies the
        // result only to new writes, after checking for an accepted receipt under the key lock.
        const result = await presentations.createPresentationIdempotently(
          record,
          {
            creationRequestId: input.creationRequestId,
            creationContext: input.creationContext,
            ...(initialSlide ? { initialSlide } : {}),
            ...(reviewedBrief
              ? {
                  reviewedBriefSlidesDigest: jsonHash({
                    language: reviewedBrief.language,
                    slides: reviewedBrief.slides,
                  }),
                }
              : {}),
          },
          access?.builderEnabled,
        );
        presentation = result.presentation;
        created = result.status === "created";
      } catch (error) {
        if (error instanceof PresentationCreationError) {
          if (error.code === "UNAVAILABLE")
            return professionalFeatureUnavailable(reply, request.id, "Presentation not found");
          return apiError(
            reply,
            error.code === "DELETED" ? 410 : error.code === "UNAUTHORIZED" ? 403 : 409,
            error.code === "DELETED" ? "CREATION_TARGET_DELETED" : error.code,
            error.code === "DELETED"
              ? "The draft created by this request was deleted"
              : error.code === "UNAUTHORIZED"
                ? "Your current account or workspace cannot create presentations"
                : "This creation request belongs to a different presentation intent",
            request.id,
          );
        }
        throw error;
      }
    } else presentation = await presentations.createPresentation(record);
    if (created)
      await repository.recordAudit({
        workspaceId: creator.workspaceId,
        actorId: creator.userId,
        action: "presentation.create",
        targetType: "presentation",
        targetId: presentation.id,
        requestId: request.id,
      });
    return reply.code(created ? 201 : 200).send({ presentation: presentationView(presentation) });
  };
  app.post("/v1/presentations", (request, reply) => createPresentation(request, reply));
  app.post("/v1/presentations/outline-drafts", (request, reply) =>
    createPresentation(request, reply, "outline"),
  );
  app.post(
    "/v1/presentations/reviewed-brief-drafts",
    {
      bodyLimit: 64 * 1024,
      onRequest: async (_request, reply) => {
        reply.header("cache-control", "private, no-store").header("pragma", "no-cache");
      },
    },
    (request, reply) => createPresentation(request, reply, "reviewed-brief"),
  );
  const sourceBriefOptions = {
    bodyLimit: 4 * 1024,
    onRequest: async (_request: FastifyRequest, reply: FastifyReply) => {
      reply.header("cache-control", "private, no-store").header("pragma", "no-cache");
    },
  };
  const applySourceBrief = async (
    request: FastifyRequest,
    reply: FastifyReply,
    insert: boolean,
  ) => {
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    if ((await requirePresentationWorkspace(creator, reply, request.id)) !== true) return;
    if (requireEditor(creator, reply, request.id) !== true) return;
    const command = insert
      ? {
          kind: "insert" as const,
          presentationId: IdParamsSchema.parse(request.params).id,
          input: InsertSourcePresentationBriefSlidesSchema.parse(request.body),
        }
      : {
          kind: "create" as const,
          input: CreateSourcePresentationBriefDraftSchema.parse(request.body),
        };
    const { input } = command;
    const { userId: actorId, workspaceId } = creator;
    const session = await auth.sessionFromRequest(request);
    if (
      input.creationContext.actorId !== actorId ||
      input.creationContext.workspaceId !== workspaceId ||
      session?.workspaceId !== workspaceId
    )
      return apiError(
        reply,
        409,
        "PRESENTATION_BRIEF_IDENTITY_CHANGED",
        "The signed-in account or active workspace changed",
        request.id,
      );
    const access = await reviewedBriefWorkspaceAccess(creator);
    const unavailable = () =>
      professionalFeatureUnavailable(reply, request.id, "Presentation proposal not found");
    if (!access) return unavailable();
    const decision =
      access.builderEnabled && access.presentationsEnabled
        ? await sourceBriefResultDecision(workspaceId)
        : "denied";
    const targetUnavailable = (status: 404 | 409) =>
      apiError(
        reply,
        status,
        "PRESENTATION_BRIEF_TARGET_UNAVAILABLE",
        status === 409
          ? "Restore this Presentation before inserting slides"
          : "Presentation not found",
        request.id,
      );
    try {
      const confirmation = {
        workspaceId,
        actorId,
        sessionId: session.sessionId,
        jobId: input.jobId,
        proposalRevision: input.proposalRevision,
        slideIndices: input.slideIndices,
        interactionIndices: input.interactionIndices,
        chartSlideIndex: input.chartSlideIndex,
        diagramSlideIndex: input.diagramSlideIndex,
        allowNewCreation: decision === "allowed",
        featurePolicyRevision: access.featurePolicyRevision,
        auditRequestId: request.id,
        now: new Date(),
      };
      // Both operations can recover a committed receipt after the generation gate closes.
      if (command.kind === "insert") {
        const { mutationId, expectedRevision, afterBlockId } = command.input;
        const presentation = await presentations.insertPresentationBriefProposal({
          ...confirmation,
          presentationId: command.presentationId,
          mutationId,
          expectedRevision,
          afterBlockId,
        });
        if (!presentation) return targetUnavailable(404);
        return reply.send({ presentation: { id: presentation.id } });
      }
      const { presentation, status } = await presentations.createPresentationFromBriefProposal({
        ...confirmation,
        creationRequestId: command.input.creationRequestId,
        templateStyle: command.input.templateStyle,
        templateStructure: command.input.templateStructure,
        templateSections: command.input.templateSections,
        templatePolls: command.input.templatePolls,
        templateImages: command.input.templateImages,
        templateFills: command.input.templateFills,
      });
      return reply.code(status === "created" ? 201 : 200).send({
        presentation: { id: presentation.id },
      });
    } catch (error) {
      if (command.kind === "insert") {
        const { presentationId } = command;
        if (error instanceof PresentationDraftConflictError)
          return conflict(reply, request.id, presentationId, error);
        if (error instanceof PresentationMutationConflictError)
          return mutationConflict(reply, request.id, presentationId, error);
        if (error instanceof PresentationArchivedError) return targetUnavailable(409);
      }
      if (!(error instanceof PresentationCreationError)) throw error;
      switch (error.code) {
        case "SOURCE_PAUSED":
          return sendRoundBriefResultPaused(reply);
        case "UNAVAILABLE":
          return decision === "paused" ? sendRoundBriefResultPaused(reply) : unavailable();
        case "SOURCE_NOT_FOUND":
          return unavailable();
        case "BRIEF_PROPOSAL_UNAVAILABLE":
          return apiError(
            reply,
            410,
            "PRESENTATION_BRIEF_PROPOSAL_UNAVAILABLE",
            "The reviewed Presentation proposal is no longer available",
            request.id,
          );
        case "TEMPLATE_STRUCTURE_UNAVAILABLE":
          return apiError(
            reply,
            409,
            "PRESENTATION_TEMPLATE_STRUCTURE_UNAVAILABLE",
            "The reviewed template layout is unavailable for these slides. Review the layout again before creating the draft.",
            request.id,
          );
        case "TEMPLATE_SECTIONS_UNAVAILABLE":
          return apiError(
            reply,
            409,
            "PRESENTATION_TEMPLATE_SECTIONS_UNAVAILABLE",
            "The reviewed template sections are unavailable for these slides. Review the grouping again before creating the draft.",
            request.id,
          );
        case "TEMPLATE_IMAGES_UNAVAILABLE":
          return apiError(
            reply,
            409,
            "PRESENTATION_TEMPLATE_IMAGES_UNAVAILABLE",
            "The approved template images are no longer available. Review the images before creating the draft.",
            request.id,
          );
        case "TEMPLATE_POLLS_UNAVAILABLE":
          return apiError(
            reply,
            409,
            "PRESENTATION_TEMPLATE_POLLS_UNAVAILABLE",
            "The reviewed template poll timing is unavailable for these polls. Review the timing again before creating the draft.",
            request.id,
          );
        case "TEMPLATE_STYLE_UNAVAILABLE":
          return apiError(
            reply,
            409,
            "PRESENTATION_TEMPLATE_STYLE_UNAVAILABLE",
            "The reviewed template style is no longer available. Review another style before creating the draft.",
            request.id,
          );
        case "UNAUTHORIZED":
          return apiError(
            reply,
            403,
            "UNAUTHORIZED",
            insert
              ? "Your current account or workspace cannot edit this Presentation"
              : "Your current account or workspace cannot create presentations",
            request.id,
          );
        case "DELETED":
          return apiError(
            reply,
            410,
            "CREATION_TARGET_DELETED",
            "The draft created by this request was deleted",
            request.id,
          );
        case "SOURCE_CONFLICT":
          return apiError(
            reply,
            409,
            "CONFLICT",
            "The reviewed Presentation proposal changed or is no longer available",
            request.id,
          );
        case "CONFLICT":
          return apiError(
            reply,
            409,
            "CONFLICT",
            "This creation request belongs to a different confirmation",
            request.id,
          );
        case "INSERTION_ANCHOR_NOT_FOUND":
          return apiError(
            reply,
            422,
            "PRESENTATION_BRIEF_ANCHOR_UNAVAILABLE",
            "Review the saved Presentation and choose an insertion point",
            request.id,
          );
        case "INSERTION_TARGET_INCOMPATIBLE":
          return apiError(
            reply,
            422,
            "PRESENTATION_BRIEF_TARGET_INCOMPATIBLE",
            "This older draft can’t accept cited slides. Choose another Presentation or create a new draft.",
            request.id,
          );
        case "INSERTION_LIMIT":
          return apiError(
            reply,
            422,
            "PRESENTATION_BRIEF_INSERTION_LIMIT",
            "The approved slides exceed the available space in this Presentation",
            request.id,
          );
      }
    }
  };
  app.post(
    "/v1/presentations/source-brief-drafts",
    { ...sourceBriefOptions, bodyLimit: 8 * 1024 },
    (request, reply) => applySourceBrief(request, reply, false),
  );
  app.post(
    "/v1/presentations/:id/blocks/source-brief-proposals",
    sourceBriefOptions,
    (request, reply) => applySourceBrief(request, reply, true),
  );

  app.get("/v1/presentations/:id", async (request, reply) => {
    reply.header("cache-control", "private, no-store").header("pragma", "no-cache");
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    const { id } = IdParamsSchema.parse(request.params);
    const presentation = await presentations.getPresentation(creator.workspaceId, id);
    if (!presentation) {
      return apiError(reply, 404, "NOT_FOUND", "Presentation not found", request.id);
    }
    reply.header("etag", `"draft-${presentation.draftRevision}"`);
    return { presentation: presentationView(presentation) };
  });

  // Creator-only metadata for the immutable publication; draft timestamps never substitute.
  app.get("/v1/presentations/:id/publication", async (request, reply) => {
    reply.header("cache-control", "private, no-store").header("pragma", "no-cache");
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    const { id } = IdParamsSchema.parse(request.params);
    const presentation = await presentations.getPresentation(creator.workspaceId, id);
    if (!presentation)
      return apiError(reply, 404, "NOT_FOUND", "Presentation not found", request.id);
    if (!presentation.currentVersionId) return { publication: null };
    const version = await presentations.getPresentationVersion(
      creator.workspaceId,
      presentation.currentVersionId,
    );
    if (!version || version.presentationId !== presentation.id)
      return apiError(reply, 404, "NOT_FOUND", "Publication not found", request.id);
    return {
      publication: {
        id: version.id,
        version: version.version,
        publishedAt: version.publishedAt.toISOString(),
      },
    };
  });

  app.put("/v1/presentations/:id/draft", { bodyLimit: 4_000_000 }, async (request, reply) => {
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    if ((await requirePresentationWorkspace(creator, reply, request.id)) !== true) return;
    if (requireEditor(creator, reply, request.id) !== true) return;
    const { id } = IdParamsSchema.parse(request.params);
    const input = PresentationDraftMutationSchema.parse(request.body);
    try {
      const presentation = await presentations.updatePresentationDraft({
        workspaceId: creator.workspaceId,
        presentationId: id,
        draft: input.draft,
        expectedRevision: input.expectedRevision,
        mutationId: input.mutationId,
        editorId: creator.userId,
        draftHash: jsonHash(input.draft),
      });
      if (!presentation) {
        return apiError(reply, 404, "NOT_FOUND", "Presentation not found", request.id);
      }
      reply.header("etag", `"draft-${presentation.draftRevision}"`);
      return { presentation: presentationView(presentation) };
    } catch (error) {
      if (error instanceof PresentationDraftConflictError) {
        return conflict(reply, request.id, id, error);
      }
      if (error instanceof PresentationMutationConflictError) {
        return mutationConflict(reply, request.id, id, error);
      }
      throw error;
    }
  });

  app.post("/v1/presentations/:id/publish", async (request, reply) => {
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    if ((await requirePresentationWorkspace(creator, reply, request.id)) !== true) return;
    if (requireEditor(creator, reply, request.id) !== true) return;
    const { id } = IdParamsSchema.parse(request.params);
    const input = PublishPresentationSchema.parse(request.body);
    const presentation = await presentations.getPresentation(creator.workspaceId, id);
    if (!presentation) {
      return apiError(reply, 404, "NOT_FOUND", "Presentation not found", request.id);
    }
    if (presentation.status === "archived") return archivedConflict(reply, request.id);
    if (presentation.draftRevision !== input.expectedDraftRevision) {
      return conflict(
        reply,
        request.id,
        id,
        new PresentationDraftConflictError(
          input.expectedDraftRevision,
          presentation.draftRevision,
          presentation.lastEditedBy,
        ),
      );
    }
    const candidate = preparePresentationPublication(presentation.draft);
    const parsedContent = PresentationContentSchema.safeParse(candidate);
    const validationIssues = parsedContent.success
      ? []
      : parsedContent.error.issues.map((issue) =>
          presentationPublishIssue(id, candidate, issue.path, issue.message),
        );
    const mediaReferences = presentationMediaReferences(candidate);
    const mediaById = new Map(
      await Promise.all(
        [...new Set(mediaReferences.map((reference) => reference.mediaId))].map(
          async (mediaId) =>
            [mediaId, await repository.getMediaAsset(creator.workspaceId, mediaId)] as const,
        ),
      ),
    );
    for (const reference of mediaReferences) {
      const media = mediaById.get(reference.mediaId);
      if (media?.scanStatus === "clean") continue;
      validationIssues.push(
        presentationPublishIssue(
          id,
          candidate,
          reference.fieldPath,
          media
            ? "This image must finish security scanning before publishing"
            : "This image is unavailable or does not belong to this workspace",
        ),
      );
    }
    if (!parsedContent.success || validationIssues.length > 0) {
      return publishValidationError(reply, request.id, validationIssues);
    }
    const content = parsedContent.data;
    const current = presentation.currentVersionId
      ? await presentations.getPresentationVersion(
          creator.workspaceId,
          presentation.currentVersionId,
        )
      : null;
    const contentHash = jsonHash(content);
    try {
      const candidateVersionId = randomUUID();
      const publishedAt = new Date();
      const version = await presentations.publishPresentation(
        {
          id: candidateVersionId,
          workspaceId: creator.workspaceId,
          presentationId: id,
          version: (current?.version ?? 0) + 1,
          content,
          contentHash,
          sourceDraftRevision: input.expectedDraftRevision,
          publishedAt,
        },
        input.expectedDraftRevision,
      );
      try {
        if (
          version.id === candidateVersionId &&
          productEvents &&
          (await productEventsEnabled?.(creator.workspaceId))
        ) {
          productEvents.enqueue({
            workspaceId: creator.workspaceId,
            segment: creator.segment,
            events: [
              {
                name: "round_published",
                occurredAt: publishedAt.toISOString(),
                dimensions: { artifactType: "presentation" },
              },
            ],
          });
        }
      } catch {
        // Telemetry must not reject an already published Presentation or skip its audit.
      }
      const updated = await presentations.getPresentation(creator.workspaceId, id);
      await repository.recordAudit({
        workspaceId: creator.workspaceId,
        actorId: creator.userId,
        action: "presentation.publish",
        targetType: "presentation_version",
        targetId: version.id,
        requestId: request.id,
        metadata: { version: version.version, contentHash },
      });
      reply.header("etag", `"draft-${input.expectedDraftRevision}"`);
      return { version, presentation: updated ? presentationView(updated) : undefined };
    } catch (error) {
      if (error instanceof PresentationDraftConflictError) {
        return conflict(reply, request.id, id, error);
      }
      if (error instanceof PresentationArchivedError) {
        return archivedConflict(reply, request.id);
      }
      throw error;
    }
  });

  app.post("/v1/presentations/:id/blocks/import", async (request, reply) => {
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    if ((await requirePresentationWorkspace(creator, reply, request.id)) !== true) return;
    if (requireEditor(creator, reply, request.id) !== true) return;
    const { id } = IdParamsSchema.parse(request.params);
    const input = CopyRoundQuestionsToPresentationSchema.parse(request.body);
    const [presentation, source] = await Promise.all([
      presentations.getPresentation(creator.workspaceId, id),
      repository.getQuizVersion(creator.workspaceId, input.sourceQuizVersionId),
    ]);
    if (!presentation || !source) {
      return apiError(
        reply,
        404,
        "NOT_FOUND",
        "Presentation or source Round version not found",
        request.id,
      );
    }
    const sourceQuestions = new Map(
      source.content.questions.map((question) => [question.id, question]),
    );
    const selectedQuestionIds = new Set(input.questionIds);
    for (const questionId of input.questionIds) {
      if (!sourceQuestions.has(questionId)) {
        return apiError(
          reply,
          422,
          "VALIDATION_ERROR",
          "One or more selected questions are not in the source Round version",
          request.id,
        );
      }
    }
    // Recovery questions are a single authoring unit. Selecting either side copies the complete
    // pair, then the immutable source version determines insertion order so a recheck can never
    // be placed before its diagnostic question because of UI selection order.
    for (const question of source.content.questions) {
      if (selectedQuestionIds.has(question.id) && question.linkedRecheckQuestionId) {
        selectedQuestionIds.add(question.linkedRecheckQuestionId);
      }
      if (
        question.linkedRecheckQuestionId &&
        selectedQuestionIds.has(question.linkedRecheckQuestionId)
      ) {
        selectedQuestionIds.add(question.id);
      }
    }
    const selected: QuestionDraft[] = source.content.questions.filter((question) =>
      selectedQuestionIds.has(question.id),
    );
    if (selected.some((question) => !presentationQuestionSupported(question))) {
      return apiError(
        reply,
        422,
        "VALIDATION_ERROR",
        "This response format currently supports live Rounds only",
        request.id,
      );
    }
    const questionIdMap = new Map(
      selected.map((question) => [
        question.id,
        deterministicUuid(`${input.mutationId}:question:${question.id}`),
      ]),
    );
    const imported = selected.map((question) => ({
      id: deterministicUuid(`${input.mutationId}:block:${question.id}`),
      kind: "question" as const,
      question: freshQuestionCopy(question, questionIdMap, input.mutationId),
      provenance: {
        sourceQuizVersionId: source.id,
        sourceQuestionId: question.id,
      },
    }));
    const existingBlockIds = new Set(presentation.draft.blocks.map((block) => block.id));
    const retryCandidate = imported.some((block) => existingBlockIds.has(block.id));
    const blocks = [...presentation.draft.blocks];
    if (!retryCandidate) {
      let insertionIndex = blocks.length;
      if (input.afterBlockId) {
        const anchorIndex = blocks.findIndex((block) => block.id === input.afterBlockId);
        if (anchorIndex === -1) {
          return apiError(
            reply,
            422,
            "VALIDATION_ERROR",
            "The selected insertion point is not in this presentation",
            request.id,
          );
        }
        insertionIndex = anchorIndex + 1;
      }
      blocks.splice(insertionIndex, 0, ...imported);
    }
    const nextDraft = PresentationDraftSchema.parse({
      ...presentation.draft,
      ...(requiresPresentationTextOpinions({ blocks }) && presentation.draft.schemaVersion < 10
        ? { schemaVersion: 10 }
        : requiresPresentationOpinionFormats({ blocks }) && presentation.draft.schemaVersion < 9
          ? { schemaVersion: 9 }
          : {}),
      blocks,
    });
    const draftHash = jsonHash({
      kind: "round-question-import",
      sourceQuizVersionId: input.sourceQuizVersionId,
      questionIds: selected.map((question) => question.id),
      afterBlockId: input.afterBlockId,
    });
    try {
      const updated = await presentations.updatePresentationDraft({
        workspaceId: creator.workspaceId,
        presentationId: id,
        draft: nextDraft,
        expectedRevision: input.expectedRevision,
        mutationId: input.mutationId,
        editorId: creator.userId,
        draftHash,
      });
      if (!updated) return apiError(reply, 404, "NOT_FOUND", "Presentation not found", request.id);
      await repository.recordAudit({
        workspaceId: creator.workspaceId,
        actorId: creator.userId,
        action: "presentation.questions_import",
        targetType: "presentation",
        targetId: id,
        requestId: request.id,
        metadata: { sourceQuizVersionId: source.id, count: imported.length },
      });
      reply.header("etag", `"draft-${updated.draftRevision}"`);
      return {
        presentation: presentationView(updated),
        insertedBlockIds: imported.map((block) => block.id),
      };
    } catch (error) {
      if (error instanceof PresentationDraftConflictError) {
        return conflict(reply, request.id, id, error);
      }
      if (error instanceof PresentationMutationConflictError) {
        return mutationConflict(reply, request.id, id, error);
      }
      throw error;
    }
  });

  app.post("/v1/presentations/:id/blocks/source-proposals", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    if ((await requirePresentationWorkspace(creator, reply, request.id)) !== true) return;
    if (requireEditor(creator, reply, request.id) !== true) return;
    const id = IdParamsSchema.parse(request.params).id.toLowerCase();
    const input = InsertAuthoringProposalsIntoPresentationSchema.parse(request.body);
    const jobId = input.authoringJobId.toLowerCase();
    const { mutationId } = input;
    // Keep the previous writer's mutation binding and raw UUID seed through upgrades and rollback.
    const identity = {
      workspaceId: creator.workspaceId,
      presentationId: id,
      expectedRevision: input.expectedRevision,
      mutationId,
      draftHash: jsonHash({
        kind: "source-proposal-import",
        authoringJobId: jobId,
        selectedContentSlideIds: input.selectedContentSlideIds,
        selectedQuestionIds: input.selectedQuestionIds,
        afterBlockId: input.afterBlockId,
      }),
      requestedSourceProposalHash: input.proposalHash,
    };
    const notFound = () =>
      apiError(reply, 404, "NOT_FOUND", "Presentation or source proposal not found", request.id);
    const sendApplied = ({
      presentation,
      insertedBlockIds,
    }: PresentationSourceProposalDraftResult) => {
      reply.header("etag", `"draft-${presentation.draftRevision}"`);
      return {
        ...presentationAuthoringApplyResult(presentation, {
          jobId,
          mutationId: mutationId.toLowerCase(),
        }),
        insertedBlockIds,
      };
    };
    const recover = () =>
      presentations.recoverPresentationDraftMutation({
        ...identity,
        sourceProposalEditorId: creator.userId,
      });
    try {
      const presentation = await presentations.getPresentation(creator.workspaceId, id);
      if (!presentation) return notFound();
      const recovered = await recover();
      if (recovered) return sendApplied(recovered);
      if (presentation.status === "archived") return archivedConflict(reply, request.id);

      const job = await repository.getAuthoringJob(creator.workspaceId, jobId);
      if (!job || job.expiresAt.getTime() <= Date.now()) {
        // A parallel request may have committed just before the source became unavailable.
        const accepted = await recover();
        return accepted ? sendApplied(accepted) : notFound();
      }
      if (job.canceledAt) return sendApplied(await recoverCanceledAuthoringApply(recover));
      const output = AuthoringDraftSchema.safeParse(job.output);
      if (job.status !== "ready" || !output.success)
        throw new PresentationSourceProposalError("SOURCE_CONFLICT");
      const proposalHash = authoringDraftContentHash(output.data);
      if (input.proposalHash && input.proposalHash !== proposalHash)
        throw new PresentationSourceProposalError("SOURCE_CONFLICT");
      if (presentation.draftRevision !== input.expectedRevision)
        throw new PresentationDraftConflictError(
          input.expectedRevision,
          presentation.draftRevision,
          presentation.lastEditedBy,
        );

      const selection = selectedSourceProposals(output.data, input);
      if ("error" in selection) {
        return apiError(reply, 422, "VALIDATION_ERROR", selection.error, request.id);
      }
      const inserted = sourceProposalBlocks(output.data, selection, mutationId, true);
      if (
        !output.data.contentSlideProposals?.length &&
        input.selectedContentSlideIds === undefined
      ) {
        inserted.unshift(legacyIntroductionBlock(output.data, mutationId, true));
      }
      const existingBlockIds = new Set(
        presentation.draft.blocks.map((block) => block.id.toLowerCase()),
      );
      if (inserted.some((block) => existingBlockIds.has(block.id)))
        return apiError(
          reply,
          409,
          "CONFLICT",
          "A source proposal block already exists in this presentation",
          request.id,
        );
      const blocks = [...presentation.draft.blocks];
      const anchorIndex = input.afterBlockId
        ? blocks.findIndex((block) => block.id === input.afterBlockId)
        : blocks.length - 1;
      if (input.afterBlockId && anchorIndex === -1) {
        return apiError(
          reply,
          422,
          "VALIDATION_ERROR",
          "The selected insertion point is not in this presentation",
          request.id,
        );
      }
      blocks.splice(anchorIndex + 1, 0, ...inserted);
      const draft = PresentationDraftSchema.parse({
        ...presentation.draft,
        sourceDisclosure: presentation.draft.sourceDisclosure ?? sourceDisclosure(output.data),
        blocks,
      });
      const updated = await presentations.updatePresentationDraft({
        ...identity,
        draft,
        editorId: creator.userId,
        sourceProposal: { jobId, proposalHash, requestId: request.id },
      });
      if (!updated) return apiError(reply, 404, "NOT_FOUND", "Presentation not found", request.id);
      return sendApplied(updated);
    } catch (error) {
      if (error instanceof PresentationDraftConflictError) {
        return conflict(reply, request.id, id, error);
      }
      if (error instanceof PresentationMutationConflictError) {
        return mutationConflict(reply, request.id, id, error);
      }
      if (error instanceof PresentationArchivedError) {
        return archivedConflict(reply, request.id);
      }
      if (error instanceof PresentationSourceProposalError) {
        if (error.code === "SOURCE_NOT_FOUND") return notFound();
        return apiError(
          reply,
          409,
          "CONFLICT",
          error.code === "RECOVERY_UNAVAILABLE"
            ? "This reviewed insertion could not be recovered"
            : "The source-grounded proposal is no longer available to insert",
          request.id,
        );
      }
      if (error instanceof PresentationCreationError && error.code === "UNAUTHORIZED")
        return apiError(
          reply,
          403,
          "UNAUTHORIZED",
          "Your workspace role does not allow this action",
          request.id,
        );
      throw error;
    }
  });

  app.get("/v1/presentations/:id/history", async (request, reply) => {
    reply.header("cache-control", "private, no-store").header("pragma", "no-cache");
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    const { id } = IdParamsSchema.parse(request.params);
    const presentation = await presentations.getPresentation(creator.workspaceId, id);
    if (!presentation)
      return apiError(reply, 404, "NOT_FOUND", "Presentation not found", request.id);
    const history = await presentations.listPresentationHistory(creator.workspaceId, id, 20);
    return {
      history: history.map(({ id: historyId, revision, savedBy, createdAt }) => ({
        id: historyId,
        revision,
        savedBy,
        createdAt,
      })),
    };
  });

  app.post("/v1/presentations/:id/history/:revision/restore", async (request, reply) => {
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    // Recovery of existing drafts remains available when new Presentation authoring is paused.
    if (requireEditor(creator, reply, request.id) !== true) return;
    const { id, revision } = HistoryParamsSchema.parse(request.params);
    const input = RestoreHistorySchema.parse(request.body);
    try {
      const restored = await presentations.restorePresentationHistory({
        workspaceId: creator.workspaceId,
        presentationId: id,
        historyRevision: revision,
        expectedRevision: input.expectedRevision,
        mutationId: input.mutationId,
        editorId: creator.userId,
      });
      if (!restored) {
        return apiError(reply, 404, "NOT_FOUND", "Presentation revision not found", request.id);
      }
      await repository.recordAudit({
        workspaceId: creator.workspaceId,
        actorId: creator.userId,
        action: "presentation.restore",
        targetType: "presentation",
        targetId: id,
        requestId: request.id,
        metadata: { restoredRevision: revision, resultingRevision: restored.draftRevision },
      });
      reply.header("etag", `"draft-${restored.draftRevision}"`);
      return { presentation: presentationView(restored) };
    } catch (error) {
      if (error instanceof PresentationDraftConflictError) {
        return conflict(reply, request.id, id, error);
      }
      if (error instanceof PresentationMutationConflictError) {
        return mutationConflict(reply, request.id, id, error);
      }
      throw error;
    }
  });

  app.post("/v1/authoring/jobs/:jobId/apply-presentation", async (request, reply) => {
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    if ((await requirePresentationWorkspace(creator, reply, request.id)) !== true) return;
    if (requireEditor(creator, reply, request.id) !== true) return;
    const jobId = ApplySourceJobParamsSchema.parse(request.params).jobId.toLowerCase();
    const input = ApplyPresentationAuthoringJobSchema.parse(request.body ?? {});
    if (input.mutationId)
      reply.header("cache-control", "private, no-store").header("pragma", "no-cache");
    try {
      const { presentation, status } = await presentations.createPresentationFromAuthoringJob(
        {
          ...input,
          workspaceId: creator.workspaceId,
          actorId: creator.userId,
          jobId,
          requestId: request.id,
        },
        (output) => {
          const selection = selectedSourceProposals(output, input);
          if ("error" in selection) throw new SourceProposalSelectionError(selection.error);
          const blockSeed = randomUUID();
          const blocks = sourceProposalBlocks(output, selection, blockSeed, false);
          // Older jobs may predate structured slide proposals.
          if (!output.contentSlideProposals?.length && input.selectedContentSlideIds === undefined)
            blocks.unshift(legacyIntroductionBlock(output, blockSeed, false));
          return PresentationDraftSchema.parse({
            title: input.title ?? output.checkpointSet.title,
            description: output.checkpointSet.description,
            experiencePreset: output.checkpointSet.experiencePreset ?? { id: "focus", version: 1 },
            schemaVersion: 2,
            sourceDisclosure: sourceDisclosure(output),
            blocks,
          });
        },
      );
      const receipt: AuthoringApplyReceiptV1 | undefined = input.mutationId
        ? {
            schemaVersion: 1,
            mutationId: input.mutationId.toLowerCase(),
            jobId,
            destination: "presentation",
            artifactId: presentation.id,
          }
        : undefined;
      return reply.code(status === "created" ? 201 : 200).send({
        presentation: presentationView(presentation),
        ...(receipt ? { receipt } : {}),
      });
    } catch (error) {
      if (error instanceof SourceProposalSelectionError)
        return apiError(reply, 422, "VALIDATION_ERROR", error.message, request.id);
      if (error instanceof PresentationCreationError) {
        switch (error.code) {
          case "UNAUTHORIZED":
            return apiError(
              reply,
              403,
              "UNAUTHORIZED",
              "Your current account or workspace cannot create presentations",
              request.id,
            );
          case "DELETED":
            return apiError(
              reply,
              410,
              "CREATION_TARGET_DELETED",
              "The draft created by this request was deleted",
              request.id,
            );
          case "SOURCE_NOT_FOUND":
            return apiError(reply, 404, "NOT_FOUND", "Authoring proposal not found", request.id);
          case "SOURCE_CONFLICT":
            return apiError(
              reply,
              409,
              "CONFLICT",
              "The reviewed source-grounded proposal is no longer available to apply",
              request.id,
            );
          case "CONFLICT":
            return apiError(
              reply,
              409,
              "CONFLICT",
              "This mutation ID was already used for a different source apply request",
              request.id,
            );
        }
      }
      throw error;
    }
  });
}
