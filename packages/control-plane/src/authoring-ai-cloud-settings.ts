import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import {
  type AuthoringAiCloudPurpose,
  type AuthoringAiCloudRevision,
  type AuthoringAiCloudSettings,
  type AuthoringAiCloudSettingsRepository,
  type AuthoringAiRegistryRepository,
  type PlatformRepository,
} from "@openround/db";
import { z } from "zod";
import { OperatorError, requireFreshOperator, tokenHash, type OperatorContext } from "./auth.js";
import {
  fingerprintAuthoringAiProvider,
  type AuthoringAiProviderProfile,
} from "./authoring-ai-provider-profile.js";
import {
  cloudAiModelPreset,
  cloudAiProviderPreset,
  type CloudAiProviderId,
} from "./cloud-ai-provider-presets.js";
import { requireOperatorCapability } from "./operator-service.js";

const purposes = ["round", "presentation", "survey", "board"] as const;
const modelId = z.string().min(1).max(120);
const apiKeySchema = z.string().regex(/^[!-~]{1,4096}$/u);
const usageLimit = z.int().min(0).max(1_000_000_000_000).nullable().optional();
const actionFields = {
  expectedVersion: z.int32().nonnegative(),
  reason: z.string().trim().min(10).max(500),
};
const settingsCommand = z.discriminatedUnion("action", [
  z
    .strictObject({
      ...actionFields,
      action: z.literal("save"),
      provider: z.string().min(1).max(40),
      model: modelId,
      apiKey: apiKeySchema.optional(),
      models: z
        .strictObject({
          round: modelId.optional(),
          presentation: modelId.optional(),
          survey: modelId.optional(),
          board: modelId.optional(),
        })
        .optional(),
      monthlyAttemptLimit: z.int().min(0).max(100_000).nullable().optional(),
      monthlyTokenLimit: usageLimit,
      monthlyUsdMicrosLimit: usageLimit,
    })
    .refine(
      ({ provider, model, models }) =>
        [model, ...Object.values(models ?? {})].every(
          (id) => id === undefined || cloudAiModelPreset(provider, id) !== undefined,
        ),
      "Choose a supported model for this provider",
    ),
  z.strictObject({ ...actionFields, action: z.literal("activate") }),
  z.strictObject({ ...actionFields, action: z.literal("disable") }),
]);

export type CloudAiSettingsRevision = Omit<AuthoringAiCloudRevision, "encryptedCredential"> & {
  credentialConfigured: true;
};
export type CloudAiSettingsView = {
  available: boolean;
  version: number;
  active: CloudAiSettingsRevision | null;
  pending: CloudAiSettingsRevision | null;
};

export function isAuthoringAiSettingsCredentialKey(value: string | undefined): value is string {
  return (
    value !== undefined &&
    /^[A-Za-z0-9+/]{43}=$/u.test(value) &&
    Buffer.from(value, "base64").toString("base64") === value
  );
}

function aad({
  provider,
  qualificationRevision,
}: Pick<AuthoringAiCloudRevision, "provider" | "qualificationRevision">) {
  return Buffer.from(
    JSON.stringify(["pollingpops-authoring-ai-cloud-v1", provider, qualificationRevision]),
  );
}

function encryptCredential(apiKey: string, key: string, revision: Parameters<typeof aad>[0]) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), nonce);
  cipher.setAAD(aad(revision));
  const encrypted = Buffer.concat([cipher.update(apiKey, "utf8"), cipher.final()]);
  return [
    "v1",
    nonce.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

function decryptCredential(revision: AuthoringAiCloudRevision, key?: string) {
  if (!isAuthoringAiSettingsCredentialKey(key)) return null;
  const [version, nonce, tag, encrypted, extra] = revision.encryptedCredential.split(".");
  if (version !== "v1" || !nonce || !tag || !encrypted || extra !== undefined) return null;
  try {
    const nonceBytes = Buffer.from(nonce, "base64url");
    const tagBytes = Buffer.from(tag, "base64url");
    if (nonceBytes.length !== 12 || tagBytes.length !== 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64"), nonceBytes, {
      authTagLength: 16,
    });
    decipher.setAAD(aad(revision));
    decipher.setAuthTag(tagBytes);
    const apiKey = Buffer.concat([
      decipher.update(Buffer.from(encrypted, "base64url")),
      decipher.final(),
    ]).toString("utf8");
    return apiKeySchema.safeParse(apiKey).success ? apiKey : null;
  } catch {
    return null;
  }
}

