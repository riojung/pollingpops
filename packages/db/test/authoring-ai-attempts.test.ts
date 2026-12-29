import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  authoringAiOperations,
  CanvasBoardCreateSchema,
  IdeaBoardCreateSchema,
  LegacyReportSchema,
  RoundBriefGenerationSchema,
  ideaBoardBriefProposalRevision,
  reviewedBriefInputDigest,
  sourcePresentationBriefSourceDigest,
  surveyBriefProposalRevision,
  type AuthoringAiOperation,
  type RoundBriefGeneration,
  type RoundBriefInputs,
  type SourceIdeaBoardBriefProposal,
  type SourceSurveyBriefProposal,
} from "@openround/contracts";
import {
  assertRestrictedRuntimeDatabasePrincipal,
  AuthoringJobRequestConflictError,
  AuthoringJobUnavailableError,
  createAuthoringAiAttemptRepository,
  createCanvasBoardRepository,
  createIdeaBoardRepository,
  createPlatformRepository,
  createRoundBriefJobRepository,
  createRoundSummaryApprovalRepository,
  createSurveyRepository,
  IdeaBoardBriefProposalError,
  MemoryRepository,
  PostgresRepository,
  projectPrivateRoundTemplateSeed,
  roundQuestionProposalRevision,
  type AuthoringAiAttemptRepository,
  type AuthoringAiUsageBasis,
  type AuthoringAiUsageBudget,
  type CreatorContext,
  type QuizRecord,
  type Repository,
  type ReserveAuthoringAiAttempt,
} from "../src/index.js";
import { getMemoryPlatformRepository } from "../src/platform-memory.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import {
  assistanceFence,
  assistanceProposal,
  presentationAssistanceFixture,
} from "./support/presentation-assistance-conformance.js";
import {
  questionSuggestionsFixture,
  readyQuestionSuggestions,
} from "./support/presentation-question-suggestions-conformance.js";
import { textFence, textProposal } from "./support/presentation-text-assistance-conformance.js";
import { createRoundReportFixture } from "./support/report-history-evidence-conformance.js";
import { summaryMember } from "./support/session-summary-conformance.js";
import { surveyPagesFixture } from "./support/survey-pages-conformance.js";

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;
const billingKey = "a".repeat(64);
const usageBasis: AuthoringAiUsageBasis = {
  route: "primary",
  billingKey,
  inputTokenLimit: 100,
  outputTokenLimit: 20,
  inputUsdMicrosPerMillion: 100_000,
  outputUsdMicrosPerMillion: 200_000,
};
const uncappedUsage: AuthoringAiUsageBudget = {
  basis: usageBasis,
  monthlyTokenLimit: null,
  monthlyUsdMicrosLimit: null,
};

function reservation(
  workspaceId: string,
  jobId: string,
  now: Date,
  operation: AuthoringAiOperation = "round_source",
): Omit<ReserveAuthoringAiAttempt, "usage"> {
  return {
    attemptId: randomUUID(),
    workspaceId,
    jobId,
    operation,
    now,
    expiresAt: new Date(now.getTime() + 60_000),
    monthlyLimit: 5,
    concurrentLimit: 1,
  };
}

function finishInput({ attemptId, workspaceId, now }: ReserveAuthoringAiAttempt) {
  return { attemptId, workspaceId, now };
}

