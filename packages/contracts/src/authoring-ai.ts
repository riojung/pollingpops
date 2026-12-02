import { z } from "zod";

export const authoringAiOperations = [
  "round_source",
  "presentation_outline",
  "presentation_text",
  "presentation_questions",
] as const;

export const AuthoringAiOperationSchema = z.enum(authoringAiOperations);
export type AuthoringAiOperation = z.infer<typeof AuthoringAiOperationSchema>;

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