export function managedAuthoringAiProfile(
  settings: AuthoringAiCloudRevision,
  purpose?: AuthoringAiCloudPurpose,
): AuthoringAiProviderProfile | null {
  const provider = cloudAiProviderPreset(settings.provider);
  const model = (purpose && settings.models[purpose]) || settings.model;
  if (!provider || !cloudAiModelPreset(provider.id, model)) return null;
  const modelIdentity = createHash("sha256").update(model).digest("hex").slice(0, 24);
  return {
    schemaVersion: 1,
    id: `managed-cloud-${provider.id}-${modelIdentity}`,
    revision: settings.qualificationRevision,
    adapter: "openai_compatible",
    endpoint: provider.endpoint,
    provider: provider.label,
    model,
    modelVersion: model,
    processingRegion: "Provider-managed (no region selected)",
    storageRegion: "Provider-managed (no region selected)",
    dataClass: "creator_source",
    operations: ["round_brief"],
    structuredOutput: true,
    credentialRef: `managed-cloud-${provider.id}`,
    credentialVersion: String(settings.qualificationRevision),
    status: "active",
  };
}

export function managedAuthoringAiSettingsRoute(
  settings: AuthoringAiCloudRevision,
  purpose: AuthoringAiCloudPurpose,
  key?: string,
) {
  const preset = cloudAiProviderPreset(settings.provider);
  const profile = managedAuthoringAiProfile(settings, purpose);
  const apiKey = decryptCredential(settings, key);
  return preset && profile && apiKey
    ? {
        profile,
        fingerprint: fingerprintAuthoringAiProvider(profile),
        cloudAiProviderId: preset.id,
        apiKey,
      }
    : null;
}

function managedAuthoringAiProfiles(settings: AuthoringAiCloudRevision) {
  const profiles = new Map<string, AuthoringAiProviderProfile>();
  for (const purpose of [undefined, ...purposes]) {
    const profile = managedAuthoringAiProfile(settings, purpose);
    if (!profile) return null;
    profiles.set(profile.id, profile);
  }
  return [...profiles.values()];
}

function supportedProfiles(settings: AuthoringAiCloudRevision) {
  const profiles = managedAuthoringAiProfiles(settings);
  if (!profiles)
    throw new OperatorError(
      409,
      "CLOUD_AI_MODEL_UNSUPPORTED",
      "Select supported models before qualifying or activating this provider.",
    );
  return profiles;
}

export type ManagedAuthoringAiConfiguration = {
  profile: AuthoringAiProviderProfile;
  cloudAiProviderId: CloudAiProviderId;
  apiKey: string | null;
};

function revisionView(revision: AuthoringAiCloudRevision | null): CloudAiSettingsRevision | null {
  if (!revision) return null;
  const {
    revision: id,
    qualificationRevision,
    provider,
    model,
    models,
    monthlyAttemptLimit,
    monthlyTokenLimit,
    monthlyUsdMicrosLimit,
  } = revision;
  return {
    revision: id,
    qualificationRevision,
    provider,
    model,
    models,
    monthlyAttemptLimit,
    monthlyTokenLimit,
    monthlyUsdMicrosLimit,
    credentialConfigured: true,
  };
}

function unavailable() {
  return new OperatorError(
    503,
    "CLOUD_AI_SETTINGS_UNAVAILABLE",
    "Cloud AI credential storage is unavailable",
  );
}

