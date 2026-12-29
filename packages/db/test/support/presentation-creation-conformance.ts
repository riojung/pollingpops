import { createHash, randomUUID } from "node:crypto";
import { expect } from "vitest";
import {
  AuthoringDraftSchema,
  applyPrivatePresentationTemplateStyle,
  createPresentationDesignScene,
  createSourcePresentationBriefDraft,
  PresentationDraftSchema,
  PresentationContentSchema,
  presentationBriefProposalRevision,
  privatePresentationTemplatePolls,
  privatePresentationTemplateSections,
  privatePresentationTemplateStructure,
  privatePresentationTemplateStyle,
  sourcePresentationBriefExcerptsDigest,
  type InsertAuthoringProposalsIntoPresentation,
  type RoundBriefGeneration,
} from "@openround/contracts";
import {
  createPlatformRepository,
  createPresentationRepository,
  createRoundBriefJobRepository,
  privatePresentationTemplatePollsDigest,
  privatePresentationTemplateSectionsDigest,
  privatePresentationTemplateStructureDigest,
  privatePresentationTemplateStyleDigest,
  type Repository,
  type PresentationBriefCreation,
  type PresentationBriefInsertion,
  type PresentationRecord,
  type CreatorContext,
} from "../../src/index.js";
import { stablePlatformJson } from "../../src/platform-service.js";
import { assistanceIdentity } from "./presentation-assistance-conformance.js";
import { summaryMember } from "./session-summary-conformance.js";

export function legacySourceProposalImportHash({
  authoringJobId,
  selectedContentSlideIds,
  selectedQuestionIds,
  afterBlockId,
}: Pick<
  InsertAuthoringProposalsIntoPresentation,
  "authoringJobId" | "selectedContentSlideIds" | "selectedQuestionIds" | "afterBlockId"
>) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        kind: "source-proposal-import",
        authoringJobId,
        selectedContentSlideIds,
        selectedQuestionIds,
        afterBlockId,
      }),
    )
    .digest("hex");
}

export async function presentationSourceJobFixture(
  repository: Repository,
  actor: Pick<CreatorContext, "userId" | "workspaceId">,
) {
  const now = new Date();
  const sourceName = "Library visitor guide";
  const sourceDigest = "a".repeat(64);
  const questionId = randomUUID();
  const citation = { locator: "Visitor guide", excerpt: "Morning visitors enter on Pine Street." };
  const output = AuthoringDraftSchema.parse({
    schemaVersion: 1,
    sourceName,
    sourceDigest,
    provider: "test-provider",
    model: "test-model",
    generatedAt: now.toISOString(),
    checkpointSet: {
      title: "Library visit",
      questions: [
        {
          id: questionId,
          type: "single_select",
          prompt: "Which entrance should the group use in the morning?",
          purpose: "practice",
          confidence: "optional",
          timeLimitSeconds: 30,
          basePoints: 1000,
          explanation: "Pine Street is the morning entrance.",
          mediaId: null,
          mediaAlt: null,
          choices: [
            { id: randomUUID(), label: "Pine Street", isCorrect: true },
            { id: randomUUID(), label: "Spruce Avenue", isCorrect: false },
          ],
        },
      ],
    },
    citations: [
      { checkpointId: questionId, ...citation },
      { checkpointId: questionId, locator: "Hours", excerpt: "The library opens at nine." },
    ],
    contentSlideProposals: ["Library arrival", "Morning entrance"].map((title) => ({
      id: randomUUID(),
      kind: "content",
      layout: "title_body",
      title,
      body: citation.excerpt,
      citations: [citation],
    })),
  });
  const job = await repository.createAuthoringJob({
    id: randomUUID(),
    workspaceId: actor.workspaceId,
    createdBy: actor.userId,
    sourceType: "pasted_text",
    sourceName,
    sourceMimeType: null,
    sourceText: null,
    sourceBlob: null,
    sourceDigest,
    status: "ready",
    attempts: 1,
    appliedQuizId: null,
    availableAt: now,
    output,
    lastError: null,
    expiresAt: new Date(now.getTime() + 60_000),
    createdAt: now,
    updatedAt: now,
  });
  return { job, output };
}

export async function presentationCreationFixture(repository: Repository) {
  const actor = await assistanceIdentity(repository),
    presentations = createPresentationRepository(repository);
  const creationRequestId = randomUUID();
  const record = (creator = actor): PresentationRecord => {
    const now = new Date();
    const draft = PresentationDraftSchema.parse({
      title: "Outline draft",
      description: "Creator supplied title",
      schemaVersion: 7,
      experiencePreset: { id: "pops", version: 1 },
      blocks: [
        {
          id: randomUUID(),
          kind: "content",
          layout: "title_body",
          textElements: [],
          mediaId: null,
          mediaAlt: null,
          speakerNotes: "",
          scene: createPresentationDesignScene(randomUUID(), randomUUID()),
        },
      ],
    });
    return {
      id: randomUUID(),
      workspaceId: creator.workspaceId,
      title: draft.title,
      description: draft.description,
      status: "draft",
      draft,
      draftSchemaVersion: draft.schemaVersion,
      draftRevision: 0,
      currentVersionId: null,
      publishedDraftRevision: null,
      lastEditedBy: creator.userId,
      folderId: null,
      createdAt: now,
      updatedAt: now,
    };
  };
  const intent = (creator = actor, key = creationRequestId) => ({
    creationRequestId: key,
    creationContext: { actorId: creator.userId, workspaceId: creator.workspaceId },
    initialSlide: "native" as const,
  });
  return { repository, actor, presentations, record, intent, creationRequestId };
}

