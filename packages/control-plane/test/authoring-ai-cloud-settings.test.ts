import { randomBytes, randomUUID } from "node:crypto";
import {
  createAuthoringAiCloudSettingsRepository,
  createAuthoringAiRegistryRepository,
  createPlatformRepository,
  MemoryRepository,
} from "@openround/db";
import { describe, expect, it, vi } from "vitest";
import { type OperatorContext } from "../src/auth.js";
import {
  AuthoringAiCloudSettingsService,
  managedAuthoringAiSettingsRoute,
} from "../src/authoring-ai-cloud-settings.js";
import { cloudAiProviderPresets } from "../src/cloud-ai-provider-presets.js";
import { AuthoringAiRegistryService } from "../src/authoring-ai-registry.js";
import { OperatorService } from "../src/operator-service.js";

async function fixture() {
  const repository = new MemoryRepository();
  const platform = createPlatformRepository(repository);
  const registry = createAuthoringAiRegistryRepository(repository);
  const storage = createAuthoringAiCloudSettingsRepository(repository);
  const key = randomBytes(32).toString("base64");
  const managed = new AuthoringAiCloudSettingsService(storage, registry, platform, key);
  const probe = vi.fn().mockResolvedValue("passed");
  const operators = new OperatorService(
    platform,
    undefined,
    undefined,
    new AuthoringAiRegistryService(
      registry,
      { requireApproval: false, allowLocalHttp: false },
      probe,
      managed,
    ),
  );
  async function actor(role: OperatorContext["operator"]["role"], age = 0) {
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
  return { managed, platform, storage, registry, key, probe, actor, operators };
}

const preset = cloudAiProviderPresets[0]!;
const apiKey = "synthetic-fixture-key";
const reason = "Manage the cloud AI configuration";
const save = { action: "save", provider: preset.id, model: preset.models[0]!.id, apiKey, reason };
const activate = { action: "activate", reason };

describe("operator cloud AI settings", () => {
  it("keeps a write-only credential and requires a different approver for activation", async () => {
    const { managed, platform, storage, key, probe, actor, operators } = await fixture();
    const tester = await actor("founder");
    const reviewer = await actor("founder");
    const requestId = randomUUID();
    expect(await managed.command(tester, { ...save, expectedVersion: 0 }, requestId)).toMatchObject(
      {
        available: true,
        version: 1,
        active: null,
        pending: { revision: 1, qualificationRevision: 1, credentialConfigured: true },
      },
    );
    const stored = await storage.get();
    expect(stored.pending?.encryptedCredential).not.toContain(apiKey);
    const route = managedAuthoringAiSettingsRoute(stored.pending!, "round", key)!;
    expect(route.apiKey).toBe(apiKey);
    expect(
      managedAuthoringAiSettingsRoute(stored.pending!, "round", randomBytes(32).toString("base64")),
    ).toBeNull();
    expect(
      managedAuthoringAiSettingsRoute(
        { ...stored.pending!, qualificationRevision: 2 },
        "round",
        key,
      ),
    ).toBeNull();
    expect(probe).not.toHaveBeenCalled();
    await expect(
      managed.command(reviewer, { ...activate, expectedVersion: 1 }, requestId),
    ).rejects.toMatchObject({ code: "CLOUD_AI_APPROVAL_REQUIRED" });

    const command = (action: string, expectedVersion: number) => ({
      action,
      expectedVersion,
      id: route.profile.id,
      revision: route.profile.revision,
      idempotencyKey: randomUUID(),
      reason,
    });
    await operators.command(tester, command("ai-providers.test", 1), requestId);
    expect(probe).toHaveBeenCalledExactlyOnceWith({
      endpoint: preset.endpoint,
      model: save.model,
      apiKey,
      allowLocalHttp: false,
      cloudAiProviderId: preset.id,
    });
    await expect(
      operators.command(tester, command("ai-providers.approve", 2), requestId),
    ).rejects.toMatchObject({ code: "PROVIDER_REGISTRY_CONFLICT" });
    await operators.command(reviewer, command("ai-providers.approve", 2), requestId);
    expect(
      await managed.command(reviewer, { ...activate, expectedVersion: 1 }, requestId),
    ).toMatchObject({ version: 2, active: { revision: 1 }, pending: null });

    const budget = await managed.command(
      tester,
      { ...save, apiKey: undefined, expectedVersion: 2, monthlyUsdMicrosLimit: 50_000 },
      requestId,
    );
    expect(budget.pending).toMatchObject({
      revision: 3,
      qualificationRevision: 1,
      monthlyUsdMicrosLimit: 50_000,
    });
    expect(
      await managed.command(reviewer, { ...activate, expectedVersion: 3 }, requestId),
    ).toMatchObject({ version: 4, active: { revision: 3 }, pending: null });

    const rotated = await managed.command(
      tester,
      { ...save, apiKey: "synthetic-fixture-rotation", expectedVersion: 4 },
      requestId,
    );
    expect(rotated).toMatchObject({
      active: { revision: 3 },
      pending: { qualificationRevision: 5, monthlyUsdMicrosLimit: 50_000 },
    });
    const evidence = JSON.stringify([
      rotated,
      await operators.view(reviewer, "ai-providers"),
      await platform.listAuditEvents(),
    ]);
    expect(evidence).not.toContain(apiKey);
    expect(evidence).not.toContain("synthetic-fixture-rotation");
    expect(evidence).not.toContain("encryptedCredential");
  });

  it("rejects unauthorized, stale, conflicting, missing-key, and unsafe writes", async () => {
    const { managed, platform, registry, storage, actor } = await fixture();
    const founder = await actor("founder");
    const support = await actor("support");
    const stale = await actor("founder", 6 * 60_000);
    const requestId = randomUUID();
    const input = { ...save, expectedVersion: 0 };
    const unavailable = new AuthoringAiCloudSettingsService(storage, registry, platform);
    expect(await unavailable.view(founder)).toMatchObject({ available: false });
    await expect(unavailable.command(founder, input, requestId)).rejects.toMatchObject({
      code: "CLOUD_AI_SETTINGS_UNAVAILABLE",
    });
    await expect(managed.command(support, input, requestId)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(managed.command(stale, input, requestId)).rejects.toMatchObject({
      code: "REAUTHENTICATION_REQUIRED",
    });
    await expect(
      managed.command(founder, { ...input, endpoint: "https://example.test" }, requestId),
    ).rejects.toMatchObject({ name: "ZodError" });
    await expect(
      managed.command(founder, { ...input, model: "other-model" }, requestId),
    ).rejects.toMatchObject({ name: "ZodError" });
    await managed.command(founder, input, requestId);
    await expect(managed.command(founder, input, requestId)).rejects.toMatchObject({
      code: "CLOUD_AI_SETTINGS_CONFLICT",
    });
  });

  it("shows settings whose catalog models are retired and permits replacing the selection", async () => {
    const { managed, storage, registry, actor, operators, probe } = await fixture();
    const founder = await actor("founder");
    const requestId = randomUUID();
    await managed.command(founder, { ...save, expectedVersion: 0 }, requestId);
    const { pending } = await storage.get();
    const { profile } = (await registry.list())[0]!;
    const retiredModel = "retired-fixture-model";
    expect(
      await storage.update(1, {
        version: 2,
        active: null,
        pending: { ...pending!, models: { survey: retiredModel } },
      }),
    ).toBe(true);

    expect(await operators.view(founder, "ai-providers")).toMatchObject({
      settings: { available: true, pending: { models: { survey: retiredModel } } },
      managedProfiles: [],
      profiles: [{ profile }],
    });
    await expect(
      operators.command(
        founder,
        {
          action: "ai-providers.test",
          id: profile.id,
          revision: profile.revision,
          expectedVersion: 1,
          idempotencyKey: randomUUID(),
          reason,
        },
        requestId,
      ),
    ).rejects.toMatchObject({ code: "PROVIDER_REGISTRY_CONFLICT" });
    expect(probe).not.toHaveBeenCalled();
    await expect(
      managed.command(founder, { ...activate, expectedVersion: 2 }, requestId),
    ).rejects.toMatchObject({ code: "CLOUD_AI_MODEL_UNSUPPORTED" });
    await expect(
      managed.command(
        founder,
        { ...save, apiKey: undefined, models: {}, expectedVersion: 2 },
        requestId,
      ),
    ).resolves.toMatchObject({
      version: 3,
      pending: { qualificationRevision: 3, models: {}, credentialConfigured: true },
    });
  });
});
