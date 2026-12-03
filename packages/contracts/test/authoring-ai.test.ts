import { describe, expect, it } from "vitest";
import {
  ApplyAuthoringJobSchema,
  ApplyPresentationAuthoringJobSchema,
  AuthoringApplyReceiptV1Schema,
  AuthoringJobRequestV1Schema,
  CreateAuthoringJobSchema,
  authoringAiOperations,
  WorkspaceAuthoringAiPreferenceUpdateSchema,
  WorkspaceAuthoringAiSettingsSchema,
} from "../src/index.js";

describe("shared authoring request and apply contracts", () => {
  const requestId = "11111111-1111-4111-8111-aaaaaaaaaaaa";
  const sourceDigest = "a".repeat(64);

  it("accepts legacy source requests and stamps the canonical keyed descriptor", () => {
    const source = {
      sourceType: "pasted_text",
      text: "Use valves to isolate each line before servicing the system.",
    };
    expect(CreateAuthoringJobSchema.parse(source).requestId).toBeUndefined();
    expect(
      CreateAuthoringJobSchema.parse({ ...source, requestId: requestId.toUpperCase() }).requestId,
    ).toBe(requestId);
    const descriptor = AuthoringJobRequestV1Schema.parse({
      schemaVersion: 1,
      requestId,
      operation: "round_source",
      destination: "source_proposal",
      sourceDigest,
      inputLocale: null,
      outputLocale: null,
      promptVersion: 1,
      outputSchemaVersion: 1,
    });
    expect(
      AuthoringJobRequestV1Schema.safeParse({ ...descriptor, rawSource: source.text }).success,
    ).toBe(false);
    expect(AuthoringJobRequestV1Schema.safeParse({ ...descriptor, schemaVersion: 2 }).success).toBe(
      false,
    );
  });

  it("requires a reviewed proposal hash and mutation ID together and keeps the accepted receipt compact", () => {
    for (const schema of [ApplyAuthoringJobSchema, ApplyPresentationAuthoringJobSchema]) {
      expect(schema.safeParse({}).success).toBe(true);
      expect(schema.safeParse({ mutationId: requestId }).success).toBe(false);
      expect(schema.safeParse({ proposalHash: sourceDigest }).success).toBe(false);
      expect(schema.safeParse({ mutationId: requestId, proposalHash: sourceDigest }).success).toBe(
        true,
      );
    }
    const receipt = {
      schemaVersion: 1,
      mutationId: requestId,
      jobId: requestId,
      destination: "round",
      artifactId: requestId,
    };
    expect(AuthoringApplyReceiptV1Schema.parse(receipt)).toEqual(receipt);
    expect(
      AuthoringApplyReceiptV1Schema.safeParse({ ...receipt, proposalHash: sourceDigest }).success,
    ).toBe(false);
  });
});

describe("workspace AI preference contracts", () => {
  it("accepts a single supported operation and a strict boolean preference", () => {
    for (const operation of authoringAiOperations) {
      const input = { operation, enabled: false };
      expect(WorkspaceAuthoringAiPreferenceUpdateSchema.parse(input)).toEqual(input);
    }
    for (const invalid of [
      { operation: "round_source", enabled: "false" },
      { operation: "messages", enabled: false },
      { operation: "round_source", enabled: false, workspaceId: "another-workspace" },
    ]) {
      expect(WorkspaceAuthoringAiPreferenceUpdateSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("requires a status for each operation and limits unavailability reasons", () => {
    const operations = {
      round_source: { enabled: true, available: true },
      presentation_outline: { enabled: false, available: false, reason: "workspace_disabled" },
      presentation_text: { enabled: true, available: false, reason: "provider_unavailable" },
      presentation_questions: { enabled: true, available: false, reason: "operator_paused" },
    };
    expect(WorkspaceAuthoringAiSettingsSchema.parse({ operations })).toEqual({ operations });
    const { presentation_questions, ...incomplete } = operations;
    expect(WorkspaceAuthoringAiSettingsSchema.safeParse({ operations: incomplete }).success).toBe(
      false,
    );
    expect(
      WorkspaceAuthoringAiSettingsSchema.safeParse({
        operations: {
          ...incomplete,
          presentation_questions: { ...presentation_questions, reason: "unsupported" },
        },
      }).success,
    ).toBe(false);
  });
});
