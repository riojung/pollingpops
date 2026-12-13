import { describe, expect, it } from "vitest";
import {
  ApplyAuthoringJobSchema,
  ApplyPresentationAuthoringJobSchema,
  AuthoringApplyReceiptV1Schema,
  AuthoringJobRequestV1Schema,
  AuthoringJobSchema,
  CreateAuthoringJobSchema,
  InsertAuthoringProposalsIntoPresentationSchema,
  PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE,
  PRESENTATION_ASSISTANCE_LOCALES_ACCEPT,
  PRESENTATION_ASSISTANCE_LOCALES_MEDIA_TYPE,
  PRESENTATION_QUESTION_SUGGESTIONS_LOCALES_ACCEPT,
  PRESENTATION_QUESTION_SUGGESTIONS_LOCALES_MEDIA_TYPE,
  authoringAiOperations,
  WorkspaceAuthoringAiPreferenceUpdateSchema,
  WorkspaceAuthoringAiSettingsSchema,
} from "../src/index.js";

describe("shared authoring request and apply contracts", () => {
  const requestId = "11111111-1111-4111-8111-aaaaaaaaaaaa";
  const sourceDigest = "a".repeat(64);
  const presentationId = "22222222-2222-4222-8222-bbbbbbbbbbbb";
  const blockId = "33333333-3333-4333-8333-cccccccccccc";

  it.each([
    [
      "discussion",
      PRESENTATION_QUESTION_SUGGESTIONS_LOCALES_ACCEPT,
      PRESENTATION_QUESTION_SUGGESTIONS_LOCALES_MEDIA_TYPE,
    ],
    ["outline", PRESENTATION_ASSISTANCE_LOCALES_ACCEPT, PRESENTATION_ASSISTANCE_LOCALES_MEDIA_TYPE],
  ])(
    "keeps %s locale negotiation in the browser Accept safelist",
    (_operation, accept, mediaType) => {
      expect(accept.split(", ")).toEqual([
        mediaType,
        PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE,
        "application/json",
      ]);
      expect(Buffer.byteLength(accept)).toBeLessThanOrEqual(128);
    },
  );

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

  it("validates strict, operation-specific Presentation requests", () => {
    const common = {
      schemaVersion: 1,
      requestId,
      destination: "presentation",
      presentationId,
      sourceDigest,
      promptVersion: 1,
      outputSchemaVersion: 1,
    };
    const outline = {
      ...common,
      operation: "presentation_outline",
      inputLocale: null,
      outputLocale: null,
    };
    const text = {
      ...common,
      operation: "presentation_text",
      blockId,
      nodeId: "Body:Exact",
      sourceRevision: 0,
      textOperation: "translate",
      inputLocale: null,
      outputLocale: "zh-Hant",
    };
    const questions = {
      ...common,
      operation: "presentation_questions",
      blockId,
      sourceRevision: 2,
      inputLocale: null,
      outputLocale: "en",
    };
    for (const descriptor of [
      outline,
      { ...outline, outputLocale: "en", promptVersion: 2 },
      { ...outline, outputLocale: "ja", promptVersion: 2 },
      text,
      { ...text, inputLocale: "fr" },
      { ...text, textOperation: "rewrite", outputLocale: null },
      { ...text, textOperation: "shorten", outputLocale: null },
      questions,
      { ...questions, outputLocale: "fr", promptVersion: 2 },
      { ...questions, outputLocale: "zh-Hant", promptVersion: 2 },
    ])
      expect(AuthoringJobRequestV1Schema.parse(descriptor)).toEqual(descriptor);
    expect(
      AuthoringJobRequestV1Schema.parse({
        ...text,
        requestId: requestId.toUpperCase(),
        presentationId: presentationId.toUpperCase(),
        blockId: blockId.toUpperCase(),
      }),
    ).toEqual(text);
    for (const invalid of [
      { ...outline, outputLocale: "en" },
      { ...outline, promptVersion: 2 },
      { ...outline, blockId },
      { ...text, nodeId: "" },
      { ...text, sourceRevision: -1 },
      { ...text, outputLocale: null },
      { ...text, inputLocale: undefined },
      { ...text, inputLocale: "zh-Hant" },
      { ...text, outputLocale: "zh-hant" },
      { ...text, textOperation: "rewrite" },
      { ...text, textOperation: "shorten", inputLocale: "fr", outputLocale: null },
      { ...questions, inputLocale: "en" },
      { ...questions, outputLocale: "fr" },
      { ...questions, outputLocale: "fr-FR", promptVersion: 2 },
      { ...questions, destination: "source_proposal" },
      { ...questions, promptVersion: 2 },
      { ...questions, outputSchemaVersion: 2 },
      { ...questions, rawSource: "private outline" },
    ])
      expect(AuthoringJobRequestV1Schema.safeParse(invalid).success).toBe(false);
    const sourceJob = {
      id: requestId,
      sourceType: "pasted_text",
      sourceName: "Pasted source",
      status: "pending",
      attempts: 0,
      appliedQuizId: null,
      output: null,
      error: null,
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:00.000Z",
    };
    expect(AuthoringJobSchema.safeParse(sourceJob).success).toBe(true);
    expect(AuthoringJobSchema.safeParse({ ...sourceJob, requestContract: outline }).success).toBe(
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
    const presentation = { ...receipt, destination: "presentation", artifactId: presentationId };
    expect(AuthoringApplyReceiptV1Schema.parse(presentation)).toEqual(presentation);
    expect(AuthoringApplyReceiptV1Schema.parse({ ...presentation, draftRevision: 3 })).toEqual({
      ...presentation,
      draftRevision: 3,
    });
    for (const invalid of [
      { ...receipt, draftRevision: 1 },
      { ...presentation, draftRevision: -1 },
      { ...presentation, draftRevision: 1.5 },
      { ...presentation, draftRevision: null },
    ])
      expect(AuthoringApplyReceiptV1Schema.safeParse(invalid).success).toBe(false);
    expect(
      AuthoringApplyReceiptV1Schema.safeParse({ ...receipt, proposalHash: sourceDigest }).success,
    ).toBe(false);
  });

  it("binds a Recovery Pack apply receipt to the initial draft revision", () => {
    const receipt = {
      schemaVersion: 1,
      mutationId: requestId,
      jobId: blockId,
      destination: "recovery_pack",
      artifactId: presentationId,
      draftRevision: 0,
    };
    expect(
      AuthoringApplyReceiptV1Schema.parse({ ...receipt, mutationId: requestId.toUpperCase() }),
    ).toEqual(receipt);
    for (const invalid of [
      { ...receipt, draftRevision: 1 },
      { ...receipt, draftRevision: undefined },
      { ...receipt, artifactId: "invalid" },
      { ...receipt, draft: { title: "Private draft" } },
    ])
      expect(AuthoringApplyReceiptV1Schema.safeParse(invalid).success).toBe(false);
  });

  it("keeps legacy source insertion requests and validates the optional reviewed proposal hash", () => {
    const request = {
      authoringJobId: blockId,
      expectedRevision: 2,
      mutationId: requestId,
      afterBlockId: null,
    };
    const schema = InsertAuthoringProposalsIntoPresentationSchema;
    expect(schema.parse(request)).toEqual(request);
    expect(schema.parse({ ...request, proposalHash: sourceDigest })).toEqual({
      ...request,
      proposalHash: sourceDigest,
    });
    expect(schema.safeParse({ ...request, proposalHash: "invalid" }).success).toBe(false);
  });
});

describe("workspace AI preference contracts", () => {
  it("accepts a single supported operation and a strict boolean preference", () => {
    expect(authoringAiOperations).toContain("round_summary");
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
    const summary = { enabled: true, available: false, reason: "provider_unavailable" };
    expect(
      WorkspaceAuthoringAiSettingsSchema.parse({
        operations: { ...operations, round_summary: summary },
      }).operations.round_summary,
    ).toEqual(summary);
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
