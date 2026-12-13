import type {
  CreatePresentationQuestionSuggestionsJob,
  PresentationQuestionSuggestionsJob,
  PresentationQuestionSuggestionsProposal,
  PresentationQuestionSuggestionsErrorCode,
  PresentationQuestionSuggestionSource,
  PresentationTextLanguage,
} from "@openround/contracts";
import type { PresentationAiActiveClaim } from "./presentation-ai-job-state.js";
export interface PresentationQuestionSuggestionsContext {
  workspaceId: string;
  presentationId: string;
  actorId: string;
  now?: Date;
}
export interface PresentationQuestionSuggestionsCreateInput extends PresentationQuestionSuggestionsContext {
  request: CreatePresentationQuestionSuggestionsJob;
  source: PresentationQuestionSuggestionSource | null;
  since: Date;
  monthlyLimit: number | null;
  expiresAt?: Date;
}
export interface PresentationQuestionSuggestionsClaim extends PresentationQuestionSuggestionsJob {
  workspaceId: string;
  createdBy: string;
  source: PresentationQuestionSuggestionSource;
  requestHash: string;
  attempt: number;
  leaseToken: string;
  leaseUntil: Date;
  previousErrorCode: PresentationQuestionSuggestionsErrorCode | null;
}
export interface PresentationQuestionSuggestionsFence {
  jobId: string;
  attempt: number;
  leaseToken: string;
  now?: Date;
}
export interface PresentationQuestionSuggestionsRepository {
  create(
    input: PresentationQuestionSuggestionsCreateInput,
  ): Promise<{ status: "created" | "duplicate"; job: PresentationQuestionSuggestionsJob }>;
  get(
    input: PresentationQuestionSuggestionsContext & { jobId: string },
  ): Promise<PresentationQuestionSuggestionsJob | null>;
  /** Discard a pending, processing or ready job and return its persisted state.
   * Returns the current job when the optional output language differs, or null outside the actor's access scope.
   */
  cancel(
    input: PresentationQuestionSuggestionsContext & {
      jobId: string;
      outputLanguage?: PresentationTextLanguage;
    },
  ): Promise<PresentationQuestionSuggestionsJob | null>;
  list(
    input: PresentationQuestionSuggestionsContext & {
      limit?: number;
      outputLanguage?: PresentationTextLanguage;
    },
  ): Promise<PresentationQuestionSuggestionsJob[]>;
  usage(
    input: PresentationQuestionSuggestionsContext & { since: Date },
  ): Promise<{ used: number; active: number }>;
  claim(now: Date, leaseUntil: Date): Promise<PresentationQuestionSuggestionsClaim | null>;
  hasActiveClaim(input: PresentationAiActiveClaim): Promise<boolean>;
  complete(
    input: PresentationQuestionSuggestionsFence & {
      proposal: PresentationQuestionSuggestionsProposal;
    },
  ): Promise<boolean>;
  fail(
    input: PresentationQuestionSuggestionsFence & {
      errorCode: PresentationQuestionSuggestionsErrorCode;
      availableAt?: Date;
      terminal: boolean;
    },
  ): Promise<boolean>;
  /** Return a leased job to the queue before any provider call begins. */
  defer(
    input: PresentationQuestionSuggestionsFence & {
      availableAt: Date;
      previousErrorCode: PresentationQuestionSuggestionsErrorCode | null;
    },
  ): Promise<boolean>;
  purgeExpired(now: Date): Promise<string[]>;
}
export class PresentationQuestionSuggestionsError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "CONFLICT" | "LIMIT_REACHED" | "ACTIVE_LIMIT_REACHED",
    message = "Question suggestions are unavailable for this request",
  ) {
    super(message);
  }
}
