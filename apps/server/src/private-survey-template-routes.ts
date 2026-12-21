import type { Plan } from "@openround/contracts";
import {
  PrivateSurveyTemplateDetailResponseSchema,
  PrivateSurveyTemplateListResponseSchema,
  PrivateSurveyTemplateSaveResponseSchema,
  PrivateSurveyTemplateSaveSchema,
  PrivateSurveyTemplateSourceResponseSchema,
  privateSurveyTemplateStructure,
  PrivateSurveyTemplateStructureResponseSchema,
  PrivateSurveyTemplateUseResponseSchema,
  PrivateSurveyTemplateUseSchema,
} from "@openround/contracts/surveys";
import {
  PrivateSurveyTemplateError,
  privateSurveyTemplateStructureDigest,
  type Repository,
  type SurveyRepository,
} from "@openround/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AuthService } from "./auth.js";
import type { AppConfig } from "./config.js";
import { featureResolver, resolveWorkspaceFeatures } from "./feature-policy.js";

const path = "/v1/survey-templates";
const id = z.uuid().toLowerCase();
const templateParams = z.object({ id });
const scopeQuery = z.strictObject({ expectedActorId: id, expectedWorkspaceId: id });
const mutationOptions = { bodyLimit: 8 * 1024 };

const errors = {
  FORBIDDEN: [403, "UNAUTHORIZED", "Your current account or workspace cannot edit Surveys"],
  AUTHORING_UNAVAILABLE: [404, "NOT_FOUND", "Survey authoring is unavailable for this workspace"],
  SOURCE_UNAVAILABLE: [
    404,
    "SURVEY_TEMPLATE_SOURCE_UNAVAILABLE",
    "Save a titled, non-archived Survey with at least one question. Conditional Surveys are unavailable for templates.",
  ],
  SOURCE_CHANGED: [
    409,
    "SURVEY_TEMPLATE_SOURCE_CHANGED",
    "Review the latest saved Survey before saving a template.",
  ],
  TEMPLATE_UNAVAILABLE: [404, "SURVEY_TEMPLATE_NOT_FOUND", "Survey template not found"],
  TEMPLATE_LIMIT: [
    409,
    "SURVEY_TEMPLATE_LIMIT",
    "Remove a private Survey template before saving another",
  ],
  IDEMPOTENCY_CONFLICT: [
    409,
    "IDEMPOTENCY_CONFLICT",
    "This request was already used for a different template or draft",
  ],
  IMPORT_TARGET_UNAVAILABLE: [410, "IMPORT_TARGET_UNAVAILABLE", "The created draft is unavailable"],
  IDENTITY_CHANGED: [
    409,
    "SURVEY_TEMPLATE_IDENTITY_CHANGED",
    "The signed-in account or active workspace changed",
  ],
  POLICY_CHANGED: [
    409,
    "SURVEY_TEMPLATE_POLICY_CHANGED",
    "Survey availability changed. Check workspace access and try again.",
  ],
} as const;

function errorResponse(reply: FastifyReply, name: keyof typeof errors) {
  const [status, code, message] = errors[name];
  return reply.code(status).send({ error: { code, message, requestId: reply.request.id } });
}

function toResponse<T extends { createdAt: Date }>({ createdAt, ...record }: T) {
  return { ...record, createdAt: createdAt.toISOString() };
}