export async function expectPresentationCreationRecovery(repository: Repository) {
  const f = await presentationCreationFixture(repository);
  const admissions = await repository.countAuthoringJobsSince(f.actor.workspaceId, new Date(0));
  const results = await Promise.all(
    Array.from({ length: 6 }, () =>
      f.presentations.createPresentationIdempotently(f.record(), f.intent()),
    ),
  );
  expect(results.filter((result) => result.status === "created")).toHaveLength(1);
  const presentation = results[0]!.presentation;
  expect(new Set(results.map((result) => result.presentation.id)).size).toBe(1);
  expect(
    await f.presentations.listPresentationHistory(f.actor.workspaceId, presentation.id),
  ).toHaveLength(1);
  expect(await f.presentations.listPresentations(f.actor.workspaceId)).toHaveLength(1);
  const draft = structuredClone(presentation.draft);
  draft.title = "Edited after acknowledgement loss";
  const block = draft.blocks[0]!;
  if (block.kind !== "content" || !block.scene) throw new Error("Expected native starter");
  for (const node of block.scene.nodes)
    if (node.type === "text")
      node.text = node.role === "title" ? "Reviewed title" : "Reviewed body";
  const updated = (await f.presentations.updatePresentationDraft({
    workspaceId: f.actor.workspaceId,
    presentationId: presentation.id,
    draft,
    expectedRevision: 0,
    mutationId: randomUUID(),
    editorId: f.actor.userId,
    draftHash: "a".repeat(64),
  }))!;
  const content = PresentationContentSchema.parse(draft);
  const version = await f.presentations.publishPresentation(
    {
      id: randomUUID(),
      workspaceId: f.actor.workspaceId,
      presentationId: presentation.id,
      version: 1,
      content,
      contentSchemaVersion: draft.schemaVersion,
      contentHash: createHash("sha256").update(JSON.stringify(content)).digest("hex"),
      sourceDraftRevision: updated.draftRevision,
      publishedAt: new Date(),
    },
    updated.draftRevision,
  );
  const replay = await f.presentations.createPresentationIdempotently(f.record(), {
    ...f.intent(),
    creationRequestId: f.creationRequestId.toUpperCase(),
  });
  expect(replay).toMatchObject({
    status: "duplicate",
    presentation: {
      id: presentation.id,
      draftRevision: 1,
      draft: { title: draft.title },
      currentVersionId: version.id,
      status: "published",
    },
  });
  expect(await f.presentations.getPresentationVersion(f.actor.workspaceId, version.id)).toEqual(
    version,
  );
  for (const input of [
    { ...f.record(), title: "Different" },
    { ...f.record(), description: "Different" },
  ])
    await expect(
      f.presentations.createPresentationIdempotently(input, f.intent()),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    f.presentations.createPresentationIdempotently(f.record(), {
      ...f.intent(),
      initialSlide: "classic",
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  const classicKey = randomUUID();
  const { initialSlide: _initialSlide, ...classic } = f.intent(f.actor, classicKey);
  void _initialSlide;
  await f.presentations.createPresentationIdempotently(f.record(), classic);
  expect(
    (
      await f.presentations.createPresentationIdempotently(f.record(), {
        ...classic,
        initialSlide: "classic",
      })
    ).status,
  ).toBe("duplicate");
  expect(await repository.countAuthoringJobsSince(f.actor.workspaceId, new Date(0))).toBe(
    admissions,
  );
  return { ...f, presentation, version };
}

export async function expectReviewedBriefPresentationCreation(repository: Repository) {
  const f = await presentationCreationFixture(repository);
  const speakerNotes = "Private reviewed-brief facilitation cue";
  const input = () => {
    const record = f.record();
    const block = record.draft.blocks[0]!;
    if (block.kind !== "content") throw new Error("Expected native content");
    block.speakerNotes = speakerNotes;
    return record;
  };
  const intent = {
    ...f.intent(),
    reviewedBriefSlidesDigest: createHash("sha256")
      .update(
        JSON.stringify({ language: "en-CA", slides: [{ title: "", body: "", speakerNotes }] }),
      )
      .digest("hex"),
  };
  const responses = await Promise.all([
    f.presentations.createPresentationIdempotently(input(), intent),
    f.presentations.createPresentationIdempotently(input(), intent),
  ]);
  expect(responses.map(({ status }) => status).sort()).toEqual(["created", "duplicate"]);
  const { presentation } = responses[0]!;
  expect(responses[1]?.presentation.id).toBe(presentation.id);
  await expect(
    f.presentations.createPresentationIdempotently(input(), intent, false),
  ).resolves.toMatchObject({ status: "duplicate", presentation: { id: presentation.id } });
  await expect(
    f.presentations.createPresentationIdempotently(
      input(),
      { ...intent, creationRequestId: randomUUID() },
      false,
    ),
  ).rejects.toMatchObject({ code: "UNAVAILABLE" });
  const history = await f.presentations.listPresentationHistory(
    f.actor.workspaceId,
    presentation.id,
  );
  expect(history).toMatchObject([{ revision: 0, draft: { blocks: [{ speakerNotes }] } }]);
  await expect(
    f.presentations.createPresentationIdempotently(
      input(),
      { ...intent, reviewedBriefSlidesDigest: "a".repeat(64) },
      false,
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    f.presentations.createPresentationIdempotently(f.record(), f.intent()),
  ).rejects.toMatchObject({
    code: "CONFLICT",
  });
  expect(await f.presentations.listPresentations(f.actor.workspaceId)).toHaveLength(1);
  return { ...f, presentation, speakerNotes };
}

export async function sourcePresentationBriefFixture(
  repository: Repository,
  { withInteractions = false, withChart = false, withDiagram = false, extended = false } = {},
) {
  const f = await presentationCreationFixture(repository);
  const now = new Date();
  const sessionId = randomUUID();
  const jobId = randomUUID();
  const { workspaceId, userId: actorId } = f.actor;
  await repository.updateWorkspaceSessionPolicy(workspaceId, {
    idleTimeoutMinutes: 60,
    warningDurationSeconds: 60,
  });
  await repository.createCreatorSession({
    id: sessionId,
    userId: actorId,
    activeWorkspaceId: workspaceId,
    tokenHash: randomUUID(),
    createdAt: now,
    expiresAt: new Date(now.getTime() + 15 * 60_000),
  });
  const brief = {
    title: "Library orientation",
    audience: "New visitors",
    style: "Guided discussion",
    durationMinutes: 5,
    objective: "Find the morning entrance",
    language: "en-CA" as const,
    assumptions: ["Participants have seen the library map"],
  };
  const excerpt = {
    id: "visitor-guide-1",
    locator: "Visitor guide",
    text: "Morning visitors enter on Pine Street. The information desk is next to the door. Notices are on the east wall.",
  };
  const chartExcerpt = {
    id: "visitor-guide-2",
    locator: "Visitor guide wait times",
    text: "Category | Wait (minutes)\nNorth | 8.5\nSouth | 12",
  };
  const unlistedChartExcerpt = {
    id: "visitor-guide-3",
    locator: "Visitor guide older wait times",
    text: "Category | Wait (minutes)\nEast | 9\nWest | 14",
  };
  const diagramExcerpt = {
    id: "visitor-guide-4",
    locator: "Visitor guide check-in sequence",
    text: "1. Pick up a library card\n2. Check in at the desk",
  };
  const unlistedDiagramExcerpt = {
    id: "visitor-guide-5",
    locator: "Visitor guide old check-in sequence",
    text: "1. Show your card\n2. Sign the visitor log",
  };
  const evidence = ({ id, locator, text }: typeof chartExcerpt) => ({
    sourceId: id,
    locator,
    quote: text,
  });
  const excerpts = [
    excerpt,
    ...(withChart ? [chartExcerpt, unlistedChartExcerpt] : []),
    ...(withDiagram ? [diagramExcerpt, unlistedDiagramExcerpt] : []),
  ];
  const chartIndex = withDiagram ? 1 : 0;
  const output: RoundBriefGeneration = {
    brief,
    summary: [],
    presentationProposal: {
      sourceDigest: sourcePresentationBriefExcerptsDigest(excerpts),
      provider: "ollama",
      model: "local-fixture",
      slides: [
        { title: "Morning entrance", body: "Morning visitors enter on Pine Street." },
        {
          title: "Information desk",
          body: "The information desk is next to the door.",
          interaction: {
            prompt: "Which service would you try first?",
            choices: ["Book loans", "Printing"],
          },
        },
        {
          title: "Notices",
          body: "Notices are on the east wall.",
          interaction: {
            prompt: "Which notices interest you most?",
            choices: ["Events", "New books"],
          },
        },
        ...(extended
          ? [
              { title: "Arrival route", body: "Morning visitors enter on Pine Street." },
              { title: "Help on arrival", body: "The information desk is next to the door." },
              {
                title: "Find the notice board",
                body: "Notices are on the east wall.",
                interaction: {
                  prompt: "Which notice would you read first?",
                  choices: ["Events", "New books"],
                },
              },
            ]
          : []),
      ].map(({ title, body, interaction }, index) => ({
        title,
        body,
        speakerNotes: `Private cue for ${title}`,
        citations: [
          { sourceId: excerpt.id, locator: excerpt.locator, quote: body },
          ...(withDiagram && index === 0
            ? [{ ...evidence(diagramExcerpt), quote: "Pick up a library card" }]
            : []),
        ],
        ...(withChart && index === chartIndex ? { chart: evidence(chartExcerpt) } : {}),
        ...(withDiagram && index === 0 ? { diagram: evidence(diagramExcerpt) } : {}),
        ...(withInteractions && interaction ? { interaction } : {}),
      })),
    },
  };
  const job = {
    id: jobId,
    sessionId,
    actorId,
    workspaceId,
    requestHash: "a".repeat(64),
    turnDigest: "b".repeat(64),
    payload: {
      prompt: brief.objective,
      language: brief.language,
      presentationBrief: brief,
      ...(extended ? { presentationLength: "extended" as const } : {}),
      ...(withInteractions ? { presentationInteractions: true as const } : {}),
      ...(withChart ? { presentationChartSourceIds: [chartExcerpt.id] } : {}),
      ...(withDiagram ? { presentationDiagramSourceIds: [diagramExcerpt.id] } : {}),
      excerpts,
    },
    historyExpiresAt: null,
    createdAt: now,
  };
  const jobs = createRoundBriefJobRepository(repository);
  const review = {
    jobId,
    sessionId,
    actorId,
    workspaceId,
    now,
    proposalRevision: presentationBriefProposalRevision(output.presentationProposal!),
    slideIndices: withChart || withDiagram ? [1, 0] : [2, 1],
    allowNewCreation: true,
  };
  const intent = { ...review, creationRequestId: randomUUID() };
  expect(await jobs.admit(job, now, null)).toMatchObject({ created: true });
  async function complete() {
    const claim = await jobs.claim(new Date(), new Date(Date.now() + 60_000));
    expect(claim?.id).toBe(jobId);
    expect(claim?.payload).toEqual(job.payload);
    const policy = await createPlatformRepository(repository).getFeaturePolicy();
    expect(
      await jobs.beginDispatch(claim!, () => new Date(), {
        featurePolicyRevision: policy?.revision ?? 0,
      }),
    ).toBeTruthy();
    if (withChart) {
      const altered = structuredClone(output);
      for (const chart of [
        { ...evidence(chartExcerpt), quote: chartExcerpt.text.replace("8.5", "8.6") },
        evidence(unlistedChartExcerpt),
      ]) {
        altered.presentationProposal!.slides[chartIndex]!.chart = chart;
        await expect(jobs.complete(claim!, altered, new Date())).rejects.toMatchObject({
          name: "AuthoringJobRequestConflictError",
        });
      }
    }
    if (withDiagram) {
      for (const diagram of [
        { ...evidence(diagramExcerpt), quote: diagramExcerpt.text.replace("desk", "door") },
        evidence(unlistedDiagramExcerpt),
      ]) {
        const altered = structuredClone(output);
        const slide = altered.presentationProposal!.slides[0]!;
        slide.diagram = diagram;
        slide.citations = [{ ...diagram, quote: diagram.quote.split("\n")[0]!.slice(3) }];
        await expect(jobs.complete(claim!, altered, new Date())).rejects.toMatchObject({
          name: "AuthoringJobRequestConflictError",
        });
      }
    }
    expect(await jobs.complete(claim!, output, new Date())).toBe(true);
    expect(await jobs.get(job, new Date())).toMatchObject({
      status: "ready",
      payload: null,
      output,
    });
  }
  return { ...f, jobs, job, output, review, intent, complete };
}

export async function expectExtendedPresentationBriefCreation(repository: Repository) {
  const f = await sourcePresentationBriefFixture(repository, {
    extended: true,
    withInteractions: true,
  });
  await f.complete();
  const selection = { ...f.intent, slideIndices: [5], interactionIndices: [5] };
  const created = await f.presentations.createPresentationFromBriefProposal(selection);
  const acceptedBlocks = [
    {
      kind: "content",
      scene: {
        nodes: expect.arrayContaining([expect.objectContaining({ text: "Find the notice board" })]),
      },
      citations: [{ locator: "Visitor guide", excerpt: "Notices are on the east wall." }],
    },
    {
      kind: "question",
      question: { prompt: "Which notice would you read first?", purpose: "opinion" },
    },
  ];
  expect(created.status).toBe("created");
  expect(created.presentation.draft.blocks).toMatchObject(acceptedBlocks);
  await expect(
    f.presentations.createPresentationFromBriefProposal(selection),
  ).resolves.toMatchObject({
    status: "duplicate",
    presentation: { id: created.presentation.id },
  });

  const target = f.record();
  const existing = target.draft.blocks[0]!;
  await f.presentations.createPresentation(target);
  const insertion: PresentationBriefInsertion = {
    ...f.review,
    slideIndices: [5],
    interactionIndices: [5],
    presentationId: target.id,
    mutationId: randomUUID(),
    expectedRevision: target.draftRevision,
    afterBlockId: existing.id,
  };
  const saved = await f.presentations.insertPresentationBriefProposal(insertion);
  expect(saved?.draft.blocks).toMatchObject([existing, ...acceptedBlocks]);
  expect(await f.presentations.insertPresentationBriefProposal(insertion)).toEqual(saved);
}

export async function expectSourcePresentationBriefCreation(repository: Repository) {
  const f = await sourcePresentationBriefFixture(repository);
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...f.intent, ...overrides });
  await expect(save()).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
  await f.complete();
  await expect(save({ sessionId: randomUUID() })).rejects.toMatchObject({
    code: "SOURCE_NOT_FOUND",
  });
  await expect(save({ proposalRevision: "d".repeat(64) })).rejects.toMatchObject({
    code: "SOURCE_CONFLICT",
  });
  await expect(save({ slideIndices: [1, 1] })).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
  await expect(save({ slideIndices: [3] })).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
  await expect(save({ featurePolicyRevision: Number.MAX_SAFE_INTEGER })).rejects.toMatchObject({
    code: "UNAVAILABLE",
  });
  const editor = await assistanceIdentity(repository);
  const editorSessionId = randomUUID();
  await summaryMember(repository, f.actor, editor, "editor");
  await repository.createCreatorSession({
    id: editorSessionId,
    userId: editor.userId,
    activeWorkspaceId: f.actor.workspaceId,
    tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() + 60_000),
  });
  const editorSave = {
    actorId: editor.userId,
    sessionId: editorSessionId,
    creationRequestId: randomUUID(),
  };
  await expect(save(editorSave)).rejects.toMatchObject({ code: "BRIEF_PROPOSAL_UNAVAILABLE" });
  await expect(save({ ...editorSave, jobId: randomUUID() })).rejects.toMatchObject({
    code: "BRIEF_PROPOSAL_UNAVAILABLE",
  });
  await expect(
    save({ ...editorSave, jobId: randomUUID(), sessionId: randomUUID() }),
  ).rejects.toMatchObject({
    code: "SOURCE_NOT_FOUND",
  });
  const results = await Promise.all([save(), save({ slideIndices: [1, 2] })]);
  expect(results.map(({ status }) => status).sort()).toEqual(["created", "duplicate"]);
  const presentation = results[0]!.presentation;
  expect(results[1]!.presentation.id).toBe(presentation.id);
  await expect(save({ interactionIndices: [] })).resolves.toMatchObject({
    status: "duplicate",
    presentation: { id: presentation.id },
  });
  await expect(save({ templateFills: [] })).resolves.toMatchObject({
    status: "duplicate",
    presentation: { id: presentation.id },
  });
  expect(presentation.draft.blocks).toMatchObject([
    {
      kind: "content",
      speakerNotes: "Private cue for Information desk",
      citations: [
        { locator: "Visitor guide", excerpt: "The information desk is next to the door." },
      ],
      scene: {
        nodes: expect.arrayContaining([expect.objectContaining({ text: "Information desk" })]),
      },
    },
    {
      kind: "content",
      speakerNotes: "Private cue for Notices",
      citations: [{ locator: "Visitor guide", excerpt: "Notices are on the east wall." }],
      scene: { nodes: expect.arrayContaining([expect.objectContaining({ text: "Notices" })]) },
    },
  ]);
  expect(
    await f.presentations.listPresentationHistory(f.actor.workspaceId, presentation.id),
  ).toMatchObject([{ revision: 0, draft: presentation.draft }]);
  const [summary] = await f.presentations.listPresentations(f.actor.workspaceId);
  expect(summary?.previewBlock).toMatchObject({ citations: [], speakerNotes: "" });
  expect(summary?.previewBlock?.sourceDisclosure).toBeUndefined();
  expect(JSON.stringify(summary)).not.toContain("Morning entrance");
  const preference = {
    workspaceId: f.actor.workspaceId,
    actorId: f.actor.userId,
    operation: "presentation_outline" as const,
  };
  await repository.setWorkspaceAuthoringAiOperation({ ...preference, enabled: false });
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "UNAVAILABLE",
  });
  await expect(save()).resolves.toMatchObject({ status: "duplicate" });
  await repository.setWorkspaceAuthoringAiOperation({ ...preference, enabled: true });
  await expect(save({ slideIndices: [0] })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    save({ creationRequestId: randomUUID(), now: new Date(f.job.createdAt.getTime() + 600_000) }),
  ).rejects.toMatchObject({ code: "BRIEF_PROPOSAL_UNAVAILABLE" });
  await f.jobs.cancel(f.job, new Date());
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "BRIEF_PROPOSAL_UNAVAILABLE",
  });
  await expect(
    save({ creationRequestId: randomUUID(), sessionId: randomUUID() }),
  ).rejects.toMatchObject({
    code: "SOURCE_NOT_FOUND",
  });
  await f.jobs.expire(new Date(f.job.createdAt.getTime() + 600_000));
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "BRIEF_PROPOSAL_UNAVAILABLE",
  });
  await expect(save({ allowNewCreation: false })).resolves.toMatchObject({
    status: "duplicate",
    presentation: { id: presentation.id },
  });
  await expect(
    f.presentations.createPresentationIdempotently(f.record(), {
      creationRequestId: f.intent.creationRequestId,
      creationContext: { actorId: f.actor.userId, workspaceId: f.actor.workspaceId },
      initialSlide: "native",
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  expect(
    (await repository.listAuditEvents(f.actor.workspaceId, null, 100)).filter(
      ({ targetId }) => targetId === presentation.id,
    ),
  ).toMatchObject([
    { action: "presentation.create", metadata: { source: "source_presentation_brief" } },
  ]);
  return { ...f, presentation };
}

export async function expectSourcePresentationBriefTemplateStyle(repository: Repository) {
  const f = await sourcePresentationBriefFixture(repository, { withInteractions: true });
  await f.complete();
  const { workspaceId, userId: actorId } = f.actor;
  const otherEditor = await assistanceIdentity(repository);
  await summaryMember(repository, f.actor, otherEditor, "editor");
  const templateText = "Private template content";
  const sceneDesign = {
    theme: "midnight",
    palette: "cobalt",
    font: "serif",
    spacing: "compact",
  } as const;
  const saveTemplate = async (ownerId: string) => {
    const record = f.record({ ...f.actor, userId: ownerId });
    const block = record.draft.blocks[0];
    if (block?.kind !== "content" || !block.scene) throw new Error("Expected native content");
    for (const node of block.scene.nodes) if (node.type === "text") node.text = templateText;
    block.scene = { ...block.scene, schemaVersion: 9, design: sceneDesign };
    record.draftSchemaVersion = record.draft.schemaVersion = 18;
    record.draft.experiencePreset = { id: "midnight", version: 1 };
    record.draft.slideTransitionEffect = "slide";
    const source = await f.presentations.createPresentation(record);
    const { template } = await f.presentations.savePrivatePresentationTemplate({
      workspaceId,
      actorId: ownerId,
      id: randomUUID(),
      sourceId: source.id,
      sourceRevision: source.draftRevision,
    });
    return {
      id: template.id,
      digest: privatePresentationTemplateStyleDigest(
        privatePresentationTemplateStyle(template.draft),
      ),
    };
  };
  const templateStyle = await saveTemplate(actorId);
  const otherStyle = await saveTemplate(otherEditor.userId);
  expect(templateStyle.digest).toBe(otherStyle.digest);
  const intent: PresentationBriefCreation = { ...f.intent, interactionIndices: [1], templateStyle };
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...intent, ...overrides });
  await expect(save({ templateStyle: otherStyle })).rejects.toMatchObject({
    code: "TEMPLATE_STYLE_UNAVAILABLE",
  });
  await expect(
    save({ templateStyle: { ...templateStyle, digest: "a".repeat(64) } }),
  ).rejects.toMatchObject({
    code: "TEMPLATE_STYLE_UNAVAILABLE",
  });
  expect(await f.presentations.listPresentations(workspaceId)).toHaveLength(2);

  const results = await Promise.all([save(), save()]);
  const [{ presentation }] = results;
  expect(results.map(({ status }) => status).sort()).toEqual(["created", "duplicate"]);
  expect(results[1].presentation).toEqual(presentation);
  expect(presentation.draft).toMatchObject({
    title: f.output.brief.title,
    experiencePreset: { id: "midnight", version: 1 },
    slideTransitionEffect: "slide",
    schemaVersion: 18,
    blocks: [
      {
        kind: "content",
        speakerNotes: "Private cue for Information desk",
        citations: [
          { locator: "Visitor guide", excerpt: "The information desk is next to the door." },
        ],
        sourceDisclosure: { provider: "ollama", model: "local-fixture" },
        scene: {
          schemaVersion: 9,
          design: sceneDesign,
          nodes: expect.arrayContaining([expect.objectContaining({ text: "Information desk" })]),
        },
      },
      {
        kind: "question",
        question: { type: "poll", prompt: "Which service would you try first?" },
      },
      { kind: "content", scene: { schemaVersion: 9, design: sceneDesign } },
    ],
  });
  expect(JSON.stringify(presentation.draft)).not.toContain(templateText);
  expect(JSON.stringify(presentation.draft)).not.toContain(templateStyle.id);
  expect(await f.presentations.listPresentationHistory(workspaceId, presentation.id)).toMatchObject(
    [{ revision: 0, draft: presentation.draft }],
  );
  await expect(save({ templateStyle: undefined })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(save({ templateStyle: otherStyle })).rejects.toMatchObject({ code: "CONFLICT" });
  expect(
    await f.presentations.deletePrivatePresentationTemplate(
      { workspaceId, actorId },
      templateStyle.id,
    ),
  ).toBe(true);
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "TEMPLATE_STYLE_UNAVAILABLE",
  });
  await expect(save({ allowNewCreation: false })).resolves.toEqual({
    status: "duplicate",
    presentation,
  });
  return { intent, presentationId: presentation.id };
}

