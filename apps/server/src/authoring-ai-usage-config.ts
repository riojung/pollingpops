import { createHash } from "node:crypto";
import { z } from "zod";

const maximumMonthlyLimit = 1_000_000_000_000;
const tokenRate = z.number().int().min(0).max(1_000_000_000);
const UsageProfileSchema = z.strictObject({
  endpoint: z
    .url()
    .max(2_048)
    .refine((value) => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return (
        ["http:", "https:"].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      );
    }),
  provider: z.string().min(1).max(80),
  model: z.string().min(1).max(200),
  billingAccount: z.string().regex(/^[A-Za-z0-9._-]{1,80}$/),
  inputTokenLimit: z.number().int().min(1).max(10_000_000),
  pricing: z
    .strictObject({ inputUsdMicrosPerMillion: tokenRate, outputUsdMicrosPerMillion: tokenRate })
    .optional(),
});

export type AuthoringAiUsageProfile = z.infer<typeof UsageProfileSchema>;

export const AuthoringAiUsageProfileEnvSchema = z.preprocess((value) => {
  if (value === "") return undefined;
  if (typeof value !== "string" || value.length > 4_096) return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}, UsageProfileSchema.optional());

export const AuthoringAiMonthlyUsageLimitEnvSchema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z
    .string()
    .regex(/^\d{1,13}$/)
    .transform(Number)
    .pipe(z.number().int().min(0).max(maximumMonthlyLimit))
    .optional(),
);

export function authoringAiUsageBillingKey(profile: AuthoringAiUsageProfile) {
  const { billingAccount, endpoint, provider, model } = profile;
  return createHash("sha256")
    .update(JSON.stringify([billingAccount, endpoint, provider, model]))
    .digest("hex");
}
