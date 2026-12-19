import { createHash } from "node:crypto";
import {
  type AuthoringAiRegistryProfile,
  type AuthoringAiRegistryRepository,
  type AuthoringAiRegistryRow,
  PlatformError,
} from "@openround/db";
import { OperatorError, type OperatorContext } from "./auth.js";
import {
  authorizeCloudAiOperator,
  type AuthoringAiCloudSettingsService,
  type CloudAiSettingsView,
  type ManagedAuthoringAiConfiguration,
} from "./authoring-ai-cloud-settings.js";
import {
  AUTHORING_AI_PROVIDER_PROBE_MAX_TIMEOUT_MS,
  runAuthoringAiProviderProbe,
  supportsAuthoringAiProviderProbe,
  type AuthoringAiProviderProbeInput,
} from "./authoring-ai-probe.js";
import {
  fingerprintAuthoringAiProvider,
  resolveAuthoringAiCredential,
  type AuthoringAiCredentialMap,
  type AuthoringAiProviderProfile,
} from "./authoring-ai-provider-profile.js";
import type { AuthoringAiRegistryCommand } from "./authoring-ai-registry-commands.js";

const PROBE_LEASE_MS = AUTHORING_AI_PROVIDER_PROBE_MAX_TIMEOUT_MS + 15_000;

function publicProfile(profile: AuthoringAiProviderProfile): AuthoringAiRegistryProfile {
  const {
    id,
    revision,
    provider,
    model,
    modelVersion,
    processingRegion,
    storageRegion,
    structuredOutput,
    operations,
    credentialRef,
    credentialVersion,
  } = profile;
  return {
    id,
    revision,
    provider,
    model,
    modelVersion,
    processingRegion,
    storageRegion,
    structuredOutput,
    operations,
    ...(credentialRef && credentialRef !== "AUTHORING_AI_API_KEY" && credentialVersion
      ? { credentialRef, credentialVersion }
      : {}),
  };
}

function publicRow({ profile, version, status, test, approved }: AuthoringAiRegistryRow) {
  return { profile, version, status, test, approved };
}

type ProbeBlock =
  "structured_output_disabled" | "credential_unavailable" | "unsupported_configuration";

type ConfiguredProfile = {
  profile: AuthoringAiRegistryProfile;
  state: AuthoringAiProviderProfile["status"];
  registration: "unregistered" | "registered" | "conflict";
  probeAvailable: boolean;
  probeBlock?: ProbeBlock;
  approvedFingerprint?: string;
};

export type AuthoringAiRegistryView = {
  requireApproval: boolean;
  localGemini?: { selected: boolean; model: string };
  current: ConfiguredProfile | null;
  fallback: ConfiguredProfile | null;
  roundSummary?: ConfiguredProfile;
  managedProfiles?: ConfiguredProfile[];
  settings?: CloudAiSettingsView;
  profiles: ReturnType<typeof publicRow>[];
};

function conflict(message = "Provider revision changed. Refresh the registry and retry.") {
  return new OperatorError(409, "PROVIDER_REGISTRY_CONFLICT", message);
}

export class AuthoringAiRegistryService {
  constructor(
    private readonly registry: AuthoringAiRegistryRepository,
    private readonly config: {
      profile?: AuthoringAiProviderProfile;
      fallbackProfile?: AuthoringAiProviderProfile;
      roundSummaryProfile?: AuthoringAiProviderProfile;
      requireApproval: boolean;
      localGemini?: AuthoringAiRegistryView["localGemini"];
      probeApiKey?: string;
      probeCredentials?: AuthoringAiCredentialMap;
      allowLocalHttp: boolean;
    },
    private readonly probe = runAuthoringAiProviderProbe,
    private readonly managed?: AuthoringAiCloudSettingsService,
  ) {}

  private probeConfiguration(
    profile: AuthoringAiProviderProfile,
    managed?: ManagedAuthoringAiConfiguration,
  ):
    { input: AuthoringAiProviderProbeInput; block?: never } | { input?: never; block: ProbeBlock } {
    if (managed) {
      if (!managed.apiKey) return { block: "credential_unavailable" };
      const input: AuthoringAiProviderProbeInput = {
        endpoint: profile.endpoint,
        model: profile.model,
        apiKey: managed.apiKey,
        allowLocalHttp: false,
        cloudAiProviderId: managed.cloudAiProviderId,
      };
      return supportsAuthoringAiProviderProbe(input)
        ? { input }
        : { block: "unsupported_configuration" };
    }
    const legacyKey = profile === this.config.profile ? this.config.probeApiKey : undefined;
    if (!profile.structuredOutput) return { block: "structured_output_disabled" };
    if (!profile.credentialRef && legacyKey) return { block: "unsupported_configuration" };
    const credential = resolveAuthoringAiCredential(
      profile,
      this.config.probeCredentials ?? {},
      legacyKey,
    );
    if (!credential) return { block: "credential_unavailable" };
    const summary = profile.dataClass === "approved_report_aggregates";
    if (summary && profile.credentialRef === "AUTHORING_AI_API_KEY") {
      return { block: "unsupported_configuration" };
    }
    const deployment = {
      endpoint: profile.endpoint,
      model: profile.model,
      apiKey: credential.apiKey,
      allowLocalHttp: this.config.allowLocalHttp,
    };
    const input: AuthoringAiProviderProbeInput = summary
      ? { ...deployment, operation: "round_summary", provider: profile.provider }
      : deployment;
    return supportsAuthoringAiProviderProbe(input)
      ? { input }
      : { block: "unsupported_configuration" };
  }

