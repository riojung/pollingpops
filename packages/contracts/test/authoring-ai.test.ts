import { describe, expect, it } from "vitest";
import {
  authoringAiOperations,
  WorkspaceAuthoringAiPreferenceUpdateSchema,
  WorkspaceAuthoringAiSettingsSchema,
} from "../src/index.js";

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
