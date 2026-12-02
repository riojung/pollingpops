import { z } from "zod";

const target = {
  idempotencyKey: z.string().uuid(),
  reason: z.string().trim().min(10).max(500),
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u),
  revision: z.int32().positive(),
};
const mutation = { ...target, expectedVersion: z.int32().positive() };

export const authoringAiRegistryCommandSchemas = [
  z.strictObject({ action: z.literal("ai-providers.register"), ...target }),
  z.strictObject({ action: z.literal("ai-providers.test"), ...mutation }),
  z.strictObject({ action: z.literal("ai-providers.approve"), ...mutation }),
  z.strictObject({ action: z.literal("ai-providers.revoke"), ...mutation }),
] as const;

export type AuthoringAiRegistryCommand = z.infer<
  (typeof authoringAiRegistryCommandSchemas)[number]
>;