export async function expectSourcePresentationBriefTemplateStructure(repository: Repository) {
  const f = await sourcePresentationBriefFixture(repository, {
    withInteractions: true,
    withChart: true,
    withDiagram: true,
  });
  await f.complete();
  const { workspaceId, userId: actorId } = f.actor;
  const otherEditor = await assistanceIdentity(repository);
  await summaryMember(repository, f.actor, otherEditor, "editor");
  await summaryMember(repository, otherEditor, f.actor, "editor");

  const templateText = "Private template content";
  const templateDesign = {
    theme: "midnight",
    palette: "cobalt",
    font: "serif",
    spacing: "compact",
  } as const;
  const templateFrames = [8, 13, 22].map((x) => ({
    title: { x, y: 9, width: 55, height: 18 },
    body: { x, y: 38, width: 65, height: 45 },
  }));
  const saveTemplate = async (scope: { workspaceId: string; actorId: string }) => {
    const record = f.record({ ...f.actor, workspaceId: scope.workspaceId, userId: scope.actorId });
    record.draft.title = "Private template title";
    record.draft.blocks = templateFrames.map((frames) => {
      const block = f.record().draft.blocks[0]!;
      if (block.kind !== "content" || !block.scene) throw new Error("Expected native content");
      block.speakerNotes = templateText;
      block.scene = { ...block.scene, schemaVersion: 9, design: templateDesign };
      for (const node of block.scene.nodes) {
        if (node.type !== "text") continue;
        node.text = templateText;
        node.frame = node.role === "title" ? frames.title : frames.body;
      }
      return block;
    });
    record.draftSchemaVersion = record.draft.schemaVersion = 18;
    record.draft.experiencePreset = { id: "midnight", version: 1 };
    record.draft.slideTransitionEffect = "slide";
    const source = await f.presentations.createPresentation(record);
    const { template } = await f.presentations.savePrivatePresentationTemplate({
      ...scope,
      id: randomUUID(),
      sourceId: source.id,
      sourceRevision: source.draftRevision,
    });
    const style = privatePresentationTemplateStyle(template.draft);
    const structure = privatePresentationTemplateStructure(template.draft);
    if (!structure) throw new Error("Expected reusable template structure");
    expect(structure).toEqual({ slots: templateFrames });
    return {
      style,
      structure,
      templateStyle: { id: template.id, digest: privatePresentationTemplateStyleDigest(style) },
      templateStructure: {
        id: template.id,
        digest: privatePresentationTemplateStructureDigest(structure),
      },
    };
  };
  const scope = { workspaceId, actorId };
  const { style, structure, templateStyle, templateStructure } = await saveTemplate(scope);
  const foreignActor = await saveTemplate({ workspaceId, actorId: otherEditor.userId });
  const foreignWorkspace = await saveTemplate({ workspaceId: otherEditor.workspaceId, actorId });
  expect(foreignActor.templateStructure.digest).toBe(templateStructure.digest);
  expect(foreignWorkspace.templateStructure.digest).toBe(templateStructure.digest);

  const intent: PresentationBriefCreation = {
    ...f.intent,
    slideIndices: [2, 1, 0],
    interactionIndices: [2],
    chartSlideIndex: 1,
    diagramSlideIndex: 0,
    templateStyle,
    templateStructure,
  };
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...intent, ...overrides });
  await expect(save({ templateStructure: foreignActor.templateStructure })).rejects.toMatchObject({
    code: "SOURCE_CONFLICT",
  });
  for (const pin of [
    foreignActor.templateStructure,
    foreignWorkspace.templateStructure,
    { ...templateStructure, digest: "a".repeat(64) },
  ]) {
    await expect(save({ templateStyle: undefined, templateStructure: pin })).rejects.toMatchObject({
      code: "TEMPLATE_STRUCTURE_UNAVAILABLE",
    });
  }
  await expect(
    save({
      slideIndices: [1, 0],
      interactionIndices: [],
    }),
  ).rejects.toMatchObject({ code: "TEMPLATE_STRUCTURE_UNAVAILABLE" });
  await expect(
    save({ templateStyle: { ...templateStyle, digest: "a".repeat(64) } }),
  ).rejects.toMatchObject({ code: "TEMPLATE_STYLE_UNAVAILABLE" });
  await expect(save({ allowNewCreation: false })).rejects.toMatchObject({ code: "UNAVAILABLE" });
  expect(await f.presentations.listPresentations(workspaceId)).toHaveLength(2);

  const both = await Promise.all([save(), save({ slideIndices: [0, 1, 2] })]);
  const [{ presentation }] = both;
  expect(both.map(({ status }) => status).sort()).toEqual(["created", "duplicate"]);
  expect(both[1].presentation).toEqual(presentation);
  const previewDraft = (selected: PresentationBriefCreation) =>
    createSourcePresentationBriefDraft(
      f.output.brief,
      f.output.presentationProposal!,
      selected.slideIndices,
      randomUUID,
      selected.interactionIndices,
      selected.chartSlideIndex,
      selected.diagramSlideIndex,
      selected.templateStructure ? structure : undefined,
    );
  const normalizeDraftIds = (draft: PresentationRecord["draft"]) => {
    const ids = new Map<string, string>();
    return JSON.parse(
      JSON.stringify(draft, (_key: string, value: unknown) => {
        if (typeof value !== "string" || !/^[a-f0-9-]{36}$/u.test(value)) return value;
        if (!ids.has(value)) ids.set(value, `draft-id-${ids.size}`);
        return ids.get(value);
      }),
    );
  };
  expect(normalizeDraftIds(presentation.draft)).toEqual(
    normalizeDraftIds(applyPrivatePresentationTemplateStyle(previewDraft(intent), style)),
  );
  expect(presentation.draft.blocks).toMatchObject([
    {
      kind: "content",
      speakerNotes: "Private cue for Morning entrance",
      citations: expect.arrayContaining([
        {
          locator: "Visitor guide check-in sequence",
          excerpt: "1. Pick up a library card\n2. Check in at the desk",
        },
      ]),
      scene: { nodes: expect.arrayContaining([expect.objectContaining({ type: "connector" })]) },
    },
    {
      kind: "content",
      speakerNotes: "Private cue for Information desk",
      citations: expect.arrayContaining([
        {
          locator: "Visitor guide wait times",
          excerpt: "Category | Wait (minutes)\nNorth | 8.5\nSouth | 12",
        },
      ]),
      scene: { nodes: expect.arrayContaining([expect.objectContaining({ type: "chart" })]) },
    },
    {
      kind: "content",
      speakerNotes: "Private cue for Notices",
      citations: [{ locator: "Visitor guide", excerpt: "Notices are on the east wall." }],
      scene: {
        design: templateDesign,
        nodes: [
          { type: "text", role: "title", text: "Notices", frame: templateFrames[2]!.title },
          {
            type: "text",
            role: "body",
            text: "Notices are on the east wall.",
            frame: templateFrames[2]!.body,
          },
        ],
      },
    },
    { kind: "question", question: { prompt: "Which notices interest you most?" } },
  ]);
  expect(JSON.stringify(presentation.draft)).not.toContain(templateText);
  expect(JSON.stringify(presentation.draft)).not.toContain(templateStructure.id);
  expect(await f.presentations.listPresentationHistory(workspaceId, presentation.id)).toMatchObject(
    [{ revision: 0, draft: presentation.draft }],
  );

  const structureOnly = {
    ...intent,
    creationRequestId: randomUUID(),
    slideIndices: [2],
    chartSlideIndex: undefined,
    diagramSlideIndex: undefined,
    templateStyle: undefined,
  };
  const structured = await save(structureOnly);
  expect(structured.presentation.draft.experiencePreset.id).toBe("pops");
  expect(normalizeDraftIds(structured.presentation.draft)).toEqual(
    normalizeDraftIds(previewDraft(structureOnly)),
  );
  expect(structured.presentation.draft.blocks[0]).toMatchObject({
    scene: { nodes: [{ frame: templateFrames[2]!.title }, { frame: templateFrames[2]!.body }] },
  });
  const styleOnly = { ...intent, creationRequestId: randomUUID(), templateStructure: undefined };
  const styled = await save(styleOnly);
  expect(normalizeDraftIds(styled.presentation.draft)).toEqual(
    normalizeDraftIds(applyPrivatePresentationTemplateStyle(previewDraft(styleOnly), style)),
  );
  expect(
    normalizeDraftIds({ ...presentation.draft, blocks: presentation.draft.blocks.slice(0, 2) }),
  ).toEqual(
    normalizeDraftIds({
      ...styled.presentation.draft,
      blocks: styled.presentation.draft.blocks.slice(0, 2),
    }),
  );
  await expect(save({ templateStructure: undefined })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(save({ templateStyle: undefined })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    save({ templateStructure: { ...templateStructure, digest: "b".repeat(64) } }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await f.presentations.deletePrivatePresentationTemplate(scope, templateStructure.id)).toBe(
    true,
  );
  await expect(save({ ...structureOnly, creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "TEMPLATE_STRUCTURE_UNAVAILABLE",
  });
  await expect(f.jobs.cancel(f.job, new Date())).resolves.toBeTruthy();
  await expect(save({ allowNewCreation: false })).resolves.toEqual({
    status: "duplicate",
    presentation,
  });
  await repository.deleteUserIdentity(actorId);
  await expect(save({ allowNewCreation: false })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "UNAUTHORIZED",
  });
  return { intent, presentationId: presentation.id };
}

export async function expectSourcePresentationBriefTemplateChartStructure(repository: Repository) {
  const f = await sourcePresentationBriefFixture(repository, {
    withChart: true,
    withDiagram: true,
    withInteractions: true,
  });
  await f.complete();
  const { workspaceId, userId: actorId } = f.actor;
  const scope = { workspaceId, actorId };
  const peer = await assistanceIdentity(repository);
  await summaryMember(repository, f.actor, peer, "editor");
  await summaryMember(repository, peer, f.actor, "editor");
  const privateContent = "Private annual template forecast";
  const privateValues = [86753.132, 98247.461];
  const textFrames = {
    title: { x: 14, y: 10, width: 60, height: 15 },
    body: { x: 14, y: 34, width: 60, height: 48 },
  };
  const chartFrames = {
    title: { x: 12, y: 8, width: 72, height: 12 },
    body: { x: 12, y: 26, width: 33, height: 56 },
    chart: { x: 53, y: 23, width: 37, height: 62 },
  };
  const format = "chart" as const;
  const saveTemplate = async ({ workspaceId, actorId }: typeof scope) => {
    const proposal = f.output.presentationProposal!;
    const draft = createSourcePresentationBriefDraft(
      f.output.brief,
      proposal,
      [0, 1, 2],
      randomUUID,
      [1],
      1,
    );
    draft.title = privateContent;
    draft.sections = [
      {
        id: randomUUID(),
        title: privateContent,
        blockIds: [draft.blocks[1]!.id, draft.blocks[2]!.id],
      },
    ];
    for (const [index, block] of draft.blocks.entries()) {
      if (block.kind === "question" && block.question.type === "poll") {
        block.question.prompt = privateContent;
        block.question.timeLimitSeconds = 45;
      } else if (block.kind === "content" && block.scene) {
        block.speakerNotes = privateContent;
        block.citations = [{ locator: privateContent, excerpt: privateContent }];
        for (const node of block.scene.nodes) {
          if (node.type === "text") {
            node.text = privateContent;
            node.frame = (index === 1 ? chartFrames : textFrames)[node.role];
          } else if (node.type === "chart") {
            node.frame = chartFrames.chart;
            node.title = node.summary = privateContent;
            node.categories = [`${privateContent} east`, `${privateContent} west`];
            node.series = [{ name: privateContent, values: privateValues }];
          }
        }
      }
    }
    const source = await f.presentations.createPresentation({
      ...f.record({ ...f.actor, workspaceId, userId: actorId }),
      title: draft.title,
      draft,
      draftSchemaVersion: draft.schemaVersion,
    });
    const { template } = await f.presentations.savePrivatePresentationTemplate({
      workspaceId,
      actorId,
      id: randomUUID(),
      sourceId: source.id,
      sourceRevision: source.draftRevision,
    });
    const legacy = privatePresentationTemplateStructure(template.draft);
    const structure = privatePresentationTemplateStructure(template.draft, format);
    const sections = privatePresentationTemplateSections(template.draft);
    const polls = privatePresentationTemplatePolls(template.draft);
    if (!legacy || !sections || !polls || !structure) throw new Error("Expected reusable template");
    expect(legacy).toEqual({ slots: [textFrames, null, textFrames] });
    expect(structure).toEqual({ slots: [textFrames, chartFrames, textFrames] });
    const digest = privatePresentationTemplateStructureDigest(structure, format);
    expect(digest).not.toBe(privatePresentationTemplateStructureDigest(structure));
    expect(digest).toBe(
      createHash("sha256")
        .update(stablePlatformJson(["private-presentation-template-chart-structure-v1", structure]))
        .digest("hex"),
    );
    const legacyDigest = privatePresentationTemplateStructureDigest(legacy);
    expect(legacyDigest).toBe(
      createHash("sha256")
        .update(stablePlatformJson(["private-presentation-template-structure-v1", legacy]))
        .digest("hex"),
    );
    return {
      legacyRef: { id: template.id, digest: legacyDigest },
      structureRef: { id: template.id, digest, format },
      sectionsRef: { id: template.id, digest: privatePresentationTemplateSectionsDigest(sections) },
      pollsRef: { id: template.id, digest: privatePresentationTemplatePollsDigest(polls) },
    };
  };
  const { legacyRef, structureRef, sectionsRef, pollsRef } = await saveTemplate(scope);
  const peerRef = (await saveTemplate({ workspaceId, actorId: peer.userId })).structureRef;
  const foreignRef = (await saveTemplate({ workspaceId: peer.workspaceId, actorId })).structureRef;
  expect(peerRef.digest).toBe(structureRef.digest);
  expect(foreignRef.digest).toBe(structureRef.digest);
  const intent: PresentationBriefCreation = {
    ...f.intent,
    slideIndices: [2, 1, 0],
    interactionIndices: [1],
    chartSlideIndex: 1,
    diagramSlideIndex: 0,
    templateStructure: structureRef,
    templateSections: sectionsRef,
    templatePolls: pollsRef,
  };
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...intent, ...overrides });
  const chartOnly = { slideIndices: [1], diagramSlideIndex: undefined };
  const unformattedChartRef = { ...legacyRef, digest: structureRef.digest };
  for (const invalid of [
    { ...structureRef, digest: "a".repeat(64) },
    unformattedChartRef,
    { ...legacyRef, format },
    peerRef,
    foreignRef,
  ]) {
    await expect(
      save({ templateStructure: invalid, templateSections: undefined, templatePolls: undefined }),
    ).rejects.toMatchObject({ code: "TEMPLATE_STRUCTURE_UNAVAILABLE" });
  }
  await expect(save({ ...chartOnly, templateStructure: legacyRef })).rejects.toMatchObject({
    code: "TEMPLATE_STRUCTURE_UNAVAILABLE",
  });
  await expect(save({ ...chartOnly, chartSlideIndex: undefined })).rejects.toMatchObject({
    code: "TEMPLATE_STRUCTURE_UNAVAILABLE",
  });
  expect(await f.presentations.listPresentations(workspaceId)).toHaveLength(2);

  const { presentation, status } = await save();
  expect(status).toBe("created");
  const { draft } = presentation;
  const approvedChart = {
    kind: "content",
    speakerNotes: "Private cue for Information desk",
    citations: expect.arrayContaining([
      {
        locator: "Visitor guide wait times",
        excerpt: "Category | Wait (minutes)\nNorth | 8.5\nSouth | 12",
      },
    ]),
    sourceDisclosure: { provider: "ollama", model: "local-fixture" },
    scene: {
      nodes: [
        { type: "text", role: "title", text: "Information desk", frame: chartFrames.title },
        {
          type: "text",
          role: "body",
          text: "The information desk is next to the door.",
          frame: chartFrames.body,
        },
        {
          type: "chart",
          chartType: "bar",
          categories: ["North", "South"],
          series: [{ name: "Wait (minutes)", values: [8.5, 12] }],
          frame: chartFrames.chart,
        },
      ],
    },
  };
  const approvedPoll = {
    kind: "question",
    question: { prompt: "Which service would you try first?", timeLimitSeconds: 45 },
  };
  expect(draft.blocks).toMatchObject([
    {
      kind: "content",
      scene: { nodes: expect.arrayContaining([expect.objectContaining({ type: "connector" })]) },
    },
    approvedChart,
    approvedPoll,
    {
      kind: "content",
      scene: { nodes: [{ frame: textFrames.title }, { frame: textFrames.body }] },
    },
  ]);
  expect(draft.sections).toMatchObject([{ blockIds: [draft.blocks[1]!.id, draft.blocks[2]!.id] }]);
  const draftJson = JSON.stringify(draft);
  for (const privateValue of [
    privateContent,
    structureRef.id,
    structureRef.digest,
    ...privateValues,
  ])
    expect(draftJson).not.toContain(String(privateValue));
  expect(await f.presentations.listPresentationHistory(workspaceId, presentation.id)).toMatchObject(
    [{ revision: 0, draft }],
  );

  const chartOnlySave = await save({ ...chartOnly, creationRequestId: randomUUID() });
  expect(chartOnlySave.status).toBe("created");
  expect(chartOnlySave.presentation.draft.blocks).toMatchObject([approvedChart, approvedPoll]);

  await expect(save({ templateStructure: legacyRef })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(save({ templateStructure: unformattedChartRef })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  expect(await f.presentations.deletePrivatePresentationTemplate(scope, structureRef.id)).toBe(
    true,
  );
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "TEMPLATE_STRUCTURE_UNAVAILABLE",
  });
  await expect(f.jobs.cancel(f.job, new Date())).resolves.toBeTruthy();
  await expect(save({ slideIndices: [0, 1, 2], allowNewCreation: false })).resolves.toEqual({
    status: "duplicate",
    presentation,
  });
  return { intent, presentationId: presentation.id };
}

