import {
  PrivateIdeaBoardTemplateDetailResponseSchema,
  PrivateIdeaBoardTemplateListResponseSchema,
  PrivateIdeaBoardTemplateSaveResponseSchema,
  PrivateIdeaBoardTemplateSaveSchema,
  privateIdeaBoardTemplateSettings,
  PrivateIdeaBoardTemplateSettingsResponseSchema,
  PrivateIdeaBoardTemplateSourceResponseSchema,
  PrivateIdeaBoardTemplateUseResponseSchema,
  PrivateIdeaBoardTemplateUseSchema,
} from "@openround/contracts";
import {
  PrivateIdeaBoardTemplateError,
  privateIdeaBoardTemplateSettingsDigest,
  type IdeaBoardRepository,
  type PrivateIdeaBoardTemplatePolicy,
} from "@openround/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AuthService } from "./auth.js";

const path = "/v1/idea-board-templates";
const id = z.uuid().toLowerCase();
const params = z.object({ id });
const context = z.strictObject({ expectedActorId: id, expectedWorkspaceId: id });
const mutationOptions = { bodyLimit: 16 * 1024 };

const errors = {
  FORBIDDEN: [403, "UNAUTHORIZED", "Your current account or workspace cannot edit Idea Boards"],
  AUTHORING_UNAVAILABLE: [404, "NOT_FOUND", "Idea Board authoring is unavailable"],
  SOURCE_UNAVAILABLE: [
    404,
    "IDEA_BOARD_TEMPLATE_SOURCE_UNAVAILABLE",
    "Choose an Idea Board that is still available in this workspace.",
  ],
  SOURCE_CHANGED: [
    409,
    "IDEA_BOARD_TEMPLATE_SOURCE_CHANGED",
    "The Idea Board changed. Review its latest setup before saving.",
  ],
  TEMPLATE_UNAVAILABLE: [404, "IDEA_BOARD_TEMPLATE_NOT_FOUND", "Idea Board template not found"],
  TEMPLATE_LIMIT: [
    409,
    "IDEA_BOARD_TEMPLATE_LIMIT",
    "Remove a private Idea Board template before saving another",
  ],
  IDEMPOTENCY_CONFLICT: [
    409,
    "IDEMPOTENCY_CONFLICT",
    "This request was already used for a different template or draft",
  ],
  IMPORT_TARGET_UNAVAILABLE: [
    410,
    "IMPORT_TARGET_UNAVAILABLE",
    "The created Idea Board is unavailable",
  ],
  IDENTITY_CHANGED: [
    409,
    "IDEA_BOARD_TEMPLATE_IDENTITY_CHANGED",
    "The signed-in account or active workspace changed",
  ],
  POLICY_CHANGED: [
    409,
    "IDEA_BOARD_TEMPLATE_POLICY_CHANGED",
    "Idea Board availability changed. Check workspace access and try again.",
  ],
} as const;

function errorResponse(reply: FastifyReply, name: keyof typeof errors) {
  const [status, code, message] = errors[name];
  return reply.code(status).send({ error: { code, message, requestId: reply.request.id } });
}

function withIsoDate<T extends { createdAt: Date }>({ createdAt, ...record }: T) {
  return { ...record, createdAt: createdAt.toISOString() };
}

