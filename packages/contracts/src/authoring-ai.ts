import { z } from "zod";

export const authoringAiOperations = [
  "round_source",
  "presentation_outline",
  "presentation_text",
  "presentation_questions",
] as const;

export const AuthoringAiOperationSchema = z.enum(authoringAiOperations);
export type AuthoringAiOperation = z.infer<typeof AuthoringAiOperationSchema>;

export const AuthoringRequestIdSchema = z.uuid().transform((value) => value.toLowerCase());
export const AuthoringContentHashSchema = z.string().regex(/^[a-f0-9]{64}$/);

/** Immutable, server-authored description for the shared source proposal queue. */
export const AuthoringJobRequestV1Schema = z.strictObject({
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
export type AuthoringJobRequestV1 = z.infer<typeof AuthoringJobRequestV1Schema>;

/** The accepted application identifies the created draft without duplicating its content. */
export const AuthoringApplyReceiptV1Schema = z.strictObject({
  schemaVersion: z.literal(1),
  mutationId: AuthoringRequestIdSchema,
  jobId: z.uuid(),
  destination: z.enum(["round", "presentation"]),
  artifactId: z.uuid(),
});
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

export const WorkspaceAuthoringAiSettingsSchema = z.strictObject({
  operations: z.record(
    AuthoringAiOperationSchema,
    z.strictObject({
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
    }),
  ),
});
export type WorkspaceAuthoringAiSettings = z.infer<typeof WorkspaceAuthoringAiSettingsSchema>;
