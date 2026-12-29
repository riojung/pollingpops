import {
  PrivatePresentationTemplateDetailResponseSchema,
  PrivatePresentationTemplateImagesResponseSchema,
  PrivatePresentationTemplateListResponseSchema,
  PrivatePresentationTemplateSaveResponseSchema,
  PrivatePresentationTemplateSaveSchema,
  PrivatePresentationTemplateSourceResponseSchema,
  PrivatePresentationTemplateStyleResponseSchema,
  PrivatePresentationTemplateUseResponseSchema,
  PrivatePresentationTemplateUseSchema,
  privatePresentationTemplateDraft,
  privatePresentationTemplateImages,
  privatePresentationTemplatePolls,
  privatePresentationTemplateSections,
  privatePresentationTemplateStyle,
  privatePresentationTemplateStructure,
  type PrivatePresentationTemplateSlotRange,
} from "@openround/contracts";
import {
  PrivatePresentationTemplateError,
  privatePresentationTemplateImagesDigest,
  privatePresentationTemplatePollsDigest,
  privatePresentationTemplateSectionsDigest,
  privatePresentationTemplateStyleDigest,
  privatePresentationTemplateStructureDigest,
  type PresentationRepository,
  type Repository,
} from "@openround/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AuthService } from "./auth.js";
import { workspaceOrganizationRestricted } from "./workspace-access.js";

const path = "/v1/presentation-templates";
const idParams = z.object({ id: z.uuid().toLowerCase() });
const scopeQuery = z.strictObject({
  expectedActorId: z.uuid().toLowerCase(),
  expectedWorkspaceId: z.uuid().toLowerCase(),
});
const projectionScopeQuery = scopeQuery.extend({ slotRange: z.literal("extended").optional() });
const mutationOptions = { bodyLimit: 8 * 1024 };

type ScopedHandler = (
  request: FastifyRequest,
  reply: FastifyReply,
  scope: { workspaceId: string; actorId: string },
  slotRange: PrivatePresentationTemplateSlotRange,
) => Promise<unknown>;

const errors = {
  UNAUTHORIZED: [
    403,
    "UNAUTHORIZED",
    "Your current account or workspace cannot edit Presentations",
  ],
  AUTHORING_UNAVAILABLE: [
    404,
    "NOT_FOUND",
    "Presentation templates are unavailable for this workspace",
  ],
  SOURCE_UNAVAILABLE: [
    404,
    "PRESENTATION_TEMPLATE_SOURCE_UNAVAILABLE",
    "Save a titled Presentation with at least one item before making a template",
  ],
  MEDIA_UNAVAILABLE: [
    409,
    "PRESENTATION_TEMPLATE_MEDIA_UNAVAILABLE",
    "A template image cannot be reused. Check that the image is available in this workspace and has passed scanning.",
  ],
  SOURCE_CHANGED: [
    409,
    "PRESENTATION_TEMPLATE_SOURCE_CHANGED",
    "The source Presentation changed. Review the latest saved draft before saving a template.",
  ],
  TEMPLATE_UNAVAILABLE: [404, "PRESENTATION_TEMPLATE_NOT_FOUND", "Presentation template not found"],
  TEMPLATE_LIMIT: [
    409,
    "PRESENTATION_TEMPLATE_LIMIT",
    "Remove a private Presentation template before saving another",
  ],
  IDEMPOTENCY_CONFLICT: [
    409,
    "IDEMPOTENCY_CONFLICT",
    "This request was already used for a different template or draft",
  ],
  IMPORT_TARGET_UNAVAILABLE: [
    410,
    "IMPORT_TARGET_UNAVAILABLE",
    "The draft created by this request is unavailable",
  ],
  IDENTITY_CHANGED: [
    409,
    "PRESENTATION_TEMPLATE_IDENTITY_CHANGED",
    "The signed-in account or active workspace changed",
  ],
} as const;

function errorResponse(reply: FastifyReply, name: keyof typeof errors) {
  const [status, code, message] = errors[name];
  return reply.code(status).send({ error: { code, message, requestId: reply.request.id } });
}