export function registerPrivateIdeaBoardTemplateRoutes(
  app: FastifyInstance,
  {
    auth,
    boards,
    policy,
  }: {
    auth: AuthService;
    boards: IdeaBoardRepository;
    policy(workspaceId: string, purpose: "snapshot" | "use"): PrivateIdeaBoardTemplatePolicy;
  },
) {
  function scoped(
    handler: (
      request: FastifyRequest,
      reply: FastifyReply,
      scope: { workspaceId: string; actorId: string },
    ) => Promise<unknown>,
  ) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      const creator = await auth.requireCreator(request, reply);
      if (!creator) return;
      const query = context.parse(request.query);
      const { workspaceId, userId: actorId, role } = creator;
      if (
        query.expectedActorId !== actorId.toLowerCase() ||
        query.expectedWorkspaceId !== workspaceId.toLowerCase()
      )
        return errorResponse(reply, "IDENTITY_CHANGED");
      if (role !== "owner" && role !== "editor") return errorResponse(reply, "FORBIDDEN");
      try {
        return await handler(request, reply, { workspaceId, actorId });
      } catch (error) {
        if (error instanceof PrivateIdeaBoardTemplateError) return errorResponse(reply, error.code);
        throw error;
      }
    };
  }

  app.get(
    path,
    scoped(async (_request, _reply, scope) =>
      PrivateIdeaBoardTemplateListResponseSchema.parse({
        templates: (await boards.listPrivateIdeaBoardTemplates(scope)).map(withIsoDate),
      }),
    ),
  );
  app.get(
    `${path}/source/:id`,
    scoped(async (request, _reply, scope) => {
      const { id: sourceId } = params.parse(request.params);
      const source = await boards.getPrivateIdeaBoardTemplateSource(
        scope,
        sourceId,
        policy(scope.workspaceId, "snapshot"),
      );
      return PrivateIdeaBoardTemplateSourceResponseSchema.parse(source);
    }),
  );
  app.post(
    path,
    mutationOptions,
    scoped(async (request, reply, scope) => {
      const input = PrivateIdeaBoardTemplateSaveSchema.parse(request.body);
      const { status, template } = await boards.savePrivateIdeaBoardTemplate(
        { ...input, ...scope },
        policy(scope.workspaceId, "snapshot"),
      );
      return reply
        .code(status === "created" ? 201 : 200)
        .send(
          PrivateIdeaBoardTemplateSaveResponseSchema.parse({ template: withIsoDate(template) }),
        );
    }),
  );
  app.get(
    `${path}/:id`,
    scoped(async (request, reply, scope) => {
      const { id } = params.parse(request.params);
      const template = await boards.getPrivateIdeaBoardTemplate(scope, id);
      if (!template) return errorResponse(reply, "TEMPLATE_UNAVAILABLE");
      return PrivateIdeaBoardTemplateDetailResponseSchema.parse({
        template: withIsoDate(template),
      });
    }),
  );
  app.get(
    `${path}/:id/settings`,
    scoped(async (request, reply, scope) => {
      const { id } = params.parse(request.params);
      const template = await boards.getPrivateIdeaBoardTemplate(scope, id);
      if (!template) return errorResponse(reply, "TEMPLATE_UNAVAILABLE");
      const settings = privateIdeaBoardTemplateSettings(template.draft);
      return PrivateIdeaBoardTemplateSettingsResponseSchema.parse({
        settings: {
          ...settings,
          ref: { id: template.id, digest: privateIdeaBoardTemplateSettingsDigest(settings) },
        },
      });
    }),
  );
  app.delete(
    `${path}/:id`,
    scoped(async (request, reply, scope) => {
      const { id } = params.parse(request.params);
      if (!(await boards.deletePrivateIdeaBoardTemplate(scope, id)))
        return errorResponse(reply, "TEMPLATE_UNAVAILABLE");
      return reply.code(204).send();
    }),
  );
  app.post(
    `${path}/:id/use`,
    mutationOptions,
    scoped(async (request, reply, scope) => {
      const { id } = params.parse(request.params);
      const input = PrivateIdeaBoardTemplateUseSchema.parse(request.body);
      const { status, boardId } = await boards.usePrivateIdeaBoardTemplate(
        { ...input, ...scope, id, auditRequestId: request.id },
        policy(scope.workspaceId, "use"),
      );
      return reply
        .code(status === "created" ? 201 : 200)
        .send(PrivateIdeaBoardTemplateUseResponseSchema.parse({ board: { id: boardId } }));
    }),
  );
}