export async function expectSourcePresentationBriefTemplateFills(repository: Repository) {
  const f = await sourcePresentationBriefFixture(repository, { withChart: true });
  await f.complete();
  const scope = { workspaceId: f.actor.workspaceId, actorId: f.actor.userId };
  const frame = { x: 7, y: 76, width: 86, height: 15 };
  const marker = "{{Facilitator reminder}}";
  const record = f.record();
  record.draft.blocks = [true, false, true].map((includePlaceholder) => {
    const block = f.record().draft.blocks[0]!;
    if (block.kind !== "content" || !block.scene) throw new Error("Expected native content");
    const body = block.scene.nodes.find((node) => node.type === "text" && node.role === "body");
    if (body?.type !== "text") throw new Error("Expected a body frame");
    body.frame.height = 34;
    if (includePlaceholder) {
      const id = randomUUID();
      block.scene.nodes.push({ id, type: "text", role: "body", text: marker, frame });
      block.scene.readingOrder.push(id);
    }
    return block;
  });
  const source = await f.presentations.createPresentation(record);
  const { template } = await f.presentations.savePrivatePresentationTemplate({
    ...scope,
    id: randomUUID(),
    sourceId: source.id,
    sourceRevision: source.draftRevision,
  });
  const structure = privatePresentationTemplateStructure(template.draft);
  if (!structure) throw new Error("Expected template structure");
  const templateStructure = {
    id: template.id,
    digest: privatePresentationTemplateStructureDigest(structure),
  };
  const templateFills = [
    { slideIndex: 2, text: "Hand out the library map." },
    { slideIndex: 0, text: "Meet by the main entrance." },
  ];
  const intent = { ...f.intent, slideIndices: [2, 1, 0], templateStructure, templateFills };
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...intent, ...overrides });
  await expect(
    save({ templateFills: [{ ...templateFills[0]!, slideIndex: 1 }] }),
  ).rejects.toMatchObject({ code: "TEMPLATE_STRUCTURE_UNAVAILABLE" });
  await expect(save({ creationRequestId: randomUUID(), chartSlideIndex: 0 })).rejects.toMatchObject(
    {
      code: "SOURCE_CONFLICT",
    },
  );
  await expect(
    save({ templateStructure: { ...templateStructure, digest: "a".repeat(64) } }),
  ).rejects.toMatchObject({ code: "TEMPLATE_STRUCTURE_UNAVAILABLE" });
  expect(await f.presentations.listPresentations(scope.workspaceId)).toHaveLength(1);

  const { presentation, status } = await save();
  expect(status).toBe("created");
  for (const { slideIndex, text } of templateFills) {
    const slide = f.output.presentationProposal!.slides[slideIndex]!;
    expect(presentation.draft.blocks[slideIndex]).toMatchObject({
      kind: "content",
      citations: [{ locator: slide.citations[0]!.locator, excerpt: slide.body }],
      scene: {
        nodes: [
          { type: "text", role: "title", text: slide.title },
          { type: "text", role: "body", text: slide.body },
          { type: "text", role: "body", text, frame },
        ],
      },
    });
  }
  expect(JSON.stringify(presentation.draft)).not.toContain(marker);
  const audits = (await repository.listAuditEvents(scope.workspaceId, null, 100)).filter(
    ({ targetId }) => targetId === presentation.id,
  );
  expect(audits).toMatchObject([
    { action: "presentation.create", metadata: { source: "source_presentation_brief" } },
  ]);
  for (const { text } of templateFills) expect(JSON.stringify(audits)).not.toContain(text);
  await expect(
    save({
      templateFills: [{ ...templateFills[0]!, text: "Changed reminder" }, templateFills[1]!],
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await f.presentations.deletePrivatePresentationTemplate(scope, template.id)).toBe(true);
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "TEMPLATE_STRUCTURE_UNAVAILABLE",
  });
  await expect(
    save({ templateFills: templateFills.toReversed(), allowNewCreation: false }),
  ).resolves.toEqual({ status: "duplicate", presentation });
  return { intent, presentationId: presentation.id };
}