for (const backend of ["memory", "postgres"] as const) {
  describe.skipIf(backend === "postgres" && !(adminUrl && runtimeUrl))(
    `authoring AI execution attempts (${backend})`,
    () => {
      const database = `authoring_attempts_${randomUUID().replaceAll("-", "")}`;
      const owners = new Set<string>();
      let repository: Repository;
      let peer: Repository;
      let databaseCreated = false;
      let attempts: AuthoringAiAttemptRepository;
      let peerAttempts: AuthoringAiAttemptRepository;

      beforeAll(async () => {
        if (backend === "memory") {
          repository = peer = new MemoryRepository();
        } else {
          await preparePostgresTestRuntime(adminUrl!, runtimeUrl!);
          const cluster = new PostgresRepository(adminUrl!);
          try {
            await cluster.pool.query(`CREATE DATABASE "${database}"`);
            databaseCreated = true;
          } finally {
            await cluster.close();
          }
          const admin = new URL(adminUrl!);
          const runtime = new URL(runtimeUrl!);
          admin.pathname = runtime.pathname = `/${database}`;
          const administrator = new PostgresRepository(admin.toString());
          try {
            await administrator.migrate();
          } finally {
            await administrator.close();
          }
          const postgres = new PostgresRepository(runtime.toString());
          repository = postgres;
          const worker = new URL(runtime);
          worker.searchParams.set("options", "-c default_transaction_isolation=serializable");
          peer = new PostgresRepository(worker.toString());
          await postgres.initialize();
          assertRestrictedRuntimeDatabasePrincipal(
            await postgres.inspectRuntimeDatabasePrincipal(),
          );
        }
        attempts = createAuthoringAiAttemptRepository(repository);
        peerAttempts = createAuthoringAiAttemptRepository(peer);
      }, 60_000);

      afterEach(async () => {
        for (const owner of owners) await repository.deleteAccount(owner);
        owners.clear();
      });

      afterAll(async () => {
        await repository?.close();
        if (peer !== repository) await peer?.close();
        if (!databaseCreated) return;
        const cluster = new PostgresRepository(adminUrl!);
        try {
          await dropPostgresTestDatabase(cluster.pool, database);
        } finally {
          await cluster.close();
        }
      });

      async function fixture() {
        const f = await presentationAssistanceFixture(repository);
        owners.add(f.actor.userId);
        return f;
      }

      async function summaryFixture(actor: CreatorContext) {
        const round = await createRoundReportFixture(repository, actor);
        const session = await round.createSession(true);
        const report = LegacyReportSchema.parse({
          id: randomUUID(),
          sessionId: session.id,
          status: "ready",
          generatedAt: round.now.toISOString(),
          expiresAt: round.expiresAt.toISOString(),
          metrics: { participantCount: 6, completedCount: 6, answerCount: 6, accuracyPercent: 50 },
          questions: [],
          participants: [],
        });
        await repository.saveReport(actor.workspaceId, report);
        const versioned = (await repository.getVersionedReportBySession(
          actor.workspaceId,
          session.id,
        ))!;
        const approvals = createRoundSummaryApprovalRepository(repository);
        const approvalInput = {
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          sessionId: session.id,
          quizVersionId: session.quizVersionId,
          reportId: report.id,
          reportRevision: versioned.revision,
          disclosureRevision: 1,
          evidenceRevision: "a".repeat(64),
          evidenceIds: ["question-1"],
          expiresAt: new Date(round.now.getTime() + 60_000),
          now: round.now,
        };
        const approval = (await approvals.saveApproval(approvalInput))!;
        const reserve = (summaryApprovalId = approval.id, now = new Date()) => ({
          ...reservation(actor.workspaceId, randomUUID(), now, "round_summary"),
          summaryApprovalId,
          usage: uncappedUsage,
        });
        return { report, approval, approvals, approvalInput, reserve };
      }

      async function briefFixture(sessionLifetimeMs = 15 * 60_000) {
        const f = await fixture();
        const sessionId = randomUUID();
        const tokenHash = randomUUID();
        await repository.createCreatorSession({
          id: sessionId,
          userId: f.actor.userId,
          activeWorkspaceId: f.actor.workspaceId,
          tokenHash,
          createdAt: f.now,
          expiresAt: new Date(f.now.getTime() + sessionLifetimeMs),
        });
        const input = {
          id: randomUUID(),
          actorId: f.actor.userId,
          workspaceId: f.actor.workspaceId,
          sessionId,
          requestHash: "a".repeat(64),
          turnDigest: "b".repeat(64),
          payload: {
            prompt: "Plan a short fictional workshop with symbols \u0000 and \ud800",
            language: "en-CA" as const,
            excerpts: [],
          },
          historyExpiresAt: null,
          createdAt: f.now,
        };
        const output = {
          brief: {
            title: "Fictional workshop",
            audience: "Workshop participants",
            durationMinutes: 5,
            language: "en-CA" as const,
            style: "Discussion",
            objective: "Identify a fictional starting point",
            assumptions: ["Participants know the symbols \u0000 and \ud800"],
          },
          summary: [],
        };
        const policy = await createPlatformRepository(repository).getFeaturePolicy();
        return {
          ...f,
          input,
          output,
          tokenHash,
          approval: { featurePolicyRevision: policy?.revision ?? 0 },
          jobs: createRoundBriefJobRepository(repository),
          peerJobs: createRoundBriefJobRepository(peer),
          at: (ms: number) => new Date(f.now.getTime() + ms),
        };
      }

      async function catalogBriefFixture({
        sourceWorkspaceId,
        presentation = false,
      }: { sourceWorkspaceId?: string; presentation?: boolean } = {}) {
        const f = await briefFixture();
        const draft = {
          title: "Fictional Library Round",
          description: "Workshop discussion prompts",
          questions: [],
        };
        const quiz = await repository.createQuiz({
          id: randomUUID(),
          workspaceId: sourceWorkspaceId ?? f.input.workspaceId,
          title: draft.title,
          description: draft.description,
          draft,
          status: "draft",
          currentVersionId: null,
          createdAt: f.now,
          updatedAt: f.now,
        });
        const catalog = {
          round: {
            ref: { id: quiz.id, revision: quiz.draftRevision ?? 0, digest: "c".repeat(64) },
            title: draft.title,
            description: draft.description,
          },
          starter: {
            ref: {
              id: "exit-ticket" as const,
              locale: "en-CA" as const,
              contentVersion: "fixture-v1",
              digest: "d".repeat(64),
            },
            title: "Fictional starter",
            description: "Workshop feedback prompts",
            audience: "Workshop participants",
            durationMinutes: 5,
          },
        };
        const presentationBrief = {
          ...f.output.brief,
          assumptions: ["Participants are new to the workshop"],
        };
        const input = {
          ...f.input,
          payload: {
            ...f.input.payload,
            catalog: { round: catalog.round.ref, starter: catalog.starter.ref },
            ...(presentation ? { prompt: presentationBrief.objective, presentationBrief } : {}),
          },
        };
        await f.jobs.admit(input, f.since, 2);
        const claim = (await f.peerJobs.claim(f.at(1), f.at(300_000)))!;
        return { ...f, input, claim, quiz, catalog, approval: { ...f.approval, catalog } };
      }

      async function catalogPresentationFixture() {
        const f = await catalogBriefFixture({ presentation: true });
        const output: RoundBriefGeneration = {
          brief: f.input.payload.presentationBrief!,
          summary: [],
          presentationProposal: {
            sourceDigest: sourcePresentationBriefSourceDigest([], f.catalog),
            provider: "ollama",
            model: "local-fixture",
            slides: [
              {
                title: "Workshop discussion",
                body: "Discuss the Fictional Library Round with workshop participants.",
                speakerNotes: "",
                citations: [
                  {
                    sourceId: "catalog:round:title",
                    locator: "Library Round title",
                    quote: f.catalog.round.title,
                  },
                  {
                    sourceId: "catalog:starter:audience",
                    locator: "Built-in starter audience",
                    quote: f.catalog.starter.audience,
                  },
                ],
              },
            ],
          },
        };
        expect(f.claim.payload).toEqual(f.input.payload);
        expect(await f.peerJobs.beginDispatch(f.claim, () => f.at(2), f.approval)).toBeTruthy();
        return { ...f, output };
      }

      async function prepareQuestionProposal(withCatalog: boolean) {
        const source = withCatalog ? await catalogBriefFixture() : undefined;
        const f = source ?? (await briefFixture());
        const questionBrief = f.output.brief;
        const input = {
          ...f.input,
          ...(source ? { id: randomUUID() } : {}),
          payload: { ...f.input.payload, prompt: questionBrief.objective, questionBrief },
        };
        const questionIds = Array.from({ length: 4 }, () => randomUUID());
        const output: RoundBriefGeneration = {
          ...f.output,
          proposal: {
            draft: {
              title: questionBrief.title,
              description: questionBrief.objective,
              category: "general",
              experiencePreset: { id: "focus", version: 1 },
              questions: questionIds.map((id, index) => ({
                id,
                type: "single_select",
                prompt: [
                  "Spot the sample",
                  "Explain the pattern",
                  "Check the rule",
                  "Test it in a new setting",
                ][index]!,
                choices: [
                  { id: randomUUID(), label: "Matches the rule", isCorrect: true },
                  {
                    id: randomUUID(),
                    label: "Changes the rule",
                    isCorrect: false,
                    feedback: "This changes the required pattern.",
                  },
                ],
                explanation: "Choose the response that preserves the pattern.",
                purpose: index === 2 ? "diagnostic" : "practice",
                delivery: index === 3 ? "recheck" : "main",
                linkedRecheckQuestionId: index === 2 ? questionIds[3]! : null,
                conceptKeys: index >= 2 ? ["pattern"] : [],
                confidence: "off",
                basePoints: 100,
                timeLimitSeconds: 30,
                mediaId: null,
                mediaAlt: null,
              })),
            },
            intervention: { title: "Review the rule", body: "Compare a match with a near miss." },
            citations: [],
          },
        };
        return { ...f, input, output, source };
      }

      async function questionProposalFixture(withCatalog: boolean) {
        const f = await prepareQuestionProposal(withCatalog);
        const { source, input, output } = f;
        if (source) await f.jobs.cancel(source.claim, f.at(2));
        expect(await f.jobs.admit(input, f.since, 2)).toMatchObject({ created: true });
        const claim = (await f.peerJobs.claim(f.at(1), f.at(300_000)))!;
        expect(claim.payload).toEqual(input.payload);
        expect(await f.peerJobs.beginDispatch(claim, () => f.at(2), f.approval)).toBeTruthy();
        expect(await f.peerJobs.complete(claim, output, f.at(3))).toBe(true);
        return f;
      }

      async function seededQuestionProposalFixture() {
        const f = await prepareQuestionProposal(false);
        const { input, output, jobs, peerJobs, at } = f;
        const draft = output.proposal!.draft;
        const source = await repository.createQuiz({
          id: randomUUID(),
          workspaceId: input.workspaceId,
          title: draft.title,
          description: draft.description,
          draft,
          status: "draft",
          currentVersionId: null,
          createdAt: f.now,
          updatedAt: f.now,
        });
        const save = {
          actorId: input.actorId,
          workspaceId: input.workspaceId,
          id: randomUUID(),
          sourceRoundId: source.id,
          sourceDraftRevision: source.draftRevision ?? 0,
        };
        const { template } = await repository.savePrivateRoundTemplate(save);
        const privateTemplate = projectPrivateRoundTemplateSeed(
          save,
          { id: save.id, mode: "style" },
          template.draft,
        )!;
        const catalog = { privateTemplate };
        const approval = { ...f.approval, catalog };
        const seededInput = {
          ...input,
          payload: { ...input.payload, catalog: { privateTemplate: privateTemplate.ref } },
        };
        await jobs.admit(seededInput, f.since, 2);
        const claim = (await peerJobs.claim(at(1), at(300_000)))!;
        const identity = {
          actorId: input.actorId,
          workspaceId: input.workspaceId,
          idempotencyKey: randomUUID(),
          requestHash: "e".repeat(64),
        };
        const quiz: QuizRecord = {
          ...source,
          id: randomUUID(),
          lastEditedBy: identity.actorId,
        };
        return {
          ...f,
          input: seededInput,
          approval,
          claim,
          save,
          identity,
          quiz,
          dispatch: (approved = approval) => peerJobs.beginDispatch(claim, () => at(2), approved),
          complete: (result = output) =>
            peerJobs.complete(claim, result, at(3), catalog, approval.featurePolicyRevision),
          remove: () => repository.deletePrivateRoundTemplate(save, save.id),
          apply: (request = identity, target = quiz) =>
            peer.createImportedQuiz(target, request, {
              roundBriefProposal: {
                jobId: input.id,
                sessionId: input.sessionId,
                proposalRevision: roundQuestionProposalRevision(output.proposal!),
                featurePolicyRevision: approval.featurePolicyRevision,
              },
            }),
        };
      }

      it("rejects a substituted private template pin or projection at dispatch", async () => {
        const f = await seededQuestionProposalFixture();
        const { privateTemplate } = f.approval.catalog;
        expect(
          await f.dispatch({
            ...f.approval,
            catalog: {
              privateTemplate: {
                ...privateTemplate,
                ref: { ...privateTemplate.ref, digest: "a".repeat(64) },
              },
            },
          }),
        ).toBeNull();
        expect(
          await f.dispatch({
            ...f.approval,
            catalog: { privateTemplate: { ...privateTemplate, title: "Substituted title" } },
          }),
        ).toBeNull();
        expect(await f.dispatch()).toBeTruthy();
      });

      it("rejects a proposal with a preset outside the approved private template design", async () => {
        const f = await seededQuestionProposalFixture();
        expect(await f.dispatch()).toBeTruthy();
        const proposal = f.output.proposal!;
        await expect(
          f.complete({
            ...f.output,
            proposal: {
              ...proposal,
              draft: { ...proposal.draft, experiencePreset: { id: "studio", version: 1 } },
            },
          }),
        ).rejects.toBeInstanceOf(AuthoringJobRequestConflictError);
        expect(await f.complete()).toBe(true);
      });

      it.each(["dispatch", "completion", "apply"] as const)(
        "fences %s when the private template is removed after catalog resolution",
        async (step) => {
          const f = await seededQuestionProposalFixture();
          if (step !== "dispatch") expect(await f.dispatch()).toBeTruthy();
          if (step === "apply") expect(await f.complete()).toBe(true);
          expect(await f.remove()).toBe(true);
          if (step === "dispatch") {
            expect(await f.dispatch()).toBeNull();
            expect(await f.jobs.requeueUnsent(f.claim, f.at(2), f.at(2))).toBe(true);
          } else if (step === "completion") {
            expect(await f.complete()).toBe(false);
            expect(await f.jobs.get(f.input, f.at(4))).toMatchObject({ output: null });
          } else {
            await expect(f.apply()).rejects.toMatchObject({ code: "ROUND_PROPOSAL_UNAVAILABLE" });
            expect(await repository.getImportedQuiz(f.identity)).toBeNull();
          }
        },
      );

      it("recovers a committed seeded Apply after the template is removed", async () => {
        const f = await seededQuestionProposalFixture();
        expect(await f.dispatch()).toBeTruthy();
        expect(await f.complete()).toBe(true);
        expect(await f.jobs.get(f.input, f.at(4))).toMatchObject({
          status: "ready",
          payload: null,
          proposalReview: { catalog: f.input.payload.catalog },
        });
        const created = await f.apply();
        expect(created.status).toBe("created");
        expect(await f.remove()).toBe(true);
        expect(await f.apply()).toEqual({ status: "duplicate", quiz: created.quiz });
        await expect(
          f.apply({ ...f.identity, idempotencyKey: randomUUID() }, { ...f.quiz, id: randomUUID() }),
        ).rejects.toMatchObject({
          code: "ROUND_PROPOSAL_UNAVAILABLE",
        });
      });

      it("requires a seeded question rewrite to retain its parent template pin", async () => {
        const f = await seededQuestionProposalFixture();
        expect(await f.dispatch()).toBeTruthy();
        expect(await f.complete()).toBe(true);
        const parent = (await f.jobs.get(f.input, f.at(4)))!;
        const proposal = f.output.proposal!;
        const questionId = proposal.draft.questions[0]!.id;
        const input = {
          ...f.input,
          id: randomUUID(),
          createdAt: f.at(5),
          historyExpiresAt: parent.expiresAt,
          payload: {
            ...f.input.payload,
            prompt: "Make this question more concise.",
            questionRewrite: {
              parentJobId: parent.id,
              proposalRevision: roundQuestionProposalRevision(proposal),
              questionId,
            },
          },
        };
        await expect(
          f.jobs.admit({ ...input, payload: { ...input.payload, catalog: undefined } }, f.since, 2),
        ).rejects.toMatchObject({ name: "RoundBriefRewriteParentUnavailableError" });
        await f.jobs.admit(input, f.since, 2);
        const claim = (await f.peerJobs.claim(f.at(1_000), f.at(300_000)))!;
        expect(await f.peerJobs.beginDispatch(claim, () => f.at(1_001), f.approval)).toBeTruthy();
        const rewritten = {
          brief: f.output.brief,
          summary: [],
          questionRewrite: {
            questionId,
            prompt: "Which option preserves the pattern?",
            explanation: "Only the match follows the original rule.",
            choices: [
              { label: "A match", isCorrect: true, feedback: "It follows the rule." },
              { label: "A change", isCorrect: false, feedback: "It changes the rule." },
              { label: "A reversal", isCorrect: false, feedback: "It reverses the rule." },
            ],
          },
        };
        expect(
          await f.peerJobs.complete(
            claim,
            rewritten,
            f.at(1_002),
            f.approval.catalog,
            f.approval.featurePolicyRevision,
          ),
        ).toBe(true);
        expect(await f.jobs.get(input, f.at(1_003))).toMatchObject({
          status: "ready",
          proposalReview: { catalog: input.payload.catalog },
        });
      });

      it.skipIf(backend !== "postgres").each(["dispatch", "completion", "apply"] as const)(
        "rechecks a private template removed while %s waits for its row",
        async (step) => {
          const f = await seededQuestionProposalFixture();
          if (step !== "dispatch") expect(await f.dispatch()).toBeTruthy();
          if (step === "apply") expect(await f.complete()).toBe(true);
          const postgres = repository as PostgresRepository;
          let pending!: Promise<unknown>;
          await postgres.systemTransaction(async (client) => {
            await client.query(
              "SELECT set_config('app.workspace_id', $1, true), set_config('app.user_id', $2, true)",
              [f.save.workspaceId, f.save.actorId],
            );
            const removed = await client.query(
              `UPDATE private_round_templates SET draft = NULL
               WHERE workspace_id = $1 AND actor_id = $2 AND id = $3`,
              [f.save.workspaceId, f.save.actorId, f.save.id],
            );
            expect(removed.rowCount).toBe(1);
            pending =
              step === "dispatch" ? f.dispatch() : step === "completion" ? f.complete() : f.apply();
            void pending.catch(() => undefined);
            await vi.waitFor(async () => {
              const blocked = await client.query(
                "SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))",
              );
              expect(blocked.rowCount).toBe(1);
            });
          });
          if (step === "dispatch") await expect(pending).resolves.toBeNull();
          else if (step === "completion") await expect(pending).resolves.toBe(false);
          else await expect(pending).rejects.toMatchObject({ code: "ROUND_PROPOSAL_UNAVAILABLE" });
        },
      );

      it("rechecks the Round Experiences switch before dispatch, completion, and Apply", async () => {
        const f = await seededQuestionProposalFixture();
        const initial = await repository.getOperationalFeatures();
        const toggle = (roundExperiences: boolean) =>
          repository.updateOperationalFeatures({ roundExperiences }, randomUUID());
        try {
          await toggle(false);
          expect(await f.dispatch()).toBeNull();
          await toggle(true);
          expect(await f.dispatch()).toBeTruthy();
          await toggle(false);
          expect(await f.complete()).toBe(false);
          await toggle(true);
          expect(await f.complete()).toBe(true);
          await toggle(false);
          await expect(f.apply()).rejects.toMatchObject({ code: "ROUND_PROPOSAL_ACCESS_DENIED" });
        } finally {
          await toggle(initial.roundExperiences);
        }
      });

      it("round trips a question proposal and clears its private queued inputs", async () => {
        const f = await questionProposalFixture(false);
        expect(await f.jobs.get(f.input, f.at(4))).toMatchObject({
          status: "ready",
          payload: null,
          output: f.output,
          proposalReview: {},
        });
        expect(await repository.listQuizzes(f.input.workspaceId)).toHaveLength(0);
      });

      async function questionRewriteFixture() {
        const f = await questionProposalFixture(false);
        const childCreatedAt = 300_000;
        // Keep the session live beyond the parent so its expiry bounds the grant.
        await repository.renewCreatorSession(f.tokenHash, f.at(childCreatedAt), "continue");
        const parent = (await f.jobs.get(f.input, f.at(childCreatedAt)))!;
        const proposal = f.output.proposal!;
        const questionId = proposal.draft.questions[0]!.id;
        const rewriteInput = {
          ...f.input,
          id: randomUUID(),
          createdAt: f.at(childCreatedAt),
          historyExpiresAt: parent.expiresAt,
          payload: {
            ...f.input.payload,
            prompt: "Make this question more concise.",
            questionRewrite: {
              parentJobId: f.input.id,
              proposalRevision: roundQuestionProposalRevision(proposal),
              questionId,
            },
          },
        };
        const rewriteOutput = {
          brief: f.output.brief,
          summary: [],
          questionRewrite: {
            questionId,
            prompt: "Which option preserves the pattern?",
            explanation: "Only the match follows the original rule.",
            choices: [
              { label: "A match", isCorrect: true, feedback: "It follows the rule." },
              { label: "A change", isCorrect: false, feedback: "It changes the rule." },
              { label: "A reversal", isCorrect: false, feedback: "It reverses the rule." },
            ],
          },
        };
        return { ...f, parent, rewriteInput, rewriteOutput, childCreatedAt };
      }

      it.skipIf(backend !== "memory").each(["admission", "completion"] as const)(
        "rejects a rewrite when the parent expires during the memory store wait for %s",
        async (operation) => {
          const f = await questionRewriteFixture();
          const { rewriteInput: input, rewriteOutput, parent } = f;
          const beforeExpiry = new Date(parent.expiresAt.getTime() - 1);
          let claim = null;
          if (operation === "completion") {
            await f.jobs.admit(input, f.since, 2);
            claim = (await f.jobs.claim(f.at(f.childCreatedAt + 1), f.at(700_000)))!;
            expect(
              await f.jobs.beginDispatch(claim, () => f.at(f.childCreatedAt + 2), f.approval),
            ).toBeTruthy();
          }
          const clock = vi.spyOn(Date, "now").mockReturnValue(beforeExpiry.getTime());
          let signalHeld!: () => void;
          const held = new Promise<void>((resolve) => {
            signalHeld = resolve;
          });
          let release!: () => void;
          const released = new Promise<void>((resolve) => {
            release = resolve;
          });
          const { memoryStore } = getMemoryPlatformRepository(repository as MemoryRepository);
          const blocker = memoryStore.transaction(`workspace:${input.workspaceId}`, async () => {
            signalHeld();
            await released;
          });
          try {
            await held;
            const result = claim
              ? expect(f.jobs.complete(claim, rewriteOutput, beforeExpiry)).resolves.toBe(false)
              : expect(
                  f.jobs.admit({ ...input, createdAt: beforeExpiry }, f.since, 2),
                ).rejects.toThrow("The reviewed Round question proposal is unavailable");
            clock.mockReturnValue(parent.expiresAt.getTime());
            release();
            await result;
          } finally {
            release();
            await blocker;
            clock.mockRestore();
          }
          const job = await f.jobs.get(input, parent.expiresAt);
          if (claim) expect(job).toMatchObject({ status: "processing", output: null });
          else {
            expect(job).toBeNull();
            expect(
              await f.jobs.admit(
                { ...f.input, id: randomUUID(), createdAt: parent.expiresAt },
                f.since,
                2,
              ),
            ).toMatchObject({ created: true });
          }
        },
      );

      it.skipIf(backend !== "postgres").each([
        ["dispatch", "workspace"],
        ["dispatch", "account"],
        ["completion", "workspace"],
        ["completion", "account"],
      ] as const)(
        "waits for the %s erasure fence before locking a rewrite row (%s scope)",
        async (operation, erasure) => {
          const f = await questionRewriteFixture();
          const { rewriteInput: input, rewriteOutput, childCreatedAt } = f;
          const postgres = repository as PostgresRepository;
          await f.jobs.admit(input, f.since, 2);
          const claim = (await f.peerJobs.claim(f.at(childCreatedAt + 1), f.at(700_000)))!;
          if (operation === "completion") {
            expect(
              await f.peerJobs.beginDispatch(claim, () => f.at(childCreatedAt + 2), f.approval),
            ).toBeTruthy();
          }
          let worker: Promise<unknown> | undefined;
          try {
            await postgres.systemTransaction(async (client) => {
              if (erasure === "workspace") {
                await client.query("UPDATE workspaces SET deletion_started_at = $2 WHERE id = $1", [
                  input.workspaceId,
                  f.at(childCreatedAt + 3),
                ]);
              } else {
                await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [
                  input.actorId,
                ]);
              }
              // Model erasure encountering the earlier proposal before the rewrite row.
              await client.query("SELECT id FROM round_brief_jobs WHERE id = $1 FOR UPDATE", [
                f.input.id,
              ]);
              worker =
                operation === "completion"
                  ? f.peerJobs.complete(claim, rewriteOutput, f.at(childCreatedAt + 4))
                  : f.peerJobs.beginDispatch(claim, () => f.at(childCreatedAt + 4), f.approval);
              await vi.waitFor(async () => {
                const blocked = await client.query(
                  "SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))",
                );
                expect(blocked.rowCount).toBe(1);
              });
              // The worker should be waiting on the scope, leaving the child for erasure.
              await client.query(
                "SELECT id FROM round_brief_jobs WHERE id = $1 FOR UPDATE NOWAIT",
                [input.id],
              );
              if (erasure === "workspace") {
                await client.query("DELETE FROM round_brief_jobs WHERE workspace_id = $1", [
                  input.workspaceId,
                ]);
              } else {
                await client.query("DELETE FROM round_brief_jobs WHERE actor_id = $1", [
                  input.actorId,
                ]);
              }
            });
            expect(await worker).toBe(operation === "completion" ? false : null);
          } finally {
            await worker?.catch(() => undefined);
          }
        },
      );

      it.each(["canceled", "wrong revision"] as const)(
        "rejects an unavailable parent before consuming a rewrite admission (%s)",
        async (parentState) => {
          const f = await questionRewriteFixture();
          const input = f.rewriteInput;
          if (parentState === "canceled") await f.jobs.cancel(f.input, f.at(f.childCreatedAt - 1));
          else input.payload.questionRewrite.proposalRevision = "0".repeat(64);

          await expect(f.jobs.admit(input, f.since, 2)).rejects.toThrow(
            "The reviewed Round question proposal is unavailable",
          );
          expect(await f.jobs.get(input, input.createdAt)).toBeNull();
          expect(
            await f.jobs.admit(
              { ...f.input, id: randomUUID(), createdAt: input.createdAt },
              f.since,
              2,
            ),
          ).toMatchObject({ created: true });
        },
      );

      it.skipIf(backend !== "postgres")(
        "keeps new and deferred rewrites outside the legacy worker's claim window",
        async () => {
          const f = await questionRewriteFixture();
          const input = f.rewriteInput;
          const postgres = repository as PostgresRepository;
          async function legacyEligible(now: Date) {
            const { rows } = await postgres.systemTransaction((client) =>
              client.query(
                `SELECT id FROM round_brief_jobs
                 WHERE workspace_id = $1 AND id = $2 AND available_at <= $3 AND expires_at > $3
                   AND (status = 'pending'
                     OR (status = 'processing' AND lease_until <= $3 AND NOT dispatch_started))`,
                [input.workspaceId, input.id, now],
              ),
            );
            return rows;
          }
          const firstClaimTime = f.at(f.childCreatedAt + 1);
          const leaseUntil = f.at(f.childCreatedAt + 60_000);
          const retryAt = f.at(f.childCreatedAt + 30_000);
          expect(await f.jobs.admit(input, f.since, 2)).toMatchObject({ created: true });
          expect(await legacyEligible(firstClaimTime)).toEqual([]);
          const claim = await f.peerJobs.claim(firstClaimTime, leaseUntil);
          expect(claim).toMatchObject({ id: input.id, availableAt: input.createdAt });
          expect(await f.peerJobs.requeueUnsent(claim!, retryAt, firstClaimTime)).toBe(true);
          expect(await legacyEligible(retryAt)).toEqual([]);
          expect(await f.jobs.claim(f.at(f.childCreatedAt + 29_999), leaseUntil)).toBeNull();
          expect(await f.jobs.claim(retryAt, leaseUntil)).toMatchObject({
            id: input.id,
            availableAt: retryAt,
          });
        },
      );

      it.each([
        "ready",
        "canceled before dispatch",
        "expired before dispatch",
        "canceled before completion",
        "expired before completion",
      ] as const)(
        "requires the original parent proposal when dispatching and completing a rewrite (%s)",
        async (parentState) => {
          const f = await questionRewriteFixture();
          const { childCreatedAt, parent, rewriteInput: input, rewriteOutput: output } = f;
          expect(await f.jobs.admit(input, f.since, 2)).toMatchObject({ created: true });
          const claim = (await f.peerJobs.claim(f.at(childCreatedAt + 1), f.at(700_000)))!;
          if (parentState === "canceled before dispatch")
            await f.jobs.cancel(f.input, f.at(childCreatedAt + 2));
          const grant = await f.peerJobs.beginDispatch(
            claim,
            () =>
              parentState === "expired before dispatch"
                ? parent.expiresAt
                : f.at(childCreatedAt + 3),
            f.approval,
          );
          if (parentState.endsWith("before dispatch")) {
            expect(grant).toBeNull();
            return;
          }
          expect(grant).toMatchObject({ expiresAt: parent.expiresAt });
          const completionTime =
            parentState === "expired before completion"
              ? parent.expiresAt
              : f.at(childCreatedAt + 5);
          if (parentState === "canceled before completion")
            await f.jobs.cancel(f.input, f.at(childCreatedAt + 4));
          const completed = await f.peerJobs.complete(claim, output, completionTime);
          if (parentState !== "ready") {
            expect(completed).toBe(false);
            expect(await f.jobs.get(input, completionTime)).toMatchObject({
              status: "processing",
              output: null,
            });
            return;
          }
          expect(completed).toBe(true);
          expect(await f.jobs.get(input, completionTime)).toMatchObject({
            status: "ready",
            payload: null,
            output,
          });
          expect(await f.jobs.get(f.input, f.at(childCreatedAt + 5))).toMatchObject({
            output: f.output,
          });
          expect(await repository.listQuizzes(f.input.workspaceId)).toHaveLength(0);
        },
      );

      it.skipIf(backend !== "postgres").each(["canceled", "expired"] as const)(
        "keeps stored output compatible and clears its private review when %s",
        async (status) => {
          const f = await questionProposalFixture(true);
          const postgres = repository as PostgresRepository;
          await postgres.systemTransaction(async (client) => {
            const {
              rows: [stored],
            } = await client.query(
              `SELECT output, proposal_review FROM round_brief_jobs
               WHERE workspace_id = $1 AND id = $2`,
              [f.input.workspaceId, f.input.id],
            );
            expect(RoundBriefGenerationSchema.parse(stored!.output)).toEqual(f.output);
            expect(stored!.proposal_review).toEqual({ catalog: f.source!.input.payload.catalog });

            if (status === "canceled") {
              // Use the baseline handler's update, which only knows about the public output.
              await client.query(
                `UPDATE round_brief_jobs SET status = 'canceled', output = NULL
                 WHERE workspace_id = $1 AND id = $2`,
                [f.input.workspaceId, f.input.id],
              );
            }
          });
          if (status === "expired")
            expect(await f.jobs.get(f.input, f.at(10 * 60_000))).toMatchObject({ status });
          const result = await postgres.systemTransaction((client) =>
            client.query(
              `SELECT status, output, proposal_review FROM round_brief_jobs
               WHERE workspace_id = $1 AND id = $2`,
              [f.input.workspaceId, f.input.id],
            ),
          );
          expect(result.rows).toEqual([{ status, output: null, proposal_review: null }]);
        },
      );

      async function reviewedRoundImportFixture(withCatalog: boolean) {
        const f = await questionProposalFixture(withCatalog);
        const proposal = f.output.proposal!;
        const proposalRevision = roundQuestionProposalRevision(proposal);
        const identity = {
          workspaceId: f.input.workspaceId,
          actorId: f.input.actorId,
          idempotencyKey: randomUUID(),
          requestHash: "e".repeat(64),
        };
        const quiz = {
          id: randomUUID(),
          workspaceId: identity.workspaceId,
          lastEditedBy: identity.actorId,
          title: proposal.draft.title,
          description: proposal.draft.description,
          draft: proposal.draft,
          status: "draft" as const,
          draftRevision: 0,
          currentVersionId: null,
          createdAt: f.at(5),
          updatedAt: f.at(5),
        };
        const options = {
          requireActiveOrganization: true,
          roundBriefProposal: {
            jobId: f.input.id,
            sessionId: f.input.sessionId,
            proposalRevision,
          },
        };
        const apply = (overrides = {}, id = identity, target: QuizRecord = quiz) =>
          peer.createImportedQuiz(target, id, {
            ...options,
            roundBriefProposal: { ...options.roundBriefProposal, ...overrides },
          });
        return { ...f, quiz, identity, apply };
      }

      it("requires clean workspace media and closes the denied Round image receipt", async () => {
        const f = await reviewedRoundImportFixture(false);
        const { identity } = f;
        const pendingImage = {
          id: randomUUID(),
          workspaceId: identity.workspaceId,
          objectKey: randomUUID(),
          mimeType: "image/png" as const,
          sizeBytes: 512,
          scanStatus: "pending" as const,
          altText: "A fraction diagram",
          createdAt: new Date(),
        };
        const image = await repository.createMediaAsset(pendingImage);
        const quiz = {
          ...f.quiz,
          draft: {
            ...f.quiz.draft,
            questions: f.quiz.draft.questions.map((question, index) =>
              index === 0 ? { ...question, mediaId: image.id, mediaAlt: image.altText } : question,
            ),
          },
        };
        const denying = { code: "ROUND_QUESTION_IMAGE_UNAVAILABLE" };
        await expect(f.apply({}, identity, quiz)).rejects.toMatchObject(denying);
        expect(await repository.getQuiz(identity.workspaceId, quiz.id)).toBeNull();

        const finalizationToken = randomUUID();
        await repository.claimMediaAssetFinalization(
          identity.workspaceId,
          image.id,
          finalizationToken,
        );
        await repository.updateMediaAsset(identity.workspaceId, image.id, {
          scanStatus: "clean",
          objectKey: randomUUID(),
          finalizationToken,
          finalizedAt: new Date(),
        });
        await expect(f.apply({}, identity, quiz)).rejects.toMatchObject(denying);
        await expect(repository.getImportedQuiz(identity)).rejects.toMatchObject(denying);
        const foreign = await fixture();
        const foreignImage = await repository.createMediaAsset({
          ...pendingImage,
          id: randomUUID(),
          objectKey: randomUUID(),
          scanStatus: "clean",
          workspaceId: foreign.actor.workspaceId,
        });
        const boards = createCanvasBoardRepository(repository);
        const board = await boards.create(
          f.actor,
          CanvasBoardCreateSchema.parse({
            workspaceId: identity.workspaceId,
            title: "Private Canvas",
            boardType: "team",
            operationId: randomUUID(),
          }),
        );
        const boardImageId = randomUUID();
        const boardImage = {
          ...pendingImage,
          id: boardImageId,
          objectKey: `quarantine/${identity.workspaceId}/${boardImageId}.png`,
        };
        await boards.reserveMedia(f.actor, board.id, boardImage);
        await repository.claimMediaAssetFinalization(
          identity.workspaceId,
          boardImage.id,
          finalizationToken,
        );
        const cleanBoardImage = await repository.updateMediaAsset(
          identity.workspaceId,
          boardImage.id,
          {
            scanStatus: "clean",
            objectKey: randomUUID(),
            finalizationToken,
            finalizedAt: new Date(),
          },
        );
        expect(cleanBoardImage?.scanStatus).toBe("clean");
        const quizWithImage = (mediaId: string) => ({
          ...quiz,
          draft: {
            ...quiz.draft,
            questions: [{ ...quiz.draft.questions[0]!, mediaId }, ...quiz.draft.questions.slice(1)],
          },
        });
        for (const mediaId of [randomUUID(), foreignImage.id, boardImage.id]) {
          await expect(
            f.apply({}, { ...identity, idempotencyKey: randomUUID() }, quizWithImage(mediaId)),
          ).rejects.toMatchObject(denying);
        }

        const applied = await f.apply({}, { ...identity, idempotencyKey: randomUUID() }, quiz);
        expect(applied.status).toBe("created");
        expect(applied.quiz.draft.questions[0]?.mediaId).toBe(image.id);
        expect(
          (await repository.listMediaReferences(identity.workspaceId, image.id))
            .map((r) => r.ownerType)
            .sort(),
        ).toEqual(["quiz_draft", "quiz_history"]);
        expect(await repository.claimMediaAssetDeletion(identity.workspaceId, image.id)).toBeNull();
      });

      it.skipIf(backend !== "postgres")(
        "rechecks a worker pause while Apply waits for the catalog Round",
        async () => {
          const f = await reviewedRoundImportFixture(true);
          const postgres = repository as PostgresRepository;
          const platform = createPlatformRepository(repository);
          let applying: ReturnType<typeof f.apply> | undefined;
          try {
            await postgres.systemTransaction(async (client) => {
              await client.query("SELECT id FROM quizzes WHERE id = $1 FOR UPDATE", [
                f.source!.quiz.id,
              ]);
              applying = f.apply();
              await vi.waitFor(async () => {
                const blocked = await client.query(
                  "SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))",
                );
                expect(blocked.rowCount).toBe(1);
              });
              await platform.setWorkerControl("authoring-ai", true);
            });
            await expect(applying).rejects.toMatchObject({ code: "ROUND_PROPOSAL_PAUSED" });
            expect(await repository.getImportedQuiz(f.identity)).toBeNull();
          } finally {
            await applying?.catch(() => undefined);
            await platform.setWorkerControl("authoring-ai", false);
          }
        },
      );

      it.each([false, true])(
        "commits an exact reviewed proposal only while its job is current (catalog: %s)",
        async (withCatalog) => {
          const f = await reviewedRoundImportFixture(withCatalog);
          const { quiz, identity, apply } = f;

          await expect(apply({ proposalRevision: "0".repeat(64) })).rejects.toMatchObject({
            code: "ROUND_PROPOSAL_UNAVAILABLE",
          });
          await expect(apply({ sessionId: randomUUID() })).rejects.toMatchObject({
            code: "ROUND_PROPOSAL_UNAVAILABLE",
          });
          expect(await repository.getImportedQuiz(identity)).toBeNull();
          expect(await f.jobs.get(f.input, f.at(4))).toMatchObject({
            status: "ready",
            proposalReview: f.source ? { catalog: f.source.input.payload.catalog } : {},
          });

          if (f.source) {
            const source = f.source.quiz;
            if (repository instanceof PostgresRepository) {
              let applying!: ReturnType<typeof apply>;
              await repository.systemTransaction(async (client) => {
                await client.query(
                  "UPDATE quizzes SET draft_revision = draft_revision + 1 WHERE id = $1",
                  [source.id],
                );
                applying = apply();
                await vi.waitFor(async () => {
                  const blocked = await client.query(
                    "SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))",
                  );
                  expect(blocked.rowCount).toBe(1);
                });
              });
              await expect(applying).rejects.toMatchObject({ code: "ROUND_PROPOSAL_UNAVAILABLE" });
            } else {
              await repository.updateQuiz(source.workspaceId, source.id, {
                ...source.draft,
                description: "Edited after generation",
              });
              await expect(apply()).rejects.toMatchObject({ code: "ROUND_PROPOSAL_UNAVAILABLE" });
            }
            expect(await repository.getImportedQuiz(identity)).toBeNull();
            expect(await repository.getQuiz(quiz.workspaceId, quiz.id)).toBeNull();
            return;
          }

          const preference = {
            workspaceId: identity.workspaceId,
            actorId: identity.actorId,
            operation: "round_brief" as const,
          };
          await repository.setWorkspaceAuthoringAiOperation({ ...preference, enabled: false });
          try {
            await expect(apply()).rejects.toMatchObject({ code: "ROUND_PROPOSAL_ACCESS_DENIED" });
            expect(await repository.getImportedQuiz(identity)).toBeNull();
          } finally {
            await repository.setWorkspaceAuthoringAiOperation({ ...preference, enabled: true });
          }

          const platform = createPlatformRepository(repository);
          await platform.setWorkerControl("authoring-ai", true);
          try {
            await expect(apply()).rejects.toMatchObject({ code: "ROUND_PROPOSAL_PAUSED" });
            expect(await repository.getImportedQuiz(identity)).toBeNull();
          } finally {
            await platform.setWorkerControl("authoring-ai", false);
          }

          const accepted = await Promise.all([apply(), apply()]);
          expect(accepted.map(({ status }) => status).sort()).toEqual(["created", "duplicate"]);
          expect(accepted.map(({ quiz: saved }) => saved.id)).toEqual([quiz.id, quiz.id]);
          await platform.setWorkerControl("authoring-ai", true);
          try {
            expect(await apply()).toMatchObject({ status: "duplicate", quiz: { id: quiz.id } });
          } finally {
            await platform.setWorkerControl("authoring-ai", false);
          }
          expect(await f.jobs.cancel(f.input, f.at(6))).toMatchObject({
            status: "canceled",
            output: null,
          });
          expect(await apply()).toMatchObject({ status: "duplicate", quiz: { id: quiz.id } });
          await expect(
            apply({}, { ...identity, idempotencyKey: randomUUID() }, { ...quiz, id: randomUUID() }),
          ).rejects.toMatchObject({
            code: "ROUND_PROPOSAL_UNAVAILABLE",
          });
          expect(await repository.listQuizzes(quiz.workspaceId)).toHaveLength(1);
        },
      );

      it("fences an unadmitted Round brief request only for the editor who canceled it", async () => {
        const f = await briefFixture();
        const editor = (await fixture()).actor;
        await summaryMember(repository, f.actor, editor, "editor");
        const guessed = { ...f.input, actorId: editor.userId };
        expect(await f.jobs.get(f.input, f.at(0))).toBeNull();
        expect(await f.peerJobs.cancel(guessed, f.at(0))).toEqual({
          id: f.input.id,
          status: "canceled",
          expiresAt: f.at(10 * 60_000),
        });
        expect(await f.jobs.get(f.input, f.at(0))).toBeNull();
        expect(await f.jobs.admit(f.input, f.since, 1)).toMatchObject({ created: true });
        expect(await f.peerJobs.cancel(guessed, f.at(1))).toMatchObject({ status: "canceled" });
        expect(await f.jobs.get(f.input, f.at(1))).toMatchObject({ status: "pending" });

        const canceledInput = { ...f.input, id: randomUUID() };
        const canceled = await f.peerJobs.cancel(canceledInput, f.at(1));
        expect(canceled).toEqual({
          id: canceledInput.id,
          status: "canceled",
          expiresAt: f.at(10 * 60_000 + 1),
        });
        expect(await f.jobs.get(canceledInput, f.at(2))).toEqual(canceled);
        expect(await f.jobs.get({ ...canceledInput, actorId: editor.userId }, f.at(2))).toBeNull();
        expect(await f.jobs.admit(canceledInput, f.since, 1)).toEqual({
          job: canceled,
          created: false,
        });
        expect(await f.jobs.recover(canceledInput, f.at(2))).toEqual(canceled);
        expect(await repository.countAuthoringJobsSince(f.input.workspaceId, f.since)).toBe(1);
        expect(await attempts.getMonthlyAttemptUsage(f.input.workspaceId, f.now)).toBe(0);
        await f.jobs.cancel(f.input, f.at(2));
        expect(await f.jobs.claim(f.at(2), f.at(3))).toBeNull();
        await f.jobs.expire(f.at(10 * 60_000 + 1));
        expect(await f.jobs.get(canceledInput, f.at(10 * 60_000 + 1))).toBeNull();
      });

      it("admits one matching Round brief job and meters it against the shared cap", async () => {
        const f = await briefFixture();
        await repository.createAuthoringJob(f.legacy());
        const [first, second, other] = await Promise.all([
          f.jobs.admit(f.input, f.since, 2),
          f.peerJobs.admit(f.input, f.since, 2),
          f.jobs.admit({ ...f.input, id: randomUUID() }, f.since, 1),
        ]);
        expect([first?.created, second?.created].sort()).toEqual([false, true]);
        expect(other).toBeNull();
        expect(await repository.countAuthoringJobsSince(f.input.workspaceId, f.since)).toBe(2);
        await expect(
          f.peerJobs.admit({ ...f.input, requestHash: "c".repeat(64) }, f.since, 2),
        ).rejects.toBeInstanceOf(AuthoringJobRequestConflictError);
        const otherWorkspace = await briefFixture();
        expect(
          await f.jobs.get({ ...f.input, actorId: otherWorkspace.input.actorId }, f.at(1)),
        ).toBeNull();
        expect(
          await f.peerJobs.get({ ...otherWorkspace.input, id: f.input.id }, f.at(1)),
        ).toBeNull();
        expect(
          (await attempts.summary(f.at(1))).find(({ operation }) => operation === "round_brief"),
        ).toMatchObject({ queued: 1 });
        const claim = (await f.jobs.claim(f.at(1), f.at(300_000)))!;
        expect(claim.payload).toEqual(f.input.payload);
        const attempt = reservation(f.input.workspaceId, claim.id, f.at(1), "round_brief");
        expect(await peerAttempts.reserve(attempt)).toBe("reserved");
        expect(await attempts.finish({ ...finishInput(attempt), outcome: "succeeded" })).toBe(true);
        expect(await f.jobs.beginDispatch(claim, () => f.at(2), f.approval)).toMatchObject({
          expiresAt: claim.leaseUntil,
        });
        expect(await f.peerJobs.complete(claim, f.output, f.at(3))).toBe(true);
        const ready = await f.jobs.get(f.input, f.at(4));
        expect(ready).toMatchObject({
          status: "ready",
          payload: null,
          output: f.output,
        });
        expect(ready && "updatedAt" in ready && ready.updatedAt.getTime()).toBeGreaterThanOrEqual(
          f.at(3).getTime(),
        );
        expect(await f.jobs.cancel(f.input, f.at(5))).toMatchObject({
          status: "canceled",
          payload: null,
          output: null,
        });
        expect(await attempts.getMonthlyAttemptUsage(f.input.workspaceId, f.now)).toBe(1);
      });

      it("binds extended Presentation length to an admitted reviewed brief", async () => {
        const f = await briefFixture();
        const presentationLength = "extended" as const;
        const payload = { ...f.input.payload, presentationLength };
        await expect(f.jobs.admit({ ...f.input, payload }, f.since, null)).rejects.toBeInstanceOf(
          AuthoringJobRequestConflictError,
        );
        expect(await repository.countAuthoringJobsSince(f.input.workspaceId, f.since)).toBe(0);

        const brief = { ...f.output.brief, assumptions: ["Participants joined the workshop"] };
        const input = {
          ...f.input,
          payload: {
            ...payload,
            prompt: brief.objective,
            briefOnly: true as const,
            presentationBrief: brief,
          },
        };
        expect(await f.jobs.admit(input, f.since, null)).toMatchObject({ created: true });
        const claim = (await f.peerJobs.claim(f.at(1), f.at(300_000)))!;
        expect(claim.payload).toEqual(input.payload);
        expect(await f.peerJobs.beginDispatch(claim, () => f.at(2), f.approval)).toBeTruthy();

        const proposal = {
          basis: "reviewed-brief" as const,
          sourceDigest: reviewedBriefInputDigest(brief),
          provider: "test-provider",
          model: "test-model",
          slides: ["Welcome", "Discuss an example", "Practice", "Reflect"].map((title) => ({
            title,
            body: "Invite the group to discuss the fictional workshop.",
            speakerNotes: "",
            citations: [],
          })),
        };
        const complete = (slides: typeof proposal.slides) =>
          f.peerJobs.complete(
            claim,
            { brief, summary: [], presentationProposal: { ...proposal, slides } },
            f.at(3),
          );
        await expect(complete(proposal.slides.slice(0, 3))).rejects.toBeInstanceOf(
          AuthoringJobRequestConflictError,
        );
        expect(await complete(proposal.slides)).toBe(true);
        expect(await f.jobs.get(f.input, f.at(4))).toMatchObject({
          status: "ready",
          payload: null,
          output: { presentationProposal: proposal },
        });
      });

      it("keeps a brief-only Survey on the reviewed proposal path through creation and replay", async () => {
        const f = await briefFixture();
        const brief = { ...f.output.brief, assumptions: ["Participants joined the workshop"] };
        const payload = { ...f.input.payload, prompt: brief.objective, briefOnly: true as const };
        await expect(f.jobs.admit({ ...f.input, payload }, f.since, null)).rejects.toBeInstanceOf(
          AuthoringJobRequestConflictError,
        );
        const input = { ...f.input, payload: { ...payload, surveyBrief: brief } };
        expect(await f.jobs.admit(input, f.since, null)).toMatchObject({ created: true });
        const claim = (await f.peerJobs.claim(f.at(1), f.at(300_000)))!;
        expect(claim.payload).toEqual(input.payload);
        expect(await f.peerJobs.beginDispatch(claim, () => f.at(2), f.approval)).toBeTruthy();
        const proposal: SourceSurveyBriefProposal = {
          basis: "reviewed-brief",
          sourceDigest: reviewedBriefInputDigest(brief),
          provider: "test-provider",
          model: "test-model",
          questions: [
            {
              question: {
                type: "poll",
                prompt: "What helped you get started?",
                choices: ["Examples", "Instructions"],
              },
              required: false,
              citations: [],
            },
          ],
        };
        const output: RoundBriefGeneration = { brief, summary: [], surveyProposal: proposal };
        const { featurePolicyRevision } = f.approval;
        expect(
          await f.peerJobs.complete(claim, output, f.at(3), undefined, featurePolicyRevision),
        ).toBe(true);
        expect(await f.jobs.get(input, f.at(4))).toMatchObject({
          status: "ready",
          payload: null,
          output,
        });
        const surveys = createSurveyRepository(repository);
        const approval = {
          id: randomUUID(),
          actorId: input.actorId,
          workspaceId: input.workspaceId,
          sessionId: input.sessionId,
          now: f.at(4),
          requestId: randomUUID(),
          creationRequestId: randomUUID(),
          jobId: input.id,
          proposalRevision: surveyBriefProposalRevision(proposal),
          selection: [{ index: 0, required: true }],
          featurePolicyRevision,
        };
        const created = await surveys.createSourceBrief(approval, true, () => undefined);
        expect(created.survey.provenance).toEqual({
          source: "reviewed_brief_ai",
          version: 1,
          language: brief.language,
          provider: proposal.provider,
          model: proposal.model,
          briefDigest: reviewedBriefInputDigest(brief),
        });
        expect(await repository.listAuditEvents(input.workspaceId, null, 100)).toContainEqual(
          expect.objectContaining({
            action: "survey.created",
            targetId: created.survey.id,
            metadata: {
              source: "reviewed_brief_ai",
              contentLocale: brief.language,
              contentVersion: 1,
            },
          }),
        );
        await f.jobs.expire(f.at(11 * 60_000));
        expect(await surveys.createSourceBrief(approval, false, () => undefined)).toEqual({
          status: "replayed",
          survey: created.survey,
        });
      });

      it("applies only reviewed private Idea Board settings and replays after template removal", async () => {
        const f = await briefFixture();
        const brief = { ...f.output.brief, assumptions: ["Participants joined the workshop"] };
        const input = {
          ...f.input,
          payload: {
            ...f.input.payload,
            prompt: brief.objective,
            briefOnly: true as const,
            boardBrief: brief,
          },
        };
        const proposal: SourceIdeaBoardBriefProposal = {
          basis: "reviewed-brief",
          sourceDigest: reviewedBriefInputDigest(brief),
          provider: "test-provider",
          model: "test-model",
          suggestions: [
            { kind: "prompt", text: "Which activity helped you practice?", citations: [] },
            { kind: "agenda", text: "Share one example", citations: [] },
            { kind: "starter", text: "An unapproved starter", citations: [] },
          ],
        };
        await f.jobs.admit(input, f.since, null);
        const claim = (await f.jobs.claim(f.at(1), f.at(300_000)))!;
        expect(await f.jobs.beginDispatch(claim, () => f.at(2), f.approval)).toBeTruthy();
        expect(
          await f.jobs.complete(
            claim,
            { brief, summary: [], boardProposal: proposal },
            f.at(3),
            undefined,
            f.approval.featurePolicyRevision,
          ),
        ).toBe(true);

        const boards = createIdeaBoardRepository(repository);
        const { workspaceId, actorId, sessionId } = input;
        const scope = { workspaceId, actorId };
        const settings = {
          identityMode: "alias" as const,
          moderationEnabled: false,
          voteBudget: 5,
        };
        const policy = {
          communityMode: false,
          authorize: () => ({ participantLimit: 10, reportRetentionDays: 30 }),
        };
        async function saveTemplate(templateScope: typeof scope) {
          const source = await boards.create(
            templateScope.workspaceId,
            randomUUID(),
            IdeaBoardCreateSchema.parse({
              title: "Private template title",
              description: "Private template description",
              ideasVisible: true,
              ...settings,
            }),
            randomUUID(),
            {
              participantLimit: 5,
              closesAt: f.at(600_000).toISOString(),
              expiresAt: f.at(1_200_000).toISOString(),
              facilitatorSetup: {
                source: "reviewed_brief",
                version: 1,
                language: "en-CA",
                agenda: "Private template agenda",
                suggestedGroups: [],
                starterIdeas: [],
              },
            },
            f.now,
          );
          const id = randomUUID();
          await boards.savePrivateIdeaBoardTemplate(
            { ...templateScope, id, sourceId: source.id, sourceRevision: source.revision },
            policy,
          );
          return id;
        }
        const templateId = await saveTemplate(scope);
        const peerEditor = await fixture();
        await summaryMember(repository, f.actor, peerEditor.actor, "editor");
        const otherActorId = await saveTemplate({ ...scope, actorId: peerEditor.actor.userId });
        await summaryMember(repository, peerEditor.actor, f.actor, "editor");
        const otherWorkspaceId = await saveTemplate({
          workspaceId: peerEditor.actor.workspaceId,
          actorId,
        });
        const digest = createHash("sha256")
          .update(JSON.stringify(["private-idea-board-template-settings-v1", settings]))
          .digest("hex");
        const approval = {
          ...scope,
          sessionId,
          jobId: input.id,
          proposalRevision: ideaBoardBriefProposalRevision(proposal),
          idempotencyKey: randomUUID(),
          selection: [0, 1],
          templateSettings: { id: templateId, digest },
          requestId: randomUUID(),
          policy,
        };
        const create = (command: Parameters<typeof boards.createSourceBrief>[0]) =>
          boards.createSourceBrief(
            command,
            () => f.at(4),
            () => undefined,
          );
        for (const unavailable of [
          { id: templateId, digest: "a".repeat(64) },
          { id: otherActorId, digest },
          { id: otherWorkspaceId, digest },
        ]) {
          await expect(
            create({ ...approval, templateSettings: unavailable }),
          ).rejects.toMatchObject({
            code: "TEMPLATE_SETTINGS_UNAVAILABLE",
          });
        }

        const ordinary = await create({
          ...approval,
          idempotencyKey: randomUUID(),
          templateSettings: undefined,
        });
        expect(ordinary.board).toMatchObject({
          identityMode: "anonymous",
          moderationEnabled: true,
          voteBudget: 3,
        });
        const created = await create(approval);
        expect(created).toMatchObject({
          status: "created",
          board: {
            status: "draft",
            title: brief.title,
            description: proposal.suggestions[0]!.text,
            ...settings,
            ideasVisible: false,
            ideas: [],
            facilitatorSetup: {
              source: "reviewed_brief",
              agenda: proposal.suggestions[1]!.text,
              suggestedGroups: [],
              starterIdeas: [],
            },
          },
        });
        expect(JSON.stringify(created.board)).not.toContain("Private template");

        await boards.deletePrivateIdeaBoardTemplate(scope, templateId);
        const authorize = vi.fn(() => {
          throw new IdeaBoardBriefProposalError("SOURCE_PAUSED");
        });
        expect(await create({ ...approval, policy: { ...policy, authorize } })).toEqual({
          status: "duplicate",
          board: created.board,
        });
        expect(authorize).not.toHaveBeenCalled();
        await expect(create({ ...approval, templateSettings: undefined })).rejects.toMatchObject({
          code: "IDEMPOTENCY_CONFLICT",
        });
        await expect(create({ ...approval, idempotencyKey: randomUUID() })).rejects.toMatchObject({
          code: "TEMPLATE_SETTINGS_UNAVAILABLE",
        });
      });

      it("applies private Survey structure inside draft creation and recovers the receipt after removal", async () => {
        const f = await briefFixture();
        const brief = { ...f.output.brief, assumptions: ["Participants joined the workshop"] };
        const input = {
          ...f.input,
          payload: {
            ...f.input.payload,
            prompt: brief.objective,
            briefOnly: true as const,
            surveyBrief: brief,
          },
        };
        const proposal: SourceSurveyBriefProposal = {
          basis: "reviewed-brief",
          sourceDigest: reviewedBriefInputDigest(brief),
          provider: "test-provider",
          model: "test-model",
          questions: ["Which handout helped?", "Which topic should we revisit?"].map((prompt) => ({
            question: { type: "poll", prompt, choices: ["Overview", "Practice"] },
            required: false,
            citations: [],
          })),
        };
        await f.jobs.admit(input, f.since, null);
        const claim = (await f.jobs.claim(f.at(1), f.at(300_000)))!;
        expect(await f.jobs.beginDispatch(claim, () => f.at(2), f.approval)).toBeTruthy();
        expect(
          await f.jobs.complete(
            claim,
            { brief, summary: [], surveyProposal: proposal },
            f.at(3),
            undefined,
            f.approval.featurePolicyRevision,
          ),
        ).toBe(true);

        const surveys = createSurveyRepository(repository);
        const { workspaceId, actorId } = input;
        const scope = { workspaceId, actorId };
        const source = await surveys.create(
          workspaceId,
          randomUUID(),
          surveyPagesFixture(),
          randomUUID(),
          { maximumSchemaVersion: 3 },
        );
        const save = { id: randomUUID(), sourceId: source.id, sourceRevision: source.revision };
        await surveys.savePrivateSurveyTemplate({ ...scope, ...save });
        const peerEditor = await briefFixture();
        await summaryMember(repository, f.actor, peerEditor.actor, "editor");
        const peerTemplateId = randomUUID();
        await surveys.savePrivateSurveyTemplate({
          ...scope,
          ...save,
          actorId: peerEditor.actor.userId,
          id: peerTemplateId,
        });

        const approval = {
          ...scope,
          id: randomUUID(),
          requestId: randomUUID(),
          creationRequestId: randomUUID(),
          jobId: input.id,
          sessionId: input.sessionId,
          now: f.at(4),
          featurePolicyRevision: f.approval.featurePolicyRevision,
          proposalRevision: surveyBriefProposalRevision(proposal),
          selection: [
            { index: 1, required: true },
            { index: 0, required: false },
          ],
          templateStructure: {
            id: save.id,
            digest: createHash("sha256")
              .update(
                JSON.stringify([
                  "private-survey-template-structure-v1",
                  {
                    slots: [
                      { page: 0, required: true },
                      { page: 1, required: false },
                    ],
                  },
                ]),
              )
              .digest("hex"),
          },
          pagePolicy: { communityMode: true, allowsPlan: () => true },
        };
        const create = (
          command: Parameters<typeof surveys.createSourceBrief>[0],
          allowNew = true,
        ) => surveys.createSourceBrief(command, allowNew, () => undefined);
        for (const unavailable of [
          { ...approval.templateStructure, digest: "a".repeat(64) },
          { ...approval.templateStructure, id: peerTemplateId },
        ]) {
          await expect(
            create({ ...approval, templateStructure: unavailable }),
          ).rejects.toMatchObject({
            code: "TEMPLATE_STRUCTURE_UNAVAILABLE",
          });
        }
        await expect(
          create({ ...approval, pagePolicy: { ...approval.pagePolicy, allowsPlan: () => false } }),
        ).rejects.toMatchObject({ code: "SURVEY_PAGES_NOT_ENABLED" });

        const created = await create(approval);
        const { draft } = created.survey;
        expect(draft).toMatchObject({
          schemaVersion: 3,
          title: brief.title,
          items: [
            { required: true, question: { prompt: proposal.questions[0]!.question.prompt } },
            { required: false, question: { prompt: proposal.questions[1]!.question.prompt } },
          ],
        });
        if (draft.schemaVersion !== 3) throw new Error("Expected a paged Survey");
        expect(draft.pages.map(({ questionIds }) => questionIds)).toEqual(
          draft.items.map(({ question }) => [question.id]),
        );
        for (const privateText of ["Synthetic page introduction", source.draft.title]) {
          expect(JSON.stringify(draft)).not.toContain(privateText);
        }

        expect(await surveys.deletePrivateSurveyTemplate(scope, save.id)).toBe(true);
        await expect(create({ ...approval, pagePolicy: undefined }, false)).resolves.toEqual({
          status: "replayed",
          survey: created.survey,
        });
        await expect(
          create({
            ...approval,
            templateStructure: { ...approval.templateStructure, id: peerTemplateId },
          }),
        ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
        await expect(
          create({ ...approval, id: randomUUID(), creationRequestId: randomUUID() }),
        ).rejects.toMatchObject({ code: "TEMPLATE_STRUCTURE_UNAVAILABLE" });
      });

      it("fences Round brief dispatch on live session, workspace settings, and history", async () => {
        const f = await briefFixture();
        const input = {
          ...f.input,
          payload: {
            ...f.input.payload,
            history: { prompt: "Plan an earlier example", brief: f.output.brief },
          },
          historyExpiresAt: f.at(60_000),
        };
        const platform = createPlatformRepository(repository);
        await f.jobs.admit(input, f.since, 2);
        const claim = (await f.peerJobs.claim(f.at(1), f.at(300_000)))!;
        expect(claim.payload).toEqual(input.payload);
        for (const operation of ["round_source", "round_brief"] as const) {
          const update = { workspaceId: input.workspaceId, actorId: input.actorId, operation };
          await repository.setWorkspaceAuthoringAiOperation({ ...update, enabled: false });
          expect(await f.jobs.beginDispatch(claim, () => f.at(2), f.approval)).toBeNull();
          await repository.setWorkspaceAuthoringAiOperation({ ...update, enabled: true });
        }
        await platform.setWorkerControl("authoring-ai", true);
        try {
          expect(await f.jobs.beginDispatch(claim, () => f.at(3), f.approval)).toBeNull();
        } finally {
          await platform.setWorkerControl("authoring-ai", false);
        }
        expect(await f.jobs.beginDispatch(claim, () => f.at(60_000), f.approval)).toBeNull();
        expect(await f.jobs.beginDispatch(claim, () => f.at(59_999), f.approval)).toMatchObject({
          expiresAt: input.historyExpiresAt,
        });
        await repository.revokeCreatorSession(f.tokenHash);
        expect(await f.jobs.complete(claim, f.output, f.at(101))).toBe(false);
        expect(await f.jobs.fail(claim, "ROUND_BRIEF_GENERATION_UNAVAILABLE", f.at(101))).toBe(
          true,
        );
        expect(await f.peerJobs.get(input, f.at(102))).toMatchObject({
          status: "failed",
          payload: null,
          historyExpiresAt: null,
          output: null,
        });
      });

      it("discards a Round brief revision once its approved history expires", async () => {
        const f = await briefFixture();
        const historyExpiresAt = f.at(60_000);
        const input = {
          ...f.input,
          payload: {
            ...f.input.payload,
            history: { prompt: "Plan an earlier example", brief: f.output.brief },
          },
          historyExpiresAt,
        };
        await f.jobs.admit(input, f.since, 2);
        const claim = (await f.peerJobs.claim(f.at(1), f.at(300_000)))!;
        expect(await f.peerJobs.beginDispatch(claim, () => f.at(2), f.approval)).toMatchObject({
          expiresAt: historyExpiresAt,
        });
        expect(await f.peerJobs.complete(claim, f.output, historyExpiresAt)).toBe(false);
        expect(await f.jobs.get(input, historyExpiresAt)).toMatchObject({ output: null });
      });

      it("requires only the approved catalog references and current Round projection at dispatch", async () => {
        const f = await catalogBriefFixture();
        const dispatch = (catalog?: RoundBriefInputs) =>
          f.jobs.beginDispatch(f.claim, () => f.at(2), { ...f.approval, catalog });
        expect(f.claim.payload).toEqual(f.input.payload);
        expect(await dispatch()).toBeNull();
        expect(
          await dispatch({
            ...f.catalog,
            starter: {
              ...f.catalog.starter,
              ref: { ...f.catalog.starter.ref, locale: "fr-FR" },
            },
          }),
        ).toBeNull();
        expect(
          await dispatch({
            ...f.catalog,
            round: { ...f.catalog.round, description: "Unapproved description" },
          }),
        ).toBeNull();
        expect(await dispatch({ round: f.catalog.round })).toBeNull();
        expect(await dispatch(f.catalog)).toMatchObject({ expiresAt: f.claim.leaseUntil });
      });

      it("settles a catalog-only Presentation from the dispatch snapshot", async () => {
        const f = await catalogPresentationFixture();

        // The dispatched snapshot is still usable if the Library Round is edited afterward.
        await repository.updateQuiz(f.quiz.workspaceId, f.quiz.id, {
          ...f.quiz.draft,
          title: "Updated Library Round",
        });
        expect(await f.peerJobs.complete(f.claim, f.output, f.at(3), f.catalog)).toBe(true);
        const ready = await f.jobs.get(f.input, f.at(4));
        expect(ready).toMatchObject({ status: "ready", payload: null, output: f.output });
        expect(ready).not.toHaveProperty("proposalReview");
        expect(JSON.stringify(ready)).not.toContain(f.catalog.starter.description);
      });

      it("rejects a missing or mismatched catalog and mismatched citations before settling a Presentation", async () => {
        const f = await catalogPresentationFixture();
        const { output } = f;
        const complete = (result: RoundBriefGeneration, catalog?: RoundBriefInputs) =>
          f.peerJobs.complete(f.claim, result, f.at(3), catalog);
        await expect(complete(output)).rejects.toBeInstanceOf(AuthoringJobRequestConflictError);
        await expect(complete(output, { round: f.catalog.round })).rejects.toBeInstanceOf(
          AuthoringJobRequestConflictError,
        );
        await expect(
          complete(output, { ...f.catalog, round: { ...f.catalog.round, title: "" } }),
        ).rejects.toBeInstanceOf(AuthoringJobRequestConflictError);

        const wrongCatalog = {
          ...f.catalog,
          starter: {
            ...f.catalog.starter,
            ref: { ...f.catalog.starter.ref, contentVersion: "fixture-v2" },
          },
        };
        const changedClaim = {
          ...f.claim,
          payload: {
            ...f.claim.payload,
            catalog: { round: wrongCatalog.round.ref, starter: wrongCatalog.starter.ref },
          },
        };
        const proposal = output.presentationProposal!;
        await expect(
          f.peerJobs.complete(
            changedClaim,
            {
              ...output,
              presentationProposal: {
                ...proposal,
                sourceDigest: sourcePresentationBriefSourceDigest([], wrongCatalog),
              },
            },
            f.at(3),
            wrongCatalog,
          ),
        ).rejects.toBeInstanceOf(AuthoringJobRequestConflictError);

        const wrongDigest = { ...proposal, sourceDigest: "e".repeat(64) };
        const wrongQuote = structuredClone(proposal);
        wrongQuote.slides[0]!.citations[0]!.quote = f.catalog.round.description;
        const wrongLocator = structuredClone(proposal);
        wrongLocator.slides[0]!.citations[0]!.locator = "Library Round description";
        for (const presentationProposal of [wrongDigest, wrongQuote, wrongLocator]) {
          await expect(
            complete({ ...output, presentationProposal }, f.catalog),
          ).rejects.toBeInstanceOf(AuthoringJobRequestConflictError);
        }
        expect(await f.jobs.get(f.input, f.at(4))).toMatchObject({
          status: "processing",
          output: null,
          payload: f.input.payload,
        });
        expect(await complete(output, f.catalog)).toBe(true);
      });

      it("fences a Round brief catalog reference in another workspace", async () => {
        const source = await fixture();
        const f = await catalogBriefFixture({ sourceWorkspaceId: source.actor.workspaceId });
        expect(await f.jobs.beginDispatch(f.claim, () => f.at(2), f.approval)).toBeNull();
      });

      it.each(["edit", "archive", "delete"] as const)(
        "fences a queued catalog Round after a Library %s",
        async (change) => {
          const f = await catalogBriefFixture();
          if (change === "edit") {
            await repository.updateQuiz(f.quiz.workspaceId, f.quiz.id, {
              ...f.quiz.draft,
              category: "education",
            });
          } else {
            await repository.archiveQuiz(f.quiz.workspaceId, f.quiz.id, true);
            if (change === "delete")
              expect(await repository.deleteQuiz(f.quiz.workspaceId, f.quiz.id)).toBe("deleted");
          }
          expect(await f.jobs.beginDispatch(f.claim, () => f.at(2), f.approval)).toBeNull();
          expect(await f.jobs.fail(f.claim, "ROUND_BRIEF_CATALOG_STALE", f.at(3))).toBe(true);
          expect(await f.peerJobs.get(f.input, f.at(4))).toMatchObject({
            status: "failed",
            errorCode: "ROUND_BRIEF_CATALOG_STALE",
            payload: null,
          });
        },
      );

      it.skipIf(backend !== "postgres").each(["job", "Round"] as const)(
        "fences a catalog Round archived while dispatch waits on the %s row",
        async (lockedRow) => {
          const f = await catalogBriefFixture();
          const postgres = repository as PostgresRepository;
          let dispatch!: ReturnType<typeof f.jobs.beginDispatch>;
          await postgres.systemTransaction(async (client) => {
            if (lockedRow === "Round") {
              await client.query(
                "UPDATE quizzes SET status = 'archived', archived_at = now() WHERE id = $1",
                [f.quiz.id],
              );
            } else {
              await client.query("SELECT id FROM round_brief_jobs WHERE id = $1 FOR UPDATE", [
                f.claim.id,
              ]);
            }
            dispatch = f.peerJobs.beginDispatch(f.claim, () => f.at(2), f.approval);
            await vi.waitFor(async () => {
              const { rows } = await client.query(
                `SELECT 1 FROM pg_stat_activity
                 WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))`,
              );
              expect(rows).toHaveLength(1);
            });
            if (lockedRow === "job")
              await repository.archiveQuiz(f.quiz.workspaceId, f.quiz.id, true);
          });
          expect(await dispatch).toBeNull();
          expect(await f.jobs.requeueUnsent(f.claim, f.at(2), f.at(2))).toBe(true);
        },
      );

      it("requires a fresh feature policy revision even after the rules are restored", async () => {
        const f = await briefFixture();
        const platform = createPlatformRepository(repository);
        const previous = await platform.getFeaturePolicy();
        await f.jobs.admit(f.input, f.since, 2);
        const claim = (await f.jobs.claim(f.at(1), f.at(300_000)))!;
        const disabled = await platform.saveFeaturePolicy({
          expectedRevision: f.approval.featurePolicyRevision,
          features: { ...previous?.features, builderV2: { enabled: false, plans: [] } },
        });
        const restored = await platform.saveFeaturePolicy({
          expectedRevision: disabled.revision,
          features: previous?.features ?? {},
        });
        expect(await f.jobs.beginDispatch(claim, () => f.at(2), f.approval)).toBeNull();
        expect(
          await f.jobs.beginDispatch(claim, () => f.at(2), {
            featurePolicyRevision: restored.revision,
          }),
        ).toMatchObject({ expiresAt: claim.leaseUntil });
      });

      it.skipIf(backend !== "postgres").each(["builderV2", "uxBeta"] as const)(
        "fences dispatch when %s is disabled while waiting on the Round row",
        async (feature) => {
          const f = await catalogBriefFixture();
          const postgres = repository as PostgresRepository;
          const platform = createPlatformRepository(repository);
          const previous = await platform.getFeaturePolicy();
          const enabled = await platform.saveFeaturePolicy({
            expectedRevision: f.approval.featurePolicyRevision,
            features: {
              ...previous?.features,
              builderV2: { enabled: true, plans: ["free"] },
              uxBeta: { enabled: true, plans: ["free"] },
            },
          });
          let dispatch!: ReturnType<typeof f.jobs.beginDispatch>;
          try {
            await postgres.systemTransaction(async (client) => {
              await client.query("UPDATE quizzes SET tags = $2 WHERE id = $1", [
                f.quiz.id,
                ["workshop"],
              ]);
              dispatch = f.peerJobs.beginDispatch(f.claim, () => f.at(2), {
                ...f.approval,
                featurePolicyRevision: enabled.revision,
              });
              await vi.waitFor(async () => {
                const { rows } = await client.query(
                  `SELECT 1 FROM pg_stat_activity
                   WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))`,
                );
                expect(rows).toHaveLength(1);
              });
              await platform.saveFeaturePolicy({
                expectedRevision: enabled.revision,
                features: { ...enabled.features, [feature]: { enabled: false, plans: [] } },
              });
            });
            expect(await dispatch).toBeNull();
            expect(await f.jobs.requeueUnsent(f.claim, f.at(2), f.at(2))).toBe(true);
          } finally {
            const policy = await platform.getFeaturePolicy();
            await platform.saveFeaturePolicy({
              expectedRevision: policy!.revision,
              features: previous?.features ?? {},
            });
          }
        },
      );

      it.each([2 * 60_000, 15 * 60_000])(
        "uses the earliest session deadline for a session with a %i ms lifetime",
        async (sessionLifetimeMs) => {
          const f = await briefFixture(sessionLifetimeMs);
          const session = (await repository.getCreatorSession(f.tokenHash, f.now))!;
          const deadline = new Date(
            Math.min(session.expiresAt.getTime(), session.idleExpiresAt.getTime()),
          );
          await f.jobs.admit(f.input, f.since, 2);
          const claim = (await f.peerJobs.claim(f.at(1), f.at(9 * 60_000)))!;
          expect(await f.jobs.beginDispatch(claim, () => deadline, f.approval)).toBeNull();
          expect(await f.jobs.beginDispatch(claim, () => f.at(2), f.approval)).toMatchObject({
            expiresAt: deadline,
          });
        },
      );

      it.skipIf(backend !== "postgres")(
        "does not mark dispatch after the lease expires while waiting on a job row lock",
        async () => {
          const f = await briefFixture();
          await f.jobs.admit(f.input, f.since, 2);
          const leaseEnd = new Date(Date.now() + 1_000);
          const claim = (await f.peerJobs.claim(f.at(1), leaseEnd))!;
          const postgres = repository as PostgresRepository;
          let dispatch!: ReturnType<typeof f.jobs.beginDispatch>;
          await postgres.systemTransaction(async (client) => {
            await client.query("SELECT id FROM round_brief_jobs WHERE id = $1 FOR UPDATE", [
              claim.id,
            ]);
            const requestedAt = new Date();
            expect(requestedAt < leaseEnd).toBe(true);
            dispatch = f.peerJobs.beginDispatch(claim, () => requestedAt, f.approval);
            await vi.waitFor(async () => {
              const { rows } = await client.query(
                `SELECT 1 FROM pg_stat_activity
                 WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))`,
              );
              expect(rows).toHaveLength(1);
            });
            expect(new Date() < leaseEnd).toBe(true);
            await client.query("SELECT pg_sleep_until($1::timestamptz)", [leaseEnd]);
          });
          expect(await dispatch).toBeNull();
          const replacement = await f.jobs.claim(new Date(), f.at(5_000));
          expect(replacement?.id).toBe(claim.id);
          expect(replacement?.leaseToken).not.toBe(claim.leaseToken);
        },
      );

      it.skipIf(backend !== "postgres").each(["lease expiry", "workspace switch"] as const)(
        "discards Round brief output after %s during a job row lock wait",
        async (change) => {
          const f = await briefFixture();
          const other = (await fixture()).actor;
          await summaryMember(repository, other, f.actor, "editor");
          await f.jobs.admit(f.input, f.since, 2);
          const leaseEnd = new Date(Date.now() + (change === "lease expiry" ? 1_500 : 30_000));
          const claim = (await f.peerJobs.claim(f.at(1), leaseEnd))!;
          expect(await f.peerJobs.beginDispatch(claim, () => f.at(2), f.approval)).toBeTruthy();
          const postgres = repository as PostgresRepository;
          let completion: ReturnType<typeof f.peerJobs.complete> | undefined;
          try {
            await postgres.systemTransaction(async (client) => {
              await client.query("SELECT id FROM round_brief_jobs WHERE id = $1 FOR UPDATE", [
                claim.id,
              ]);
              const requestedAt = new Date();
              expect(requestedAt < leaseEnd).toBe(true);
              completion = f.peerJobs.complete(claim, f.output, requestedAt);
              await vi.waitFor(async () => {
                const { rowCount } = await client.query(
                  "SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))",
                );
                expect(rowCount).toBe(1);
              });
              if (change === "workspace switch") {
                expect(
                  await repository.setCreatorSessionWorkspace(
                    f.tokenHash,
                    f.actor.userId,
                    other.workspaceId,
                  ),
                ).toBe(true);
              } else {
                expect(new Date() < leaseEnd).toBe(true);
                await client.query("SELECT pg_sleep_until($1::timestamptz)", [leaseEnd]);
              }
            });
            expect(await completion).toBe(false);
            expect(await f.jobs.get(f.input, new Date())).toMatchObject({ output: null });
          } finally {
            await completion?.catch(() => undefined);
          }
        },
      );

      it("erases an editor's Round brief job and preserves the workspace's payload-free metering", async () => {
        const f = await briefFixture();
        const owner = (await fixture()).actor;
        await summaryMember(repository, owner, f.actor, "editor");
        const sessionId = randomUUID();
        const input = { ...f.input, workspaceId: owner.workspaceId, sessionId };
        await repository.createCreatorSession({
          id: sessionId,
          userId: f.actor.userId,
          activeWorkspaceId: owner.workspaceId,
          tokenHash: randomUUID(),
          createdAt: f.now,
          expiresAt: f.at(600_000),
        });
        await f.jobs.admit(input, f.since, 2);
        if (repository instanceof PostgresRepository) {
          const { rowCount } = await repository.pool.query("SELECT id FROM round_brief_jobs");
          expect(rowCount).toBe(0);
          await expect(
            repository.systemTransaction((client) =>
              client.query("UPDATE round_brief_jobs SET session_id = $1 WHERE id = $2", [
                randomUUID(),
                input.id,
              ]),
            ),
          ).rejects.toMatchObject({ code: "42501" });
        }
        const attempt = reservation(input.workspaceId, input.id, f.at(1), "round_brief");
        expect(await attempts.reserve(attempt)).toBe("reserved");
        const sent = (await f.peerJobs.claim(f.at(1), f.at(300_000)))!;
        expect(await f.peerJobs.beginDispatch(sent, () => f.at(2), f.approval)).toBeTruthy();
        await repository.deleteUserIdentity(f.actor.userId);
        expect(await f.peerJobs.complete(sent, f.output, f.at(3))).toBe(false);
        expect(await f.peerJobs.get(input, f.at(3))).toBeNull();
        expect(await f.peerJobs.claim(f.at(3), f.at(100))).toBeNull();
        expect(await repository.countAuthoringJobsSince(input.workspaceId, f.since)).toBe(1);
        expect(await attempts.getMonthlyAttemptUsage(input.workspaceId, f.now)).toBe(1);
      });

      it("fences expired leases and never requeues a Round brief once dispatch began", async () => {
        const f = await briefFixture();
        await f.jobs.admit(f.input, f.since, 2);
        const stale = (await f.jobs.claim(f.at(1), f.at(2_000)))!;
        const renewed = (await f.peerJobs.claim(f.at(2_000), f.at(4_000)))!;
        expect(stale.leaseToken).not.toBe(renewed.leaseToken);
        expect(await f.jobs.beginDispatch(stale, () => f.at(2_000), f.approval)).toBeNull();
        expect(await f.jobs.requeueUnsent(renewed, f.at(4_000), f.at(3_000))).toBe(true);
        expect(await f.jobs.claim(f.at(3_000), f.at(10_000))).toBeNull();
        const sent = (await f.peerJobs.claim(f.at(4_000), f.at(6_000)))!;
        expect(await f.jobs.beginDispatch(sent, () => f.at(5_000), f.approval)).toMatchObject({
          expiresAt: sent.leaseUntil,
        });
        expect(await f.peerJobs.beginDispatch(sent, () => f.at(5_000), f.approval)).toBeNull();
        expect(await f.jobs.requeueUnsent(sent, f.at(5_000), f.at(5_000))).toBe(false);
        expect(await f.peerJobs.claim(f.at(6_000), f.at(8_000))).toBeNull();
        expect(await f.jobs.complete(sent, f.output, f.at(6_000))).toBe(false);
        expect(await f.jobs.get(f.input, f.at(7_000))).toMatchObject({
          status: "failed",
          errorCode: "ROUND_BRIEF_GENERATION_FAILED",
          payload: null,
          output: null,
        });
      });

      it("purges Round brief payloads on expiry and workspace erasure", async () => {
        const f = await briefFixture();
        const admitted = (await f.jobs.admit(f.input, f.since, 2))!;
        expect(admitted.job.expiresAt).toEqual(f.at(10 * 60_000));
        expect(await f.peerJobs.get(f.input, admitted.job.expiresAt)).toMatchObject({
          status: "expired",
          payload: null,
          output: null,
        });
        await f.jobs.expire(admitted.job.expiresAt);
        expect(await f.peerJobs.get(f.input, admitted.job.expiresAt)).toBeNull();
        await expect(f.jobs.recover(f.input, admitted.job.expiresAt)).rejects.toBeInstanceOf(
          AuthoringJobUnavailableError,
        );

        const active = { ...f.input, id: randomUUID() };
        await f.jobs.admit(active, f.since, 2);
        const waiting = (await f.jobs.claim(f.at(1), f.at(20)))!;
        await repository.claimWorkspaceMediaDeletion(active.workspaceId);
        expect(await f.peerJobs.get(active, f.at(2))).toBeNull();
        expect(await f.peerJobs.isClaimCurrent(waiting, f.at(2))).toBe(false);
        if (repository instanceof PostgresRepository) {
          const { rows } = await repository.systemTransaction((client) =>
            client.query("SELECT id FROM round_brief_jobs WHERE workspace_id=$1", [
              active.workspaceId,
            ]),
          );
          expect(rows).toHaveLength(0);
        }
        expect(await repository.countAuthoringJobsSince(active.workspaceId, f.since)).toBe(2);
      });

      it("runs scheduled retention across the authoring queues without a job read", async () => {
        const brief = await briefFixture(26 * 60 * 60_000);
        const briefJob = (await brief.jobs.admit(brief.input, brief.since, 2))!.job;
        const briefClaim = (await brief.jobs.claim(brief.at(1), brief.at(5_000)))!;
        expect(
          await brief.jobs.beginDispatch(briefClaim, () => brief.at(2), brief.approval),
        ).toBeTruthy();
        expect(await brief.jobs.complete(briefClaim, brief.output, brief.at(3))).toBe(true);

        const deck = await questionSuggestionsFixture(repository);
        owners.add(deck.actor.userId);
        const source = await repository.createAuthoringJob(deck.legacy());
        const leaseUntil = new Date(deck.now.getTime() + 60_000);
        const outline = (await deck.outlineJobs.create(deck.outlineCreate())).job;
        const outlineClaim = (await deck.outlineJobs.claim(deck.now, leaseUntil))!;
        expect(outlineClaim.id).toBe(outline.id);
        expect(
          await deck.outlineJobs.complete({
            ...assistanceFence(outlineClaim, deck.now),
            proposal: assistanceProposal(outlineClaim),
          }),
        ).toBe(true);
        const text = (await deck.textJobs.create(deck.textCreate())).job;
        const textClaim = (await deck.textJobs.claim(deck.now, leaseUntil))!;
        expect(textClaim.id).toBe(text.id);
        expect(
          await deck.textJobs.complete({
            ...textFence(textClaim, deck.now),
            proposal: textProposal(textClaim),
          }),
        ).toBe(true);
        const question = await readyQuestionSuggestions(deck);
        const deckJobs = [
          { jobs: deck.outlineJobs, jobId: outline.id },
          { jobs: deck.textJobs, jobId: text.id },
          { jobs: deck.jobs, jobId: question.jobId },
        ];

        await repository.purgeExpired(briefJob.expiresAt);
        // An earlier read time distinguishes scheduled removal from expiry on read.
        expect(await brief.jobs.get(brief.input, brief.at(3))).toBeNull();
        expect(await repository.getAuthoringJob(source.workspaceId, source.id)).not.toBeNull();
        for (const { jobs, jobId } of deckJobs)
          await expect(
            jobs.get({ ...deck.context, jobId, now: briefJob.expiresAt }),
          ).resolves.toMatchObject({ status: "ready", proposal: expect.any(Object) });

        const cutoff = new Date(outline.expiresAt);
        await repository.purgeExpired(cutoff);
        expect(await repository.getAuthoringJob(source.workspaceId, source.id)).toBeNull();
        for (const { jobs, jobId } of deckJobs) {
          expect(await jobs.purgeExpired(cutoff)).toEqual([]);
          await expect(jobs.get({ ...deck.context, jobId, now: cutoff })).resolves.toMatchObject({
            status: "expired",
            proposal: null,
            proposalHash: null,
          });
        }
      });

      it("serializes workspace and operation caps across workers and permits independent workspaces", async () => {
        const f = await fixture();
        const job = await repository.createAuthoringJob(f.legacy());
        const outline = await f.jobs.create(f.create());
        const round = () => reservation(job.workspaceId, job.id, f.now);
        const concurrent = await Promise.all(
          Array.from({ length: 8 }, (_, index) =>
            (index % 2 ? peerAttempts : attempts).reserve({ ...round(), concurrentLimit: 2 }),
          ),
        );
        expect(concurrent.filter((result) => result === "reserved")).toHaveLength(2);
        expect(concurrent.filter((result) => result === "concurrency")).toHaveLength(6);
        expect(
          await attempts.reserve({
            ...reservation(job.workspaceId, outline.job.id, f.now, "presentation_outline"),
            monthlyLimit: 3,
          }),
        ).toBe("reserved");
        expect(
          await peerAttempts.reserve({ ...round(), concurrentLimit: 3, monthlyLimit: 3 }),
        ).toBe("budget");

        const other = await fixture();
        const otherRound = await repository.createAuthoringJob(other.legacy());
        const otherOutline = await other.jobs.create(other.create());
        expect(
          (
            await Promise.all([
              attempts.reserve({
                ...reservation(otherRound.workspaceId, otherRound.id, other.now),
                monthlyLimit: 1,
              }),
              peerAttempts.reserve({
                ...reservation(
                  otherRound.workspaceId,
                  otherOutline.job.id,
                  other.now,
                  "presentation_outline",
                ),
                monthlyLimit: 1,
              }),
            ])
          ).sort(),
        ).toEqual(["budget", "reserved"]);
      });

      it("meters one synchronous Round Summary across workers and preserves only opaque accounting", async () => {
        const f = await fixture();
        const summary = await summaryFixture(f.actor);
        const other = await fixture();
        const sample = summary.reserve();
        const { workspaceId, now } = sample;
        for (const invalid of [
          { summaryApprovalId: undefined },
          { summaryApprovalId: randomUUID() },
          { workspaceId: other.actor.workspaceId },
          { jobId: summary.approval.id },
          { attemptId: summary.approval.id },
          { operation: "round_source" as const },
        ]) {
          expect(await attempts.reserve({ ...sample, ...invalid })).toBe("unavailable");
        }
        const requests = [sample, summary.reserve(summary.approval.id, now)];
        const outcomes = await Promise.all(
          requests.map((request, index) =>
            (index === 0 ? attempts : peerAttempts).reserve(request),
          ),
        );
        expect([...outcomes].sort()).toEqual(["concurrency", "reserved"]);
        const accepted = requests[outcomes.indexOf("reserved")]!;
        expect(await repository.countAuthoringJobsSince(workspaceId, f.since)).toBe(0);
        expect(await peerAttempts.getMonthlyAttemptUsage(workspaceId, now)).toBe(1);
        expect(
          (await attempts.summary(now)).find(({ operation }) => operation === "round_summary"),
        ).toMatchObject({ active: 1, attempts: 1, queued: 0, oldestQueuedAgeSeconds: null });

        const legacy = await repository.createAuthoringJob(f.legacy());
        const queued = reservation(workspaceId, legacy.id, accepted.now);
        expect(await attempts.reserve({ ...queued, monthlyLimit: 1 })).toBe("budget");
        expect(
          await attempts.reserve({
            ...queued,
            usage: { ...uncappedUsage, monthlyTokenLimit: 120 },
          }),
        ).toBe("budget");
        expect(
          await attempts.reserve({
            ...queued,
            usage: { ...uncappedUsage, monthlyUsdMicrosLimit: 14 },
          }),
        ).toBe("budget");
        expect(
          await peerAttempts.finish({
            ...finishInput(accepted),
            outcome: "succeeded",
            usage: { inputTokens: 40, outputTokens: 10 },
          }),
        ).toBe(true);
        expect(await attempts.reserve({ ...summary.reserve(), jobId: accepted.jobId })).toBe(
          "unavailable",
        );
        await repository.saveReport(workspaceId, summary.report);
        expect(await attempts.reserve(summary.reserve())).toBe("unavailable");

        const receipts = async () =>
          repository instanceof PostgresRepository
            ? (
                await repository.systemTransaction((client) =>
                  client.query(
                    "SELECT job_id FROM authoring_admission_receipts WHERE workspace_id=$1 AND kind='round_summary'",
                    [workspaceId],
                  ),
                )
              ).rows.map(({ job_id }) => job_id)
            : [...(repository as MemoryRepository).authoringAdmissions.keys()]
                .filter((key) => key.startsWith(`${workspaceId}:round_summary:`))
                .map((key) => key.split(":").at(-1));
        expect(await receipts()).toEqual([accepted.jobId]);
        expect(
          await attempts.listUsageForReconciliation({ month: now, billingKey, limit: 10 }),
        ).toEqual([
          expect.objectContaining({
            attemptId: accepted.attemptId,
            operation: "round_summary",
            inputTokens: 40,
            outputTokens: 10,
          }),
        ]);
        await repository.deleteAccount(f.actor.userId);
        owners.delete(f.actor.userId);
        expect(await receipts()).toEqual([]);
        expect(await attempts.getMonthlyAttemptUsage(workspaceId, now)).toBe(0);
      });

      it("denies summary reservations for expired approvals and approvals with saved drafts", async () => {
        const f = await fixture();
        const summary = await summaryFixture(f.actor);
        expect(
          await attempts.reserve(summary.reserve(summary.approval.id, summary.approval.expiresAt)),
        ).toBe("unavailable");
        expect(
          await summary.approvals.saveDraft(
            { ...summary.approvalInput, approvalId: summary.approval.id },
            { observations: ["question-1"], nextSteps: [] },
          ),
        ).toMatchObject({ status: "saved" });
        expect(await attempts.reserve(summary.reserve())).toBe("unavailable");
      });

      it("keeps expired attempts charged, refunds known cancellations and fences duplicate finishing", async () => {
        const f = await fixture();
        const month = new Date("2030-01-01T00:00:00.000Z");
        const job = await repository.createAuthoringJob({
          ...f.legacy(),
          createdAt: month,
          updatedAt: month,
          availableAt: month,
          expiresAt: new Date("2030-01-01T04:00:00.000Z"),
        });
        const first = { ...reservation(job.workspaceId, job.id, month), monthlyLimit: 2 };
        expect(await attempts.getMonthlyAttemptUsage(job.workspaceId, month)).toBe(0);
        expect(await attempts.reserve(first)).toBe("reserved");
        expect(await peerAttempts.getMonthlyAttemptUsage(job.workspaceId, first.expiresAt)).toBe(1);
        expect(await peerAttempts.reserve(first)).toBe("unavailable");
        expect(
          await attempts.finish({ ...first, now: first.expiresAt, outcome: "timed_out" }),
        ).toBe(false);
        expect(
          await peerAttempts.reserve({
            ...reservation(job.workspaceId, job.id, first.expiresAt),
            monthlyLimit: 1,
          }),
        ).toBe("budget");

        const second = {
          ...reservation(job.workspaceId, job.id, first.expiresAt),
          monthlyLimit: 2,
        };
        expect(await attempts.reserve(second)).toBe("reserved");
        expect(
          (
            await Promise.all([
              attempts.finish({ ...second, outcome: "canceled", route: "legacy" }),
              peerAttempts.finish({ ...second, outcome: "canceled" }),
            ])
          ).sort(),
        ).toEqual([false, true]);
        expect(await peerAttempts.getMonthlyAttemptUsage(job.workspaceId, first.expiresAt)).toBe(1);
        const replacement = { ...second, attemptId: randomUUID() };
        expect(await peerAttempts.reserve(replacement)).toBe("reserved");
        expect(
          await attempts.finish({ ...replacement, outcome: "rate_limited", route: "fallback" }),
        ).toBe(true);
        expect(await peerAttempts.reserve({ ...replacement, attemptId: randomUUID() })).toBe(
          "budget",
        );
        expect(await peerAttempts.getMonthlyAttemptUsage(job.workspaceId, first.expiresAt)).toBe(2);

        const usage = await attempts.summary(first.expiresAt);
        expect(usage.map((row) => row.operation)).toEqual(authoringAiOperations);
        expect(usage[0]).toEqual({
          operation: "round_source",
          active: 0,
          attempts: 2,
          uncertain: 1,
          outcomes: { canceled: 1, rate_limited: 1 },
          routes: { fallback: 1 },
          usage: {
            reported: 0,
            pending: 0,
            missing: 0,
            unmetered: 2,
            unpriced: 0,
            overLimit: 0,
            budgetExceeded: 0,
            reconciled: 0,
            inputTokens: "0",
            outputTokens: "0",
            reservedTokens: "0",
            estimatedUsdMicros: "0",
            reservedUsdMicros: "0",
            billedUsdMicros: "0",
          },
          queued: 1,
          oldestQueuedAgeSeconds: 60,
        });
        const aggregate = JSON.stringify(usage);
        for (const privateValue of [
          first.attemptId,
          job.id,
          job.workspaceId,
          f.actor.userId,
          job.sourceText,
        ])
          expect(aggregate).not.toContain(privateValue);
      });

      it("keeps live slots across UTC month rollover and removes old expired accounting in batches", async () => {
        const f = await fixture();
        const now = new Date("2030-12-31T23:59:59.000Z");
        const midnight = new Date("2031-01-01T00:00:00.000Z");
        const job = await repository.createAuthoringJob({
          ...f.legacy(),
          createdAt: now,
          updatedAt: now,
          availableAt: now,
          expiresAt: new Date("2031-01-01T04:00:00.000Z"),
        });
        const first = {
          ...reservation(job.workspaceId, job.id, now),
          monthlyLimit: 1,
          usage: uncappedUsage,
        };
        expect(await attempts.reserve(first)).toBe("reserved");
        expect(
          await peerAttempts.reserve({
            ...reservation(job.workspaceId, job.id, midnight),
            monthlyLimit: 1,
          }),
        ).toBe("concurrency");
        expect((await attempts.summary(midnight))[0]).toMatchObject({ active: 1, attempts: 0 });
        const next = { ...reservation(job.workspaceId, job.id, first.expiresAt), monthlyLimit: 1 };
        expect(await attempts.reserve(next)).toBe("reserved");
        await repository.purgeExpired(new Date("2031-01-02T00:00:00.000Z"));
        expect(await repository.getAuthoringJob(job.workspaceId, job.id)).toBeNull();
        expect((await attempts.summary(now))[0]).toMatchObject({ attempts: 1 });
        const reconciliationList = { month: now, billingKey, limit: 1 };
        expect(await attempts.listUsageForReconciliation(reconciliationList)).toHaveLength(1);
        await repository.purgeExpired(new Date("2031-02-01T00:00:00.000Z"));
        expect((await attempts.summary(now))[0]).toMatchObject({ attempts: 0 });
        expect((await attempts.summary(first.expiresAt))[0]).toMatchObject({ attempts: 1 });
        expect(await attempts.listUsageForReconciliation(reconciliationList)).toEqual([]);
      });

      it("atomically reserves token and USD ceilings across queues and settles only valid reported usage", async () => {
        const f = await fixture();
        const round = await repository.createAuthoringJob(f.legacy());
        const outline = await f.jobs.create(f.create());
        const budget = { ...uncappedUsage, monthlyTokenLimit: 240, monthlyUsdMicrosLimit: 28 };
        const metered = Array.from({ length: 6 }, (_, index) => ({
          ...reservation(
            f.actor.workspaceId,
            index % 2 ? outline.job.id : round.id,
            f.now,
            index % 2 ? "presentation_outline" : "round_source",
          ),
          monthlyLimit: 6,
          concurrentLimit: 6,
          usage: budget,
        }));
        const results = await Promise.all(
          metered.map((input, index) => (index % 2 ? attempts : peerAttempts).reserve(input)),
        );
        const allowed = metered.filter((_input, index) => results[index] === "reserved");
        const deferred = metered.filter((_input, index) => results[index] === "budget");
        expect(allowed).toHaveLength(2);
        expect(deferred).toHaveLength(4);
        expect(await attempts.getMonthlyAttemptUsage(f.actor.workspaceId, f.now)).toBe(2);
        expect(
          await Promise.all(
            deferred.map((input) =>
              peerAttempts.finish({ ...finishInput(input), outcome: "canceled" }),
            ),
          ),
        ).toEqual([false, false, false, false]);
        expect((await attempts.summary(f.now)).every((row) => !row.outcomes.canceled)).toBe(true);
        const [reported, missing] = [allowed[0]!, allowed[1]!];
        const replacement = deferred[0]!;
        expect(await peerAttempts.reserve(reported)).toBe("unavailable");
        expect(
          await attempts.finish({
            ...reported,
            outcome: "invalid_response",
            usage: { inputTokens: 8, outputTokens: 9, providerRequestId: "invalid-output-answer" },
          }),
        ).toBe(true);
        expect(
          await peerAttempts.finish({
            ...missing,
            outcome: "timed_out",
            usage: { inputTokens: -1, outputTokens: 9 },
            providerRequestId: "bad-usage-answer",
          }),
        ).toBe(true);
        expect(await attempts.reserve(replacement)).toBe("budget");
        expect(
          await peerAttempts.reserve({
            ...replacement,
            usage: { ...budget, monthlyTokenLimit: 257 },
          }),
        ).toBe("budget");
        expect(
          await attempts.reserve({
            ...replacement,
            usage: { ...budget, monthlyUsdMicrosLimit: 31 },
          }),
        ).toBe("budget");
        const raised = { ...budget, monthlyTokenLimit: 257, monthlyUsdMicrosLimit: 31 };
        expect(await attempts.reserve({ ...replacement, usage: raised })).toBe("reserved");
        expect(
          await peerAttempts.finish({ ...finishInput(replacement), outcome: "canceled" }),
        ).toBe(true);
        expect(await attempts.reserve({ ...deferred[1]!, usage: raised })).toBe("reserved");
        const list = { billingKey, month: f.now, limit: 10 };
        const rows = await attempts.listUsageForReconciliation(list);
        expect(rows).toHaveLength(3);
        expect(rows.find((row) => row.attemptId === reported.attemptId)).toMatchObject({
          outcome: "invalid_response",
          route: "primary",
          providerRequestId: "invalid-output-answer",
          inputTokens: 8,
          outputTokens: 9,
          estimatedUsdMicros: "3",
          reservedUsdMicros: "14",
        });
        expect(rows.find((row) => row.attemptId === missing.attemptId)).toMatchObject({
          outcome: "timed_out",
          providerRequestId: "bad-usage-answer",
          inputTokens: null,
          outputTokens: null,
          estimatedUsdMicros: null,
        });
        const page = await peerAttempts.listUsageForReconciliation({ ...list, limit: 1 });
        expect(page).toEqual(rows.slice(0, 1));
        expect(
          await peerAttempts.listUsageForReconciliation({
            ...list,
            afterAttemptId: page[0]!.attemptId,
          }),
        ).toEqual(rows.slice(1));

        const summary = await attempts.summary(f.now);
        expect(summary.reduce((total, row) => total + row.usage.reported, 0)).toBe(1);
        expect(summary.reduce((total, row) => total + row.usage.missing, 0)).toBe(1);
        expect(summary.reduce((total, row) => total + row.usage.pending, 0)).toBe(1);
        expect(summary.reduce((total, row) => total + BigInt(row.usage.reservedTokens), 0n)).toBe(
          240n,
        );
        expect(
          summary.reduce((total, row) => total + BigInt(row.usage.reservedUsdMicros), 0n),
        ).toBe(28n);
        expect(JSON.stringify(summary)).not.toMatch(/invalid-output-answer|bad-usage-answer/);
      });

      it("checks token and USD capacity without locking or reserving an attempt", async () => {
        const f = await fixture();
        const job = await repository.createAuthoringJob(f.legacy());
        const input = reservation(job.workspaceId, job.id, f.now);
        const budget = { ...uncappedUsage, monthlyTokenLimit: 120, monthlyUsdMicrosLimit: 14 };
        const check = { workspaceId: job.workspaceId, now: f.now, ...budget };
        let reader = peerAttempts;
        let readOnly: PostgresRepository | undefined;
        if (backend === "postgres") {
          const runtime = new URL(runtimeUrl!);
          runtime.pathname = `/${database}`;
          runtime.searchParams.set("options", "-c default_transaction_read_only=on");
          readOnly = new PostgresRepository(runtime.toString());
          reader = createAuthoringAiAttemptRepository(readOnly);
        }
        try {
          expect(await reader.checkUsageCapacity(check)).toBe("available");
          expect(await reader.checkUsageCapacity({ ...check, monthlyTokenLimit: 119 })).toBe(
            "budget",
          );
          expect(await reader.checkUsageCapacity({ ...check, monthlyUsdMicrosLimit: 13 })).toBe(
            "budget",
          );
          expect(await reader.checkUsageCapacity({ ...check, workspaceId: randomUUID() })).toBe(
            "unavailable",
          );
          expect(await attempts.getMonthlyAttemptUsage(job.workspaceId, f.now)).toBe(0);
          expect(await attempts.reserve({ ...input, usage: budget })).toBe("reserved");
          expect(await reader.checkUsageCapacity(check)).toBe("budget");
          expect(await attempts.getMonthlyAttemptUsage(job.workspaceId, f.now)).toBe(1);
        } finally {
          await readOnly?.close();
        }
      });

      it("releases expired usage only when the caller confirms there was no provider send", async () => {
        const f = await fixture();
        const job = await repository.createAuthoringJob(f.legacy());
        const budget = { ...uncappedUsage, monthlyTokenLimit: 120, monthlyUsdMicrosLimit: 14 };
        const first = reservation(job.workspaceId, job.id, f.now);
        const expired = {
          ...finishInput(first),
          now: first.expiresAt,
          outcome: "canceled" as const,
        };
        expect(await attempts.reserve({ ...first, usage: budget })).toBe("reserved");
        expect(await attempts.finish({ ...expired, now: new Date(first.now.getTime() - 1) })).toBe(
          false,
        );
        expect(await attempts.finish({ ...expired, providerRequestId: "sent-request" })).toBe(
          false,
        );
        expect(
          await attempts.finish({ ...expired, usage: { inputTokens: 0, outputTokens: 0 } }),
        ).toBe(false);
        expect(await attempts.finish({ ...expired, outcome: "timed_out" })).toBe(false);

        const replacement = {
          ...reservation(job.workspaceId, job.id, first.expiresAt),
          usage: budget,
        };
        expect(await peerAttempts.reserve(replacement)).toBe("budget");
        expect((await attempts.summary(first.expiresAt))[0]).toMatchObject({
          uncertain: 1,
          usage: { missing: 1, reservedTokens: "120", reservedUsdMicros: "14" },
        });
        expect(await peerAttempts.finish(expired)).toBe(true);
        expect(await attempts.finish(expired)).toBe(false);
        expect((await attempts.summary(first.expiresAt))[0]).toMatchObject({
          attempts: 0,
          uncertain: 0,
          outcomes: { canceled: 1 },
          usage: { missing: 0, reservedTokens: "0", reservedUsdMicros: "0" },
        });
        expect(await peerAttempts.reserve(replacement)).toBe("reserved");
      });

      it("reconciles verified requests once and keeps token holds when a report was missing", async () => {
        const f = await fixture();
        const job = await repository.createAuthoringJob(f.legacy());
        const budget = { ...uncappedUsage, monthlyUsdMicrosLimit: 50 };
        const records = Array.from({ length: 3 }, () => ({
          ...reservation(job.workspaceId, job.id, f.now),
          concurrentLimit: 3,
          usage: budget,
        }));
        for (const record of records) expect(await attempts.reserve(record)).toBe("reserved");
        const [reported, abandoned, duplicate] = [records[0]!, records[1]!, records[2]!];
        expect(
          await attempts.finish({
            ...reported,
            outcome: "succeeded",
            usage: { inputTokens: 1, outputTokens: 0, providerRequestId: "verified-id" },
          }),
        ).toBe(true);
        expect(
          await peerAttempts.finish({
            ...duplicate,
            outcome: "succeeded",
            usage: { inputTokens: 0, outputTokens: 0, providerRequestId: "verified-id" },
          }),
        ).toBe(true);
        const settle = {
          attemptId: reported.attemptId,
          billingKey,
          providerRequestId: "verified-id",
          billedUsdMicros: 0,
          month: f.now,
          now: f.now,
        };
        expect(await attempts.reconcileUsage({ ...settle, providerRequestId: "wrong-id" })).toBe(
          "conflict",
        );
        expect(await attempts.reconcileUsage({ ...settle, month: new Date("2000-01-01") })).toBe(
          "unavailable",
        );
        expect(
          (
            await Promise.all([
              attempts.reconcileUsage(settle),
              peerAttempts.reconcileUsage(settle),
            ])
          ).sort(),
        ).toEqual(["reconciled", "unchanged"]);
        expect(await attempts.reconcileUsage({ ...settle, billedUsdMicros: 1 })).toBe("conflict");
        expect(await attempts.reconcileUsage({ ...settle, attemptId: duplicate.attemptId })).toBe(
          "conflict",
        );
        const expired = {
          ...settle,
          attemptId: abandoned.attemptId,
          providerRequestId: "verified-timeout-id",
          billedUsdMicros: 51,
        };
        expect(await attempts.reconcileUsage(expired)).toBe("unavailable");
        expect(await attempts.reconcileUsage({ ...expired, now: abandoned.expiresAt })).toBe(
          "reconciled",
        );
        expect(
          await attempts.finish({
            ...finishInput(abandoned),
            now: abandoned.expiresAt,
            outcome: "canceled",
          }),
        ).toBe(false);
        expect((await attempts.summary(abandoned.expiresAt))[0]?.usage).toMatchObject({
          reported: 2,
          missing: 1,
          reservedTokens: "120",
          estimatedUsdMicros: "0",
          reservedUsdMicros: "0",
          billedUsdMicros: "51",
          overLimit: 1,
          budgetExceeded: 1,
          reconciled: 2,
        });
        const next = reservation(job.workspaceId, job.id, abandoned.expiresAt);
        expect(
          await attempts.reserve({
            ...next,
            usage: { ...budget, monthlyUsdMicrosLimit: 100 },
          }),
        ).toBe("budget");
        expect(
          await attempts.reserve({
            ...next,
            usage: {
              ...budget,
              monthlyUsdMicrosLimit: 120,
              basis: { ...usageBasis, inputUsdMicrosPerMillion: 500_000 },
            },
          }),
        ).toBe("reserved");
      });

      it("keeps exact report totals above ceilings, withholds further capped calls and records unpriced use", async () => {
        const f = await fixture();
        const job = await repository.createAuthoringJob(f.legacy());
        const report = {
          ...reservation(job.workspaceId, job.id, f.now),
          usage: {
            ...uncappedUsage,
            basis: {
              ...usageBasis,
              inputUsdMicrosPerMillion: 1_000_000_000,
              outputUsdMicrosPerMillion: 1_000_000_000,
            },
            monthlyTokenLimit: 120,
          },
        };
        expect(await attempts.reserve(report)).toBe("reserved");
        expect(
          await attempts.finish({
            ...report,
            outcome: "succeeded",
            usage: { inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: Number.MAX_SAFE_INTEGER },
          }),
        ).toBe(true);
        expect((await attempts.summary(f.now))[0]?.usage).toMatchObject({
          reported: 1,
          overLimit: 1,
          budgetExceeded: 1,
          inputTokens: "9007199254740991",
          outputTokens: "9007199254740991",
          estimatedUsdMicros: "18014398509481982000",
        });
        const next = reservation(job.workspaceId, job.id, f.now);
        expect(
          await peerAttempts.reserve({
            ...next,
            usage: {
              ...report.usage,
              monthlyTokenLimit: null,
              monthlyUsdMicrosLimit: 1_000_000_000_000,
            },
          }),
        ).toBe("budget");
        const unpriced: AuthoringAiUsageBudget = {
          ...uncappedUsage,
          basis: {
            ...usageBasis,
            route: "legacy",
            inputUsdMicrosPerMillion: null,
            outputUsdMicrosPerMillion: null,
          },
        };
        expect(
          await peerAttempts.reserve({ ...next, usage: { ...unpriced, monthlyUsdMicrosLimit: 1 } }),
        ).toBe("unavailable");
        expect(await peerAttempts.reserve({ ...next, usage: unpriced })).toBe("reserved");
        expect(
          await peerAttempts.finish({
            ...next,
            outcome: "succeeded",
            usage: { inputTokens: 0, outputTokens: 0 },
            providerRequestId: "bad/unsafe-id",
          }),
        ).toBe(true);
        expect((await attempts.summary(f.now))[0]?.usage).toMatchObject({
          reported: 2,
          unpriced: 1,
        });
        expect(
          (await attempts.listUsageForReconciliation({ month: f.now, billingKey, limit: 10 })).find(
            (row) => row.attemptId === next.attemptId,
          ),
        ).toMatchObject({ providerRequestId: null, inputTokens: 0, estimatedUsdMicros: null });
      });

      it("ties attempts to the actual queue and cleans up on workspace deletion", async () => {
        const f = await fixture();
        const presentation = await questionSuggestionsFixture(repository);
        owners.add(presentation.actor.userId);
        const outline = await f.jobs.create(f.create());
        const round = await repository.createAuthoringJob(f.legacy());
        const text = await presentation.textJobs.create(presentation.textCreate());
        const question = await presentation.jobs.create(presentation.create());
        const accepted = [
          { ...reservation(f.actor.workspaceId, round.id, f.now), usage: uncappedUsage },
          reservation(f.actor.workspaceId, outline.job.id, f.now, "presentation_outline"),
          reservation(
            presentation.actor.workspaceId,
            text.job.id,
            presentation.now,
            "presentation_text",
          ),
          reservation(
            presentation.actor.workspaceId,
            question.job.id,
            presentation.now,
            "presentation_questions",
          ),
        ];
        const first = accepted[0]!;
        expect(await attempts.reserve({ ...first, jobId: randomUUID() })).toBe("unavailable");
        expect(await attempts.reserve({ ...first, expiresAt: new Date(NaN) })).toBe("unavailable");
        expect(await attempts.reserve({ ...first, expiresAt: first.now })).toBe("unavailable");
        expect(
          await attempts.reserve({
            ...first,
            expiresAt: new Date(first.now.getTime() + 600_001),
          }),
        ).toBe("unavailable");
        expect(
          await attempts.reserve({ ...first, workspaceId: presentation.actor.workspaceId }),
        ).toBe("unavailable");
        expect(await attempts.reserve({ ...accepted[1]!, operation: "presentation_text" })).toBe(
          "unavailable",
        );
        expect(await attempts.reserve({ ...accepted[1]!, operation: "round_source" })).toBe(
          "unavailable",
        );
        expect(await Promise.all(accepted.map((input) => attempts.reserve(input)))).toEqual([
          "reserved",
          "reserved",
          "reserved",
          "reserved",
        ]);
        const beforeDeletion = { month: f.now, billingKey, limit: 1 };
        expect(await attempts.listUsageForReconciliation(beforeDeletion)).toHaveLength(1);
        expect(
          await peerAttempts.finish({
            ...finishInput(first),
            workspaceId: presentation.actor.workspaceId,
            outcome: "succeeded",
          }),
        ).toBe(false);
        expect(
          await peerAttempts.finish({
            ...finishInput(first),
            now: new Date(first.now.getTime() - 1),
            outcome: "succeeded",
          }),
        ).toBe(false);

        if (repository instanceof PostgresRepository) {
          const scoped = await repository.pool.connect();
          try {
            await scoped.query("BEGIN");
            await scoped.query("SELECT set_config('app.workspace_id', $1, true)", [
              first.workspaceId,
            ]);
            const results = await scoped.query("SELECT attempt_id FROM authoring_ai_attempts");
            expect(results.rowCount).toBe(0);
          } finally {
            await scoped.query("ROLLBACK");
            scoped.release();
          }
        }
        expect(
          Object.fromEntries(
            (await attempts.summary(presentation.now)).map(({ operation, queued }) => [
              operation,
              queued,
            ]),
          ),
        ).toEqual({
          round_source: 1,
          round_brief: 0,
          round_summary: 0,
          presentation_outline: 1,
          presentation_text: 1,
          presentation_questions: 1,
        });
        await repository.deleteAccount(f.actor.userId);
        owners.delete(f.actor.userId);
        expect(await peerAttempts.finish({ ...finishInput(first), outcome: "succeeded" })).toBe(
          false,
        );
        expect(await attempts.listUsageForReconciliation(beforeDeletion)).toEqual([]);
        expect(
          Object.fromEntries(
            (await attempts.summary(presentation.now)).map(({ operation, attempts }) => [
              operation,
              attempts,
            ]),
          ),
        ).toEqual({
          round_source: 0,
          round_brief: 0,
          round_summary: 0,
          presentation_outline: 0,
          presentation_text: 1,
          presentation_questions: 1,
        });
      });
    },
  );
}