function conflict() {
  return new OperatorError(
    409,
    "CLOUD_AI_SETTINGS_CONFLICT",
    "Cloud AI settings changed. Refresh and retry.",
  );
}

export async function authorizeCloudAiOperator(
  platform: PlatformRepository,
  context: OperatorContext,
  capability: string,
) {
  const current = await platform.getOperatorSession(context.tokenHash);
  if (
    !current ||
    current.session.id !== context.session.id ||
    current.session.operatorId !== context.operator.id
  )
    throw new OperatorError(401, "UNAUTHORIZED", "Operator session was revoked or expired");
  const verified = { ...context, operator: current.operator, session: current.session };
  requireFreshOperator(verified);
  requireOperatorCapability(verified, capability);
}

async function limitCloudAiOperator(
  platform: PlatformRepository,
  actorId: string,
  scope: "settings" | "probe",
) {
  const key = tokenHash(`authoring-ai-cloud-${scope}:${actorId}`);
  if (
    !(await platform.recordOperatorPasswordAttempt(key, new Date(), {
      maxAttempts: scope === "probe" ? 12 : 30,
      windowMs: 60_000,
    }))
  )
    throw new OperatorError(
      429,
      "CLOUD_AI_RATE_LIMITED",
      "Wait a minute and retry the cloud AI action",
    );
}

export class AuthoringAiCloudSettingsService {
  constructor(
    private readonly settings: AuthoringAiCloudSettingsRepository,
    private readonly registry: AuthoringAiRegistryRepository,
    private readonly platform: PlatformRepository,
    private readonly credentialKey?: string,
  ) {}

  describe(state: AuthoringAiCloudSettings): CloudAiSettingsView {
    return {
      available: isAuthoringAiSettingsCredentialKey(this.credentialKey),
      version: state.version,
      active: revisionView(state.active),
      pending: revisionView(state.pending),
    };
  }

  async view(context: OperatorContext) {
    requireOperatorCapability(context, "ai-providers.read");
    return this.describe(await this.settings.get());
  }

  read() {
    return this.settings.get();
  }

  async authorizeProbe(context: OperatorContext) {
    await authorizeCloudAiOperator(this.platform, context, "ai-providers.test");
    await limitCloudAiOperator(this.platform, context.operator.id, "probe");
  }

  configurations({ active, pending }: AuthoringAiCloudSettings): ManagedAuthoringAiConfiguration[] {
    const configurations = new Map<string, ManagedAuthoringAiConfiguration>();
    for (const revision of [active, pending]) {
      const preset = revision && cloudAiProviderPreset(revision.provider);
      if (!revision || !preset) continue;
      // Retired selections remain visible in the saved settings and the registry history.
      const profiles = managedAuthoringAiProfiles(revision);
      if (!profiles) continue;
      const apiKey = decryptCredential(revision, this.credentialKey);
      for (const profile of profiles)
        configurations.set(`${profile.id}:${profile.revision}`, {
          profile,
          cloudAiProviderId: preset.id,
          apiKey,
        });
    }
    return [...configurations.values()];
  }