export async function expectSourcePresentationBriefTemplateDiagramStructure(
  repository: Repository,
) {
  const f = await sourcePresentationBriefFixture(repository, { withDiagram: true });
  await f.complete();
  const { workspaceId, userId: actorId } = f.actor;
  const scope = { workspaceId, actorId };
  const proposal = f.output.presentationProposal!;
  const approvedDiagram = proposal.slides[0]!.diagram!;
  const privateLabel = "Private template sequence step";
  const frames = {
    title: { x: 12, y: 8, width: 72, height: 12 },
    body: { x: 12, y: 26, width: 33, height: 56 },
  };
  const steps = [
    { x: 55, y: 27, width: 33, height: 12 },
    { x: 55, y: 47, width: 33, height: 12 },
    { x: 55, y: 67, width: 33, height: 12 },
  ];
  const format = "diagram" as const;
  const anchors = { from: "right", to: "left" } as const;
  const expectedStructure = {
    slots: [{ ...frames, diagram: { steps: steps.slice(0, 2), connectors: [anchors] } }],
  };
  const expectedDigest = createHash("sha256")
    .update(
      stablePlatformJson(["private-presentation-template-diagram-structure-v1", expectedStructure]),
    )
    .digest("hex");
  expect(privatePresentationTemplateStructureDigest(expectedStructure, format)).toBe(
    expectedDigest,
  );

  const peer = await assistanceIdentity(repository);
  await summaryMember(repository, f.actor, peer, "editor");
  await summaryMember(repository, peer, f.actor, "editor");
  const saveTemplate = async ({ workspaceId, actorId }: typeof scope, stepCount: number) => {
    const templateProposal = structuredClone(proposal);
    const templateSlide = templateProposal.slides[0]!;
    const diagram = {
      ...approvedDiagram,
      quote: steps
        .slice(0, stepCount)
        .map((_, index) => `${index + 1}. ${privateLabel} ${index + 1}`)
        .join("\n"),
    };
    templateSlide.diagram = diagram;
    templateSlide.citations = [diagram];
    const draft = createSourcePresentationBriefDraft(
      f.output.brief,
      templateProposal,
      [0],
      randomUUID,
      [],
      undefined,
      0,
    );
    const block = draft.blocks[0]!;
    if (block.kind !== "content" || !block.scene) throw new Error("Expected native diagram");
    draft.title = block.speakerNotes = privateLabel;
    let step = 0;
    for (const node of block.scene.nodes) {
      if (node.type === "text") {
        node.frame = frames[node.role];
        node.text = privateLabel;
      } else if (node.type === "shape") {
        node.frame = steps[step++]!;
      } else if (node.type === "connector") {
        node.from.anchor = anchors.from;
        node.to.anchor = anchors.to;
      }
    }
    const source = await f.presentations.createPresentation({
      ...f.record({ ...f.actor, workspaceId, userId: actorId }),
      title: draft.title,
      draft,
      draftSchemaVersion: draft.schemaVersion,
    });
    const { template } = await f.presentations.savePrivatePresentationTemplate({
      workspaceId,
      actorId,
      id: randomUUID(),
      sourceId: source.id,
      sourceRevision: source.draftRevision,
    });
    const structure = privatePresentationTemplateStructure(template.draft, format);
    if (!structure) throw new Error("Expected reusable diagram layout");
    if (stepCount === 2) expect(structure).toEqual(expectedStructure);
    return {
      ref: {
        id: template.id,
        digest: privatePresentationTemplateStructureDigest(structure, format),
        format,
      },
      privateIds: [block.id, ...block.scene.nodes.map(({ id }) => id)],
    };
  };
  const { ref, privateIds } = await saveTemplate(scope, 2);
  const wrongSteps = (await saveTemplate(scope, 3)).ref;
  const peerRef = (await saveTemplate({ workspaceId, actorId: peer.userId }, 2)).ref;
  const foreignRef = (await saveTemplate({ workspaceId: peer.workspaceId, actorId }, 2)).ref;
  expect(peerRef.digest).toBe(ref.digest);
  expect(foreignRef.digest).toBe(ref.digest);
  const intent: PresentationBriefCreation = {
    ...f.intent,
    slideIndices: [0],
    diagramSlideIndex: 0,
    templateStructure: ref,
  };
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...intent, ...overrides });
  const chartRef = { ...ref, format: "chart" as const };
  const legacyRef = { id: ref.id, digest: ref.digest };
  for (const templateStructure of [
    { ...ref, digest: "a".repeat(64) },
    chartRef,
    legacyRef,
    wrongSteps,
    peerRef,
    foreignRef,
  ]) {
    await expect(save({ templateStructure })).rejects.toMatchObject({
      code: "TEMPLATE_STRUCTURE_UNAVAILABLE",
    });
  }
  await expect(save({ diagramSlideIndex: undefined })).rejects.toMatchObject({
    code: "TEMPLATE_STRUCTURE_UNAVAILABLE",
  });
  expect(await f.presentations.listPresentations(workspaceId)).toHaveLength(3);

  const { presentation, status } = await save();
  expect(status).toBe("created");
  const { draft } = presentation;
  const block = draft.blocks[0]!;
  if (block.kind !== "content" || !block.scene) throw new Error("Expected reviewed diagram");
  const [, , firstStep, connector, secondStep] = block.scene.nodes;
  expect(block).toMatchObject({
    speakerNotes: proposal.slides[0]!.speakerNotes,
    citations: [...proposal.slides[0]!.citations, approvedDiagram].map(({ locator, quote }) => ({
      locator,
      excerpt: quote,
    })),
    sourceDisclosure: { provider: proposal.provider, model: proposal.model },
    scene: {
      nodes: [
        { type: "text", role: "title", text: proposal.slides[0]!.title, frame: frames.title },
        { type: "text", role: "body", text: proposal.slides[0]!.body, frame: frames.body },
        { type: "shape", label: "Pick up a library card", frame: steps[0] },
        {
          type: "connector",
          from: { nodeId: firstStep!.id, anchor: anchors.from },
          to: { nodeId: secondStep!.id, anchor: anchors.to },
          label: "",
        },
        { type: "shape", label: "Check in at the desk", frame: steps[1] },
      ],
    },
  });
  expect(new Set([firstStep!.id, connector!.id, secondStep!.id]).size).toBe(3);
  expect(block.scene.readingOrder).toEqual(block.scene.nodes.map(({ id }) => id));
  const draftJson = JSON.stringify(draft);
  for (const privateValue of [privateLabel, ref.id, ref.digest, ...privateIds]) {
    expect(draftJson).not.toContain(privateValue);
  }
  expect(await f.presentations.listPresentationHistory(workspaceId, presentation.id)).toMatchObject(
    [{ revision: 0, draft }],
  );

  await expect(save({ templateStructure: chartRef })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(save({ diagramSlideIndex: undefined })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(save({ actorId: peer.userId, allowNewCreation: false })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  expect(await f.presentations.deletePrivatePresentationTemplate(scope, ref.id)).toBe(true);
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "TEMPLATE_STRUCTURE_UNAVAILABLE",
  });
  await expect(f.jobs.cancel(f.job, new Date())).resolves.toBeTruthy();
  await expect(save({ allowNewCreation: false })).resolves.toEqual({
    status: "duplicate",
    presentation,
  });
  return { intent, presentationId: presentation.id };
}

