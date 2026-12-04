import { createHash, randomUUID } from "node:crypto";
import {
  AuthoringJobSchema,
  PresentationTextLanguageSchema,
  QuizDraftSchema,
  type ApplyAuthoringJob,
  type AuthoringJob,
  type CreateAuthoringJob,
  type CreateLocalizedAuthoringJob,
  type QuizDraft,
  type SourceAuthoringJobRequestV1,
} from "@openround/contracts";
import {
  AuthoringJobAdmissionDisabledError,
  AuthoringJobRequestConflictError,
  AuthoringJobUnavailableError,
  type AuthoringJobRecord,
  type CreatorContext,
  type QuizRecord,
  type Repository,
} from "@openround/db";
import type { MalwareScanner } from "./malware-scanner.js";

const MAX_SOURCE_BYTES = 6_000_000;
const WORKSPACE_AUTHORING_UNAVAILABLE =
  "Source-grounded authoring is unavailable for this workspace";

type AuthoringAcceptanceOptions = { now?: Date; auditRequestId?: string };

export class AuthoringError extends Error {
  constructor(
    public readonly code:
      "NOT_FOUND" | "CONFLICT" | "AUTHORING_DISABLED" | "AUTHORING_LIMIT" | "ANSWER_INVALID",
    message: string,
  ) {
    super(message);
    this.name = "AuthoringError";
  }
}

function jobView(job: AuthoringJobRecord): AuthoringJob {
  return AuthoringJobSchema.parse({
    id: job.id,
    requestContract: job.requestContract,
    outputLocale: job.outputLocale,
    sourceType: job.sourceType,
    sourceName: job.sourceName,
    status: job.status,
    canceledAt: job.canceledAt?.toISOString(),
    attempts: job.attempts,
    appliedQuizId: job.appliedQuizId,
    output: job.output,
    error: job.lastError,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  });
}

