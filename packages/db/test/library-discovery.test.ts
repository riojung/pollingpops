import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LibraryItemsQuerySchema,
  LibraryItemsResponseSchema,
  PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
  PRESENTATION_LANGUAGE_SCENE_SCHEMA_VERSION,
  PresentationContentSchema,
  PresentationDraftSchema,
  preparePresentationPublication,
  type LibraryArtifactKind,
  type PresentationDraft,
} from "@openround/contracts";
import { SurveyDraftSchema } from "@openround/contracts/surveys";
import {
  createLibraryDiscoveryRepository,
  createLibraryMetadataRepository,
  createPlatformRepository,
  createPresentationRepository,
  createSurveyRepository,
  LibraryDiscoveryAuthorizationError,
  LibraryDiscoveryCursorError,
  MemoryRepository,
  PostgresRepository,
  type CreatorContext,
  type LibraryDiscoveryRepository,
  type LibraryMetadataRepository,
  type PresentationRepository,
  type Repository,
  type SurveyRepository,
} from "../src/index.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import { surveyFixture } from "./support/survey-conformance.js";

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;
const instant = new Date("2026-11-17T12:00:00.000Z");
const allowedKinds = ["round", "presentation", "survey"] as const;

async function creator(repository: Repository): Promise<CreatorContext> {
  const tokenHash = randomUUID();
  await repository.createMagicToken({
    id: randomUUID(),
    email: `library-${randomUUID()}@example.test`,
    segment: "workplace",
    tokenHash,
    policyVersion: "test",
    expiresAt: new Date("2099-01-01T00:00:00.000Z"),
    consumedAt: null,
  });
  return (await repository.consumeMagicToken(tokenHash, new Date()))!;
}

