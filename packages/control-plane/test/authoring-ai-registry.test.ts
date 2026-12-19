import { createHash, randomUUID } from "node:crypto";
import {
  createAuthoringAiRegistryRepository,
  createPlatformRepository,
  MemoryRepository,
} from "@openround/db";
import { describe, expect, it, vi } from "vitest";
import type { OperatorContext } from "../src/auth.js";
import { AuthoringAiRegistryService } from "../src/authoring-ai-registry.js";
import type { runAuthoringAiProviderProbe } from "../src/authoring-ai-probe.js";
import {
  AuthoringAiProviderProfileSchema,
  fingerprintAuthoringAiProvider,
} from "../src/authoring-ai-provider-profile.js";
import { OperatorService } from "../src/operator-service.js";

const profile = AuthoringAiProviderProfileSchema.parse({
  schemaVersion: 1,
  id: "synthetic-authoring",
  revision: 1,
  adapter: "openai_compatible",
  endpoint: "https://private-endpoint.example/v1/chat/completions",
  provider: "Synthetic Provider",
  model: "fixture-model",
  modelVersion: "fixture-v1",
  processingRegion: "development",
  storageRegion: "development",
  credentialRef: "AUTHORING_AI_API_KEY",
  dataClass: "creator_source",
  structuredOutput: true,
  operations: ["round_source"],
  status: "paused",
});

const summaryProfile = AuthoringAiProviderProfileSchema.parse({
  ...profile,
  id: "synthetic-summary",
  model: "summary-model",
  dataClass: "approved_report_aggregates",
  operations: ["round_summary"],
  credentialRef: "summary",
  credentialVersion: "v1",
});

async function fixture(
  overrides: Partial<ConstructorParameters<typeof AuthoringAiRegistryService>[1]> = {},
) {
  const repository = new MemoryRepository();
  const platform = createPlatformRepository(repository);
  const registry = createAuthoringAiRegistryRepository(repository);
  const probe = vi.fn<typeof runAuthoringAiProviderProbe>();
  probe.mockResolvedValue("passed");
  const config = {
    profile,
    requireApproval: true,
    probeApiKey: "synthetic-probe-key",
    allowLocalHttp: false,
    ...overrides,
  };
  const operators = new OperatorService(
    platform,
    undefined,
    undefined,
    new AuthoringAiRegistryService(registry, config, probe),
  );
  async function actor(
    role: OperatorContext["operator"]["role"],
    age = 0,
  ): Promise<OperatorContext> {
    const operator = await platform.provisionOperator({
      issuer: "https://operator.example.test",
      subject: randomUUID(),
      name: "Test operator",
      role,
      active: true,
      capabilities: [],
    });
    const now = new Date();
    const tokenHash = randomUUID();
    const session = {
      id: randomUUID(),
      operatorId: operator.id,
      tokenHash,
      createdAt: now,
      authenticatedAt: new Date(now.getTime() - age),
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
      revokedAt: null,
    };
    await platform.createOperatorSession(session);
    return { operator, session, tokenHash };
  }
  return { platform, registry, operators, actor, config, probe };
}

function command(
  action: string,
  expectedVersion?: number,
  target: Pick<typeof profile, "id" | "revision"> = profile,
) {
  return {
    action,
    id: target.id,
    revision: target.revision,
    reason: "Review the synthetic development provider qualification",
    idempotencyKey: randomUUID(),
    ...(expectedVersion === undefined ? {} : { expectedVersion }),
  };
}

function deferredProbe<T>() {
  let reportStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    reportStarted = resolve;
  });
  let finish!: (value: T) => void;
  const result = new Promise<T>((resolve) => {
    finish = resolve;
  });
  return {
    started,
    finish,
    run() {
      reportStarted();
      return result;
    },
  };
}