export function registerPrivatePresentationTemplateRoutes(
  app: FastifyInstance,
  {
    repository,
    presentations,
    auth,
    workspaceEnabled,
  }: {
    repository: Repository;
    presentations: PresentationRepository;
    auth: AuthService;
    workspaceEnabled: (workspaceId: string) => Promise<boolean>;
  },
) {
  function scoped(
    handler: ScopedHandler,
    querySchema: z.ZodType<z.infer<typeof projectionScopeQuery>> = scopeQuery,
  ) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header("cache-control", "private, no-store");
      const creator = await auth.requireCreator(request, reply);
      if (!creator) return;
      const query = querySchema.parse(request.query);
      const { workspaceId, userId: actorId } = creator;
      if (
        query.expectedActorId !== actorId.toLowerCase() ||
        query.expectedWorkspaceId !== workspaceId.toLowerCase()
      )
        return errorResponse(reply, "IDENTITY_CHANGED");
      if (creator.role !== "owner" && creator.role !== "editor")
        return errorResponse(reply, "UNAUTHORIZED");
      try {
        return await handler(
          request,
          reply,
          { workspaceId, actorId },
          query.slotRange ?? "standard",
        );
      } catch (error) {
        if (error instanceof PrivatePresentationTemplateError)
          return errorResponse(reply, error.code);
        throw error;
      }
    };
  }
  const scopedProjection = (handler: ScopedHandler) => scoped(handler, projectionScopeQuery);

  app.get(
    path,
    scoped(async (_request, _reply, scope) => {
      const templates = await presentations.listPrivatePresentationTemplates(scope);
      return PrivatePresentationTemplateListResponseSchema.parse({
        templates: templates.map(({ createdAt, ...item }) => ({
          ...item,
          createdAt: createdAt.toISOString(),
        })),
      });
    }),
  );
  app.get(
    `${path}/source/:id`,
    scoped(async (request, reply, { workspaceId }) => {
      if (await workspaceOrganizationRestricted(repository, workspaceId))
        return errorResponse(reply, "UNAUTHORIZED");
      if (!(await workspaceEnabled(workspaceId)))
        return errorResponse(reply, "AUTHORING_UNAVAILABLE");
      const { id } = idParams.parse(request.params);
      const source = await presentations.getPresentation(workspaceId, id);
      if (!source || source.status === "archived")
        return errorResponse(reply, "SOURCE_UNAVAILABLE");
      const draft = privatePresentationTemplateDraft(source.draft);
      if (!draft) return errorResponse(reply, "SOURCE_UNAVAILABLE");
      if (!(await presentations.privatePresentationTemplateImagesAvailable(workspaceId, draft)))
        return errorResponse(reply, "MEDIA_UNAVAILABLE");
      return PrivatePresentationTemplateSourceResponseSchema.parse({
        sourceRevision: source.draftRevision,
        draft,
      });
    }),
  );
  app.post(
    path,
    mutationOptions,
    scoped(async (request, reply, scope) => {
      const input = PrivatePresentationTemplateSaveSchema.parse(request.body);
      const { status, template } = await presentations.savePrivatePresentationTemplate(
        { ...scope, ...input },
        await workspaceEnabled(scope.workspaceId),
      );
      return reply.code(status === "created" ? 201 : 200).send(
        PrivatePresentationTemplateSaveResponseSchema.parse({
          template: { ...template, createdAt: template.createdAt.toISOString() },
        }),
      );
    }),
  );
  app.get(
    `${path}/:id`,
    scoped(async (request, reply, scope) => {
      const { id } = idParams.parse(request.params);
      const template = await presentations.getPrivatePresentationTemplate(scope, id);
      if (!template) return errorResponse(reply, "TEMPLATE_UNAVAILABLE");
      if (
        !(await presentations.privatePresentationTemplateImagesAvailable(
          scope.workspaceId,
          template.draft,
        ))
      )
        return errorResponse(reply, "MEDIA_UNAVAILABLE");
      return PrivatePresentationTemplateDetailResponseSchema.parse({
        template: { ...template, createdAt: template.createdAt.toISOString() },
      });
    }),
  );
  app.get(
    `${path}/:id/images`,
    scopedProjection(async (request, reply, scope, slotRange) => {
      const { id } = idParams.parse(request.params);
      if (!(await workspaceEnabled(scope.workspaceId)))
        return errorResponse(reply, "AUTHORING_UNAVAILABLE");
      const template = await presentations.getPrivatePresentationTemplate(scope, id);
      if (!template) return errorResponse(reply, "TEMPLATE_UNAVAILABLE");
      const images = privatePresentationTemplateImages(template.draft, slotRange);
      return PrivatePresentationTemplateImagesResponseSchema.parse({
        images: images && {
          ...images,
          ref: { id: template.id, digest: privatePresentationTemplateImagesDigest(images) },
        },
      });
    }),
  );
  app.get(
    `${path}/:id/style`,
    scopedProjection(async (request, reply, scope, slotRange) => {
      const { id } = idParams.parse(request.params);
      if (!(await workspaceEnabled(scope.workspaceId)))
        return errorResponse(reply, "AUTHORING_UNAVAILABLE");
      const template = await presentations.getPrivatePresentationTemplate(scope, id);
      if (!template) return errorResponse(reply, "TEMPLATE_UNAVAILABLE");
      const style = privatePresentationTemplateStyle(template.draft);
      const structure = privatePresentationTemplateStructure(template.draft, undefined, slotRange);
      const chartStructure = privatePresentationTemplateStructure(
        template.draft,
        "chart",
        slotRange,
      );
      const diagramStructure = privatePresentationTemplateStructure(
        template.draft,
        "diagram",
        slotRange,
      );
      const sections = privatePresentationTemplateSections(template.draft, slotRange);
      const polls = privatePresentationTemplatePolls(template.draft, slotRange);
      return PrivatePresentationTemplateStyleResponseSchema.parse({
        style: {
          ...style,
          ref: { id: template.id, digest: privatePresentationTemplateStyleDigest(style) },
        },
        ...(structure && {
          structure: {
            ...structure,
            ref: { id: template.id, digest: privatePresentationTemplateStructureDigest(structure) },
          },
        }),
        ...(chartStructure && {
          chartStructure: {
            ...chartStructure,
            ref: {
              id: template.id,
              digest: privatePresentationTemplateStructureDigest(chartStructure, "chart"),
              format: "chart" as const,
            },
          },
        }),
        ...(diagramStructure && {
          diagramStructure: {
            ...diagramStructure,
            ref: {
              id: template.id,
              digest: privatePresentationTemplateStructureDigest(diagramStructure, "diagram"),
              format: "diagram" as const,
            },
          },
        }),
        ...(sections && {
          sections: {
            ...sections,
            ref: { id: template.id, digest: privatePresentationTemplateSectionsDigest(sections) },
          },
        }),
        ...(polls && {
          polls: {
            ...polls,
            ref: { id: template.id, digest: privatePresentationTemplatePollsDigest(polls) },
          },
        }),
      });
    }),
  );
  app.delete(
    `${path}/:id`,
    scoped(async (request, reply, scope) => {
      const { id } = idParams.parse(request.params);
      if (!(await presentations.deletePrivatePresentationTemplate(scope, id)))
        return errorResponse(reply, "TEMPLATE_UNAVAILABLE");
      return reply.code(204).send();
    }),
  );
  app.post(
    `${path}/:id/use`,
    mutationOptions,
    scoped(async (request, reply, scope) => {
      const { id } = idParams.parse(request.params);
      const input = PrivatePresentationTemplateUseSchema.parse(request.body);
      const { status, presentationId } = await presentations.usePrivatePresentationTemplate(
        { ...scope, ...input, id, auditRequestId: request.id },
        await workspaceEnabled(scope.workspaceId),
      );
      return reply.code(status === "created" ? 201 : 200).send(
        PrivatePresentationTemplateUseResponseSchema.parse({
          presentation: { id: presentationId },
        }),
      );
    }),
  );
}