for (const backend of ["memory", "postgres"] as const) {
  describe.skipIf(backend === "postgres" && !(adminUrl && runtimeUrl))(
    `Library discovery ${backend} conformance`,
    () => {
      let repository: Repository;
      let discovery: LibraryDiscoveryRepository;
      let presentations: PresentationRepository;
      let surveys: SurveyRepository;
      let metadata: LibraryMetadataRepository;
      let owner: CreatorContext;
      const databaseName = `library_discovery_${randomUUID().replaceAll("-", "")}`;
      let isolatedRuntimeUrl: string;
      beforeAll(async () => {
        if (backend !== "postgres") return;
        await preparePostgresTestRuntime(adminUrl!, runtimeUrl!);
        const cluster = new PostgresRepository(adminUrl!);
        try {
          await cluster.pool.query(`CREATE DATABASE "${databaseName}"`);
        } finally {
          await cluster.close();
        }
        const administrator = new URL(adminUrl!);
        administrator.pathname = `/${databaseName}`;
        const runtime = new URL(runtimeUrl!);
        runtime.pathname = `/${databaseName}`;
        isolatedRuntimeUrl = runtime.toString();
        const admin = new PostgresRepository(administrator.toString());
        try {
          await admin.migrate();
          await admin.migrate();
        } finally {
          await admin.close();
        }
      });
      afterAll(async () => {
        if (backend !== "postgres") return;
        const cluster = new PostgresRepository(adminUrl!);
        try {
          await dropPostgresTestDatabase(cluster.pool, databaseName, { ifExists: true });
        } finally {
          await cluster.close();
        }
      });
      beforeEach(async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(instant);
        repository =
          backend === "memory"
            ? new MemoryRepository()
            : new PostgresRepository(isolatedRuntimeUrl);
        await repository.initialize();
        owner = await creator(repository);
        presentations = createPresentationRepository(repository);
        surveys = createSurveyRepository(repository);
        metadata = createLibraryMetadataRepository(repository);
        discovery = createLibraryDiscoveryRepository({
          repository,
          presentations,
          surveys,
          libraryMetadata: metadata,
        });
      });
      afterEach(async () => {
        vi.useRealTimers();
        await repository?.close();
      });

      function list(
        query: Record<string, unknown> = {},
        context: Partial<{
          userId: string;
          workspaceId: string;
          allowedKinds: readonly LibraryArtifactKind[];
        }> = {},
      ) {
        return discovery.list({
          workspaceId: owner.workspaceId,
          userId: owner.userId,
          allowedKinds,
          ...context,
          query: LibraryItemsQuerySchema.parse(query),
        });
      }
      async function join(user: CreatorContext) {
        const tokenHash = randomUUID();
        await repository.createWorkspaceInvitation({
          id: randomUUID(),
          workspaceId: owner.workspaceId,
          email: user.email,
          role: "viewer",
          tokenHash,
          invitedBy: owner.userId,
          expiresAt: new Date(instant.getTime() + 60_000),
          acceptedAt: null,
          revokedAt: null,
          createdAt: instant,
        });
        expect(
          await repository.acceptWorkspaceInvitation(tokenHash, instant, "test"),
        ).not.toBeNull();
      }
      async function addFolder(artifactType: LibraryArtifactKind, name = "Folder") {
        const { id } = await repository.createFolder({
          id: randomUUID(),
          workspaceId: owner.workspaceId,
          name,
          artifactType,
          createdAt: instant,
          updatedAt: instant,
        });
        return id;
      }
      async function organize(
        kind: LibraryArtifactKind,
        id: string,
        folderId: string | null,
        expectedRevision = 0,
      ) {
        if (kind === "round") return repository.organizeQuiz(owner.workspaceId, id, folderId);
        if (kind === "presentation")
          return presentations.organizePresentation(owner.workspaceId, id, folderId);
        return surveys.organize(owner.workspaceId, id, folderId, expectedRevision, randomUUID());
      }
      async function editTitle(kind: LibraryArtifactKind, id: string, title: string) {
        const { workspaceId, userId: editorId } = owner;
        const mutationId = randomUUID();
        if (kind === "round") {
          const round = (await repository.getQuiz(workspaceId, id))!;
          const draft = { ...round.draft, title };
          await repository.updateQuizDraft({
            workspaceId,
            quizId: id,
            editorId,
            draft,
            expectedRevision: round.draftRevision ?? 0,
            mutationId,
            schemaVersion: round.draftSchemaVersion ?? 1,
            draftHash: createHash("sha256").update(JSON.stringify(draft)).digest("hex"),
          });
        } else if (kind === "presentation") {
          const presentation = (await presentations.getPresentation(workspaceId, id))!;
          const draft = { ...presentation.draft, title };
          await presentations.updatePresentationDraft({
            workspaceId,
            presentationId: id,
            editorId,
            draft,
            expectedRevision: presentation.draftRevision,
            mutationId,
            draftHash: createHash("sha256").update(JSON.stringify(draft)).digest("hex"),
          });
        } else {
          const survey = (await surveys.get(workspaceId, id))!;
          const draft = SurveyDraftSchema.parse({ ...survey.draft, title });
          await surveys.save(workspaceId, id, draft, survey.revision, mutationId);
        }
      }
      async function add(
        kind: LibraryArtifactKind,
        options: {
          id?: string;
          title?: string;
          description?: string;
          status?: "draft" | "published" | "archived";
          workspaceId?: string;
          updatedAt?: Date;
          folderId?: string | null;
          withContent?: boolean;
        } = {},
      ) {
        const id = options.id ?? randomUUID();
        const title = options.title ?? "Same title";
        const description =
          options.description ?? "Private content remains in the authoring record";
        const workspaceId = options.workspaceId ?? owner.workspaceId;
        const now = options.updatedAt ?? instant;
        const questions = options.withContent
          ? surveyFixture().items.map((item) => item.question)
          : [];
        if (kind === "round")
          await repository.createQuiz({
            id,
            workspaceId,
            title,
            description,
            status: options.status ?? "draft",
            draft: { title, description, questions },
            currentVersionId: null,
            folderId: options.folderId ?? null,
            createdAt: now,
            updatedAt: now,
          });
        if (kind === "presentation")
          await presentations.createPresentation({
            id,
            workspaceId,
            title,
            description,
            status: options.status ?? "draft",
            draft: {
              schemaVersion: 2,
              title,
              description,
              experiencePreset: { id: "focus", version: 1 },
              blocks: questions.map((question) => ({
                id: randomUUID(),
                kind: "question" as const,
                question,
              })),
            },
            draftRevision: 0,
            draftSchemaVersion: 2,
            currentVersionId: null,
            folderId: options.folderId ?? null,
            publishedDraftRevision: null,
            lastEditedBy: null,
            createdAt: now,
            updatedAt: now,
          });
        if (kind === "survey") {
          await surveys.create(
            workspaceId,
            id,
            {
              schemaVersion: 2,
              title,
              description,
              category: "general",
              experiencePreset: { id: "focus", version: 1 },
              items: questions.map((question) => ({ required: false, question })),
            },
            randomUUID(),
          );
          if (options.status === "archived")
            await surveys.archive(workspaceId, id, 0, randomUUID());
        }
        return id;
      }

      function classicSlide(text: string, hidden = false) {
        return {
          id: randomUUID(),
          kind: "content" as const,
          layout: "title_body" as const,
          textElements: [
            { id: "title", role: "title", text: "Checklist", region: "top_center", order: 0 },
            { id: "body", role: "body", text, region: "middle_center", order: 1 },
          ],
          mediaId: null,
          mediaAlt: null,
          speakerNotes: "Presenter note sentinel",
          ...(hidden ? { hidden: true } : {}),
        };
      }
      function draft(title: string, schemaVersion: number, blocks: unknown[]) {
        return PresentationDraftSchema.parse({ title, schemaVersion, blocks });
      }
      async function addDeck(deck: PresentationDraft, workspaceId = owner.workspaceId) {
        return presentations.createPresentation({
          id: randomUUID(),
          workspaceId,
          title: deck.title,
          description: deck.description,
          status: "draft",
          draft: deck,
          draftRevision: 0,
          draftSchemaVersion: deck.schemaVersion,
          currentVersionId: null,
          folderId: null,
          publishedDraftRevision: null,
          lastEditedBy: null,
          createdAt: instant,
          updatedAt: instant,
        });
      }
      function publish(
        {
          id: presentationId,
          workspaceId,
          draft: deck,
          draftRevision,
        }: Awaited<ReturnType<typeof addDeck>>,
        version = 1,
      ) {
        const content = PresentationContentSchema.parse(preparePresentationPublication(deck));
        return presentations.publishPresentation(
          {
            id: randomUUID(),
            workspaceId,
            presentationId,
            version,
            content,
            contentSchemaVersion: content.schemaVersion,
            contentHash: createHash("sha256").update(JSON.stringify(content)).digest("hex"),
            sourceDraftRevision: draftRevision,
            publishedAt: instant,
          },
          draftRevision,
        );
      }

      it("PM-07 benchmark finds the exact slide beyond the first five title matches", async () => {
        const term = "decision log";
        const sourceSlide = classicSlide(`Record one decision in the ${term}.`);
        const target = await addDeck(
          draft("Workshop decisions", 2, [classicSlide("Welcome the group"), sourceSlide]),
        );
        const publication = await publish(target);
        const decoys: string[] = [];
        for (const context of ["Access", "Budget", "Customer", "Design", "Editorial"]) {
          const deck = await addDeck(
            draft(`${context} ${term}`, 2, [classicSlide(`Notes for the ${context} team`)]),
          );
          await publish(deck);
          decoys.push(deck.id);
        }

        const query = {
          q: term,
          kind: "presentation",
          status: "published",
          sort: "title_asc",
          limit: 5,
        };
        const keywordQuery = { ...query, includeSlideMatches: "true" };
        const metadataOnly = await list(query);
        const keyword = await list(keywordQuery);
        expect(metadataOnly.items.map(({ id }) => id)).toEqual(decoys);
        expect(keyword.items.map(({ id }) => id)).toEqual(decoys);
        expect(metadataOnly.facets.total).toBe(5);
        expect(metadataOnly.nextCursor).toBeNull();
        expect(keyword.facets.total).toBe(6);
        expect(keyword.nextCursor).toBeTruthy();

        const next = await list({ ...keywordQuery, cursor: keyword.nextCursor });
        expect(next.items).toMatchObject([
          { id: target.id, slideMatch: { versionId: publication.id, slideId: sourceSlide.id } },
        ]);
        expect(next.nextCursor).toBeNull();
        expect(
          await discovery.readPublishedSlide({
            workspaceId: owner.workspaceId,
            userId: owner.userId,
            presentationId: target.id,
            versionId: publication.id,
            slideId: sourceSlide.id,
          }),
        ).toMatchObject({
          slideId: sourceSlide.id,
          texts: expect.arrayContaining([
            { role: "body", text: `Record one decision in the ${term}.` },
          ]),
        });

        if (process.env.PM07_SEARCH_BENCHMARK !== "true") return;
        const arms = [
          { name: "metadata", filters: query, samples: [] as number[] },
          { name: "keyword", filters: keywordQuery, samples: [] as number[] },
        ];
        for (let pair = 0; pair < 40; pair++) {
          // Alternate which arm runs first on the same warmed corpus and connection pool.
          for (const arm of pair % 2 === 0 ? arms : [...arms].reverse()) {
            const started = performance.now();
            await list(arm.filters);
            arm.samples.push(performance.now() - started);
          }
        }
        for (const { name, samples } of arms) {
          samples.sort((left, right) => left - right);
          const percentile = (fraction: number) =>
            Number(samples[Math.ceil(samples.length * fraction) - 1]!.toFixed(2));
          const measurement = {
            backend,
            arm: name,
            samples: samples.length,
            p50Ms: percentile(0.5),
            p95Ms: percentile(0.95),
          };
          process.stdout.write(`PM-07 repository benchmark ${JSON.stringify(measurement)}\n`);
        }
      });

      it("finds literal, normalized published text beyond the first page and binds opt-in to cursors", async () => {
        const phrase = "CAFE\u0301 50%_!";
        const firstSlide = classicSlide(`${"🟢 ".repeat(160)}${phrase}${" later".repeat(70)}`);
        const secondSlide = classicSlide(`${phrase} on another slide`);
        const selected = await addDeck(draft("Bravo workshop", 2, [firstSlide, secondSlide]));
        const version = await publish(selected);
        const round = await add("round", { title: "Alpha CAFE\u0301 50%_!" });
        await add("survey", { title: "No match CAFE 50abc" });
        await addDeck(draft("Unpublished workshop", 2, [classicSlide(phrase)]));
        const archived = await addDeck(draft("Archived workshop", 2, [classicSlide(phrase)]));
        await publish(archived);
        await presentations.archivePresentation(owner.workspaceId, archived.id, true);
        const outsider = await creator(repository);
        await publish(
          await addDeck(draft("Foreign workshop", 2, [classicSlide(phrase)]), outsider.workspaceId),
        );

        const query = { q: "café 50%_!", sort: "title_asc", limit: 1, status: "all" };
        const legacy = await list(query);
        expect(legacy.items.map((item) => item.id)).toEqual([round]);
        expect(legacy.facets.total).toBe(1);
        const enabled = { ...query, includeSlideMatches: "true" };
        const first = await list(enabled);
        expect(first.items.map((item) => item.id)).toEqual([round]);
        expect(first.items[0]).not.toHaveProperty("slideMatch");
        expect(first.facets).toEqual({
          kinds: { round: 1, presentation: 1, survey: 0 },
          statuses: { draft: 1, published: 1, archived: 0 },
          total: 2,
        });
        const page = await list({ ...enabled, cursor: first.nextCursor });
        expect(page.items.map((item) => item.id)).toEqual([selected.id]);
        expect(page.facets).toEqual(first.facets);
        expect(page.nextCursor).toBeNull();
        const match = page.items[0]!.slideMatch!;
        expect(match).toMatchObject({ versionId: version.id, slideId: firstSlide.id });
        expect(match.excerpt.length).toBeLessThanOrEqual(240);
        expect(Buffer.from(match.excerpt).toString("utf8")).toBe(match.excerpt);
        expect(match.excerpt.normalize("NFC")).toContain("CAFÉ 50%_!");
        expect(LibraryItemsResponseSchema.safeParse(page).success).toBe(true);
        await expect(list({ ...query, cursor: first.nextCursor })).rejects.toBeInstanceOf(
          LibraryDiscoveryCursorError,
        );
        expect(
          (await list({ includeSlideMatches: "true" })).items.every((item) => !item.slideMatch),
        ).toBe(true);
        expect((await list(enabled, { allowedKinds: ["round"] })).facets.total).toBe(1);
        expect((await list({ ...enabled, kind: "presentation", status: "draft" })).facets).toEqual({
          ...first.facets,
          total: 0,
        });

        const folderId = await addFolder("presentation");
        await organize("presentation", selected.id, folderId);
        await metadata.setFavorite({
          workspaceId: owner.workspaceId,
          userId: owner.userId,
          artifactType: "presentation",
          artifactId: selected.id,
          favorite: true,
          now: instant,
        });
        expect(
          (await list({ ...enabled, favorites: true, folder: folderId })).items.map(
            (item) => item.id,
          ),
        ).toEqual([selected.id]);
        expect((await list({ ...enabled, favorites: false, folder: folderId })).items).toEqual([]);
        expect(
          (await list({ ...enabled, folder: "unfiled" })).items.map((item) => item.id),
        ).toEqual([round]);
      });

      it("preserves exact block IDs in classic slide matches and linked reads", async () => {
        const lowercaseId = "abcdefab-cdef-4abc-8def-abcdefabcdef";
        const slides = [
          { id: lowercaseId, text: "Lowercase block wording" },
          { id: lowercaseId.toUpperCase(), text: "Uppercase block wording" },
        ];
        const selected = await addDeck(
          draft(
            "Case-sensitive slide links",
            2,
            slides.map(({ id, text }) => ({ ...classicSlide(text), id })),
          ),
        );
        const version = await publish(selected);
        const link = {
          workspaceId: owner.workspaceId,
          userId: owner.userId,
          presentationId: selected.id,
          versionId: version.id,
        };

        for (const { id: slideId, text } of slides) {
          const result = await list({ q: text, includeSlideMatches: true });
          expect(result.items.map(({ slideMatch }) => slideMatch)).toEqual([
            { versionId: version.id, slideId, excerpt: text },
          ]);
          expect(await discovery.readPublishedSlide({ ...link, slideId })).toMatchObject({
            slideId,
            texts: [
              { role: "title", text: "Checklist" },
              { role: "body", text },
            ],
          });
        }
        expect(
          await discovery.readPublishedSlide({ ...link, slideId: `A${lowercaseId.slice(1)}` }),
        ).toBeNull();
      });

      it("reads classic text in region order and then in order within each region", async () => {
        const slide = {
          ...classicSlide("Unused body"),
          textElements: [
            { id: "last", role: "body", text: "Last", region: "bottom_right", order: 0 },
            { id: "second", role: "body", text: "Second", region: "top_left", order: 7 },
            { id: "third", role: "body", text: "Third", region: "top_right", order: 0 },
            { id: "first", role: "title", text: "First", region: "top_left", order: 2 },
          ],
        };
        const selected = await addDeck(draft("Classic reading order", 2, [slide]));
        const version = await publish(selected);

        expect(
          await discovery.readPublishedSlide({
            workspaceId: owner.workspaceId,
            userId: owner.userId,
            presentationId: selected.id,
            versionId: version.id,
            slideId: slide.id,
          }),
        ).toMatchObject({
          texts: [
            { role: "title", text: "First" },
            { role: "body", text: "Second" },
            { role: "body", text: "Third" },
            { role: "body", text: "Last" },
          ],
        });
      });

      it("projects visible title and body text in authored order with language and checks link authority", async () => {
        const nativeId = randomUUID();
        const titleFrame = { x: 8, y: 8, width: 60, height: 15 };
        const bodyFrame = { x: 8, y: 28, width: 60, height: 20 };
        const native = {
          id: nativeId,
          kind: "content",
          layout: "title_body",
          textElements: [],
          mediaId: null,
          mediaAlt: null,
          speakerNotes: "Native speaker note sentinel",
          scene: {
            schemaVersion: PRESENTATION_LANGUAGE_SCENE_SCHEMA_VERSION,
            aspectRatio: "16:9",
            readingOrder: ["native-title", "native-body", "native-shape"],
            nodes: [
              {
                id: "native-body",
                type: "text",
                role: "body",
                frame: bodyFrame,
                text: "Handoff checklist",
                lang: "en",
                richText: {
                  paragraphs: [
                    {
                      kind: "paragraph",
                      runs: [
                        {
                          text: "Handoff checklist",
                          href: "https://example.test/rich-text-metadata",
                        },
                      ],
                    },
                  ],
                },
              },
              {
                id: "native-title",
                type: "text",
                role: "title",
                frame: titleFrame,
                text: "Native heading",
              },
              {
                id: "native-shape",
                type: "shape",
                shape: "rectangle",
                color: "blue",
                frame: { x: 75, y: 22, width: 20, height: 40 },
                label: "Derived visual label",
              },
            ],
          },
        };
        const question = {
          id: randomUUID(),
          kind: "question",
          question: {
            ...surveyFixture().items[0]!.question,
            prompt: "Interaction prompt sentinel",
          },
        };
        const hidden = classicSlide("Hidden slide sentinel", true);
        const selected = await addDeck(
          draft("Published deck title", PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION, [
            hidden,
            question,
            native,
          ]),
        );
        const version = await publish(selected);
        const draftSlide = classicSlide("Draft-only text sentinel");
        const updatedDraft = draft("Unpublished deck title", 6, [
          hidden,
          question,
          {
            ...draftSlide,
            id: nativeId,
            textElements: draftSlide.textElements.toReversed(),
          },
        ]);
        await presentations.updatePresentationDraft({
          workspaceId: owner.workspaceId,
          presentationId: selected.id,
          editorId: owner.userId,
          draft: updatedDraft,
          expectedRevision: 0,
          mutationId: randomUUID(),
          draftHash: createHash("sha256").update(JSON.stringify(updatedDraft)).digest("hex"),
        });

        const query = { includeSlideMatches: "true", q: "handoff checklist" };
        const result = await list(query);
        expect(result.items.map(({ id, slideMatch }) => ({ id, slideMatch }))).toEqual([
          {
            id: selected.id,
            slideMatch: { versionId: version.id, slideId: nativeId, excerpt: "Handoff checklist" },
          },
        ]);
        for (const q of [
          "Native speaker note sentinel",
          "rich-text-metadata",
          "Derived visual label",
          "Interaction prompt sentinel",
          "Hidden slide sentinel",
          "Draft-only text sentinel",
        ])
          expect((await list({ ...query, q })).facets.total).toBe(0);

        const link = {
          workspaceId: owner.workspaceId,
          userId: owner.userId,
          presentationId: selected.id,
          versionId: version.id,
          slideId: nativeId,
        };
        expect(await discovery.readPublishedSlide(link)).toEqual({
          presentationId: selected.id,
          presentationTitle: "Published deck title",
          versionId: version.id,
          slideId: nativeId,
          texts: [
            { role: "title", text: "Native heading" },
            { role: "body", text: "Handoff checklist", lang: "en" },
          ],
        });
        const outsider = await creator(repository);
        for (const rejected of [
          { userId: outsider.userId },
          { userId: outsider.userId, workspaceId: outsider.workspaceId },
          { presentationId: randomUUID() },
          { versionId: randomUUID() },
          { slideId: randomUUID() },
          { slideId: hidden.id },
          { slideId: question.id },
        ])
          expect(await discovery.readPublishedSlide({ ...link, ...rejected })).toBeNull();
        await join(outsider);
        expect(
          await discovery.readPublishedSlide({ ...link, userId: outsider.userId }),
        ).not.toBeNull();
        await repository.removeWorkspaceMember(owner.workspaceId, outsider.userId);
        expect(await discovery.readPublishedSlide({ ...link, userId: outsider.userId })).toBeNull();
        const platform = createPlatformRepository(repository);
        await platform.updateWorkspaceStatus(owner.workspaceId, "suspended");
        expect(await discovery.readPublishedSlide(link)).toBeNull();
        await platform.updateWorkspaceStatus(owner.workspaceId, "active");
        const organization = (await platform.getOrganizationForWorkspace(owner.workspaceId))!;
        await platform.updateOrganizationStatus(organization.id, "suspended");
        expect(await discovery.readPublishedSlide(link)).toBeNull();
        await platform.updateOrganizationStatus(organization.id, "active");

        const next = await publish({ ...selected, draft: updatedDraft, draftRevision: 1 }, 2);
        expect((await list(query)).items).toEqual([]);
        expect(await discovery.readPublishedSlide(link)).toBeNull();
        const newLink = { ...link, versionId: next.id };
        expect(await discovery.readPublishedSlide(newLink)).toMatchObject({
          presentationTitle: "Unpublished deck title",
          texts: [
            { role: "title", text: "Checklist" },
            { role: "body", text: "Draft-only text sentinel" },
          ],
        });
        await presentations.archivePresentation(owner.workspaceId, selected.id, true);
        expect(await discovery.readPublishedSlide(newLink)).toBeNull();
        expect(await presentations.deletePresentation(owner.workspaceId, selected.id)).toBe(
          "deleted",
        );
        expect(await discovery.readPublishedSlide(newLink)).toBeNull();
      });

      it.skipIf(backend !== "postgres")(
        "reads stored v1 slides with legacy title and body fields",
        async () => {
          if (!(repository instanceof PostgresRepository)) throw new Error("Expected PostgreSQL");
          const selected = await addDeck(
            draft("Historical publication", 2, [classicSlide("Draft wording")]),
          );
          const slideId = randomUUID();
          const versionId = randomUUID();
          const content = {
            schemaVersion: 1,
            title: selected.title,
            blocks: [
              {
                id: slideId,
                kind: "content",
                layout: "title_body",
                title: "Historical title",
                body: "Historical body wording",
                mediaId: null,
                mediaAlt: null,
                speakerNotes: "Historical private notes",
              },
            ],
          };
          const client = await repository.pool.connect();
          try {
            await client.query("BEGIN");
            await client.query("SELECT set_config('app.workspace_id', $1, true)", [
              owner.workspaceId,
            ]);
            await client.query(
              `INSERT INTO presentation_versions
              (id, workspace_id, presentation_id, version, content, content_hash, source_draft_revision)
             VALUES ($1, $2, $3, 1, $4, $5, 0)`,
              [
                versionId,
                owner.workspaceId,
                selected.id,
                content,
                createHash("sha256").update(JSON.stringify(content)).digest("hex"),
              ],
            );
            await client.query(
              "UPDATE presentations SET status = 'published', current_version_id = $1 WHERE id = $2",
              [versionId, selected.id],
            );
            await client.query("COMMIT");
          } catch (error) {
            await client.query("ROLLBACK");
            throw error;
          } finally {
            client.release();
          }

          expect(
            (await list({ q: "historical body", includeSlideMatches: true })).items,
          ).toMatchObject([
            {
              id: selected.id,
              slideMatch: { versionId, slideId, excerpt: "Historical body wording" },
            },
          ]);
          expect(
            (await list({ q: "historical private notes", includeSlideMatches: true })).facets.total,
          ).toBe(0);
          expect(
            await discovery.readPublishedSlide({
              workspaceId: owner.workspaceId,
              userId: owner.userId,
              presentationId: selected.id,
              versionId,
              slideId,
            }),
          ).toMatchObject({
            texts: [
              { role: "title", text: "Historical title" },
              { role: "body", text: "Historical body wording" },
            ],
          });
        },
      );

      it("pages every kind deterministically with duplicate IDs and tied timestamps/titles, metadata only", async () => {
        const duplicateId = randomUUID();
        for (const kind of allowedKinds) await add(kind, { id: duplicateId, withContent: true });
        for (const sort of ["recent", "title_asc", "title_desc"] as const) {
          const found = [];
          let cursor: string | undefined;
          do {
            const result = await list({ limit: 1, sort, ...(cursor ? { cursor } : {}) });
            expect(LibraryItemsResponseSchema.safeParse(result).success).toBe(true);
            expect(result.facets).toEqual({
              kinds: { round: 1, presentation: 1, survey: 1 },
              statuses: { draft: 3, published: 0, archived: 0 },
              total: 3,
            });
            found.push(...result.items);
            cursor = result.nextCursor ?? undefined;
          } while (cursor);
          expect(found.map((item) => item.artifactType)).toEqual([
            "presentation",
            "round",
            "survey",
          ]);
          for (const item of found) {
            expect(item.itemCount).toBe(2);
            expect(JSON.stringify(item)).not.toContain("What would help next?");
            expect(JSON.stringify(item)).not.toContain("Not useful");
            expect(Object.keys(item).sort()).toEqual([
              "artifactType",
              "currentVersionId",
              "description",
              "favorite",
              "folderId",
              "id",
              "itemCount",
              "status",
              "title",
              "updatedAt",
            ]);
          }
        }
      });

      it("searches the complete workspace with literal wildcards and Unicode normalized case", async () => {
        for (let index = 0; index < 36; index++) await add("round", { title: `Ordinary ${index}` });
        const target = await add("survey", { title: "ÉCOLE ΟΣ İ", description: "Needle 100%_!" });
        await add("presentation", { title: "Other", description: "Needle 100abcZ!" });
        for (const q of ["100%_!", "e\u0301cole", "ος", "i\u0307"]) {
          const result = await list({ q, limit: 1 });
          expect(result.items.map((item) => item.id)).toEqual([target]);
          expect(result.facets.total).toBe(1);
          expect(result.nextCursor).toBeNull();
        }
      });

      it("orders Unicode titles consistently across keyset pages in both directions", async () => {
        const titles = ["Éclair", "e\u0301CLAIR", "ΟΣ", "İ", "i\u0307", "Alpha", "💠"];
        const records = [];
        for (const title of titles) records.push({ title, id: await add("round", { title }) });
        for (const sort of ["title_asc", "title_desc"] as const) {
          const expected = [...records].sort((left, right) => {
            const primary = Buffer.compare(
              Buffer.from(left.title.normalize("NFC").toLowerCase().normalize("NFC")),
              Buffer.from(right.title.normalize("NFC").toLowerCase().normalize("NFC")),
            );
            return (
              (sort === "title_asc" ? primary : -primary) ||
              Buffer.compare(Buffer.from(left.id), Buffer.from(right.id))
            );
          });
          const found = [];
          let cursor: string | undefined;
          do {
            const page = await list({ limit: 2, sort, ...(cursor ? { cursor } : {}) });
            found.push(...page.items.map((item) => item.id));
            cursor = page.nextCursor ?? undefined;
          } while (cursor);
          expect(found).toEqual(expected.map((item) => item.id));
        }
      });

      it("pages and searches canonically equivalent titles after Unicode lowercasing", async () => {
        const round = await add("round", { title: "ǰ workshop" });
        const presentation = await add("presentation", { title: "J\u030c workshop" });
        const survey = await add("survey", { title: "K workshop" });
        const alpha = await add("round", { title: "Alpha" });
        for (const [sort, expected] of [
          ["title_asc", [alpha, survey, presentation, round]],
          ["title_desc", [presentation, round, survey, alpha]],
        ] as const) {
          const found: string[] = [];
          let cursor: string | undefined;
          for (let pageIndex = 0; pageIndex < expected.length; pageIndex++) {
            const page = await list({ limit: 1, sort, ...(cursor ? { cursor } : {}) });
            expect(page.items).toHaveLength(1);
            expect(page.facets.total).toBe(4);
            found.push(page.items[0]!.id);
            cursor = page.nextCursor ?? undefined;
          }
          expect(cursor).toBeUndefined();
          expect(found).toEqual(expected);
        }
        for (const q of ["J\u030c workshop", "j\u030c workshop", "ǰ workshop"]) {
          const result = await list({ q, sort: "title_asc" });
          expect(result.items.map((item) => item.id)).toEqual([presentation, round]);
          expect(result.facets.total).toBe(2);
        }
      });

      it("counts complete q/favorites/folder matches before kind/status filters and isolates favorites", async () => {
        const folderId = await addFolder("round");
        const round = await add("round", { title: "Matched", status: "published", folderId });
        const presentation = await add("presentation", { title: "Matched" });
        await add("survey", { title: "Matched", status: "archived" });
        await add("round", { title: "Excluded" });
        await metadata.setFavorite({
          workspaceId: owner.workspaceId,
          userId: owner.userId,
          artifactType: "round",
          artifactId: round,
          favorite: true,
          now: instant,
        });
        const other = await creator(repository);
        await join(other);
        await metadata.setFavorite({
          workspaceId: owner.workspaceId,
          userId: other.userId,
          artifactType: "presentation",
          artifactId: presentation,
          favorite: true,
          now: instant,
        });
        expect(
          (await list({ q: "Matched", kind: "round", status: "published", limit: 1 })).facets,
        ).toEqual({
          kinds: { round: 1, presentation: 1, survey: 1 },
          statuses: { draft: 1, published: 1, archived: 1 },
          total: 1,
        });
        expect(
          (await list({ q: "Matched", favorites: "true" })).items.map((item) => item.id),
        ).toEqual([round]);
        expect(
          (await list({ q: "Matched", favorites: "true" }, { userId: other.userId })).items.map(
            (item) => item.id,
          ),
        ).toEqual([presentation]);
        expect((await list({ q: "Matched", favorites: "false", status: "all" })).facets.total).toBe(
          2,
        );
        expect((await list({ folder: folderId })).items.map((item) => item.id)).toEqual([round]);
        expect((await list({ q: "Matched", folder: "unfiled", status: "all" })).facets.total).toBe(
          2,
        );
        expect(
          (await list({ q: "Matched", status: "archived" })).items.map((item) => item.artifactType),
        ).toEqual(["survey"]);
      });

      it.each(allowedKinds)(
        "preserves %s recency when filing, moving and unfiling",
        async (kind) => {
          const originalUpdate = new Date("2020-01-01T12:00:00.000Z");
          const newerUpdate = new Date("2020-01-02T12:00:00.000Z");
          vi.setSystemTime(originalUpdate);
          const id = await add(kind, { title: "Filed item", updatedAt: originalUpdate });
          const newer = await add("round", { title: "Newer item", updatedAt: newerUpdate });
          const firstFolder = await addFolder(kind);
          const secondFolder = await addFolder(kind, "Another folder");
          vi.setSystemTime(instant);
          const range = { sort: "recent", from: newerUpdate.toISOString() };

          for (const [revision, folderId] of [firstFolder, secondFolder, null].entries()) {
            await organize(kind, id, folderId, revision);
            const { items } = await list({ sort: "recent" });
            expect(items.map((item) => item.id)).toEqual([newer, id]);
            expect(items[1]).toMatchObject({ folderId, updatedAt: originalUpdate.toISOString() });
            expect((await list(range)).items.map((item) => item.id)).toEqual([newer]);
          }

          await editTitle(kind, id, "Edited item");
          const { items } = await list(range);
          expect(items.map((item) => item.id)).toEqual([id, newer]);
          expect(items[0]?.title).toBe("Edited item");
        },
      );

      it.each(allowedKinds)("preserves %s recency when a folder is deleted", async (kind) => {
        const id = await add(kind);
        const folderId = await addFolder(kind);
        await organize(kind, id, folderId);
        const {
          items: [filed],
        } = await list({ folder: folderId });
        expect(filed).toMatchObject({ id, folderId });

        vi.setSystemTime(new Date(instant.getTime() + 1000));
        expect(await repository.deleteFolder(owner.workspaceId, folderId)).toBe(true);
        expect((await list({ folder: "unfiled" })).items).toEqual([{ ...filed, folderId: null }]);
      });

      it("preserves Round recency when tags change", async () => {
        const id = await add("round");
        vi.setSystemTime(new Date(instant.getTime() + 1000));
        await expect(
          repository.organizeQuiz(owner.workspaceId, id, null, ["Workshop"]),
        ).resolves.toMatchObject({ tags: ["Workshop"] });
        expect((await list()).items).toMatchObject([{ id, updatedAt: instant.toISOString() }]);
      });

      it("filters all artifact types and facet counts by inclusive update time before paginating", async () => {
        const from = "2026-11-17T07:00:00.000Z";
        const to = "2026-11-18T06:59:59.999Z";
        const firstBoundary = await add("round", { updatedAt: new Date(from) });
        const lastBoundary = await add("presentation", { updatedAt: new Date(to) });
        if (repository instanceof PostgresRepository) {
          const client = await repository.pool.connect();
          try {
            await client.query("BEGIN");
            await client.query("SELECT set_config('app.workspace_id', $1, true)", [
              owner.workspaceId,
            ]);
            const updated = await client.query(
              "UPDATE presentations SET updated_at = $1::timestamptz + interval '999 microseconds' WHERE id = $2",
              [to, lastBoundary],
            );
            expect(updated.rowCount).toBe(1);
            await client.query("COMMIT");
          } catch (error) {
            await client.query("ROLLBACK");
            throw error;
          } finally {
            client.release();
          }
        }
        const middle = await add("survey");
        await add("presentation", { updatedAt: new Date(Date.parse(from) - 1) });
        await add("round", { updatedAt: new Date(Date.parse(to) + 1) });

        const range = { from, to, limit: 2 };
        const first = await list(range);
        expect(first.items.map((item) => item.id)).toEqual([lastBoundary, middle]);
        expect(first.items[0]?.updatedAt).toBe(to);
        expect(first.facets).toEqual({
          kinds: { round: 1, presentation: 1, survey: 1 },
          statuses: { draft: 3, published: 0, archived: 0 },
          total: 3,
        });
        expect(first.nextCursor).not.toBeNull();
        const second = await list({ ...range, cursor: first.nextCursor });
        expect(second.items.map((item) => item.id)).toEqual([firstBoundary]);
        expect(second.facets).toEqual(first.facets);
        expect(second.nextCursor).toBeNull();
        expect((await list({ from })).facets.total).toBe(4);
        expect((await list({ to })).facets.total).toBe(4);
        await expect(
          list({ from, limit: range.limit, cursor: first.nextCursor }),
        ).rejects.toBeInstanceOf(LibraryDiscoveryCursorError);
      });

      it("binds cursors to actor, workspace, filters and features and validates boundaries", async () => {
        await add("round");
        await add("survey");
        const first = await list({ limit: 1 });
        expect(first.nextCursor).not.toBeNull();
        expect(await list({ limit: 1, includeSlideMatches: false })).toEqual(first);
        for (const query of [
          { q: "Changed" },
          { limit: 2 },
          { favorites: false },
          { folder: "unfiled" },
          { status: "all" },
          { kind: "round" },
          { sort: "title_asc" },
          { from: instant.toISOString() },
          { to: instant.toISOString() },
          { includeSlideMatches: true },
        ]) {
          await expect(
            list({ limit: 1, ...query, cursor: first.nextCursor }),
          ).rejects.toBeInstanceOf(LibraryDiscoveryCursorError);
        }
        for (const context of [
          { userId: randomUUID() },
          { workspaceId: randomUUID() },
          { allowedKinds: ["round"] as const },
        ])
          await expect(
            list({ limit: 1, cursor: first.nextCursor }, context),
          ).rejects.toBeInstanceOf(LibraryDiscoveryCursorError);
        await expect(
          list({ cursor: Buffer.from("{}").toString("base64url") }),
        ).rejects.toBeInstanceOf(LibraryDiscoveryCursorError);
        const decoded = JSON.parse(Buffer.from(first.nextCursor!, "base64url").toString("utf8"));
        for (const malformed of [
          { ...decoded, version: 2 },
          { ...decoded, extra: true },
          { ...decoded, key: "not a timestamp" },
          { ...decoded, key: "0000-01-01T00:00:00.000Z" },
          { ...decoded, key: "\u0000" },
          { ...decoded, key: "\ud800" },
          { ...decoded, id: "bad" },
        ])
          await expect(
            list({
              limit: 1,
              cursor: Buffer.from(JSON.stringify(malformed)).toString("base64url"),
            }),
          ).rejects.toBeInstanceOf(LibraryDiscoveryCursorError);
      });

      it("uses current authority and excludes foreign/feature-disabled metadata and counts", async () => {
        await add("round");
        await add("presentation");
        await add("survey");
        const outsider = await creator(repository);
        await add("round", { workspaceId: outsider.workspaceId, title: "Foreign private item" });
        expect((await list()).facets.total).toBe(3);
        expect((await list({}, { allowedKinds: ["round"] })).facets).toEqual({
          kinds: { round: 1, presentation: 0, survey: 0 },
          statuses: { draft: 1, published: 0, archived: 0 },
          total: 1,
        });
        await expect(list({}, { userId: outsider.userId })).rejects.toBeInstanceOf(
          LibraryDiscoveryAuthorizationError,
        );
        const platform = createPlatformRepository(repository);
        await platform.updateWorkspaceStatus(owner.workspaceId, "suspended");
        await expect(list()).rejects.toBeInstanceOf(LibraryDiscoveryAuthorizationError);
        await platform.updateWorkspaceStatus(owner.workspaceId, "active");
        const org = (await platform.getOrganizationForWorkspace(owner.workspaceId))!;
        await platform.updateOrganizationStatus(org.id, "suspended");
        await expect(list()).rejects.toBeInstanceOf(LibraryDiscoveryAuthorizationError);
        await platform.updateOrganizationStatus(org.id, "active");
        await join(outsider);
        expect((await list({}, { userId: outsider.userId })).facets.total).toBe(3);
        await repository.removeWorkspaceMember(owner.workspaceId, outsider.userId);
        await expect(list({}, { userId: outsider.userId })).rejects.toBeInstanceOf(
          LibraryDiscoveryAuthorizationError,
        );
      });

      it("continues after a removed anchor and avoids repeats when newer content arrives", async () => {
        const archived = await add("round", {
          status: "archived",
          updatedAt: new Date(instant.getTime() + 2000),
        });
        const next = await add("round", { updatedAt: new Date(instant.getTime() + 1000) });
        await add("round");
        const first = await list({ status: "all", limit: 1 });
        expect(first.items[0]?.id).toBe(archived);
        await repository.deleteQuiz(owner.workspaceId, archived);
        await add("presentation", {
          title: "Newer",
          updatedAt: new Date(instant.getTime() + 3000),
        });
        const page = await list({ status: "all", limit: 1, cursor: first.nextCursor });
        expect(page.items[0]?.id).toBe(next);
        expect(page.facets.total).toBe(3);
      });
    },
  );
}
