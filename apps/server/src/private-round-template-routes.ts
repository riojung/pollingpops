import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  PrivateRoundTemplateDetailResponseSchema,
  PrivateRoundTemplateListResponseSchema,
  PrivateRoundTemplateSaveResponseSchema,
  PrivateRoundTemplateSaveSchema,
  PrivateRoundTemplateSourceResponseSchema,
  PrivateRoundTemplateUseResponseSchema,
  PrivateRoundTemplateUseSchema,
  privateRoundTemplateDraft,
  type QuizDraft,
} from "@openround/contracts";
import {
  PrivateRoundTemplateError,
  RoundImportError,
  roundArtifactSchemaVersion,
  type CreatorContext,
  type Repository,
} from "@openround/db";
import type { AuthService } from "./auth.js";
import { blankRoundDraft } from "./blank-round-draft.js";
import type { AppConfig } from "./config.js";
import { workspaceProductFeatures } from "./feature-policy.js";

const path = "/v1/round-templates";
const paramsSchema = z.object({ id: z.uuid().toLowerCase() });
const scopeSchema = z.strictObject({
  expectedActorId: z.uuid(),
  expectedWorkspaceId: z.uuid(),
});
const options = { bodyLimit: 8 * 1024 };
const activeScope = { requireActiveOrganization: true };

function errorResponse(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message, requestId: reply.request.id } });
}

function templateNotFound(reply: FastifyReply) {
  return errorResponse(reply, 404, "ROUND_TEMPLATE_NOT_FOUND", "Round template not found");
}

function sourceUnavailable(reply: FastifyReply) {
  return errorResponse(
    reply,
    404,
    "ROUND_TEMPLATE_SOURCE_UNAVAILABLE",
    "Save a Round with a title and at least one question before making a template",
  );
}

function denied(reply: FastifyReply) {
  return errorResponse(
    reply,
    403,
    "UNAUTHORIZED",
    "Your workspace role does not allow this action",
  );
}

function templateError(reply: FastifyReply, error: unknown) {
  if (!(error instanceof PrivateRoundTemplateError || error instanceof RoundImportError))
    throw error;
  switch (error.code) {
    case "UNAUTHORIZED":
      return denied(reply);
    case "SOURCE_UNAVAILABLE":
      return sourceUnavailable(reply);
    case "SOURCE_CHANGED":
      return errorResponse(reply, 409, "ROUND_TEMPLATE_SOURCE_CHANGED", error.message);
    case "TEMPLATE_UNAVAILABLE":
      return templateNotFound(reply);
    case "TEMPLATE_LIMIT":
      return errorResponse(reply, 409, "ROUND_TEMPLATE_LIMIT", error.message);
    case "ROUND_CREATION_UNAVAILABLE":
      return errorResponse(
        reply,
        404,
        "NOT_FOUND",
        "Round templates are unavailable for this workspace",
      );
    case "IDEMPOTENCY_CONFLICT":
      return errorResponse(reply, 409, error.code, error.message);
    case "IMPORT_TARGET_UNAVAILABLE":
      return errorResponse(reply, 410, error.code, error.message);
    default:
      throw error;
  }
}