describe("operator authoring AI provider registry", () => {
  it("qualifies a dedicated Round summary profile using only its scoped probe credential", async () => {
    const { actor, config, operators, probe } = await fixture({
      roundSummaryProfile: summaryProfile,
      probeCredentials: { summary: { version: "v1", apiKey: "synthetic-summary-key" } },
      requireApproval: false,
    });
    const tester = await actor("operations");
    const reviewer = await actor("founder");
    const support = await actor("support");
    const requestId = randomUUID();
    const view = () => operators.view(reviewer, "ai-providers");
    const run = (context: OperatorContext, action: string, version?: number) =>
      operators.command(
        context,
        command(`ai-providers.${action}`, version, summaryProfile),
        requestId,
      );

    expect(await view()).toMatchObject({
      requireApproval: false,
      roundSummary: { profile: { operations: ["round_summary"] }, registration: "unregistered" },
    });
    expect(await view()).not.toHaveProperty("roundSummary.approvedFingerprint");
    expect(await run(tester, "register")).toMatchObject({ status: "registered", version: 1 });
    expect(await run(tester, "test", 1)).toMatchObject({ status: "tested", version: 2 });
    expect(await view()).not.toHaveProperty("roundSummary.approvedFingerprint");
    expect(probe).toHaveBeenCalledExactlyOnceWith({
      endpoint: summaryProfile.endpoint,
      model: summaryProfile.model,
      operation: "round_summary",
      provider: summaryProfile.provider,
      apiKey: "synthetic-summary-key",
      allowLocalHttp: false,
    });
    const approval = await run(reviewer, "approve", 2);
    expect(approval).toMatchObject({ status: "approved", version: 3 });
    expect(approval).not.toHaveProperty("fingerprint");
    const approvedView = await view();
    expect(approvedView).toHaveProperty(
      "roundSummary.approvedFingerprint",
      fingerprintAuthoringAiProvider(summaryProfile),
    );
    expect(JSON.stringify(approvedView)).not.toContain(summaryProfile.endpoint);
    expect(JSON.stringify(approvedView)).not.toContain("synthetic-summary-key");
    await expect(operators.view(support, "ai-providers")).rejects.toMatchObject({ status: 403 });

    config.roundSummaryProfile = { ...summaryProfile, model: "changed-model" };
    const conflictView = await view();
    expect(conflictView).toHaveProperty("roundSummary.registration", "conflict");
    expect(conflictView).not.toHaveProperty("roundSummary.approvedFingerprint");
    config.roundSummaryProfile = summaryProfile;

    expect(await run(reviewer, "revoke", 3)).toMatchObject({ status: "revoked", version: 4 });
    expect(await view()).not.toHaveProperty("roundSummary.approvedFingerprint");
  });

  it("does not approve or expose a legacy generic probe pass for a Round summary profile", async () => {
    const { actor, operators, probe, registry } = await fixture({
      roundSummaryProfile: summaryProfile,
      probeCredentials: { summary: { version: "v1", apiKey: "synthetic-summary-key" } },
    });
    const tester = await actor("operations");
    const reviewer = await actor("founder");
    const oldFingerprint = createHash("sha256")
      .update(
        JSON.stringify([
          summaryProfile.schemaVersion,
          summaryProfile.id,
          summaryProfile.revision,
          summaryProfile.adapter,
          summaryProfile.endpoint,
          summaryProfile.provider,
          summaryProfile.model,
          summaryProfile.modelVersion,
          summaryProfile.processingRegion,
          summaryProfile.storageRegion,
          summaryProfile.credentialRef,
          summaryProfile.dataClass,
          summaryProfile.structuredOutput,
          summaryProfile.operations,
          summaryProfile.credentialVersion,
        ]),
      )
      .digest("hex");
    const requestId = randomUUID();
    const audit = {
      actorId: tester.operator.id,
      requestId,
      reason: "Historical development probe fixture",
    };
    await registry.register({ ...audit, profile: summaryProfile, fingerprint: oldFingerprint });
    await registry.recordTest({
      ...audit,
      id: summaryProfile.id,
      revision: summaryProfile.revision,
      expectedVersion: 1,
      result: "passed",
    });
    await expect(
      operators.command(reviewer, command("ai-providers.approve", 2, summaryProfile), requestId),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("new revision") });
    await registry.approve({
      ...audit,
      actorId: reviewer.operator.id,
      id: summaryProfile.id,
      revision: summaryProfile.revision,
      expectedVersion: 2,
    });
    const view = await operators.view(reviewer, "ai-providers");
    expect(view).toHaveProperty("roundSummary.registration", "conflict");
    expect(view).not.toHaveProperty("roundSummary.approvedFingerprint");
    expect(probe).not.toHaveBeenCalled();
  });

  it("qualifies the exact paused deployment, records separate approval, and supports revocation", async () => {
    const { actor, operators, platform, probe } = await fixture();
    const tester = await actor("operations");
    const reviewer = await actor("founder");
    const requestId = randomUUID();
    const run = (context: OperatorContext, action: string, version?: number) =>
      operators.command(context, command(`ai-providers.${action}`, version), requestId);
    expect(await operators.view(reviewer, "ai-providers")).toMatchObject({
      requireApproval: true,
      current: { state: "paused", registration: "unregistered", probeAvailable: true },
    });
    expect(await run(tester, "register")).toMatchObject({ status: "registered", version: 1 });
    await expect(run(reviewer, "approve", 1)).rejects.toMatchObject({ status: 409 });
    expect(await run(tester, "test", 1)).toMatchObject({ version: 2, test: { result: "passed" } });
    expect(probe).toHaveBeenCalledOnce();
    expect(probe.mock.calls[0]?.[0]).toMatchObject({
      endpoint: profile.endpoint,
      model: profile.model,
      apiKey: "synthetic-probe-key",
    });
    await expect(run(tester, "approve", 2)).rejects.toMatchObject({ status: 403 });
    expect(await run(reviewer, "approve", 2)).toMatchObject({
      status: "approved",
      version: 3,
      approved: { actorId: reviewer.operator.id },
    });
    expect(await run(reviewer, "revoke", 3)).toMatchObject({ status: "revoked", version: 4 });
    await expect(run(reviewer, "approve", 4)).rejects.toMatchObject({ status: 409 });
    const view = JSON.stringify(await operators.view(reviewer, "ai-providers"));
    const events = await platform.listAuditEvents();
    expect(events).toHaveLength(4);
    for (const privateValue of [
      profile.endpoint,
      "synthetic-probe-key",
      "fingerprint",
      "credentialRef",
    ]) {
      expect(view).not.toContain(privateValue);
      expect(JSON.stringify(events)).not.toContain(privateValue);
    }
  });

  it("checks capabilities, recent authentication, same-actor approval, and request shape", async () => {
    const { actor, operators, probe } = await fixture();
    const founder = await actor("founder");
    const stale = await actor("founder", 360_000);
    const support = await actor("support");
    const requestId = randomUUID();
    await expect(operators.view(support, "ai-providers")).rejects.toMatchObject({ status: 403 });
    const register = command("ai-providers.register");
    await expect(operators.command(stale, register, requestId)).rejects.toMatchObject({
      code: "REAUTHENTICATION_REQUIRED",
    });
    await expect(
      operators.command(founder, { ...register, endpoint: profile.endpoint }, requestId),
    ).rejects.toHaveProperty("issues");
    await operators.command(founder, register, requestId);
    const test = command("ai-providers.test", 1);
    const first = await operators.command(founder, test, requestId);
    expect(await operators.command(founder, test, requestId)).toEqual(first);
    await expect(
      operators.command(
        founder,
        { ...test, reason: "A mismatched test command reason" },
        requestId,
      ),
    ).rejects.toMatchObject({ status: 409, code: "IDEMPOTENCY_CONFLICT" });
    expect(probe).toHaveBeenCalledOnce();
    await expect(
      operators.command(founder, command("ai-providers.approve", 2), requestId),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("different operator"),
    });
  });

  it("independently qualifies the configured fallback and preserves historical revocation", async () => {
    const primary = { ...profile, credentialRef: "primary", credentialVersion: "v1" };
    const fallback = {
      ...profile,
      revision: 2,
      endpoint: "https://private-standby.example/v1/chat/completions",
      model: "fixture-standby",
      credentialRef: "standby",
      credentialVersion: "v2",
      status: "active" as const,
    };
    const probeCredentials = {
      primary: { version: "v1", apiKey: "primary-synthetic-secret" },
      standby: { version: "v2", apiKey: "standby-synthetic-secret" },
    };
    const { actor, config, operators, platform, probe, registry } = await fixture({
      profile: primary,
      fallbackProfile: fallback,
      probeCredentials,
    });
    const tester = await actor("operations");
    const reviewer = await actor("founder");
    const requestId = randomUUID();
    const run = (
      context: OperatorContext,
      action: string,
      version?: number,
      target: Pick<typeof fallback, "id" | "revision"> = fallback,
    ) => operators.command(context, command(`ai-providers.${action}`, version, target), requestId);

    const initial = await operators.view(reviewer, "ai-providers");
    expect(initial).toMatchObject({
      current: { registration: "unregistered", state: "paused" },
      fallback: { registration: "unregistered", state: "active", probeAvailable: true },
    });
    await expect(
      run(tester, "register", undefined, { id: fallback.id, revision: 3 }),
    ).rejects.toMatchObject({ status: 409 });
    await run(tester, "register", undefined, primary);
    await expect(run(tester, "register")).resolves.toMatchObject({
      profile: { credentialRef: "standby", credentialVersion: "v2" },
      status: "registered",
    });
    await run(tester, "test", 1, primary);
    await run(tester, "test", 1);
    expect(probe).toHaveBeenNthCalledWith(1, {
      endpoint: primary.endpoint,
      model: primary.model,
      apiKey: probeCredentials.primary.apiKey,
      allowLocalHttp: false,
    });
    expect(probe).toHaveBeenNthCalledWith(2, {
      endpoint: fallback.endpoint,
      model: fallback.model,
      apiKey: probeCredentials.standby.apiKey,
      allowLocalHttp: false,
    });
    const receipt = await run(reviewer, "approve", 2);
    expect(receipt).toMatchObject({ status: "approved", version: 3 });
    const view = await operators.view(reviewer, "ai-providers");
    expect(view).toMatchObject({
      current: { registration: "registered" },
      fallback: {
        profile: { credentialRef: "standby", credentialVersion: "v2" },
        registration: "registered",
      },
      profiles: expect.arrayContaining([
        expect.objectContaining({
          profile: expect.objectContaining({
            id: fallback.id,
            revision: fallback.revision,
            credentialRef: "standby",
            credentialVersion: "v2",
          }),
        }),
      ]),
    });
    const audit = await platform.listAuditEvents();
    for (const privateValue of [
      primary.endpoint,
      fallback.endpoint,
      "synthetic-probe-key",
      probeCredentials.primary.apiKey,
      probeCredentials.standby.apiKey,
      "fingerprint",
    ]) {
      expect(JSON.stringify(view)).not.toContain(privateValue);
      expect(JSON.stringify(receipt)).not.toContain(privateValue);
      expect(JSON.stringify(audit)).not.toContain(privateValue);
    }

    const primaryOnly = new OperatorService(
      platform,
      undefined,
      undefined,
      new AuthoringAiRegistryService(registry, { ...config, fallbackProfile: undefined }, probe),
    );
    await expect(
      primaryOnly.command(reviewer, command("ai-providers.revoke", 3, fallback), requestId),
    ).resolves.toMatchObject({ status: "revoked", version: 4 });
    await expect(
      primaryOnly.command(tester, command("ai-providers.test", 4, fallback), requestId),
    ).rejects.toMatchObject({ status: 409 });
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("requires the configured credential version for a fallback probe and a new revision for rotation", async () => {
    const fallback = {
      ...profile,
      id: "authoring-standby",
      credentialRef: "standby",
      credentialVersion: "v2",
    };
    const { actor, config, operators, platform, probe, registry } = await fixture({
      fallbackProfile: fallback,
      probeCredentials: { standby: { version: "v1", apiKey: "prior-synthetic-secret" } },
    });
    const tester = await actor("operations");
    const requestId = randomUUID();
    await operators.command(
      tester,
      command("ai-providers.register", undefined, fallback),
      requestId,
    );
    expect(await operators.view(tester, "ai-providers")).toMatchObject({
      current: { probeAvailable: true },
      fallback: {
        registration: "registered",
        probeAvailable: false,
        probeBlock: "credential_unavailable",
      },
    });
    await expect(
      operators.command(tester, command("ai-providers.test", 1, fallback), requestId),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("unavailable") });

    const rotated = new OperatorService(
      platform,
      undefined,
      undefined,
      new AuthoringAiRegistryService(
        registry,
        { ...config, fallbackProfile: { ...fallback, credentialVersion: "v1" } },
        probe,
      ),
    );
    expect(await rotated.view(tester, "ai-providers")).toMatchObject({
      fallback: { registration: "conflict" },
    });
    await expect(
      rotated.command(tester, command("ai-providers.test", 1, fallback), requestId),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("new revision") });
    expect(probe).not.toHaveBeenCalled();
  });

  it("leaves an unauthenticated fallback probe independent of the legacy primary probe key", async () => {
    const fallback = { ...profile, id: "unauthenticated-fallback", credentialRef: undefined };
    const { actor, operators, probe } = await fixture({ fallbackProfile: fallback });
    const tester = await actor("operations");
    const requestId = randomUUID();
    await operators.command(
      tester,
      command("ai-providers.register", undefined, fallback),
      requestId,
    );
    await expect(
      operators.command(tester, command("ai-providers.test", 1, fallback), requestId),
    ).resolves.toMatchObject({ status: "tested" });
    expect(probe).toHaveBeenCalledExactlyOnceWith({
      endpoint: fallback.endpoint,
      model: fallback.model,
      apiKey: undefined,
      allowLocalHttp: false,
    });
  });

  it.each([command("ai-providers.register"), command("ai-providers.test", 1)])(
    "replays receipts written before the registry-specific digest for $action",
    async (input) => {
      const { actor, operators, platform, probe } = await fixture();
      const tester = await actor("operations");
      const requestHash = createHash("sha256")
        .update(JSON.stringify(input, Object.keys(input).sort()))
        .digest("hex");
      const { receipt } = await platform.beginCommand({
        actorId: tester.operator.id,
        idempotencyKey: input.idempotencyKey,
        requestHash,
      });
      const result = { profile: { id: input.id, revision: input.revision } };
      await platform.completeCommand(receipt.id, result);

      expect(await operators.command(tester, input, randomUUID())).toEqual(result);
      expect(probe).not.toHaveBeenCalled();
    },
  );

  it("discards test evidence when the initiating operator session is revoked during the call", async () => {
    const { actor, operators, platform, probe, registry } = await fixture();
    const tester = await actor("operations");
    const requestId = randomUUID();
    const original = deferredProbe<"passed">();
    probe.mockImplementationOnce(original.run);
    await operators.command(tester, command("ai-providers.register"), requestId);
    const test = command("ai-providers.test", 1);
    const pending = operators.command(tester, test, requestId);
    await original.started;
    await expect(operators.command(tester, test, requestId)).rejects.toMatchObject({
      status: 409,
      code: "COMMAND_PENDING",
    });
    await platform.revokeOperatorSession(tester.tokenHash);
    original.finish("passed");
    await expect(pending).rejects.toMatchObject({ status: 401 });
    expect(await registry.get(profile.id, profile.revision)).toMatchObject({
      status: "registered",
      test: null,
      version: 1,
    });
    expect(await platform.listAuditEvents()).toHaveLength(1);
    const session = { ...tester.session, id: randomUUID(), tokenHash: randomUUID() };
    await platform.createOperatorSession(session);
    const renewed = { ...tester, session, tokenHash: session.tokenHash };
    await expect(operators.command(renewed, test, requestId)).rejects.toMatchObject({
      status: 409,
      code: "COMMAND_FAILED",
    });
    await expect(
      operators.command(renewed, command("ai-providers.test", 1), requestId),
    ).resolves.toMatchObject({ status: "tested", version: 2 });
  });

  it("reclaims an expired probe receipt and fences the old attempt's evidence and failure", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { actor, operators, platform, probe, registry } = await fixture();
      const tester = await actor("operations");
      const requestId = randomUUID();
      const original = deferredProbe<"passed">();
      const replacement = deferredProbe<"invalid_response">();
      probe.mockImplementationOnce(original.run).mockImplementationOnce(replacement.run);

      await operators.command(tester, command("ai-providers.register"), requestId);
      const test = command("ai-providers.test", 1);
      const pending = operators.command(tester, test, requestId);
      await original.started;

      vi.setSystemTime(Date.now() + 46_000);
      const retry = operators.command(tester, test, requestId);
      await Promise.race([replacement.started, retry]);
      expect(probe).toHaveBeenCalledTimes(2);

      original.finish("passed");
      await expect(pending).rejects.toMatchObject({ status: 409, code: "COMMAND_PENDING" });
      expect(await registry.get(profile.id, profile.revision)).toMatchObject({
        status: "registered",
        test: null,
        version: 1,
      });
      expect(await platform.listAuditEvents()).toHaveLength(1);
      await expect(operators.command(tester, test, requestId)).rejects.toMatchObject({
        status: 409,
        code: "COMMAND_PENDING",
      });

      replacement.finish("invalid_response");
      const result = await retry;
      expect(result).toMatchObject({ version: 2, test: { result: "invalid_response" } });
      expect(await operators.command(tester, test, requestId)).toEqual(result);
      expect(await platform.listAuditEvents()).toHaveLength(2);
      expect(probe).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects stale evidence and a route that reuses a registered revision", async () => {
    const { actor, config, operators, registry, platform, probe } = await fixture();
    const tester = await actor("operations");
    const reviewer = await actor("founder");
    const requestId = randomUUID();
    await operators.command(tester, command("ai-providers.register"), requestId);
    probe.mockResolvedValueOnce("invalid_response");
    await operators.command(tester, command("ai-providers.test", 1), requestId);
    await expect(
      operators.command(reviewer, command("ai-providers.approve", 2), requestId),
    ).rejects.toMatchObject({ status: 409 });
    await operators.command(tester, command("ai-providers.test", 2), requestId);
    await expect(
      operators.command(reviewer, command("ai-providers.approve", 2), requestId),
    ).rejects.toMatchObject({ status: 409 });
    const modified = new OperatorService(
      platform,
      undefined,
      undefined,
      new AuthoringAiRegistryService(
        registry,
        {
          ...config,
          profile: { ...profile, modelVersion: "new-version" },
        },
        probe,
      ),
    );
    expect(await modified.view(reviewer, "ai-providers")).toMatchObject({
      current: { registration: "conflict" },
    });
    await expect(
      modified.command(reviewer, command("ai-providers.approve", 3), requestId),
    ).rejects.toMatchObject({ status: 409 });
    expect(probe).toHaveBeenCalledTimes(2);
  });
});
