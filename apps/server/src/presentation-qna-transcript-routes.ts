import { ScopedQnaError } from "@openround/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AuthService } from "./auth.js";
import {
  PresentationQnaTranscriptError,
  PresentationQnaTranscriptService,
} from "./presentation-qna-transcript-service.js";

const paramsSchema = z.object({ id: z.uuid().transform((id) => id.toLowerCase()) }).strict();
const pageQuerySchema = z
  .object({
    cursor: z
      .string()
      .min(1)
      .max(256)
      .regex(/^[A-Za-z0-9_-]+$/)
      .optional(),
  })
  .strict();
const csvQuerySchema = z.object({}).strict();

export async function registerPresentationQnaTranscriptRoutes(
  app: FastifyInstance,
  deps: ConstructorParameters<typeof PresentationQnaTranscriptService>[0] & {
    auth: Pick<AuthService, "requireCreator" | "creatorFromRequest">;
    consumeAdmission: (key: string, maximum: number, windowMs: number) => Promise<boolean>;
  },
) {
  const service = new PresentationQnaTranscriptService(deps);
  const basePath = "/v1/presentation-sessions/:id/qna-transcript";
  for (const format of ["json", "csv"] as const) {
    app.get(format === "csv" ? `${basePath}.csv` : basePath, async (request, reply) => {
      reply
        .header("cache-control", "private, no-store")
        .header("pragma", "no-cache")
        .header("vary", "Cookie, Authorization, Origin")
        .header("x-content-type-options", "nosniff")
        .header("referrer-policy", "no-referrer");
      try {
        const actor = await deps.auth.requireCreator(request, reply);
        if (!actor) return;

        const params = paramsSchema.safeParse(request.params);
        const query =
          format === "csv"
            ? csvQuerySchema.safeParse(request.query)
            : pageQuerySchema.safeParse(request.query);
        if (!params.success || !query.success)
          return reply.code(422).send({
            error: { code: "VALIDATION_ERROR", message: "Invalid Q&A transcript request" },
          });

        if (
          !(await deps.consumeAdmission(
            `presentation-qna-transcript:${format}:${actor.workspaceId}:${actor.userId}`,
            format === "csv" ? 6 : 60,
            60_000,
          ))
        )
          return reply
            .code(429)
            .header("retry-after", "60")
            .send({
              error: {
                code: "RATE_LIMITED",
                message: "Too many Q&A transcript requests. Wait a minute and retry.",
              },
            });

        const input = {
          actor,
          sessionId: params.data.id,
          reauthorize: () => deps.auth.creatorFromRequest(request),
        };
        if (format === "csv") {
          const csv = await service.getCsv(input);
          return reply
            .type("text/csv; charset=utf-8")
            .header(
              "content-disposition",
              `attachment; filename="polling-pops-presentation-qna-${input.sessionId}.csv"`,
            )
            .send(csv);
        }
        const cursor = "cursor" in query.data ? query.data.cursor : undefined;
        return reply.send(await service.getPage(input, cursor));
      } catch (error) {
        if (error instanceof PresentationQnaTranscriptError)
          return reply.code(error.statusCode).send({
            error: {
              code: error.code,
              message: error.message,
              ...(error.unavailableReason && {
                details: { unavailableReason: error.unavailableReason },
              }),
            },
          });
        if (error instanceof ScopedQnaError && error.code === "CONFLICT")
          return reply.code(422).send({
            error: { code: "VALIDATION_ERROR", message: "Invalid Q&A transcript cursor" },
          });
        request.log.error(
          { errorType: error instanceof Error ? error.name : "unknown" },
          "Presentation Q&A transcript request failed",
        );
        return reply.code(500).send({
          error: {
            code: "QNA_TRANSCRIPT_UNAVAILABLE",
            message: "This presentation Q&A transcript is unavailable",
          },
        });
      }
    });
  }
}