export function registerPrivateSurveyTemplateRoutes(
  app: FastifyInstance,
  {
    repository,
    surveys,
    config,
    auth,
  }: { repository: Repository; surveys: SurveyRepository; config: AppConfig; auth: AuthService },
) {
  async function authoringGrant(workspaceId: string) {
    const features = await resolveWorkspaceFeatures(repository, config, workspaceId);
    const paged = features.enabled("surveyPages");
    const planPolicy = (feature: "surveys" | "surveyPages") => ({
      communityMode: config.COMMUNITY_MODE,
      allowsPlan: (plan: Plan) =>
        featureResolver(features.rules, config, plan, workspaceId).enabled(feature),
    });
    return {
      enabled: features.enabled("surveys"),
      policy: {
        featurePolicyRevision: features.policyRevision,
        maximumSchemaVersion: paged ? (3 as const) : (2 as const),
        authoringPolicy: planPolicy("surveys"),
        ...(paged && { pagePolicy: planPolicy("surveyPages") }),
      },
    };
  }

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
      const query = scopeQuery.parse(request.query);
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
        if (error instanceof PrivateSurveyTemplateError) return errorResponse(reply, error.code);
        throw error;
      }
    };
  }

  app.get(
    path,
    scoped(async (_request, _reply, scope) =>
      PrivateSurveyTemplateListResponseSchema.parse({
        templates: (await surveys.listPrivateSurveyTemplates(scope)).map(toResponse),
      }),
    ),
  );
  app.get(
    `${path}/source/:id`,
    scoped(async (request, _reply, scope) => {
      const { id: sourceId } = templateParams.parse(request.params);
      const { enabled, policy } = await authoringGrant(scope.workspaceId);
      const reviewed = await surveys.getPrivateSurveyTemplateSource(
        scope,
        sourceId,
        enabled,
        policy,
      );
      return PrivateSurveyTemplateSourceResponseSchema.parse(reviewed);
    }),
  );
  app.post(
    path,
    mutationOptions,
    scoped(async (request, reply, scope) => {
      const input = PrivateSurveyTemplateSaveSchema.parse(request.body);
      const { enabled, policy } = await authoringGrant(scope.workspaceId);
      const { status, template } = await surveys.savePrivateSurveyTemplate(
        { ...input, ...scope },
        enabled,
        policy,
      );
      return reply
        .code(status === "created" ? 201 : 200)
        .send(PrivateSurveyTemplateSaveResponseSchema.parse({ template: toResponse(template) }));
    }),
  );
  app.get(
    `${path}/:id`,
    scoped(async (request, reply, scope) => {
      const { id: templateId } = templateParams.parse(request.params);
      const template = await surveys.getPrivateSurveyTemplate(scope, templateId);
      if (!template) return errorResponse(reply, "TEMPLATE_UNAVAILABLE");
      return PrivateSurveyTemplateDetailResponseSchema.parse({ template: toResponse(template) });
    }),
  );
  app.get(
    `${path}/:id/structure`,
    scoped(async (request, reply, scope) => {
      reply.header("cache-control", "private, no-store");
      const { id: templateId } = templateParams.parse(request.params);
      const template = await surveys.getPrivateSurveyTemplate(scope, templateId);
      const structure = template && privateSurveyTemplateStructure(template.draft);
      if (!structure) return errorResponse(reply, "TEMPLATE_UNAVAILABLE");
      return PrivateSurveyTemplateStructureResponseSchema.parse({
        structure: {
          ...structure,
          ref: { id: templateId, digest: privateSurveyTemplateStructureDigest(structure) },
        },
      });
    }),
  );
  app.delete(
    `${path}/:id`,
    scoped(async (request, reply, scope) => {
      const { id: templateId } = templateParams.parse(request.params);
      if (!(await surveys.deletePrivateSurveyTemplate(scope, templateId)))
        return errorResponse(reply, "TEMPLATE_UNAVAILABLE");
      return reply.code(204).send();
    }),
  );
  app.post(
    `${path}/:id/use`,
    mutationOptions,
    scoped(async (request, reply, scope) => {
      const { id: templateId } = templateParams.parse(request.params);
      const input = PrivateSurveyTemplateUseSchema.parse(request.body);
      const { enabled, policy } = await authoringGrant(scope.workspaceId);
      const { status, surveyId } = await surveys.usePrivateSurveyTemplate(
        { ...input, ...scope, id: templateId, auditRequestId: request.id },
        enabled,
        policy,
      );
      return reply
        .code(status === "created" ? 201 : 200)
        .send(PrivateSurveyTemplateUseResponseSchema.parse({ survey: { id: surveyId } }));
    }),
  );
}