  private async describeConfiguredProfile(
    profile: AuthoringAiProviderProfile | undefined,
    rows: AuthoringAiRegistryRow[],
    managed?: ManagedAuthoringAiConfiguration,
  ): Promise<ConfiguredProfile | null> {
    if (!profile) return null;
    const { id, revision } = profile;
    const selected = rows.find((row) => row.profile.id === id && row.profile.revision === revision);
    const configured = selected ?? (await this.registry.get(id, revision));
    if (configured && !selected) rows.unshift(configured);
    const matches = configured?.fingerprint === fingerprintAuthoringAiProvider(profile);
    const approvedFingerprint =
      profile === this.config.roundSummaryProfile &&
      matches &&
      configured?.status === "approved" &&
      configured.test?.result === "passed"
        ? configured.fingerprint
        : undefined;
    const probe = this.probeConfiguration(profile, managed);
    return {
      profile: publicProfile(profile),
      state: profile.status,
      registration: configured ? (matches ? "registered" : "conflict") : "unregistered",
      probeAvailable: Boolean(probe.input),
      ...(probe.block ? { probeBlock: probe.block } : {}),
      ...(approvedFingerprint ? { approvedFingerprint } : {}),
    };
  }

  async view(): Promise<AuthoringAiRegistryView> {
    const rows = await this.registry.list();
    const current = await this.describeConfiguredProfile(this.config.profile, rows);
    const fallback = await this.describeConfiguredProfile(this.config.fallbackProfile, rows);
    const roundSummary = await this.describeConfiguredProfile(
      this.config.roundSummaryProfile,
      rows,
    );
    const managedState = await this.managed?.read();
    const managedProfiles: ConfiguredProfile[] = [];
    if (this.managed && managedState) {
      for (const config of this.managed.configurations(managedState)) {
        const described = await this.describeConfiguredProfile(config.profile, rows, config);
        if (described) managedProfiles.push(described);
      }
    }
    return {
      requireApproval: this.config.requireApproval,
      ...(this.config.localGemini ? { localGemini: this.config.localGemini } : {}),
      current,
      fallback,
      ...(roundSummary ? { roundSummary } : {}),
      ...(managedState && this.managed
        ? { managedProfiles, settings: this.managed.describe(managedState) }
        : {}),
      profiles: rows.map(publicRow),
    };
  }

  private configuredProfile(
    { id, revision }: AuthoringAiRegistryCommand,
    configurations: ManagedAuthoringAiConfiguration[],
  ) {
    const managed = configurations.find(
      ({ profile }) => profile.id === id && profile.revision === revision,
    );
    const profile = [
      managed?.profile,
      this.config.profile,
      this.config.fallbackProfile,
      this.config.roundSummaryProfile,
    ].find((candidate) => candidate?.id === id && candidate.revision === revision);
    if (!profile) throw conflict("Select the currently configured provider revision.");
    return { profile, fingerprint: fingerprintAuthoringAiProvider(profile), managed };
  }

  private async registered(
    repository: AuthoringAiRegistryRepository,
    command: Exclude<AuthoringAiRegistryCommand, { action: "ai-providers.register" }>,
    fingerprint?: string,
  ) {
    const row = await repository.get(command.id, command.revision);
    if (!row || row.version !== command.expectedVersion) throw conflict();
    if (fingerprint && row.fingerprint !== fingerprint)
      throw conflict("The configured route changed. Register it with a new revision.");
    return row;
  }

