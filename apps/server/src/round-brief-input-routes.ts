import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  RoundBriefInputRequestSchema,
  RoundBriefInputsSchema,
  roundBriefLimits,
  type StarterId,
  type SupportedLocale,
} from "@openround/contracts";
import { PlatformError, type QuizRecord, type Repository } from "@openround/db";
import type { AuthService } from "./auth.js";
import type { AppConfig } from "./config.js";
import { workspaceFeatureEnabled } from "./feature-policy.js";
import { STARTER_CONTENT_VERSION } from "./starter-localization.js";
import { starterSummariesForLocale } from "./starters.js";
import { workspaceOrganizationRestricted } from "./workspace-access.js";

function projectRound(quiz: QuizRecord) {
  const { title, description } = quiz.draft;
  const ref = { id: quiz.id, revision: quiz.draftRevision ?? 0 };
  const text = { title, description };
  return {
    ref: {
      ...ref,
      digest: createHash("sha256")
        .update(JSON.stringify(["round-brief-round-v1", quiz.workspaceId, ref, text]))
        .digest("hex"),
    },
    ...text,
  };
}

function projectStarter({ id, locale }: { id: StarterId; locale: SupportedLocale }) {
  const summary = starterSummariesForLocale(locale).find((entry) => entry.id === id);
  if (!summary) throw new PlatformError("NOT_FOUND", "Built-in starter is unavailable");
  const ref = { id, locale, contentVersion: STARTER_CONTENT_VERSION };
  const audience = summary.guide?.audience
    .slice(0, roundBriefLimits.audience)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trimEnd();
  const text = {
    title: summary.title,
    description: summary.description,
    audience,
    durationMinutes: summary.guide?.minutes,
  };
  return {
    ref: {
      ...ref,
      digest: createHash("sha256")
        .update(JSON.stringify(["round-brief-starter-v1", ref, text]))
        .digest("hex"),
    },
    ...text,
  };
}

export function registerRoundBriefInputRoutes(
  app: FastifyInstance,
  { repository, auth, config }: { repository: Repository; auth: AuthService; config: AppConfig },
) {
  app.post(
    "/v1/authoring/round-brief/inputs",
    {
      bodyLimit: 2_048,
      onRequest: async (_request, reply) => {
        reply.header("cache-control", "private, no-store");
      },
    },
    async (request, reply) => {
      const creator = await auth.requireCreator(request, reply);
      if (!creator) return;
      if (creator.role !== "owner" && creator.role !== "editor")
        throw new PlatformError("FORBIDDEN", "Your workspace role does not allow this action");
      const input = RoundBriefInputRequestSchema.parse(request.body);
      if (input.actorId !== creator.userId || input.workspaceId !== creator.workspaceId)
        throw new PlatformError("CONFLICT", "The signed-in account or active workspace changed");
      if (await workspaceOrganizationRestricted(repository, creator.workspaceId))
        throw new PlatformError(
          "FORBIDDEN",
          "Round brief input review is unavailable for this workspace",
        );
      // The Round builder policy includes the UX beta dependency.
      if (!(await workspaceFeatureEnabled(repository, config, creator.workspaceId, "builderV2")))
        throw new PlatformError("NOT_FOUND", "Round brief input review is unavailable");

      const roundId = input.mode === "resolve" ? input.roundId : input.round?.id;
      const quiz = roundId ? await repository.getQuiz(creator.workspaceId, roundId) : null;
      if (roundId && (!quiz || quiz.status === "archived" || !quiz.draft.title))
        throw new PlatformError("NOT_FOUND", "Library Round is unavailable");

      const round = quiz ? projectRound(quiz) : undefined;
      const starter = input.starter ? projectStarter(input.starter) : undefined;
      if (input.mode === "verify") {
        if (
          input.round &&
          (input.round.revision !== round?.ref.revision || input.round.digest !== round.ref.digest)
        )
          throw new PlatformError("CONFLICT", "The Library Round changed. Review inputs again.");
        if (
          input.starter &&
          (input.starter.contentVersion !== starter?.ref.contentVersion ||
            input.starter.digest !== starter.ref.digest)
        )
          throw new PlatformError("CONFLICT", "The built-in starter changed. Review inputs again.");
      }
      return RoundBriefInputsSchema.parse({ round, starter });
    },
  );
}
