import { AuthoringAiProviderProfileSchema } from "@openround/control-plane";
import { describe, expect, it } from "vitest";
import { prepareProviderConfiguration } from "../app/ai-provider-config";

const primary = {
  route: "primary" as const,
  id: "authoring-primary",
  revision: 2,
  provider: "Approved AI",
  endpoint: "https://provider.example.test/v1/chat/completions",
  model: "approved-model",
  modelVersion: "2026-12",
  processingRegion: "canada-central",
  storageRegion: "canada-central",
  credentialRef: "authoring-next",
  credentialVersion: "rotation-2",
  operations: ["round_source", "presentation_outline"],
};

describe("AI settings deployment configuration", () => {
  it("prepares a paused custom provider revision with only versioned credential metadata", () => {
    const result = prepareProviderConfiguration(primary);
    expect(result).toMatchObject({
      ok: true,
      variable: "AUTHORING_AI_PROVIDER_PROFILE",
      alignPrimary: true,
      profile: {
        status: "paused",
        adapter: "openai_compatible",
        credentialRef: "authoring-next",
        credentialVersion: "rotation-2",
        dataClass: "creator_source",
        operations: ["round_source", "presentation_outline"],
      },
    });
    if (!result.ok) throw new Error("Expected a valid draft");
    expect(AuthoringAiProviderProfileSchema.parse(result.profile)).toEqual(result.profile);
    expect(result.profile).not.toHaveProperty("apiKey");
  });

  it("uses the aggregate-only route for Round summaries without changing the primary route", () => {
    expect(prepareProviderConfiguration({ ...primary, route: "round-summary" })).toMatchObject({
      ok: true,
      variable: "AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE",
      alignPrimary: false,
      profile: { dataClass: "approved_report_aggregates", operations: ["round_summary"] },
    });
  });

  it("prepares a separate standby revision", () => {
    expect(prepareProviderConfiguration({ ...primary, route: "fallback" })).toMatchObject({
      ok: true,
      variable: "AUTHORING_AI_FALLBACK_PROVIDER_PROFILE",
      alignPrimary: false,
    });
  });

  it.each(["primary", "fallback"] as const)(
    "rejects Round briefs on a custom %s profile",
    (route) => {
      expect(
        prepareProviderConfiguration({ ...primary, route, operations: ["round_brief"] }),
      ).toMatchObject({ ok: false });
      expect(
        prepareProviderConfiguration({
          ...primary,
          route,
          operations: ["round_source", "round_brief"],
        }),
      ).toMatchObject({ ok: false });
    },
  );

  it.each([
    { endpoint: "https://user:fake-key@provider.example.test/v1/chat/completions" },
    { endpoint: "https://@provider.example.test/v1/chat/completions" },
    { endpoint: "https://provider.example.test/v1/chat/completions?key=fake-key" },
    { endpoint: "http://provider.example.test/v1/chat/completions" },
    { credentialRef: "AUTHORING_AI_API_KEY", credentialVersion: "" },
    { credentialVersion: "" },
    { revision: 0 },
    { operations: ["round_summary"] },
  ])(
    "rejects invalid or credential-bearing configuration without returning its values",
    (draft) => {
      const result = prepareProviderConfiguration({ ...primary, ...draft });
      expect(result).toMatchObject({ ok: false });
      expect(JSON.stringify(result)).not.toContain("fake-key");
    },
  );
});
