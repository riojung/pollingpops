import { z } from "zod";
import { PresentationTextLanguageSchema } from "./presentation-languages";

export const authoringAiOperations = [
  "round_source",
  "round_brief",
  "round_summary",
  "presentation_outline",
  "presentation_text",
  "presentation_questions",
] as const;

export const AuthoringAiOperationSchema = z.enum(authoringAiOperations);
export type AuthoringAiOperation = z.infer<typeof AuthoringAiOperationSchema>;

export const AuthoringRequestIdSchema = z.uuid().transform((value) => value.toLowerCase());
export const AuthoringContentHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const AuthoringModelVersionSchema = z.string().trim().min(1).max(120);
export const PRESENTATION_AI_JOB_CONTRACT_MEDIA_TYPE =
  "application/vnd.pollingpops.presentation-ai-job+json";
export const PRESENTATION_AI_JOB_ACCEPT = `${PRESENTATION_AI_JOB_CONTRACT_MEDIA_TYPE}, application/json`;
export const PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE =
  "application/vnd.pollingpops.presentation-ai-job-v2+json";
// Keep the complete Accept value within the browser's 128-byte CORS safelist limit.
export const PRESENTATION_AI_JOB_CANCELLATION_ACCEPT = `${PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE}, ${PRESENTATION_AI_JOB_ACCEPT}`;
export const PRESENTATION_QUESTION_SUGGESTIONS_LOCALES_MEDIA_TYPE =
  "application/vnd.pollingpops.question-locales+json";
export const PRESENTATION_QUESTION_SUGGESTIONS_LOCALES_ACCEPT = `${PRESENTATION_QUESTION_SUGGESTIONS_LOCALES_MEDIA_TYPE}, ${PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE}, application/json`;
export const PRESENTATION_ASSISTANCE_LOCALES_MEDIA_TYPE =
  "application/vnd.pollingpops.outline-locales+json";
export const PRESENTATION_ASSISTANCE_LOCALES_ACCEPT = `${PRESENTATION_ASSISTANCE_LOCALES_MEDIA_TYPE}, ${PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE}, application/json`;
export const AUTHORING_APPLY_RECEIPT_MEDIA_TYPE =
  "application/vnd.pollingpops.authoring-apply-receipt+json";
export const AUTHORING_APPLY_RECEIPT_ACCEPT = `${AUTHORING_APPLY_RECEIPT_MEDIA_TYPE}, application/json`;

/** Keep v1 proposal bytes and apply hashes stable across response formats and rollbacks. */
export function presentationProposalV1Content<T extends { modelVersion?: string }>(
  proposal: T,
): Omit<T, "modelVersion"> {
  const content = { ...proposal };
  delete content.modelVersion;
  return content;
}

/** Immutable, server-authored description for the shared source proposal queue. */
export const SourceAuthoringJobRequestV1Schema = z.strictObject({
  schemaVersion: z.literal(1),
  requestId: AuthoringRequestIdSchema,
  operation: z.literal("round_source"),
  destination: z.literal("source_proposal"),
  sourceDigest: AuthoringContentHashSchema,
  inputLocale: z.null(),
  outputLocale: z.null(),
  promptVersion: z.literal(1),
  outputSchemaVersion: z.literal(1),
});
export type SourceAuthoringJobRequestV1 = z.infer<typeof SourceAuthoringJobRequestV1Schema>;

const presentationRequestFields = {
  schemaVersion: z.literal(1),
  requestId: AuthoringRequestIdSchema,
  destination: z.literal("presentation"),
  presentationId: AuthoringRequestIdSchema,
  sourceDigest: AuthoringContentHashSchema,
  promptVersion: z.literal(1),
  outputSchemaVersion: z.literal(1),
};
const presentationBlockRequestFields = {
  blockId: AuthoringRequestIdSchema,
  sourceRevision: z.number().int().nonnegative(),
};
export const PresentationOutlineAuthoringJobRequestV1Schema = z
  .strictObject({
    ...presentationRequestFields,
    operation: z.literal("presentation_outline"),
    inputLocale: z.null(),
    outputLocale: PresentationTextLanguageSchema.nullable(),
    promptVersion: z.literal([1, 2]),
  })
  .refine(({ outputLocale, promptVersion }) => promptVersion === (outputLocale === null ? 1 : 2), {
    path: ["promptVersion"],
    message: "The prompt version must match the selected output locale",
  });
export type PresentationOutlineAuthoringJobRequestV1 = z.infer<
  typeof PresentationOutlineAuthoringJobRequestV1Schema
>;