function sourceRequestJobId(creator: CreatorContext, requestId: string) {
  const identity = JSON.stringify([
    "authoring-source-job-v1",
    creator.workspaceId.toLowerCase(),
    creator.userId.toLowerCase(),
    requestId,
  ]);
  const bytes = createHash("sha256").update(identity).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function authoringRequestError(error: unknown): never {
  if (error instanceof AuthoringJobRequestConflictError)
    throw new AuthoringError(
      "CONFLICT",
      "This authoring request ID was already used for different content",
    );
  if (error instanceof AuthoringJobUnavailableError)
    throw new AuthoringError("NOT_FOUND", "The authoring request or draft is unavailable");
  if (error instanceof AuthoringJobAdmissionDisabledError)
    throw new AuthoringError("AUTHORING_DISABLED", WORKSPACE_AUTHORING_UNAVAILABLE);
  throw error;
}

function validBase64(value: string) {
  return /^[A-Za-z0-9+/]*={0,2}$/.test(value) && value.length % 4 === 0;
}

function expectedSignature(sourceType: Exclude<CreateAuthoringJob["sourceType"], "pasted_text">) {
  return sourceType === "pdf" ? "%PDF-" : "PK";
}

function freshDraft(draft: QuizDraft, title?: string) {
  const idMap = new Map(draft.questions.map((question) => [question.id, randomUUID()]));
  return QuizDraftSchema.parse({
    ...structuredClone(draft),
    ...(title ? { title } : {}),
    questions: draft.questions.map((question) => ({
      ...structuredClone(question),
      id: idMap.get(question.id)!,
      linkedRecheckQuestionId: question.linkedRecheckQuestionId
        ? (idMap.get(question.linkedRecheckQuestionId) ?? null)
        : null,
      ...("choices" in question
        ? { choices: question.choices.map((choice) => ({ ...choice, id: randomUUID() })) }
        : {}),
    })),
  });
}

export class AuthoringService {
  constructor(
    private readonly repository: Repository,
    readonly enabled: boolean,
    private readonly scanner: MalwareScanner | null = null,
    private readonly canGenerate?: (workspaceId: string) => Promise<boolean>,
  ) {}

  async status(workspaceId: string, monthlyLimit: number | null, now = new Date()) {
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const used = await this.repository.countAuthoringJobsSince(workspaceId, monthStart);
    const enabled = this.enabled && (await this.canGenerate?.(workspaceId)) !== false;
    return {
      enabled,
      fileUploadAvailable: enabled && this.scanner !== null,
      outputLocales: PresentationTextLanguageSchema.options,
      monthlyLimit,
      used,
      remaining: monthlyLimit === null ? null : Math.max(0, monthlyLimit - used),
    };
  }

  async create(
    creator: CreatorContext,
    input: CreateAuthoringJob,
    monthlyLimit: number | null,
    retentionDays: number,
    now = new Date(),
  ) {
    return (await this.admit(creator, input, monthlyLimit, retentionDays, { now })).job;
  }

  private async requireGeneration(creator: CreatorContext) {
    if (!this.enabled || (await this.canGenerate?.(creator.workspaceId)) === false) {
      throw new AuthoringError("AUTHORING_DISABLED", WORKSPACE_AUTHORING_UNAVAILABLE);
    }
  }

  async admit(
    creator: CreatorContext,
    input: CreateAuthoringJob | CreateLocalizedAuthoringJob,
    monthlyLimit: number | null,
    retentionDays: number,
    { now = new Date(), auditRequestId }: AuthoringAcceptanceOptions = {},
  ) {
    const requestId = input.requestId?.toLowerCase();
    if (!requestId) await this.requireGeneration(creator);
    let sourceText: string | null = null;
    let sourceBlob: Buffer | null = null;
    let sourceMimeType: string | null = null;
    if (input.sourceType === "pasted_text") sourceText = input.text;
    else {
      if (!validBase64(input.data)) {
        throw new AuthoringError("ANSWER_INVALID", "Uploaded source is not valid base64 data");
      }
      sourceBlob = Buffer.from(input.data, "base64");
      if (!sourceBlob.length || sourceBlob.length > MAX_SOURCE_BYTES) {
        throw new AuthoringError("ANSWER_INVALID", "Uploaded source must be 6 MB or smaller");
      }
      const signature = expectedSignature(input.sourceType);
      const actual = sourceBlob.subarray(0, signature.length).toString("binary");
      if (actual !== signature) {
        throw new AuthoringError(
          "ANSWER_INVALID",
          `Uploaded content does not match the ${input.sourceType.toUpperCase()} file type`,
        );
      }
      sourceMimeType = input.mimeType;
    }
    const sourceBytes = sourceBlob ?? Buffer.from(sourceText!, "utf8");
    const sourceDigest = createHash("sha256").update(sourceBytes).digest("hex");
    const requestContract: SourceAuthoringJobRequestV1 | undefined = requestId
      ? {
          schemaVersion: 1,
          requestId,
          operation: "round_source",
          destination: "source_proposal",
          sourceDigest,
          inputLocale: null,
          outputLocale: null,
          promptVersion: 1,
          outputSchemaVersion: 1,
        }
      : undefined;
    const job: AuthoringJobRecord = {
      id: requestId ? sourceRequestJobId(creator, requestId) : randomUUID(),
      workspaceId: creator.workspaceId,
      createdBy: creator.userId,
      sourceType: input.sourceType,
      sourceName: input.sourceName,
      sourceMimeType,
      sourceText,
      sourceBlob,
      sourceDigest,
      requestContract,
      ...("outputLocale" in input ? { outputLocale: input.outputLocale } : {}),
      status: "pending",
      attempts: 0,
      appliedQuizId: null,
      availableAt: now,
      output: null,
      lastError: null,
      expiresAt: new Date(now.getTime() + retentionDays * 24 * 60 * 60_000),
      createdAt: now,
      updatedAt: now,
    };
    const recover = async () => {
      if (!requestContract) return null;
      const prior = await this.repository
        .recoverAuthoringJobRequest(job, now)
        .catch(authoringRequestError);
      return prior ? { job: jobView(prior), created: false } : null;
    };
    const prior = await recover();
    if (prior) return prior;
    try {
      if (requestContract) await this.requireGeneration(creator);
      if (sourceBlob) await this.scanSource(sourceBlob);
    } catch (error) {
      // A peer may have committed this request while the provider or scanner was checked.
      const accepted = await recover();
      if (accepted) return accepted;
      throw error;
    }
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const created = await this.repository
      .admitAuthoringJobWithinLimit(job, monthStart, monthlyLimit, auditRequestId)
      .catch(authoringRequestError);
    if (!created) {
      throw new AuthoringError(
        "AUTHORING_LIMIT",
        `This workspace has used its ${monthlyLimit}-job monthly authoring allowance`,
      );
    }
    return { job: jobView(created.job), created: created.created };
  }

  private async scanSource(source: Buffer) {
    if (!this.scanner) {
      throw new AuthoringError(
        "AUTHORING_DISABLED",
        "File-based authoring requires malware scanning on this deployment",
      );
    }
    let scan: Awaited<ReturnType<MalwareScanner["scan"]>>;
    try {
      scan = await this.scanner.scan(source);
    } catch {
      throw new AuthoringError(
        "AUTHORING_DISABLED",
        "The source security scan is temporarily unavailable",
      );
    }
    if (!scan.clean)
      throw new AuthoringError(
        "ANSWER_INVALID",
        "The uploaded source did not pass the security scan",
      );
  }

  private async unexpiredJob(workspaceId: string, jobId: string, now: Date) {
    const job = await this.repository.getAuthoringJob(workspaceId, jobId);
    if (!job || job.expiresAt <= now)
      throw new AuthoringError("NOT_FOUND", "Authoring job not found");
    return job;
  }

  async get(workspaceId: string, jobId: string, now = new Date()) {
    return jobView(await this.unexpiredJob(workspaceId, jobId, now));
  }

  async cancel(creator: CreatorContext, jobId: string, now = new Date()) {
    const job = await this.repository.cancelAuthoringJob(
      creator.workspaceId,
      jobId.toLowerCase(),
      creator.userId,
      now,
    );
    if (!job) throw new AuthoringError("NOT_FOUND", "Authoring job not found");
    if (job === "not_cancelable")
      throw new AuthoringError("CONFLICT", "The authoring job cannot be canceled");
    return jobView(job);
  }

  async list(workspaceId: string, limit = 10, now = new Date()) {
    const jobs = await this.repository.listAuthoringJobs(workspaceId, limit);
    return jobs.filter((job) => job.expiresAt > now).map(jobView);
  }

  private roundDraft(
    creator: CreatorContext,
    source: QuizDraft,
    title: string | undefined,
    now: Date,
  ): QuizRecord {
    const draft = freshDraft(source, title);
    return {
      id: randomUUID(),
      workspaceId: creator.workspaceId,
      title: draft.title,
      description: draft.description,
      status: "draft",
      draft,
      draftSchemaVersion: 1,
      lastEditedBy: creator.userId,
      currentVersionId: null,
      folderId: null,
      tags: ["ai-assisted"],
      createdAt: now,
      updatedAt: now,
    };
  }

  async apply(creator: CreatorContext, jobId: string, title: string | undefined, now = new Date()) {
    const job = await this.unexpiredJob(creator.workspaceId, jobId, now);
    const canReplay = job.canceledAt && (job.appliedRoundId ?? job.appliedQuizId);
    if (!canReplay && (job.status !== "ready" || !job.output))
      throw new AuthoringError("CONFLICT", "The authoring draft is not ready to review");
    const applied = await this.repository.applyAuthoringJobDraft({
      workspaceId: creator.workspaceId,
      jobId,
      actorId: creator.userId,
      now,
      buildQuiz: (output) => this.roundDraft(creator, output.checkpointSet, title, now),
    });
    if (!applied) throw new AuthoringError("CONFLICT", "The authoring draft could not be applied");
    return applied;
  }

  async applyReviewed(
    creator: CreatorContext,
    jobId: string,
    {
      mutationId,
      proposalHash,
      title,
    }: ApplyAuthoringJob & { mutationId: string; proposalHash: string },
    { now = new Date(), auditRequestId }: AuthoringAcceptanceOptions = {},
  ) {
    jobId = jobId.toLowerCase();
    const intent = {
      workspaceId: creator.workspaceId,
      actorId: creator.userId,
      jobId,
      mutationId,
      applyHash: createHash("sha256")
        .update(
          JSON.stringify({
            schemaVersion: 1,
            destination: "round",
            jobId,
            proposalHash,
            title: title ?? null,
          }),
        )
        .digest("hex"),
    };
    const applied = await this.repository
      .applyAuthoringRoundDraft({
        ...intent,
        proposalHash,
        buildQuiz: (output) => this.roundDraft(creator, output.checkpointSet, title, now),
        now,
        auditRequestId,
      })
      .catch(authoringRequestError);
    if (!applied)
      throw new AuthoringError("CONFLICT", "Review the current proposal before creating a draft");
    return applied;
  }
}