export function registerPrivateRoundTemplateRoutes(
  app: FastifyInstance,
  {
    auth,
    config,
    repository,
    requireRoundResponseWrite,
  }: {
    auth: AuthService;
    config: AppConfig;
    repository: Repository;
    requireRoundResponseWrite: (
      workspaceId: string,
      draft: QuizDraft,
      reply: FastifyReply,
      requestId: string,
    ) => Promise<unknown>;
  },
) {
  type Handler = (
    request: FastifyRequest,
    reply: FastifyReply,
    creator: CreatorContext,
  ) => Promise<unknown>;

  function scoped(handler: Handler) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header("cache-control", "private, no-store");
      const creator = await auth.requireCreator(request, reply);
      if (!creator) return;
      const scope = scopeSchema.parse(request.query);
      if (
        scope.expectedActorId !== creator.userId ||
        scope.expectedWorkspaceId !== creator.workspaceId
      )
        return errorResponse(
          reply,
          409,
          "ROUND_TEMPLATE_IDENTITY_CHANGED",
          "The signed-in account or active workspace changed",
        );
      if (creator.role !== "owner" && creator.role !== "editor") return denied(reply);
      try {
        return await handler(request, reply, creator);
      } catch (error) {
        return templateError(reply, error);
      }
    };
  }

  app.get(
    path,
    scoped(async (_request, _reply, { workspaceId, userId: actorId }) => {
      const templates = await repository.listPrivateRoundTemplates({ workspaceId, actorId });
      return PrivateRoundTemplateListResponseSchema.parse({
        templates: templates.map((template) => ({
          ...template,
          createdAt: template.createdAt.toISOString(),
        })),
      });
    }),
  );
  app.get(
    `${path}/source/:id`,
    scoped(async (request, reply, { workspaceId }) => {
      const { id } = paramsSchema.parse(request.params);
      const source = await repository.getQuiz(workspaceId, id);
      if (
        !source ||
        source.status === "archived" ||
        !source.draft.title.trim() ||
        !source.draft.questions.length
      )
        return sourceUnavailable(reply);
      return PrivateRoundTemplateSourceResponseSchema.parse({
        sourceRevision: source.draftRevision ?? 0,
        draft: privateRoundTemplateDraft(source.draft),
      });
    }),
  );
  app.post(
    path,
    options,
    scoped(async (request, reply, { workspaceId, userId: actorId }) => {
      const { id, sourceId, sourceRevision } = PrivateRoundTemplateSaveSchema.parse(request.body);
      const { status, template } = await repository.savePrivateRoundTemplate({
        workspaceId,
        actorId,
        id,
        sourceRoundId: sourceId,
        sourceDraftRevision: sourceRevision,
      });
      return reply.code(status === "created" ? 201 : 200).send(
        PrivateRoundTemplateSaveResponseSchema.parse({
          template: { ...template, createdAt: template.createdAt.toISOString() },
        }),
      );
    }),
  );
  app.get(
    `${path}/:id`,
    scoped(async (request, reply, { workspaceId, userId: actorId }) => {
      const { id } = paramsSchema.parse(request.params);
      const template = await repository.getPrivateRoundTemplate({ workspaceId, actorId }, id);
      return template
        ? PrivateRoundTemplateDetailResponseSchema.parse({
            template: { ...template, createdAt: template.createdAt.toISOString() },
          })
        : templateNotFound(reply);
    }),
  );
  app.delete(
    `${path}/:id`,
    scoped(async (request, reply, { workspaceId, userId: actorId }) => {
      const { id } = paramsSchema.parse(request.params);
      return (await repository.deletePrivateRoundTemplate({ workspaceId, actorId }, id))
        ? reply.code(204).send()
        : templateNotFound(reply);
    }),
  );
  app.post(
    `${path}/:id/use`,
    options,
    scoped(async (request, reply, creator) => {
      const { id } = paramsSchema.parse(request.params);
      const { requestId, title, description } = PrivateRoundTemplateUseSchema.parse(request.body);
      const { workspaceId, userId: actorId } = creator;
      const identity = {
        workspaceId,
        actorId,
        idempotencyKey: requestId,
        requestHash: createHash("sha256")
          .update(JSON.stringify(["private-round-template-v1", id, title, description]))
          .digest("hex"),
      };
      const result = (quizId: string) =>
        PrivateRoundTemplateUseResponseSchema.parse({ quiz: { id: quizId } });
      const recover = () => repository.getImportedQuiz(identity, activeScope);
      const recovered = await recover();
      if (recovered) return result(recovered.id);
      const template = await repository.getPrivateRoundTemplate(identity, id);
      if (!template) {
        // A concurrent remix can commit before removal makes this snapshot unavailable.
        const committed = await recover();
        return committed ? result(committed.id) : templateNotFound(reply);
      }
      const draft = { ...template.draft, title, description };
      if ((await requireRoundResponseWrite(workspaceId, draft, reply, request.id)) !== true) return;
      const preset = draft.experiencePreset?.id;
      if (
        preset &&
        preset !== "focus" &&
        preset !== "pops" &&
        !(await workspaceProductFeatures(repository, config, workspaceId)).roundExperiences
      )
        return errorResponse(
          reply,
          403,
          "ROUND_EXPERIENCE_UNAVAILABLE",
          "This Round experience is unavailable for the current workspace",
        );
      const record = {
        ...blankRoundDraft(creator, draft),
        title,
        description,
        draft,
        draftSchemaVersion: roundArtifactSchemaVersion(draft),
      };
      const { quiz, status } = await repository.createImportedQuiz(record, identity, {
        ...activeScope,
        privateRoundTemplateId: id,
        audit: {
          workspaceId,
          actorId,
          targetType: "quiz",
          targetId: record.id,
          requestId: request.id,
          action: "quiz.create",
          metadata: { source: "private_round_template" },
        },
      });
      return reply.code(status === "created" ? 201 : 200).send(result(quiz.id));
    }),
  );
}