  async command(context: OperatorContext, command: AuthoringAiRegistryCommand, requestId: string) {
    const capability =
      command.action === "ai-providers.approve" || command.action === "ai-providers.revoke"
        ? "ai-providers.approve"
        : "ai-providers.test";
    const targetsManaged = Boolean(this.managed && command.id.startsWith("managed-cloud-"));
    if (targetsManaged && command.action === "ai-providers.test")
      await this.managed?.authorizeProbe(context);
    const actor = { actorId: context.operator.id, reason: command.reason, requestId };
    const start = await this.registry.withOperatorTransaction(
      async (registry, platform, settings) => {
        await authorizeCloudAiOperator(platform, context, capability);
        const configurations = targetsManaged
          ? this.managed!.configurations(await settings.get())
          : [];
        if (configurations.some(({ apiKey }) => apiKey && actor.reason.includes(apiKey)))
          throw new OperatorError(
            422,
            "VALIDATION_ERROR",
            "Use an audit reason without credential material",
          );
        // Use the same alphabetical field order as earlier command receipts.
        const requestHash = createHash("sha256")
          .update(
            JSON.stringify({
              action: command.action,
              expectedVersion: "expectedVersion" in command ? command.expectedVersion : undefined,
              id: command.id,
              idempotencyKey: command.idempotencyKey,
              reason: command.reason,
              revision: command.revision,
            }),
          )
          .digest("hex");
        const { receipt, created } = await platform
          .beginCommand({
            actorId: actor.actorId,
            idempotencyKey: command.idempotencyKey,
            requestHash,
            leaseMs: command.action === "ai-providers.test" ? PROBE_LEASE_MS : undefined,
          })
          .catch((error: unknown) => {
            if (error instanceof PlatformError && error.code === "IDEMPOTENCY_CONFLICT")
              throw new OperatorError(
                409,
                "IDEMPOTENCY_CONFLICT",
                "This command key has different input",
              );
            throw error;
          });
        if (!created) {
          if (receipt.state === "running")
            throw new OperatorError(409, "COMMAND_PENDING", "This command is already in progress.");
          if (receipt.state === "failed")
            throw new OperatorError(
              409,
              "COMMAND_FAILED",
              "The previous command did not complete. Review and retry.",
            );
          return { result: receipt.result };
        }

        let outcome: AuthoringAiRegistryRow | null;
        if (command.action === "ai-providers.register") {
          const { profile, fingerprint } = this.configuredProfile(command, configurations);
          outcome = await registry.register({
            ...actor,
            profile: publicProfile(profile),
            fingerprint,
          });
        } else if (command.action === "ai-providers.revoke") {
          await this.registered(registry, command);
          outcome = await registry.revoke({ ...command, ...actor });
        } else {
          const { profile, fingerprint, managed } = this.configuredProfile(command, configurations);
          const row = await this.registered(registry, command, fingerprint);
          const { input: probeInput } = this.probeConfiguration(profile, managed);
          if (!probeInput)
            throw conflict("Synthetic testing is unavailable for this provider configuration.");
          if (command.action === "ai-providers.test") {
            if (row.status === "approved")
              throw conflict("Revoke this approval before testing again.");
            if (!receipt.lease) throw new Error("Provider test receipt requires a lease");
            return { probeInput, receiptId: receipt.id, leaseToken: receipt.lease.token };
          }
          if (row.status !== "tested" || row.test?.result !== "passed")
            throw conflict("Run a passing synthetic test before requesting approval.");
          if (row.test.actorId === actor.actorId)
            throw conflict("A different operator must approve the passing synthetic test.");
          outcome = await registry.approve({ ...command, ...actor });
        }
        if (!outcome) throw conflict();
        const result = publicRow(outcome);
        await platform.completeCommand(receipt.id, result);
        return { result };
      },
    );
    if (!start.probeInput || command.action !== "ai-providers.test") return start.result;

    try {
      // Release the operator transaction during network I/O and recheck authority before writing evidence.
      const result = await this.probe(start.probeInput);
      return await this.registry.withOperatorTransaction(async (registry, platform, settings) => {
        await authorizeCloudAiOperator(platform, context, capability);
        if (targetsManaged)
          this.configuredProfile(command, this.managed!.configurations(await settings.get()));
        const outcome = await registry.recordTest({ ...command, ...actor, result });
        if (!outcome) throw conflict();
        const publicResult = publicRow(outcome);
        await platform.completeCommand(start.receiptId, publicResult, start.leaseToken);
        return publicResult;
      });
    } catch (error) {
      try {
        await this.registry.withOperatorTransaction(async (_registry, platform) => {
          await platform.failCommand(
            start.receiptId,
            "PROVIDER_TEST_DID_NOT_COMPLETE",
            start.leaseToken,
          );
        });
      } catch (failure) {
        if (!(failure instanceof PlatformError) || failure.code !== "COMMAND_LEASE_LOST")
          throw failure;
        throw new OperatorError(
          409,
          "COMMAND_PENDING",
          "This probe attempt expired. Retry the same command to resume.",
        );
      }
      throw error;
    }
  }
}