export const PresentationTextAuthoringJobRequestV1Schema = z
  .strictObject({
    ...presentationRequestFields,
    ...presentationBlockRequestFields,
    operation: z.literal("presentation_text"),
    nodeId: z.string().min(1).max(200),
    textOperation: z.enum(["rewrite", "shorten", "translate"]),
    inputLocale: PresentationTextLanguageSchema.nullable(),
    outputLocale: PresentationTextLanguageSchema.nullable(),
  })
  .superRefine((request, context) => {
    if (request.textOperation === "translate") {
      if (request.outputLocale === null || request.inputLocale === request.outputLocale)
        context.addIssue({
          code: "custom",
          path: ["outputLocale"],
          message: "Choose a supported output locale different from the input locale",
        });
    } else if (request.inputLocale !== null || request.outputLocale !== null) {
      context.addIssue({
        code: "custom",
        path: [request.inputLocale === null ? "outputLocale" : "inputLocale"],
        message: "Locales are supported only for translation",
      });
    }
  });
export type PresentationTextAuthoringJobRequestV1 = z.infer<
  typeof PresentationTextAuthoringJobRequestV1Schema
>;

export const PresentationQuestionsAuthoringJobRequestV1Schema = z
  .strictObject({
    ...presentationRequestFields,
    ...presentationBlockRequestFields,
    operation: z.literal("presentation_questions"),
    inputLocale: z.null(),
    outputLocale: PresentationTextLanguageSchema,
    promptVersion: z.literal([1, 2]),
  })
  .refine(({ outputLocale, promptVersion }) => promptVersion === (outputLocale === "en" ? 1 : 2), {
    path: ["promptVersion"],
    message: "The prompt version must match the selected output locale",
  });
export type PresentationQuestionsAuthoringJobRequestV1 = z.infer<
  typeof PresentationQuestionsAuthoringJobRequestV1Schema
>;

/** Immutable operation and source bindings shared by the authoring queues. */
export const AuthoringJobRequestV1Schema = z.discriminatedUnion("operation", [
  SourceAuthoringJobRequestV1Schema,
  PresentationOutlineAuthoringJobRequestV1Schema,
  PresentationTextAuthoringJobRequestV1Schema,
  PresentationQuestionsAuthoringJobRequestV1Schema,
]);
export type AuthoringJobRequestV1 = z.infer<typeof AuthoringJobRequestV1Schema>;

const applyReceiptFields = {
  schemaVersion: z.literal(1),
  mutationId: AuthoringRequestIdSchema,
  jobId: z.uuid(),
};
/** The accepted application identifies the draft without duplicating its content. */
export const AuthoringApplyReceiptV1Schema = z.discriminatedUnion("destination", [
  z.strictObject({
    ...applyReceiptFields,
    destination: z.literal("round"),
    artifactId: z.uuid(),
  }),
  z.strictObject({
    ...applyReceiptFields,
    destination: z.literal("presentation"),
    artifactId: z.uuid(),
    draftRevision: z.number().int().nonnegative().optional(),
  }),
  z.strictObject({
    ...applyReceiptFields,
    destination: z.literal("recovery_pack"),
    artifactId: z.uuid(),
    draftRevision: z.literal(0),
  }),
]);
export type AuthoringApplyReceiptV1 = z.infer<typeof AuthoringApplyReceiptV1Schema>;

export const authoringApplyBindingFields = {
  mutationId: AuthoringRequestIdSchema.optional(),
  proposalHash: AuthoringContentHashSchema.optional(),
};

export function requireAuthoringApplyBinding(
  input: { mutationId?: string; proposalHash?: string },
  context: z.RefinementCtx,
) {
  if ((input.mutationId === undefined) !== (input.proposalHash === undefined)) {
    context.addIssue({
      code: "custom",
      path: [input.mutationId === undefined ? "mutationId" : "proposalHash"],
      message: "Provide both a mutation ID and the reviewed proposal hash",
    });
  }
}

export const WorkspaceAuthoringAiPreferenceUpdateSchema = z.strictObject({
  operation: AuthoringAiOperationSchema,
  enabled: z.boolean(),
});

const WorkspaceAuthoringAiOperationSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  available: z.boolean(),
  reason: z
    .enum([
      "workspace_disabled",
      "provider_unavailable",
      "operation_unavailable",
      "operator_paused",
    ])
    .optional(),
});

export const WorkspaceAuthoringAiSettingsSchema = z.strictObject({
  operations: z.strictObject({
    round_source: WorkspaceAuthoringAiOperationSettingsSchema,
    // Allow the new client to read workspace settings during an API rollout.
    round_brief: WorkspaceAuthoringAiOperationSettingsSchema.optional(),
    round_summary: WorkspaceAuthoringAiOperationSettingsSchema.optional(),
    presentation_outline: WorkspaceAuthoringAiOperationSettingsSchema,
    presentation_text: WorkspaceAuthoringAiOperationSettingsSchema,
    presentation_questions: WorkspaceAuthoringAiOperationSettingsSchema,
  }),
});
export type WorkspaceAuthoringAiSettings = z.infer<typeof WorkspaceAuthoringAiSettingsSchema>;