export async function expectSourcePresentationBriefTemplateSections(repository: Repository) {
  const f = await sourcePresentationBriefFixture(repository, {
    withInteractions: true,
    withChart: true,
  });
  await f.complete();
  const { workspaceId, userId: actorId } = f.actor;
  const scope = { workspaceId, actorId };
  const otherEditor = await assistanceIdentity(repository);
  await summaryMember(repository, f.actor, otherEditor, "editor");
  await summaryMember(repository, otherEditor, f.actor, "editor");
  const privateSectionTitle = "Private template section";
  const privateSlideTitle = "Private template slide";
  const saveTemplate = async ({ workspaceId, actorId }: typeof scope) => {
    const record = f.record({ ...f.actor, workspaceId, userId: actorId });
    const blocks = [
      record.draft.blocks[0]!,
      f.record().draft.blocks[0]!,
      f.record().draft.blocks[0]!,
    ];
    const sections = [
      { id: randomUUID(), title: privateSectionTitle, blockIds: [blocks[0]!.id] },
      { id: randomUUID(), title: privateSectionTitle, blockIds: [blocks[2]!.id] },
    ];
    record.draftSchemaVersion = record.draft.schemaVersion = 12;
    record.draft.blocks = blocks;
    record.draft.sections = sections;
    for (const block of blocks) {
      if (block.kind !== "content" || !block.scene) throw new Error("Expected native content");
      for (const node of block.scene.nodes) if (node.type === "text") node.text = privateSlideTitle;
    }
    const source = await f.presentations.createPresentation(record);
    const { template } = await f.presentations.savePrivatePresentationTemplate({
      workspaceId,
      actorId,
      id: randomUUID(),
      sourceId: source.id,
      sourceRevision: source.draftRevision,
    });
    const grouping = privatePresentationTemplateSections(template.draft);
    if (!grouping) throw new Error("Expected reusable template sections");
    expect(grouping).toEqual({ slots: [0, null, 1] });
    return {
      pin: { id: template.id, digest: privatePresentationTemplateSectionsDigest(grouping) },
      sections,
    };
  };
  const { sections, pin: templateSections } = await saveTemplate(scope);
  const foreignActor = await saveTemplate({ workspaceId, actorId: otherEditor.userId });
  const foreignWorkspace = await saveTemplate({ workspaceId: otherEditor.workspaceId, actorId });
  expect(foreignActor.pin.digest).toBe(templateSections.digest);
  expect(foreignWorkspace.pin.digest).toBe(templateSections.digest);
  const staleSections = { ...templateSections, digest: "a".repeat(64) };
  const intent: PresentationBriefCreation = {
    ...f.intent,
    slideIndices: [2, 1, 0],
    interactionIndices: [1, 2],
    chartSlideIndex: 0,
    templateSections,
  };
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...intent, ...overrides });
  for (const invalid of [staleSections, foreignActor.pin, foreignWorkspace.pin]) {
    await expect(save({ templateSections: invalid })).rejects.toMatchObject({
      code: "TEMPLATE_SECTIONS_UNAVAILABLE",
    });
  }
  await expect(
    save({ slideIndices: [1], interactionIndices: [1], chartSlideIndex: undefined }),
  ).rejects.toMatchObject({ code: "TEMPLATE_SECTIONS_UNAVAILABLE" });
  await expect(save({ allowNewCreation: false })).rejects.toMatchObject({ code: "UNAVAILABLE" });
  expect(await f.presentations.listPresentations(workspaceId)).toHaveLength(2);
  const admissions = await repository.countAuthoringJobsSince(workspaceId, new Date(0));

  const result = await Promise.all([save(), save({ slideIndices: [0, 1, 2] })]);
  const [{ presentation }] = result;
  expect(result.map(({ status }) => status).sort()).toEqual(["created", "duplicate"]);
  expect(result[1].presentation).toEqual(presentation);
  const { draft } = presentation;
  expect(draft.blocks.map(({ kind }) => kind)).toEqual([
    "content",
    "content",
    "question",
    "content",
    "question",
  ]);
  expect(draft.blocks[0]).toMatchObject({
    scene: { nodes: expect.arrayContaining([expect.objectContaining({ type: "chart" })]) },
  });
  expect(draft.sections?.map(({ blockIds }) => blockIds)).toEqual([
    [draft.blocks[0]!.id],
    [draft.blocks[3]!.id, draft.blocks[4]!.id],
  ]);
  const draftJson = JSON.stringify(draft);
  for (const privateValue of [
    templateSections.id,
    privateSectionTitle,
    privateSlideTitle,
    ...sections.map(({ id }) => id),
  ])
    expect(draftJson).not.toContain(privateValue);
  const chartOnly = await save({
    creationRequestId: randomUUID(),
    slideIndices: [0],
    interactionIndices: [],
  });
  expect(chartOnly.presentation.draft.sections).toMatchObject([
    { blockIds: [chartOnly.presentation.draft.blocks[0]!.id] },
  ]);
  expect(chartOnly.presentation.draft.sections?.[0]?.id).not.toBe(draft.sections?.[0]?.id);
  expect(await repository.countAuthoringJobsSince(workspaceId, new Date(0))).toBe(admissions);
  expect(await f.presentations.listPresentationHistory(workspaceId, presentation.id)).toMatchObject(
    [{ revision: 0, draft }],
  );

  await expect(save({ templateSections: undefined })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(save({ templateSections: staleSections })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  expect(await f.presentations.deletePrivatePresentationTemplate(scope, templateSections.id)).toBe(
    true,
  );
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "TEMPLATE_SECTIONS_UNAVAILABLE",
  });
  await expect(f.jobs.cancel(f.job, new Date())).resolves.toBeTruthy();
  await expect(save({ allowNewCreation: false })).resolves.toEqual({
    status: "duplicate",
    presentation,
  });
  await expect(
    save({ actorId: otherEditor.userId, allowNewCreation: false }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await repository.deleteUserIdentity(actorId);
  await expect(save({ allowNewCreation: false })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  return { intent, presentationId: presentation.id };
}

export async function expectSourcePresentationBriefTemplatePolls(repository: Repository) {
  const f = await sourcePresentationBriefFixture(repository, { withInteractions: true });
  await f.complete();
  const { workspaceId, userId: actorId } = f.actor;
  const scope = { workspaceId, actorId };
  const peer = await assistanceIdentity(repository);
  await summaryMember(repository, f.actor, peer, "editor");
  await summaryMember(repository, peer, f.actor, "editor");
  const privatePrompt = "Template-only poll prompt";
  const privateChoices = ["Template option A", "Template option B", "Template option C"];
  const saveTemplate = async ({ workspaceId, actorId }: typeof scope) => {
    const record = f.record({ ...f.actor, workspaceId, userId: actorId });
    const draft = createSourcePresentationBriefDraft(
      f.output.brief,
      f.output.presentationProposal!,
      [0, 1, 2],
      randomUUID,
      [1, 2],
    );
    for (const [blockIndex, choiceCount] of [
      [2, 2],
      [4, 3],
    ] as const) {
      const block = draft.blocks[blockIndex];
      if (block?.kind !== "question" || block.question.type !== "poll")
        throw new Error("Expected a template poll");
      block.question.prompt = privatePrompt;
      block.question.choices = privateChoices
        .slice(0, choiceCount)
        .map((label) => ({ id: randomUUID(), label, isCorrect: false }));
      block.question.timeLimitSeconds = 45;
    }
    const source = await f.presentations.createPresentation({
      ...record,
      draft,
      draftSchemaVersion: draft.schemaVersion,
    });
    const { template } = await f.presentations.savePrivatePresentationTemplate({
      workspaceId,
      actorId,
      id: randomUUID(),
      sourceId: source.id,
      sourceRevision: source.draftRevision,
    });
    const polls = privatePresentationTemplatePolls(template.draft);
    expect(polls).toEqual({
      slots: [
        null,
        { choiceCount: 2, timeLimitSeconds: 45 },
        { choiceCount: 3, timeLimitSeconds: 45 },
      ],
    });
    if (!polls) throw new Error("Expected reusable template polls");
    return {
      pin: { id: template.id, digest: privatePresentationTemplatePollsDigest(polls) },
      draft,
    };
  };
  const { pin: templatePolls, draft: templateDraft } = await saveTemplate(scope);
  const foreignActor = await saveTemplate({ workspaceId, actorId: peer.userId });
  const foreignWorkspace = await saveTemplate({ workspaceId: peer.workspaceId, actorId });
  expect(foreignActor.pin.digest).toBe(templatePolls.digest);
  expect(foreignWorkspace.pin.digest).toBe(templatePolls.digest);
  const stalePolls = { ...templatePolls, digest: "a".repeat(64) };
  const intent: PresentationBriefCreation = {
    ...f.intent,
    interactionIndices: [2, 1],
    templatePolls,
  };
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...intent, ...overrides });
  const admissions = await repository.countAuthoringJobsSince(workspaceId, new Date(0));
  for (const templatePolls of [
    stalePolls,
    foreignActor.pin,
    foreignWorkspace.pin,
    { ...stalePolls, id: randomUUID() },
  ]) {
    await expect(save({ templatePolls })).rejects.toMatchObject({
      code: "TEMPLATE_POLLS_UNAVAILABLE",
    });
  }
  for (const interactionIndices of [[], [2]]) {
    await expect(save({ interactionIndices })).rejects.toMatchObject({
      code: "TEMPLATE_POLLS_UNAVAILABLE",
    });
  }
  await expect(
    save({ proposalRevision: "0".repeat(64), templatePolls: stalePolls }),
  ).rejects.toMatchObject({
    code: "SOURCE_CONFLICT",
  });
  await expect(save({ allowNewCreation: false, templatePolls: stalePolls })).rejects.toMatchObject({
    code: "UNAVAILABLE",
  });
  expect(await f.presentations.listPresentations(workspaceId)).toHaveLength(2);

  const [first, second] = await Promise.all([
    save(),
    save({ slideIndices: [1, 2], interactionIndices: [1, 2] }),
  ]);
  const { presentation } = first;
  expect([first.status, second.status].sort()).toEqual(["created", "duplicate"]);
  expect(second.presentation).toEqual(presentation);
  const poll = (prompt: string, labels: string[], timeLimitSeconds: number) => ({
    kind: "question",
    question: {
      type: "poll",
      prompt,
      choices: labels.map((label) => ({ label, isCorrect: false })),
      timeLimitSeconds,
      purpose: "opinion",
      maxSelections: 1,
      delivery: "main",
      confidence: "off",
      basePoints: 0,
    },
  });
  expect(presentation.draft.blocks).toMatchObject([
    { kind: "content" },
    poll("Which service would you try first?", ["Book loans", "Printing"], 45),
    { kind: "content" },
    poll("Which notices interest you most?", ["Events", "New books"], 20),
  ]);
  const draftJson = JSON.stringify(presentation.draft);
  for (const privateValue of [
    templatePolls.id,
    templatePolls.digest,
    privatePrompt,
    ...privateChoices,
    ...templateDraft.blocks.flatMap((block) =>
      block.kind === "question" && block.question.type === "poll"
        ? [block.id, block.question.id, ...block.question.choices.map(({ id }) => id)]
        : [block.id],
    ),
  ])
    expect(draftJson).not.toContain(privateValue);
  expect(await repository.countAuthoringJobsSince(workspaceId, new Date(0))).toBe(admissions);
  expect(await f.presentations.listPresentationHistory(workspaceId, presentation.id)).toMatchObject(
    [{ revision: 0, draft: presentation.draft }],
  );

  await expect(save({ templatePolls: undefined })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(save({ templatePolls: stalePolls })).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await f.presentations.deletePrivatePresentationTemplate(scope, templatePolls.id)).toBe(
    true,
  );
  await expect(save({ creationRequestId: randomUUID() })).rejects.toMatchObject({
    code: "TEMPLATE_POLLS_UNAVAILABLE",
  });
  await expect(f.jobs.cancel(f.job, new Date())).resolves.toBeTruthy();
  await expect(save({ allowNewCreation: false })).resolves.toEqual({
    status: "duplicate",
    presentation,
  });
  await expect(save({ actorId: peer.userId, allowNewCreation: false })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  return { intent, presentationId: presentation.id };
}

export async function expectSourcePresentationBriefInsertion(repository: Repository) {
  const f = await sourcePresentationBriefFixture(repository);
  const target = f.record();
  const first = target.draft.blocks[0]!;
  const last = f.record().draft.blocks[0]!;
  if (last.kind !== "content") throw new Error("Expected an existing content slide");
  const mediaId = randomUUID();
  await repository.createMediaAsset({
    id: mediaId,
    workspaceId: f.actor.workspaceId,
    objectKey: `media/${f.actor.workspaceId}/${mediaId}.png`,
    mimeType: "image/png",
    sizeBytes: 10,
    scanStatus: "clean",
    altText: "Existing diagram",
    createdAt: new Date(),
  });
  delete last.scene;
  last.mediaId = mediaId;
  last.mediaAlt = "Existing diagram";
  last.textElements = [
    {
      id: "diagram-title",
      role: "title",
      text: "Existing diagram",
      region: "top_center",
      order: 0,
    },
  ];
  target.draft.blocks.push(last);
  await f.presentations.createPresentation(target);
  const intent: PresentationBriefInsertion = {
    ...f.review,
    presentationId: target.id,
    mutationId: randomUUID(),
    expectedRevision: target.draftRevision,
    afterBlockId: first.id,
  };
  const insert = (overrides: Partial<typeof intent> = {}) =>
    f.presentations.insertPresentationBriefProposal({ ...intent, ...overrides });

  await expect(insert()).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
  await f.complete();
  await expect(insert({ sessionId: randomUUID() })).rejects.toMatchObject({
    code: "SOURCE_NOT_FOUND",
  });
  await expect(insert({ proposalRevision: "d".repeat(64) })).rejects.toMatchObject({
    code: "SOURCE_CONFLICT",
  });
  await expect(insert({ slideIndices: [0, 0] })).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
  await expect(insert({ afterBlockId: randomUUID() })).rejects.toMatchObject({
    code: "INSERTION_ANCHOR_NOT_FOUND",
  });
  await expect(insert({ workspaceId: randomUUID() })).rejects.toMatchObject({
    code: "UNAUTHORIZED",
  });
  await expect(insert({ presentationId: randomUUID() })).resolves.toBeNull();
  const editor = await assistanceIdentity(repository);
  const editorSessionId = randomUUID();
  await summaryMember(repository, f.actor, editor, "editor");
  await repository.createCreatorSession({
    id: editorSessionId,
    userId: editor.userId,
    activeWorkspaceId: f.actor.workspaceId,
    tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() + 60_000),
  });
  await expect(
    insert({ actorId: editor.userId, sessionId: editorSessionId }),
  ).rejects.toMatchObject({
    code: "BRIEF_PROPOSAL_UNAVAILABLE",
  });

  const [saved, replay] = await Promise.all([insert(), insert({ slideIndices: [1, 2] })]);
  expect(saved).toEqual(replay);
  await expect(insert({ interactionIndices: [] })).resolves.toEqual(saved);
  expect(saved).toMatchObject({
    id: target.id,
    draftRevision: 1,
    title: target.title,
    description: target.description,
    currentVersionId: null,
    draft: {
      blocks: [
        first,
        {
          kind: "content",
          speakerNotes: "Private cue for Information desk",
          citations: [
            { locator: "Visitor guide", excerpt: "The information desk is next to the door." },
          ],
          scene: { nodes: [{ text: "Information desk", lang: "en" }, { lang: "en" }] },
        },
        {
          kind: "content",
          speakerNotes: "Private cue for Notices",
          scene: { nodes: [{ text: "Notices" }, { text: "Notices are on the east wall." }] },
        },
        last,
      ],
    },
  });
  await expect(insert({ afterBlockId: null })).rejects.toMatchObject({
    name: "PresentationMutationConflictError",
  });
  await expect(insert({ mutationId: randomUUID() })).rejects.toMatchObject({
    name: "PresentationDraftConflictError",
  });

  const competing = await Promise.allSettled(
    [randomUUID(), randomUUID()].map((mutationId) =>
      insert({ mutationId, expectedRevision: 1, afterBlockId: null, slideIndices: [0] }),
    ),
  );
  const front = competing.find((result) => result.status === "fulfilled")?.value;
  expect(competing.find((result) => result.status === "rejected")?.reason).toMatchObject({
    name: "PresentationDraftConflictError",
  });
  expect(front?.draft.blocks[0]).toMatchObject({
    speakerNotes: "Private cue for Morning entrance",
  });
  expect(front?.draft.blocks.slice(1)).toEqual(saved?.draft.blocks);
  expect(await repository.listMediaReferences(f.actor.workspaceId, mediaId)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ ownerType: "presentation_draft", ownerId: target.id }),
    ]),
  );
  expect(await f.presentations.listPresentations(f.actor.workspaceId)).toHaveLength(1);
  const full = f.record();
  full.draft.blocks = Array.from({ length: 199 }, () => f.record().draft.blocks[0]!);
  await f.presentations.createPresentation(full);
  const fullAttempt = { presentationId: full.id, mutationId: randomUUID(), afterBlockId: null };
  await expect(insert(fullAttempt)).rejects.toMatchObject({ code: "INSERTION_LIMIT" });
  expect(await f.presentations.getPresentation(f.actor.workspaceId, full.id)).toMatchObject({
    draftRevision: 0,
  });
  await f.presentations.archivePresentation(f.actor.workspaceId, full.id, true);
  await expect(insert(fullAttempt)).rejects.toMatchObject({ name: "PresentationArchivedError" });
  await f.jobs.cancel(f.job, new Date());
  const refreshedSessionId = randomUUID();
  await repository.createCreatorSession({
    id: refreshedSessionId,
    userId: f.actor.userId,
    activeWorkspaceId: f.actor.workspaceId,
    tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() + 60_000),
  });
  await expect(insert({ allowNewCreation: false, sessionId: refreshedSessionId })).resolves.toEqual(
    front,
  );
  await expect(
    insert({ actorId: editor.userId, sessionId: editorSessionId }),
  ).rejects.toMatchObject({
    name: "PresentationMutationConflictError",
  });
  await expect(insert({ mutationId: randomUUID(), expectedRevision: 2 })).rejects.toMatchObject({
    code: "BRIEF_PROPOSAL_UNAVAILABLE",
  });
  const archived = await f.presentations.archivePresentation(f.actor.workspaceId, target.id, true);
  expect(archived).toMatchObject({ status: "archived", draftRevision: 2, draft: front?.draft });
  await expect(insert({ allowNewCreation: false, sessionId: refreshedSessionId })).resolves.toEqual(
    archived,
  );
  await expect(insert({ afterBlockId: null })).rejects.toMatchObject({
    name: "PresentationMutationConflictError",
  });
  await expect(insert({ mutationId: randomUUID(), expectedRevision: 2 })).rejects.toMatchObject({
    name: "PresentationArchivedError",
  });
  expect(await f.presentations.getPresentation(f.actor.workspaceId, target.id)).toEqual(archived);
  expect(
    await f.presentations.listPresentationHistory(f.actor.workspaceId, target.id),
  ).toMatchObject([{ revision: 2 }, { revision: 1 }, { revision: 0 }]);
  const insertionAudits = (await repository.listAuditEvents(f.actor.workspaceId, null, 100)).filter(
    ({ targetId, action }) =>
      targetId === target.id && action === "presentation.source_brief.insert",
  );
  expect(insertionAudits).toHaveLength(2);
  expect(insertionAudits.map(({ metadata }) => metadata)).toEqual(
    expect.arrayContaining([{ count: 1 }, { count: 2 }]),
  );
  return { intent };
}