  async command(context: OperatorContext, input: unknown, requestId: string) {
    const command = settingsCommand.parse(input);
    const capability = command.action === "save" ? "ai-providers.test" : "ai-providers.approve";
    await authorizeCloudAiOperator(this.platform, context, capability);
    await limitCloudAiOperator(this.platform, context.operator.id, "settings");
    return this.registry.withOperatorTransaction(async (registry, platform, storage) => {
      await authorizeCloudAiOperator(platform, context, capability);
      const previous = await storage.get();
      if (command.expectedVersion !== previous.version || previous.version === 2_147_483_647)
        throw conflict();
      const version = previous.version + 1;
      const actor = { actorId: context.operator.id, reason: command.reason, requestId };
      let next: AuthoringAiCloudSettings;
      if (command.action === "save") {
        const key = this.credentialKey;
        if (!isAuthoringAiSettingsCredentialKey(key)) throw unavailable();
        const matching = [previous.pending, previous.active].find(
          (revision) => revision?.provider === command.provider,
        );
        const apiKey = command.apiKey ?? (matching && decryptCredential(matching, key));
        if (!apiKey)
          throw new OperatorError(
            422,
            "CLOUD_AI_CREDENTIAL_REQUIRED",
            "Enter an API key for this provider",
          );
        if (command.reason.includes(apiKey))
          throw new OperatorError(
            422,
            "VALIDATION_ERROR",
            "Use an audit reason without credential material",
          );
        const base = previous.pending ?? previous.active;
        const mappings = command.models ?? matching?.models ?? {};
        const models = Object.fromEntries(
          purposes.flatMap((purpose) => {
            const model = mappings[purpose];
            return model && model !== command.model ? [[purpose, model]] : [];
          }),
        );
        const sameDeployment =
          matching &&
          command.apiKey === undefined &&
          matching.model === command.model &&
          purposes.every((purpose) => matching.models[purpose] === models[purpose]);
        const qualificationRevision = sameDeployment ? matching.qualificationRevision : version;
        const pending: AuthoringAiCloudRevision = {
          revision: version,
          qualificationRevision,
          provider: command.provider,
          model: command.model,
          models,
          monthlyAttemptLimit:
            command.monthlyAttemptLimit === undefined
              ? (base?.monthlyAttemptLimit ?? null)
              : command.monthlyAttemptLimit,
          monthlyTokenLimit:
            command.monthlyTokenLimit === undefined
              ? (base?.monthlyTokenLimit ?? null)
              : command.monthlyTokenLimit,
          monthlyUsdMicrosLimit:
            command.monthlyUsdMicrosLimit === undefined
              ? (base?.monthlyUsdMicrosLimit ?? null)
              : command.monthlyUsdMicrosLimit,
          encryptedCredential: sameDeployment
            ? matching.encryptedCredential
            : encryptCredential(apiKey, key, { provider: command.provider, qualificationRevision }),
        };
        const profiles = supportedProfiles(pending);
        if (!sameDeployment) {
          for (const profile of profiles) {
            if (
              !(await registry.register({
                ...actor,
                profile,
                fingerprint: fingerprintAuthoringAiProvider(profile),
              }))
            )
              throw conflict();
          }
        }
        next = { ...previous, version, pending };
      } else if (command.action === "activate") {
        const pending = previous.pending;
        if (!pending) throw conflict();
        const apiKey = decryptCredential(pending, this.credentialKey);
        if (!apiKey) throw unavailable();
        if (command.reason.includes(apiKey))
          throw new OperatorError(
            422,
            "VALIDATION_ERROR",
            "Use an audit reason without credential material",
          );
        for (const profile of supportedProfiles(pending)) {
          const row = await registry.get(profile.id, profile.revision);
          if (
            row?.status !== "approved" ||
            row.test?.result !== "passed" ||
            row.fingerprint !== fingerprintAuthoringAiProvider(profile)
          )
            throw new OperatorError(
              409,
              "CLOUD_AI_APPROVAL_REQUIRED",
              "Each selected model requires a passing synthetic test and independent approval.",
            );
        }
        next = { version, active: pending, pending: null };
      } else {
        if (!previous.active) throw conflict();
        const apiKey = decryptCredential(previous.active, this.credentialKey);
        if (apiKey && command.reason.includes(apiKey))
          throw new OperatorError(
            422,
            "VALIDATION_ERROR",
            "Use an audit reason without credential material",
          );
        next = { ...previous, version, active: null };
      }
      if (!(await storage.update(previous.version, next))) throw conflict();
      await platform.appendAuditEvent({
        ...actor,
        action: `authoring_ai.cloud_settings_${command.action}`,
        organizationId: null,
        targetId: "managed-cloud-ai",
        before: this.describe(previous),
        after: this.describe(next),
      });
      return this.describe(next);
    });
  }
}