export async function expectSourcePresentationBriefInteractionApproval(repository: Repository) {
  const f = await sourcePresentationBriefFixture(repository, { withInteractions: true });
  await f.complete();
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...f.intent, ...overrides });
  const target = await f.presentations.createPresentation(f.record());
  const first = target.draft.blocks[0]!;
  const intent: PresentationBriefInsertion = {
    ...f.review,
    presentationId: target.id,
    mutationId: randomUUID(),
    expectedRevision: 0,
    afterBlockId: first.id,
  };
  const insert = (overrides: Partial<PresentationBriefInsertion> = {}) =>
    f.presentations.insertPresentationBriefProposal({ ...intent, ...overrides });

  for (const invalid of [
    { slideIndices: [0], interactionIndices: [0] },
    { slideIndices: [1], interactionIndices: [2] },
    { interactionIndices: [2, 2] },
  ]) {
    await expect(save(invalid)).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
    await expect(insert(invalid)).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
  }
  const contentOnly = await save({ creationRequestId: randomUUID() });
  expect(contentOnly.presentation.draft.blocks.map(({ kind }) => kind)).toEqual([
    "content",
    "content",
  ]);
  await expect(
    insert({
      presentationId: contentOnly.presentation.id,
      mutationId: randomUUID(),
      afterBlockId: null,
    }),
  ).resolves.toMatchObject({
    draft: { blocks: Array.from({ length: 4 }, () => ({ kind: "content" })) },
  });

  const [created, duplicate] = await Promise.all([
    save({ interactionIndices: [2, 1] }),
    save({ slideIndices: [1, 2], interactionIndices: [1, 2] }),
  ]);
  expect([created.status, duplicate.status].sort()).toEqual(["created", "duplicate"]);
  expect(created.presentation.draft).toEqual(duplicate.presentation.draft);
  await expect(save({ interactionIndices: [2] })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(save()).rejects.toMatchObject({ code: "CONFLICT" });

  const poll = (prompt: string, labels: string[]) => ({
    kind: "question",
    question: {
      type: "poll",
      prompt,
      purpose: "opinion",
      basePoints: 0,
      maxSelections: 1,
      choices: labels.map((label) => ({ label, isCorrect: false })),
    },
  });
  const blocks = [
    { kind: "content", speakerNotes: "Private cue for Information desk" },
    poll("Which service would you try first?", ["Book loans", "Printing"]),
    { kind: "content", speakerNotes: "Private cue for Notices" },
    poll("Which notices interest you most?", ["Events", "New books"]),
  ];
  expect(created.presentation.draft.blocks).toMatchObject(blocks);

  const [inserted, replay] = await Promise.all([
    insert({ interactionIndices: [2, 1] }),
    insert({ slideIndices: [1, 2], interactionIndices: [1, 2] }),
  ]);
  expect(inserted).toEqual(replay);
  expect(inserted).toMatchObject({ draftRevision: 1, draft: { blocks: [first, ...blocks] } });
  await expect(insert({ interactionIndices: [2] })).rejects.toMatchObject({
    name: "PresentationMutationConflictError",
  });
  await expect(insert()).rejects.toMatchObject({ name: "PresentationMutationConflictError" });
  expect(
    (await repository.listAuditEvents(f.actor.workspaceId, null, 100)).filter(
      ({ targetId, action }) =>
        targetId === target.id && action === "presentation.source_brief.insert",
    ),
  ).toMatchObject([{ metadata: { count: 4 } }]);

  const nearlyFull = f.record();
  nearlyFull.draft.blocks = Array.from({ length: 198 }, () => f.record().draft.blocks[0]!);
  await f.presentations.createPresentation(nearlyFull);
  const capacity = {
    presentationId: nearlyFull.id,
    afterBlockId: null,
    mutationId: randomUUID(),
    slideIndices: [1, 2],
    interactionIndices: [2],
  };
  await expect(insert(capacity)).rejects.toMatchObject({ code: "INSERTION_LIMIT" });
  expect(await f.presentations.getPresentation(f.actor.workspaceId, nearlyFull.id)).toMatchObject({
    draftRevision: 0,
  });
  const atLimit = await insert({ ...capacity, slideIndices: [2] });
  expect(atLimit?.draft.blocks).toHaveLength(200);
  expect(atLimit?.draft.blocks.slice(0, 2)).toMatchObject(blocks.slice(2));

  await f.jobs.cancel(f.job, new Date());
  await expect(
    save({ creationRequestId: randomUUID(), interactionIndices: [1, 2] }),
  ).rejects.toMatchObject({ code: "BRIEF_PROPOSAL_UNAVAILABLE" });
  await expect(
    insert({ mutationId: randomUUID(), expectedRevision: 1, interactionIndices: [1, 2] }),
  ).rejects.toMatchObject({ code: "BRIEF_PROPOSAL_UNAVAILABLE" });
  await expect(
    save({ interactionIndices: [1, 2], allowNewCreation: false }),
  ).resolves.toMatchObject({
    status: "duplicate",
    presentation: { id: created.presentation.id },
  });
  await expect(insert({ interactionIndices: [1, 2], allowNewCreation: false })).resolves.toEqual(
    inserted,
  );
}

export async function expectSourcePresentationBriefChartApproval(repository: Repository) {
  const f = await sourcePresentationBriefFixture(repository, {
    withChart: true,
    withInteractions: true,
  });
  for (const invalid of [
    { presentationBrief: undefined },
    { briefOnly: true as const, excerpts: [] },
    { excerpts: f.job.payload.excerpts.slice(0, 1) },
    { presentationChartSourceIds: [f.job.payload.excerpts[0]!.id] },
  ]) {
    await expect(
      f.jobs.admit(
        {
          ...f.job,
          id: randomUUID(),
          payload: { ...f.job.payload, presentationInteractions: undefined, ...invalid },
        },
        f.job.createdAt,
        null,
      ),
    ).rejects.toMatchObject({ name: "AuthoringJobRequestConflictError" });
  }
  await f.complete();
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...f.intent, ...overrides });
  const target = await f.presentations.createPresentation(f.record());
  const intent: PresentationBriefInsertion = {
    ...f.review,
    presentationId: target.id,
    mutationId: randomUUID(),
    expectedRevision: 0,
    afterBlockId: target.draft.blocks[0]!.id,
  };
  const insert = (overrides: Partial<PresentationBriefInsertion> = {}) =>
    f.presentations.insertPresentationBriefProposal({ ...intent, ...overrides });

  for (const invalid of [{ chartSlideIndex: 0, slideIndices: [1] }, { chartSlideIndex: 1 }]) {
    await expect(save(invalid)).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
    await expect(insert(invalid)).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
  }

  const chartNodes = (presentation: PresentationRecord | null) =>
    presentation?.draft.blocks.flatMap((block) =>
      block.kind === "content"
        ? (block.scene?.nodes.filter(({ type }) => type === "chart") ?? [])
        : [],
    );
  const omitted = await save({ creationRequestId: randomUUID(), interactionIndices: [1] });
  expect(chartNodes(omitted.presentation)).toEqual([]);
  const chartlessInsertion = await insert({ mutationId: randomUUID(), interactionIndices: [1] });
  expect(chartlessInsertion?.draftRevision).toBe(1);
  expect(chartNodes(chartlessInsertion)).toEqual([]);

  const approval = { chartSlideIndex: 0, interactionIndices: [1] };
  const created = await save(approval);
  expect(created.status).toBe("created");
  const insertion = { ...approval, expectedRevision: 1 };
  const inserted = await insert(insertion);
  expect(inserted?.draftRevision).toBe(2);
  const chart = expect.objectContaining({
    chartType: "bar",
    categories: ["North", "South"],
    series: [{ name: "Wait (minutes)", values: [8.5, 12] }],
  });
  expect(chartNodes(created.presentation)).toEqual([chart]);
  expect(chartNodes(inserted)).toEqual([chart]);
  expect(created.presentation.draft.blocks.map(({ kind }) => kind)).toEqual([
    "content",
    "content",
    "question",
  ]);

  await f.jobs.cancel(f.job, new Date());
  await expect(
    save({ ...approval, slideIndices: [0, 1], allowNewCreation: false }),
  ).resolves.toMatchObject({
    status: "duplicate",
    presentation: { id: created.presentation.id, draft: created.presentation.draft },
  });
  await expect(
    insert({ ...insertion, slideIndices: [0, 1], allowNewCreation: false }),
  ).resolves.toEqual(inserted);
  await expect(save({ interactionIndices: [1] })).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(insert({ ...insertion, chartSlideIndex: undefined })).rejects.toMatchObject({
    name: "PresentationMutationConflictError",
  });
}

export async function expectSourcePresentationBriefDiagramApproval(repository: Repository) {
  const f = await sourcePresentationBriefFixture(repository, {
    withChart: true,
    withDiagram: true,
  });
  for (const invalid of [
    { presentationBrief: undefined },
    { excerpts: f.job.payload.excerpts.slice(0, 3) },
    { presentationDiagramSourceIds: [f.job.payload.excerpts[0]!.id] },
  ]) {
    await expect(
      f.jobs.admit(
        {
          ...f.job,
          id: randomUUID(),
          payload: { ...f.job.payload, presentationChartSourceIds: undefined, ...invalid },
        },
        f.job.createdAt,
        null,
      ),
    ).rejects.toMatchObject({ name: "AuthoringJobRequestConflictError" });
  }
  await f.complete();
  const save = (overrides: Partial<PresentationBriefCreation> = {}) =>
    f.presentations.createPresentationFromBriefProposal({ ...f.intent, ...overrides });
  const target = await f.presentations.createPresentation(f.record());
  const intent: PresentationBriefInsertion = {
    ...f.review,
    presentationId: target.id,
    mutationId: randomUUID(),
    expectedRevision: 0,
    afterBlockId: target.draft.blocks[0]!.id,
  };
  const insert = (overrides: Partial<PresentationBriefInsertion> = {}) =>
    f.presentations.insertPresentationBriefProposal({ ...intent, ...overrides });

  for (const invalid of [
    { diagramSlideIndex: 0, slideIndices: [1] },
    { diagramSlideIndex: 1 },
    { chartSlideIndex: 0, diagramSlideIndex: 0 },
  ]) {
    await expect(save(invalid)).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
    await expect(insert(invalid)).rejects.toMatchObject({ code: "SOURCE_CONFLICT" });
  }

  const visualNodes = (presentation: PresentationRecord | null) =>
    presentation?.draft.blocks.map((block) =>
      block.kind === "content"
        ? (block.scene?.nodes.filter(
            ({ type }) => type === "shape" || type === "connector" || type === "chart",
          ) ?? [])
        : [],
    );
  const chartApproval = { chartSlideIndex: 1 };
  const chartOnlyCreation = { ...f.intent, ...chartApproval, creationRequestId: randomUUID() };
  const chartOnlyInsertion = { ...intent, ...chartApproval, mutationId: randomUUID() };
  const chartOnly = await save(chartOnlyCreation);
  const chartOnlyInserted = await insert(chartOnlyInsertion);
  const chart = expect.objectContaining({
    type: "chart",
    categories: ["North", "South"],
    series: [{ name: "Wait (minutes)", values: [8.5, 12] }],
  });
  expect(visualNodes(chartOnly.presentation)).toEqual([[], [chart]]);
  expect(visualNodes(chartOnlyInserted)).toEqual([[], [], [chart]]);

  const diagramApproval = { ...chartApproval, diagramSlideIndex: 0 };
  const diagramCreation = { ...f.intent, ...diagramApproval };
  const diagramInsertion = { ...intent, ...diagramApproval, expectedRevision: 1 };
  const [created, duplicate] = await Promise.all([
    save(diagramCreation),
    save({ ...diagramCreation, slideIndices: [0, 1] }),
  ]);
  expect([created.status, duplicate.status].sort()).toEqual(["created", "duplicate"]);
  expect(created.presentation.draft).toEqual(duplicate.presentation.draft);
  const [inserted, replay] = await Promise.all([
    insert(diagramInsertion),
    insert({ ...diagramInsertion, slideIndices: [0, 1] }),
  ]);
  expect(inserted).toEqual(replay);
  expect(inserted?.draftRevision).toBe(2);

  const sequence = [
    expect.objectContaining({ type: "shape", label: "Pick up a library card" }),
    expect.objectContaining({ type: "connector" }),
    expect.objectContaining({ type: "shape", label: "Check in at the desk" }),
  ];
  expect(visualNodes(created.presentation)).toEqual([sequence, [chart]]);
  expect(visualNodes(inserted)).toEqual([[], sequence, [chart], [], [chart]]);
  const [firstStep, connector, secondStep] = visualNodes(created.presentation)![0]!;
  expect(connector).toMatchObject({
    from: { nodeId: firstStep!.id, anchor: "bottom" },
    to: { nodeId: secondStep!.id, anchor: "top" },
  });
  const diagram = f.output.presentationProposal!.slides[0]!.diagram!;
  const evidence = { locator: diagram.locator, excerpt: diagram.quote };
  expect(created.presentation.draft.blocks[0]).toMatchObject({
    citations: expect.arrayContaining([evidence]),
  });
  expect(inserted?.draft.blocks[1]).toMatchObject({
    citations: expect.arrayContaining([evidence]),
  });
  for (const block of [
    chartOnly.presentation.draft.blocks[0],
    chartOnlyInserted?.draft.blocks[1],
  ]) {
    expect(block).toMatchObject({ citations: expect.not.arrayContaining([evidence]) });
  }
  const summaries = await f.presentations.listPresentations(f.actor.workspaceId);
  const preview = summaries.find(({ id }) => id === created.presentation.id)?.previewBlock;
  expect(preview).toMatchObject({ citations: [], speakerNotes: "" });
  expect(JSON.stringify(preview)).not.toContain(diagram.locator);
  expect(JSON.stringify(preview)).not.toContain(diagram.sourceId);

  await f.jobs.cancel(f.job, new Date());
  await expect(save({ ...diagramApproval, creationRequestId: randomUUID() })).rejects.toMatchObject(
    { code: "BRIEF_PROPOSAL_UNAVAILABLE" },
  );
  await expect(
    insert({ ...diagramApproval, mutationId: randomUUID(), expectedRevision: 2 }),
  ).rejects.toMatchObject({ code: "BRIEF_PROPOSAL_UNAVAILABLE" });
  for (const [creation, result] of [
    [chartOnlyCreation, chartOnly],
    [diagramCreation, created],
  ] as const) {
    await expect(save({ ...creation, allowNewCreation: false })).resolves.toMatchObject({
      status: "duplicate",
      presentation: { id: result.presentation.id, draft: result.presentation.draft },
    });
  }
  await expect(insert({ ...chartOnlyInsertion, allowNewCreation: false })).resolves.toEqual(
    inserted,
  );
  await expect(insert({ ...diagramInsertion, allowNewCreation: false })).resolves.toEqual(inserted);
  await expect(save(chartApproval)).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(insert({ ...chartApproval, expectedRevision: 1 })).rejects.toMatchObject({
    name: "PresentationMutationConflictError",
  });
  await expect(save({ ...chartOnlyCreation, diagramSlideIndex: 0 })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  await expect(insert({ ...chartOnlyInsertion, diagramSlideIndex: 0 })).rejects.toMatchObject({
    name: "PresentationMutationConflictError",
  });

  return { chartOnlyCreation, chartOnlyInsertion, diagramCreation, diagramInsertion };
}

export async function expectPresentationCreationAuthority(repository: Repository) {
  const f = await presentationCreationFixture(repository),
    member = await assistanceIdentity(repository),
    outsider = await assistanceIdentity(repository);
  await summaryMember(repository, f.actor, member, "editor");
  const editor: CreatorContext = { ...member, workspaceId: f.actor.workspaceId, role: "editor" };
  await f.presentations.createPresentationIdempotently(f.record(), f.intent());
  await expect(
    f.presentations.createPresentationIdempotently(f.record(editor), f.intent(editor)),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    f.presentations.createPresentationIdempotently(f.record(outsider), f.intent(outsider)),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await f.presentations.listPresentations(outsider.workspaceId)).toEqual([]);
  await expect(
    f.presentations.createPresentationIdempotently(
      f.record(outsider),
      f.intent(f.actor, randomUUID()),
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  const editorIntent = f.intent(editor, randomUUID());
  await f.presentations.createPresentationIdempotently(f.record(editor), editorIntent);
  await repository.updateWorkspaceMemberRole(f.actor.workspaceId, member.userId, "viewer");
  await expect(
    f.presentations.createPresentationIdempotently(f.record(editor), editorIntent),
  ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await expect(
    f.presentations.createPresentationIdempotently(
      f.record(editor),
      f.intent(editor, randomUUID()),
    ),
  ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await repository.deleteAccount(member.userId);
  await expect(
    f.presentations.createPresentationIdempotently(f.record(editor), editorIntent),
  ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await expect(
    f.presentations.createPresentationIdempotently(f.record(), {
      ...editorIntent,
      creationContext: f.intent().creationContext,
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  return { ...f, editor, editorIntent };
}

export async function expectPresentationCreationDeletion(repository: Repository) {
  const f = await presentationCreationFixture(repository);
  const { presentation } = await f.presentations.createPresentationIdempotently(
    f.record(),
    f.intent(),
  );
  await f.presentations.archivePresentation(f.actor.workspaceId, presentation.id, true);
  expect(
    (await f.presentations.createPresentationIdempotently(f.record(), f.intent())).presentation
      .status,
  ).toBe("archived");
  expect(await f.presentations.deletePresentation(f.actor.workspaceId, presentation.id)).toBe(
    "deleted",
  );
  await expect(
    f.presentations.createPresentationIdempotently(f.record(), f.intent()),
  ).rejects.toMatchObject({ code: "DELETED" });
  expect(await f.presentations.listPresentations(f.actor.workspaceId, true)).toEqual([]);
  expect(
    await f.presentations.listPresentationHistory(f.actor.workspaceId, presentation.id),
  ).toEqual([]);
  return { ...f, presentation };
}
