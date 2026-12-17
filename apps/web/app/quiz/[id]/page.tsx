"use client";

import { SupportedLocaleSchema, type SupportedLocale } from "@openround/contracts";
import { creationContent } from "../../../lib/i18n/creation-content";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  BrandTheme,
  ChoiceDraft,
  Entitlements,
  ExperiencePresetId,
  QuestionDraft,
  QuestionHealthRevisionApplied,
  QuestionHealthRevisionApplyInput,
  QuestionHealthRevisionUndoInput,
  QuestionType,
  QuizDraft,
  ApplyRecoveryPackUpdate,
  RecoveryPackUpdatePreview,
  RoundCategory,
} from "@openround/contracts";
import {
  QuestionHealthRevisionAppliedSchema,
  QuestionHealthRevisionUndoneSchema,
  RecoveryPackUpdatePreviewSchema,
  requiresExtendedRoundResponses,
  questionTypeDefinition,
  TEXT_RESPONSE_MAX_QUESTIONS,
} from "@openround/contracts";
import { CreatorBrand } from "../../../components/brand";
import { contextualHelpHref } from "../../../lib/contextual-help-links";
import { CanvasArtifactLinks } from "../../../components/canvas-artifact-links/links";
import { BuilderCommandBar } from "../../../components/editor/builder-command-bar";
import { DeliveryScoring } from "../../../components/editor/delivery-scoring";
import { DiagnosticDetails } from "../../../components/editor/diagnostic-details";
import { MediaEditor } from "../../../components/editor/media-editor";
import { authoringWorkflowCopy } from "../../../components/editor/authoring-workflow-copy";
import { packUpdateFeedback } from "../../../lib/i18n/pack-update-copy";
import { packInsertionCopy } from "../../../lib/i18n/pack-insertion-copy";
import { creatorWorkflowCopy } from "../../../components/editor/creator-workflow-copy";
import { ParticipantPreview } from "../../../components/editor/participant-preview";
import { PrivateRoundTemplateSave } from "../../../components/editor/private-round-template-save";
import {
  QuestionInspector,
  type InspectorTab,
} from "../../../components/editor/question-inspector";
import { QuestionNavigator } from "../../../components/editor/question-navigator";
import { QuestionReusePicker } from "../../../components/editor/question-reuse-picker";
import { QuestionHealthPanel } from "../../../components/editor/question-health-panel";
import { PublishedQuestionHealthPanel } from "../../../components/editor/question-health-published-panel";
import {
  RecoveryPackUpdatePanel,
  type RecoveryPackUpdateApplied,
  type RecoveryPackUpdateUndo,
} from "../../../components/editor/recovery-pack-update-panel";
import { ReadinessSummary } from "../../../components/editor/readiness-summary";
import {
  RoundPaneResize,
  useRoundWorkspaceLayout,
} from "../../../components/editor/round-workspace-layout";
import { RoundWorkspaceDialog } from "../../../components/editor/round-workspace-dialog";
import { RoundToolSection } from "../../../components/editor/round-tool-section";
import { roundToolsCopy } from "../../../lib/i18n/round-tools-copy";
import { roundWorkspaceCopy } from "../../../lib/i18n/round-workspace-copy";
import { ResponseEditor } from "../../../components/editor/response-editor";
import builderStyles from "../../../components/editor/round-builder.module.css";
import { isChoiceQuestion, type ChoiceQuestionDraft } from "../../../components/editor/types";
import { ExperiencePicker } from "../../../components/experience-picker";
import { useLocale } from "../../../components/locale-provider";
import {
  canAccessRecoveryRehearsal,
  type RehearsalWorkspaceRole,
} from "../../../components/rehearsal/rehearsal-access";
import { ApiClientError, apiFetch, humanError } from "../../../lib/api";
import { formatDateTime, formatNumber } from "../../../lib/i18n/format";
import {
  clearBuilderRecovery,
  loadBuilderRecovery,
  saveBuilderRecovery,
  type BuilderRecoverySnapshot,
} from "../../../lib/builder-recovery";
import { useEditorController } from "../../../lib/editor-controller";
import { moveQuestionById, removeQuestionById } from "../../../lib/editor-structure";
import {
  cloneQuestionReuseSelections,
  type QuestionReuseSelection,
  type QuestionReuseSource,
} from "../../../lib/question-reuse";
import { roundReadinessIssues, type RoundReadinessIssue } from "../../../lib/round-readiness";
import {
  matchesLatestHealthDraft,
  matchesSavedHealthDraft,
  mayAdoptHealthDraft,
} from "../../../lib/question-health-draft-sync";
import { uploadQuestionImage as uploadScannedQuestionImage } from "../../../lib/question-image-upload";
import { retryWithBackoff } from "../../../lib/retry";
import { useRoundRehearsalBrand } from "../../../lib/round-rehearsal-brand";
import { clientUuid } from "../../../lib/uuid";
import { isTextQuestion } from "../../../lib/text-response";
import { recordAuthoringEvent } from "../../../components/workspace/product-events";

interface QuizRecord {
  id: string;
  status: "draft" | "published" | "archived";
  draft: QuizDraft;
  draftRevision: number;
  publishedDraftRevision?: number | null;
  currentVersionId: string | null;
}

interface EditorProductFeatures {
  canvasBoards?: boolean;
  roundExperiences: boolean;
  uxBeta: boolean;
  builderV2: boolean;
  recoveryRehearsal?: boolean;
  practiceAssignments?: boolean;
  workspaceShell: boolean;
  questionHealth?: boolean;
  recoveryPacks?: boolean;
  multiSelectPolls?: boolean;
  rankingPolls?: boolean;
  openTextPolls?: boolean;
  wordCloudPolls?: boolean;
}

interface EditorCreator {
  userId: string;
  workspaceId: string;
  role: RehearsalWorkspaceRole;
}

function newChoices(type: ChoiceQuestionDraft["type"], locale: SupportedLocale): ChoiceDraft[] {
  if (type === "true_false") {
    return [
      { id: clientUuid(), label: creationContent(locale)("true"), isCorrect: true },
      { id: clientUuid(), label: creationContent(locale)("false"), isCorrect: false },
    ];
  }
  return [
    { id: clientUuid(), label: "", isCorrect: type !== "poll" && type !== "ranking" },
    { id: clientUuid(), label: "", isCorrect: false },
    { id: clientUuid(), label: "", isCorrect: false },
    { id: clientUuid(), label: "", isCorrect: false },
  ];
}

function commonQuestion(type: QuestionType) {
  return {
    id: clientUuid(),
    type,
    prompt: "",
    purpose: !questionTypeDefinition(type).scored ? ("opinion" as const) : ("diagnostic" as const),
    confidence: "off" as const,
    delivery: "main" as const,
    conceptKeys: [],
    linkedRecheckQuestionId: null,
    timeLimitSeconds: 20,
    basePoints: !questionTypeDefinition(type).scored ? 0 : 1_000,
    explanation: "",
    mediaId: null,
    mediaAlt: null,
  };
}

function newQuestion(type: QuestionType, locale: SupportedLocale = "en-CA"): QuestionDraft {
  const common = commonQuestion(type);
  if (isTextQuestion(type)) return { ...common, type };
  if (type === "numeric") {
    return { ...common, type, correctValue: "", tolerance: "0", unit: null };
  }
  if (type === "rating") {
    return {
      ...common,
      type,
      min: 1,
      max: 5,
      minLabel: creationContent(locale)("low"),
      maxLabel: creationContent(locale)("high"),
    };
  }
  return { ...common, type, choices: newChoices(type, locale) };
}

export default function QuizEditorPage() {
  const { locale, t } = useLocale();
  const workspaceCopy = roundWorkspaceCopy(locale);
  const toolsCopy = roundToolsCopy(locale);
  const workflowCopy = creatorWorkflowCopy(locale);
  const packInsertionUi = packInsertionCopy(locale);
  const authoringCopy = authoringWorkflowCopy(locale);
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [quiz, setQuiz] = useState<QuizRecord | null>(null);
  const [entitlements, setEntitlements] = useState<Entitlements | null>(null);
  const [brandAccount, setBrandAccount] = useState<{
    workspaceBrandTheme: BrandTheme | null;
    fundedWorkspaceId?: string;
  }>({ workspaceBrandTheme: null });
  const [publishedQuizCount, setPublishedQuizCount] = useState(0);
  const [questionReuseSources, setQuestionReuseSources] = useState<QuestionReuseSource[]>([]);
  const [questionReuseOpen, setQuestionReuseOpen] = useState(false);
  const [editorCreator, setEditorCreator] = useState<EditorCreator | null>(null);
  const workspaceRole = editorCreator?.role ?? null;
  const canEdit = workspaceRole === "owner" || workspaceRole === "editor";
  const {
    draft,
    selectedQuestionId,
    insertType,
    structuralUndo,
    structuralRedo,
    loadDraft,
    setDraft,
    setSelectedQuestionId,
    setInsertType,
    applyStructuralChange,
    undoStructuralChange,
    redoStructuralChange,
  } = useEditorController();
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error" | "conflict">(
    "idle",
  );
  const [recoverySnapshot, setRecoverySnapshot] =
    useState<BuilderRecoverySnapshot<QuizDraft> | null>(null);
  const [saveConflict, setSaveConflict] = useState(false);
  const [draftMutationBusy, setDraftMutationBusy] = useState(false);
  const [packMutationRetryable, setPackMutationRetryable] = useState(false);
  const [mediaUploadsEnabled, setMediaUploadsEnabled] = useState(false);
  const [roundExperiencesAvailable, setRoundExperiencesAvailable] = useState(false);
  const rehearsalBrand = useRoundRehearsalBrand({
    workspaceBrandTheme: brandAccount.workspaceBrandTheme,
    fundedWorkspaceId: roundExperiencesAvailable ? brandAccount.fundedWorkspaceId : undefined,
  });
  const [uxBeta, setUxBeta] = useState(false);
  const workspaceLayout = useRoundWorkspaceLayout(uxBeta);
  const [resourcePanel, setResourcePanel] = useState<"references" | "review" | null>(null);
  const resourceOpener = useRef<HTMLElement | null>(null);
  const [productFeatures, setProductFeatures] = useState<EditorProductFeatures | null>(null);
  const [practiceAssignmentsAvailable, setPracticeAssignmentsAvailable] = useState(false);
  const [mediaState, setMediaState] = useState<"idle" | "uploading" | "scanning">("idle");
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState("");
  const [error, setError] = useState("");
  const [errorIsRaw, setErrorIsRaw] = useState(false);
  const [validationAction, setValidationAction] = useState<"preview" | "publish" | null>(null);
  const [questionMapCollapsed, setQuestionMapCollapsed] = useState(false);
  const [compactLayout, setCompactLayout] = useState(false);
  const previousDrawer = useRef<"navigation" | "tools" | null>(null);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("build");
  const loaded = useRef(false);
  const saveQueue = useRef({ tail: Promise.resolve(), pending: 0, lastWriteFailed: false });
  const latestSaveRevision = useRef(0);
  const debouncedSaveRevision = useRef<number | null>(null);
  const serverRevision = useRef(0);
  const lastSavedJson = useRef("");
  const latestDraftRef = useRef<QuizDraft | null>(null);
  const activeQuizIdRef = useRef(id);
  const healthMutationGeneration = useRef(0);
  const healthMutationBarrier = useRef(false);
  const packMutationAttempt = useRef<{
    mutationId: string;
    capturedJson: string;
    expectedRevision: number;
    generation: number;
  } | null>(null);
  const initialInsertHandled = useRef(false);
  const initialInsertNeedsFocus = useRef(false);
  const firstBlockTracked = useRef(false);
  const previousBlockCount = useRef<number | null>(null);
  const selectedIndex = draft
    ? Math.max(
        0,
        draft.questions.findIndex((question) => question.id === selectedQuestionId),
      )
    : 0;
  const selectedMediaId = draft?.questions[selectedIndex]?.mediaId ?? null;
  const recoveryKey = `round:${id}`;

  useLayoutEffect(() => {
    latestDraftRef.current = draft;
  }, [draft]);

  useLayoutEffect(() => {
    if (activeQuizIdRef.current === id) return;
    activeQuizIdRef.current = id;
    healthMutationGeneration.current += 1;
    healthMutationBarrier.current = false;
    setDraftMutationBusy(false);
    packMutationAttempt.current = null;
    setPackMutationRetryable(false);
  }, [id]);

  useEffect(() => {
    setResourcePanel(null);
  }, [id]);

  useEffect(() => {
    activeQuizIdRef.current = id;
    return () => {
      healthMutationGeneration.current += 1;
      activeQuizIdRef.current = "";
    };
  }, [id]);

  const enqueueSave = useCallback(
    (candidate: QuizDraft) => {
      const mutationId = clientUuid();
      const queue = saveQueue.current;
      queue.pending += 1;
      const request = queue.tail.then(async () => {
        const expectedRevision = serverRevision.current;
        const result = await retryWithBackoff(() => {
          if (!uxBeta) {
            return apiFetch<{ quiz: QuizRecord }>(`/v1/quizzes/${id}`, {
              method: "PATCH",
              body: JSON.stringify({
                draft: candidate,
                expectedDraftRevision: expectedRevision,
              }),
            });
          }
          return apiFetch<{ quiz: QuizRecord }>(`/v1/quizzes/${id}/draft`, {
            method: "PUT",
            body: JSON.stringify({
              draft: candidate,
              expectedRevision,
              mutationId,
              schemaVersion: candidate.questions.some((question) => isTextQuestion(question.type))
                ? 4
                : candidate.questions.some((question) => question.type === "ranking")
                  ? 3
                  : requiresExtendedRoundResponses(candidate)
                    ? 2
                    : 1,
            }),
          });
        });
        serverRevision.current = result.quiz.draftRevision;
        lastSavedJson.current = JSON.stringify(candidate);
        return result;
      });
      queue.tail = request.then(
        () => {
          queue.pending -= 1;
          queue.lastWriteFailed = false;
        },
        () => {
          queue.pending -= 1;
          queue.lastWriteFailed = true;
        },
      );
      return request;
    },
    [id, uxBeta],
  );

  async function runAuthoritativeDraftMutation<
    T extends { quiz: { id: string; draft: QuizDraft; draftRevision: number } },
  >(
    expectedRevision: number,
    send: () => Promise<T>,
    accept?: (response: T) => boolean,
    packMutationId?: string,
  ): Promise<T> {
    const mutationGeneration = healthMutationGeneration.current;
    const isCurrentRound = () =>
      activeQuizIdRef.current === id && healthMutationGeneration.current === mutationGeneration;
    const retrying = Boolean(
      packMutationId &&
      packMutationAttempt.current?.mutationId === packMutationId &&
      packMutationAttempt.current.generation === mutationGeneration &&
      packMutationAttempt.current.expectedRevision === expectedRevision,
    );
    const capturedJson = retrying
      ? packMutationAttempt.current!.capturedJson
      : lastSavedJson.current;
    if (
      !canEdit ||
      draftMutationBusy ||
      (!retrying && (saveConflict || saveState !== "saved" || healthMutationBarrier.current)) ||
      !matchesSavedHealthDraft(
        latestDraftRef.current,
        capturedJson,
        serverRevision.current,
        expectedRevision,
      )
    ) {
      throw new Error(
        "Save or reload the current draft and review the change again before applying it.",
      );
    }

    if (packMutationId && !retrying)
      packMutationAttempt.current = {
        mutationId: packMutationId,
        capturedJson,
        expectedRevision,
        generation: mutationGeneration,
      };
    healthMutationBarrier.current = true;
    setDraftMutationBusy(true);
    setPackMutationRetryable(false);
    setSaveState("saving");
    let sent = false;
    let adopted = false;
    let preserveLocalDraft = false;
    try {
      await saveQueue.current.tail;
      if (!isCurrentRound())
        throw new Error("The active Round changed before the revision was sent.");
      if (
        lastSavedJson.current !== capturedJson ||
        !matchesSavedHealthDraft(
          latestDraftRef.current,
          capturedJson,
          serverRevision.current,
          expectedRevision,
        )
      ) {
        throw new Error("The saved draft changed. Review this finding again before applying it.");
      }

      sent = true;
      const response = await send();
      if (!isCurrentRound())
        throw new Error("The active Round changed while the revision was saving.");
      if (
        response.quiz.id !== id ||
        response.quiz.draftRevision <= expectedRevision ||
        (accept && !accept(response))
      ) {
        throw new Error("The server draft has changed. Reload it before continuing.");
      }
      const { quiz: latest } = await apiFetch<{ quiz: QuizRecord }>(`/v1/quizzes/${id}`);
      if (!isCurrentRound())
        throw new Error("The active Round changed while the revision was loading.");
      if (latest.id !== id || !matchesLatestHealthDraft(response.quiz, latest)) {
        throw new Error("The server draft changed again. Reload it before continuing.");
      }
      if (!mayAdoptHealthDraft(latestDraftRef.current, capturedJson)) {
        preserveLocalDraft = true;
        throw new Error(
          "The revision was saved, but local edits were made while it was applying. Your local work is preserved; reload or copy it before continuing.",
        );
      }

      serverRevision.current = latest.draftRevision;
      lastSavedJson.current = JSON.stringify(latest.draft);
      setQuiz(latest);
      loadDraft(latest.draft);
      setSaveState("saved");
      setSaveConflict(false);
      if (packMutationId) packMutationAttempt.current = null;
      void clearBuilderRecovery(recoveryKey);
      adopted = true;
      return response;
    } catch (caught) {
      if (!isCurrentRound()) throw caught;
      if (
        sent &&
        !(caught instanceof ApiClientError && [400, 401, 403, 404, 422].includes(caught.status))
      ) {
        preserveLocalDraft = true;
      }
      if (preserveLocalDraft) {
        setSaveConflict(true);
        setSaveState("conflict");
      } else {
        setSaveState("saved");
      }
      if (packMutationId) {
        const retryable =
          sent &&
          !(caught instanceof ApiClientError && caught.status >= 400 && caught.status < 500) &&
          mayAdoptHealthDraft(latestDraftRef.current, capturedJson);
        setPackMutationRetryable(retryable);
        if (!retryable) packMutationAttempt.current = null;
      }
      throw caught;
    } finally {
      if (isCurrentRound()) {
        setDraftMutationBusy(false);
        if (!adopted && !preserveLocalDraft) healthMutationBarrier.current = false;
      }
    }
  }

  async function applyHealthSuggestion(
    findingId: string,
    input: QuestionHealthRevisionApplyInput,
  ): Promise<QuestionHealthRevisionApplied> {
    return runAuthoritativeDraftMutation(
      input.draftRevision,
      async () =>
        QuestionHealthRevisionAppliedSchema.parse(
          await apiFetch<unknown>(
            `/v1/quizzes/${id}/question-health/findings/${encodeURIComponent(findingId)}/apply`,
            { method: "POST", body: JSON.stringify(input) },
          ),
        ),
      (response) => response.appliedRevision === response.quiz.draftRevision,
    );
  }

  async function undoHealthSuggestion(
    applicationId: string,
    input: QuestionHealthRevisionUndoInput,
  ): Promise<void> {
    await runAuthoritativeDraftMutation(
      input.expectedRevision,
      async () =>
        QuestionHealthRevisionUndoneSchema.parse(
          await apiFetch<unknown>(
            `/v1/quizzes/${id}/question-health/applications/${encodeURIComponent(applicationId)}/undo`,
            { method: "POST", body: JSON.stringify(input) },
          ),
        ),
      (response) => response.applicationId === applicationId,
    );
  }

  async function reviewRecoveryPackUpdate(insertionId: string): Promise<RecoveryPackUpdatePreview> {
    if (
      saveConflict ||
      healthMutationBarrier.current ||
      draftMutationBusy ||
      !latestDraftRef.current
    ) {
      throw new Error("Finish saving or reload this Round before reviewing a Pack update.");
    }
    const generation = healthMutationGeneration.current;
    const isCurrent = () =>
      activeQuizIdRef.current === id && healthMutationGeneration.current === generation;
    const captured = latestDraftRef.current;
    const capturedJson = JSON.stringify(captured);
    healthMutationBarrier.current = true;
    latestSaveRevision.current += 1;
    setDraftMutationBusy(true);
    setSaveState("saving");
    let ready = false;
    try {
      await saveQueue.current.tail;
      if (!isCurrent() || !mayAdoptHealthDraft(latestDraftRef.current, capturedJson)) {
        throw new Error("The active Round or local draft changed before the Pack review.");
      }
      if (lastSavedJson.current !== capturedJson) {
        if (!canEdit) throw new Error("Reload the saved Round before reviewing a Pack update.");
        const result = await enqueueSave(captured);
        if (!isCurrent()) throw new Error("The active Round changed while its draft was saving.");
        setQuiz(result.quiz);
      }
      if (!mayAdoptHealthDraft(latestDraftRef.current, capturedJson)) {
        throw new Error("Local changes were made while saving. Review the latest draft again.");
      }
      ready = true;
      const response = await apiFetch<{ review: unknown }>("/v1/recovery-packs/update-review", {
        method: "POST",
        body: JSON.stringify({ quizId: id, insertionId }),
      });
      const review = RecoveryPackUpdatePreviewSchema.parse(response.review);
      if (
        !isCurrent() ||
        review.quizId !== id ||
        review.insertionId !== insertionId ||
        review.draftRevision !== serverRevision.current ||
        !matchesSavedHealthDraft(
          latestDraftRef.current,
          capturedJson,
          serverRevision.current,
          review.draftRevision,
        )
      ) {
        throw new Error(
          "The Round changed during review. Reload or review its latest saved draft.",
        );
      }
      return review;
    } catch (caught) {
      if (isCurrent() && !ready) {
        if (caught instanceof ApiClientError && caught.code === "STALE_DRAFT")
          setSaveConflict(true);
        setSaveState(
          caught instanceof ApiClientError && caught.code === "STALE_DRAFT" ? "conflict" : "error",
        );
      }
      throw caught;
    } finally {
      if (isCurrent()) {
        healthMutationBarrier.current = false;
        setDraftMutationBusy(false);
        if (ready) setSaveState("saved");
      }
    }
  }

  async function applyRecoveryPackUpdate(
    input: ApplyRecoveryPackUpdate,
  ): Promise<RecoveryPackUpdateApplied> {
    if (!productFeatures?.recoveryPacks) throw new Error("Pack update authoring is not enabled.");
    return runAuthoritativeDraftMutation(
      input.expectedRevision,
      () =>
        apiFetch<RecoveryPackUpdateApplied>("/v1/recovery-packs/update", {
          method: "POST",
          body: JSON.stringify(input),
        }),
      (response) =>
        response.undo.sourceRevision === input.expectedRevision &&
        response.undo.appliedRevision === response.quiz.draftRevision,
      input.mutationId,
    );
  }

  async function undoRecoveryPackUpdate(input: RecoveryPackUpdateUndo): Promise<void> {
    await runAuthoritativeDraftMutation(
      input.expectedRevision,
      () =>
        apiFetch<{ quiz: QuizRecord }>(
          `/v1/quizzes/${id}/history/${input.sourceRevision}/restore`,
          {
            method: "POST",
            body: JSON.stringify({
              expectedRevision: input.expectedRevision,
              mutationId: input.mutationId,
            }),
          },
        ),
      undefined,
      input.mutationId,
    );
  }

  useEffect(() => {
    apiFetch<{ mediaUploads: boolean }>("/v1/features")
      .then(({ mediaUploads }) => setMediaUploadsEnabled(mediaUploads))
      .catch(() => setMediaUploadsEnabled(false));
  }, []);

  useEffect(() => {
    const compact = window.matchMedia("(max-width: 1040px)");
    const syncLayout = (matches: boolean) => {
      setCompactLayout(matches);
      setQuestionMapCollapsed(matches);
      setInspectorCollapsed(matches);
    };
    syncLayout(compact.matches);
    const onChange = (event: MediaQueryListEvent) => syncLayout(event.matches);
    compact.addEventListener("change", onChange);
    return () => compact.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const open =
      uxBeta && compactLayout
        ? !questionMapCollapsed
          ? "navigation"
          : !inspectorCollapsed
            ? "tools"
            : null
        : null;
    if (!open) {
      if (previousDrawer.current)
        document
          .getElementById(
            previousDrawer.current === "navigation"
              ? "round-toggle-navigation"
              : "round-toggle-tools",
          )
          ?.focus();
      previousDrawer.current = null;
      return;
    }
    previousDrawer.current = open;
    const pane = document.getElementById(
      open === "navigation" ? "round-question-navigator" : "round-question-tools",
    );
    const focusable = () =>
      Array.from(
        pane?.querySelectorAll<HTMLElement>(
          'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((element) => element.getClientRects().length && element.tabIndex >= 0);
    const frame = requestAnimationFrame(() => (focusable()[0] ?? pane)?.focus());
    const keyboard = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setQuestionMapCollapsed(true);
        setInspectorCollapsed(true);
      } else if (event.key === "Tab") {
        const elements = focusable();
        const first = elements[0],
          last = elements.at(-1);
        if (!first || !last) {
          event.preventDefault();
          pane?.focus();
          return;
        }
        if (!pane?.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", keyboard);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", keyboard);
    };
  }, [uxBeta, compactLayout, questionMapCollapsed, inspectorCollapsed]);

  function toggleQuestionNavigation() {
    setQuestionMapCollapsed((current) => !current);
    if (compactLayout) setInspectorCollapsed(true);
  }
  function toggleQuestionTools() {
    setInspectorCollapsed((current) => !current);
    if (compactLayout) setQuestionMapCollapsed(true);
  }

  useEffect(() => {
    loaded.current = false;
    healthMutationBarrier.current = false;
    latestSaveRevision.current += 1;
    setRecoverySnapshot(null);
    setSaveConflict(false);
    firstBlockTracked.current = false;
    previousBlockCount.current = null;
    let active = true;
    Promise.all([
      apiFetch<{ quiz: QuizRecord }>(`/v1/quizzes/${id}`),
      apiFetch<{
        creator: EditorCreator;
        entitlements: Entitlements;
        brandTheme: BrandTheme | null;
        businessManagementEnabled: boolean;
        productFeatures: EditorProductFeatures;
      }>("/v1/auth/me"),
      apiFetch<{ quizzes: QuizRecord[] }>("/v1/quizzes"),
      loadBuilderRecovery<QuizDraft>(recoveryKey),
    ])
      .then(([{ quiz: loadedQuiz }, account, library, localRecovery]) => {
        if (!active) return;
        setQuiz(loadedQuiz);
        previousBlockCount.current = loadedQuiz.draft.questions.length;
        firstBlockTracked.current = loadedQuiz.draft.questions.length > 0;
        loadDraft(loadedQuiz.draft);
        serverRevision.current = loadedQuiz.draftRevision ?? 0;
        lastSavedJson.current = JSON.stringify(loadedQuiz.draft);
        saveQueue.current.lastWriteFailed = false;
        setSaveState("saved");
        setEntitlements(account.entitlements);
        setBrandAccount({
          workspaceBrandTheme: account.entitlements.brandTheme ? account.brandTheme : null,
          fundedWorkspaceId: account.businessManagementEnabled
            ? account.creator.workspaceId
            : undefined,
        });
        const editable = account.creator.role === "owner" || account.creator.role === "editor";
        setEditorCreator(account.creator);
        setProductFeatures(account.productFeatures);
        setRoundExperiencesAvailable(account.productFeatures.roundExperiences);
        setUxBeta(account.productFeatures.uxBeta && account.productFeatures.builderV2);
        setPracticeAssignmentsAvailable(Boolean(account.productFeatures.practiceAssignments));
        setPublishedQuizCount(
          library.quizzes.filter((candidate) => candidate.status === "published").length,
        );
        setQuestionReuseSources(
          library.quizzes
            .filter(
              (candidate) =>
                candidate.id !== loadedQuiz.id &&
                candidate.draft.questions.some(
                  (question) => (question.delivery ?? "main") === "main",
                ),
            )
            .map((candidate) => ({
              id: candidate.id,
              title: candidate.draft.title,
              draft: { questions: candidate.draft.questions },
            })),
        );
        setQuestionReuseOpen(false);
        if (
          editable &&
          localRecovery &&
          JSON.stringify(localRecovery.draft) !== JSON.stringify(loadedQuiz.draft)
        ) {
          setRecoverySnapshot(localRecovery);
        } else if (editable && localRecovery) {
          void clearBuilderRecovery(recoveryKey);
        }
        loaded.current = true;
      })
      .catch((caught) => {
        if (!active) return;
        if ((caught as { status?: number }).status === 401) router.replace("/signin");
        else {
          setError(humanError(caught));
          setErrorIsRaw(true);
        }
      });
    return () => {
      active = false;
    };
  }, [id, loadDraft, recoveryKey, router]);

  useEffect(() => {
    if (!loaded.current || !draft || initialInsertHandled.current) return;
    const requestedType = searchParams.get("insert");
    const supportedTypes: QuestionType[] = [
      "single_select",
      "true_false",
      "multi_select",
      "numeric",
      "rating",
      "poll",
      ...(productFeatures?.rankingPolls ? ["ranking" as const] : []),
      ...(productFeatures?.openTextPolls ? ["open_text" as const] : []),
      ...(productFeatures?.wordCloudPolls ? ["word_cloud" as const] : []),
    ];
    initialInsertHandled.current = true;
    if (
      uxBeta &&
      canEdit &&
      draft.questions.length === 0 &&
      supportedTypes.includes(requestedType as QuestionType)
    ) {
      const inserted = newQuestion(
        requestedType as QuestionType,
        SupportedLocaleSchema.safeParse(searchParams.get("creationLocale")).data ?? locale,
      );
      setDraft({ ...draft, questions: [inserted] });
      setSelectedQuestionId(inserted.id);
      initialInsertNeedsFocus.current = true;
    }
    if (requestedType) router.replace(`/quiz/${id}`);
  }, [
    draft,
    id,
    router,
    searchParams,
    locale,
    uxBeta,
    canEdit,
    productFeatures?.rankingPolls,
    productFeatures?.openTextPolls,
    productFeatures?.wordCloudPolls,
  ]);

  useEffect(() => {
    if (!initialInsertNeedsFocus.current || !selectedQuestionId) return;
    window.setTimeout(() => {
      if (!initialInsertNeedsFocus.current) return;
      document.getElementById("prompt")?.focus();
      initialInsertNeedsFocus.current = false;
    }, 0);
  }, [draft, selectedQuestionId]);

  useEffect(() => {
    if (!loaded.current || !draft) return;
    const count = draft.questions.length;
    if (!firstBlockTracked.current && previousBlockCount.current === 0 && count > 0) {
      firstBlockTracked.current = true;
      recordAuthoringEvent("first_block_created", "round");
    }
    previousBlockCount.current = count;
  }, [draft]);

  useEffect(() => {
    const cancelledSaveRevision = debouncedSaveRevision.current;
    debouncedSaveRevision.current = null;
    if (!loaded.current || !draft || !canEdit) return;
    const serialized = JSON.stringify(draft);
    // An older queued write can still change the server draft after the user undoes an edit.
    if (
      serialized === lastSavedJson.current &&
      saveQueue.current.pending === 0 &&
      !saveQueue.current.lastWriteFailed
    ) {
      if (
        cancelledSaveRevision === latestSaveRevision.current &&
        !draftMutationBusy &&
        !saveConflict &&
        !healthMutationBarrier.current
      ) {
        setSaveState((state) => (state === "saving" ? "saved" : state));
        void clearBuilderRecovery(recoveryKey);
      }
      return;
    }
    void saveBuilderRecovery(recoveryKey, serverRevision.current, draft);
    if (healthMutationBarrier.current) return;
    if (saveConflict) return;
    const revision = ++latestSaveRevision.current;
    debouncedSaveRevision.current = revision;
    setSaveState("saving");
    const timeout = window.setTimeout(() => {
      debouncedSaveRevision.current = null;
      void enqueueSave(draft)
        .then(({ quiz: saved }) => {
          if (revision !== latestSaveRevision.current) return;
          setQuiz(saved);
          setSaveState("saved");
          setError("");
          setErrorIsRaw(false);
          void clearBuilderRecovery(recoveryKey);
        })
        .catch((caught) => {
          if (revision !== latestSaveRevision.current) return;
          if (caught instanceof ApiClientError && caught.code === "STALE_DRAFT") {
            recordAuthoringEvent("draft_conflict", "round");
            setSaveConflict(true);
            setSaveState("conflict");
            setError("");
            setErrorIsRaw(false);
            return;
          }
          recordAuthoringEvent("draft_save_failed", "round");
          setError(humanError(caught));
          setErrorIsRaw(true);
          setSaveState("error");
        });
    }, 700);
    return () => window.clearTimeout(timeout);
  }, [canEdit, draft, enqueueSave, draftMutationBusy, recoveryKey, saveConflict]);

  useEffect(() => {
    if (draftMutationBusy || !healthMutationBarrier.current || !draft || saveConflict) return;
    if (JSON.stringify(draft) === lastSavedJson.current) {
      healthMutationBarrier.current = false;
      return;
    }
    setSaveConflict(true);
    setSaveState("conflict");
  }, [draft, draftMutationBusy, saveConflict]);

  useEffect(() => {
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      if (saveState !== "saving" && saveState !== "error" && saveState !== "conflict") return;
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [saveState]);

  useEffect(() => {
    if (draft && roundReadinessIssues(draft, uxBeta).length === 0) setValidationAction(null);
  }, [draft, uxBeta]);

  useEffect(() => {
    if (!selectedMediaId) {
      setMediaPreviewUrl("");
      return;
    }
    let active = true;
    apiFetch<{ downloadUrl: string }>(`/v1/media/${selectedMediaId}`)
      .then(({ downloadUrl }) => {
        if (active) setMediaPreviewUrl(downloadUrl);
      })
      .catch(() => {
        if (active) setMediaPreviewUrl("");
      });
    return () => {
      active = false;
    };
  }, [selectedMediaId]);

  function updateQuestion(updater: (question: QuestionDraft) => QuestionDraft) {
    setDraft((current) =>
      current
        ? {
            ...current,
            questions: current.questions.map((question) =>
              question.id === selectedQuestionId ? updater(question) : question,
            ),
          }
        : current,
    );
  }

  function updateChoiceQuestion(updater: (question: ChoiceQuestionDraft) => ChoiceQuestionDraft) {
    updateQuestion((current) => (isChoiceQuestion(current) ? updater(current) : current));
  }

  function applyQuestionStructuralChange(nextQuestion: QuestionDraft, message: string) {
    if (!draft || !selectedQuestionId) return;
    const undo = { draft, selectedQuestionId, message };
    applyStructuralChange(
      {
        ...draft,
        questions: draft.questions.map((candidate) =>
          candidate.id === selectedQuestionId ? nextQuestion : candidate,
        ),
      },
      selectedQuestionId,
      undo,
    );
  }

  function addQuestion(type: QuestionType) {
    if (
      !draft ||
      (type === "ranking" && !productFeatures?.rankingPolls) ||
      (type === "open_text" && !productFeatures?.openTextPolls) ||
      (type === "word_cloud" && !productFeatures?.wordCloudPolls)
    )
      return;
    if (
      isTextQuestion(type) &&
      draft.questions.filter((question) => isTextQuestion(question.type)).length >=
        TEXT_RESPONSE_MAX_QUESTIONS
    ) {
      setError(t("delivery.builder.textQuestionLimit", { limit: TEXT_RESPONSE_MAX_QUESTIONS }));
      setErrorIsRaw(false);
      return;
    }
    const inserted = newQuestion(type, locale);
    applyStructuralChange({ ...draft, questions: [...draft.questions, inserted] }, inserted.id, {
      draft,
      selectedQuestionId,
      message: t("reportRound.editor.history.questionAdded"),
    });
    setInspectorTab("build");
  }

  function openQuestionReuse() {
    setQuestionReuseOpen(true);
    window.setTimeout(() => {
      document
        .querySelector<HTMLInputElement>(
          '[data-testid="question-reuse-picker"] input[type="search"]',
        )
        ?.focus();
    }, 0);
  }

  function closeQuestionReuse() {
    setQuestionReuseOpen(false);
    window.setTimeout(() => document.getElementById("open-private-question-bank")?.focus(), 0);
  }

  function reuseQuestions(selections: QuestionReuseSelection[]) {
    if (!draft) return;
    const cloned = cloneQuestionReuseSelections(questionReuseSources, selections, clientUuid);
    if (cloned.includedQuestionCount === 0) return;
    if (
      draft.questions.filter((item) => isTextQuestion(item.type)).length +
        cloned.questions.filter((item) => isTextQuestion(item.type)).length >
      TEXT_RESPONSE_MAX_QUESTIONS
    ) {
      setError(t("delivery.builder.textQuestionLimit", { limit: TEXT_RESPONSE_MAX_QUESTIONS }));
      setErrorIsRaw(false);
      return;
    }
    if (draft.questions.length + cloned.includedQuestionCount > 200) {
      setError(t("reportRound.editor.reuseLimit"));
      setErrorIsRaw(false);
      return;
    }
    setError("");
    setErrorIsRaw(false);
    applyStructuralChange(
      { ...draft, questions: [...draft.questions, ...cloned.questions] },
      cloned.firstQuestionId,
      {
        draft,
        selectedQuestionId,
        message: t(
          cloned.includedQuestionCount === 1
            ? "reportRound.editor.history.questionsReused.one"
            : "reportRound.editor.history.questionsReused.other",
          {
            count: formatNumber(locale, cloned.includedQuestionCount),
          },
        ),
      },
    );
    setQuestionReuseOpen(false);
    if (compactLayout) setQuestionMapCollapsed(true);
    window.setTimeout(() => document.getElementById("prompt")?.focus(), 0);
  }

  function removeQuestion(questionId = selectedQuestionId) {
    if (!draft) return;
    const removedIndex = draft.questions.findIndex((candidate) => candidate.id === questionId);
    const removedId = draft.questions[removedIndex]?.id;
    if (!removedId) return;
    const undo = {
      draft,
      selectedQuestionId,
      message: t("reportRound.editor.history.questionDeleted"),
    };
    const next = removeQuestionById(draft, removedId);
    applyStructuralChange(next, next.questions[Math.max(0, removedIndex - 1)]?.id ?? null, undo);
  }

  function duplicateQuestion(questionId = selectedQuestionId) {
    if (!draft) return;
    const sourceIndex = draft.questions.findIndex((candidate) => candidate.id === questionId);
    const question = draft.questions[sourceIndex];
    if (!question) return;
    if (
      isTextQuestion(question.type) &&
      draft.questions.filter((item) => isTextQuestion(item.type)).length >=
        TEXT_RESPONSE_MAX_QUESTIONS
    ) {
      setError(t("delivery.builder.textQuestionLimit", { limit: TEXT_RESPONSE_MAX_QUESTIONS }));
      setErrorIsRaw(false);
      return;
    }
    const copy: QuestionDraft = {
      ...question,
      id: clientUuid(),
      ...(isChoiceQuestion(question)
        ? { choices: question.choices.map((choice) => ({ ...choice, id: clientUuid() })) }
        : {}),
      linkedRecheckQuestionId: null,
    };
    const next = [...draft.questions];
    next.splice(sourceIndex + 1, 0, copy);
    applyStructuralChange({ ...draft, questions: next }, copy.id, {
      draft,
      selectedQuestionId,
      message: t("reportRound.editor.history.questionDuplicated"),
    });
  }

  function addLinkedRecheck() {
    if (!draft) return;
    const source = draft.questions[selectedIndex];
    if (!source || !questionTypeDefinition(source.type).supportsRecovery) return;
    const recheck = newQuestion(source.type, locale);
    const linked: QuestionDraft = {
      ...recheck,
      delivery: "recheck",
      purpose: source.purpose ?? "diagnostic",
      confidence: source.confidence ?? "off",
      conceptKeys: source.conceptKeys ?? [],
      prompt: "",
    };
    const next = draft.questions.map((question) =>
      question.id === source.id ? { ...question, linkedRecheckQuestionId: linked.id } : question,
    );
    next.splice(selectedIndex + 1, 0, linked);
    applyStructuralChange({ ...draft, questions: next }, linked.id, {
      draft,
      selectedQuestionId,
      message: t("reportRound.editor.history.recheckAdded"),
    });
    setInspectorTab("recover");
  }

  function moveQuestion(questionId: string, direction: -1 | 1) {
    if (!draft) return;
    const sourceIndex = draft.questions.findIndex((candidate) => candidate.id === questionId);
    const target = sourceIndex + direction;
    if (target < 0 || target >= draft.questions.length) return;
    const undo = {
      draft,
      selectedQuestionId,
      message: t("reportRound.editor.history.questionMoved"),
    };
    applyStructuralChange(moveQuestionById(draft, questionId, direction), questionId, undo);
  }

  function restoreRecoverySnapshot() {
    if (!canEdit || !recoverySnapshot) return;
    loadDraft(recoverySnapshot.draft);
    setRecoverySnapshot(null);
    setError("");
    setErrorIsRaw(false);
    setSaveState("idle");
  }

  function dismissRecoverySnapshot() {
    setRecoverySnapshot(null);
    void clearBuilderRecovery(recoveryKey);
  }

  async function reloadLatestDraft() {
    healthMutationBarrier.current = true;
    setSaveState("saving");
    setError("");
    setErrorIsRaw(false);
    try {
      const { quiz: latest } = await apiFetch<{ quiz: QuizRecord }>(`/v1/quizzes/${id}`);
      serverRevision.current = latest.draftRevision ?? 0;
      lastSavedJson.current = JSON.stringify(latest.draft);
      saveQueue.current.lastWriteFailed = false;
      setQuiz(latest);
      loadDraft(latest.draft);
      setSaveConflict(false);
      packMutationAttempt.current = null;
      setPackMutationRetryable(false);
      setSaveState("saved");
      void clearBuilderRecovery(recoveryKey);
    } catch (caught) {
      setError(humanError(caught));
      setErrorIsRaw(true);
      setSaveState("error");
      healthMutationBarrier.current = false;
    }
  }

  function preserveLocalCopy() {
    if (!draft) return;
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${draft.title.trim() || "untitled-round"}-local-copy.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function duplicateLocalDraft() {
    if (!draft) return;
    setError("");
    setErrorIsRaw(false);
    try {
      const title = t("reportRound.editor.recoveredCopy", {
        title: draft.title.trim() || t("delivery.builder.titlePlaceholder"),
      });
      const { quiz: created } = await apiFetch<{ quiz: QuizRecord }>("/v1/quizzes", {
        method: "POST",
        body: JSON.stringify({ title, description: draft.description ?? "" }),
      });
      await apiFetch<{ quiz: QuizRecord }>(`/v1/quizzes/${created.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          draft: { ...draft, title },
          expectedDraftRevision: created.draftRevision ?? 0,
        }),
      });
      await clearBuilderRecovery(recoveryKey);
      router.push(`/quiz/${created.id}`);
    } catch (caught) {
      setError(humanError(caught));
      setErrorIsRaw(true);
    }
  }

  async function retryDraftSave() {
    if (!draft || !canEdit || draftMutationBusy || saveConflict || saveState !== "error") return;
    const capturedId = id;
    const revision = ++latestSaveRevision.current;
    setSaveState("saving");
    setError("");
    try {
      const { quiz: saved } = await enqueueSave(draft);
      if (activeQuizIdRef.current !== capturedId || revision !== latestSaveRevision.current) return;
      setQuiz(saved);
      setSaveState("saved");
      setErrorIsRaw(false);
      void clearBuilderRecovery(recoveryKey);
    } catch (caught) {
      if (activeQuizIdRef.current !== capturedId || revision !== latestSaveRevision.current) return;
      if (caught instanceof ApiClientError && caught.code === "STALE_DRAFT") {
        setSaveConflict(true);
        setSaveState("conflict");
      } else {
        setError(humanError(caught));
        setErrorIsRaw(true);
        setSaveState("error");
      }
    }
  }

  async function publish() {
    if (!draft || !canEdit || saveState === "saving" || publishLimitReached) return;
    const guidance = roundReadinessIssues(draft, uxBeta)[0];
    if (guidance) {
      recordAuthoringEvent("publish_blocked", "round");
      setValidationAction("publish");
      if (guidance.questionIndex !== undefined) {
        setSelectedQuestionId(draft.questions[guidance.questionIndex]?.id ?? null);
      }
      return;
    }
    setValidationAction(null);
    setError("");
    setErrorIsRaw(false);
    const revision = ++latestSaveRevision.current;
    setSaveState("saving");
    let draftSaved = false;
    try {
      const { quiz: saved } = await enqueueSave(draft);
      draftSaved = true;
      if (revision === latestSaveRevision.current) setQuiz(saved);
      const published = await apiFetch<{ version: { id: string } }>(`/v1/quizzes/${id}/publish`, {
        method: "POST",
        body: JSON.stringify({ expectedDraftRevision: saved.draftRevision }),
      });
      setQuiz((current) =>
        current
          ? {
              ...current,
              status: "published",
              currentVersionId: published.version.id,
              publishedDraftRevision: saved.draftRevision,
            }
          : current,
      );
      if (!quiz?.currentVersionId) setPublishedQuizCount((count) => count + 1);
      if (revision === latestSaveRevision.current) {
        setSaveState("saved");
        void clearBuilderRecovery(recoveryKey);
      }
    } catch (caught) {
      if (caught instanceof ApiClientError && caught.code === "STALE_DRAFT") {
        recordAuthoringEvent("draft_conflict", "round");
        setSaveConflict(true);
        setSaveState("conflict");
        return;
      }
      if (caught instanceof ApiClientError && caught.status === 422) {
        recordAuthoringEvent("publish_blocked", "round");
      } else if (!draftSaved) {
        recordAuthoringEvent("draft_save_failed", "round");
      }
      setError(humanError(caught));
      setErrorIsRaw(true);
      if (revision === latestSaveRevision.current) setSaveState("error");
    }
  }

  async function openPreview() {
    if (!draft || saveState === "saving") return;
    const guidance = roundReadinessIssues(draft, uxBeta)[0];
    if (guidance) {
      setValidationAction("preview");
      if (guidance.questionIndex !== undefined) {
        setSelectedQuestionId(draft.questions[guidance.questionIndex]?.id ?? null);
      }
      return;
    }
    setValidationAction(null);
    setError("");
    setErrorIsRaw(false);
    if (!canEdit) {
      router.push(`/quiz/${id}/preview`);
      return;
    }
    const revision = ++latestSaveRevision.current;
    setSaveState("saving");
    try {
      const { quiz: saved } = await enqueueSave(draft);
      if (revision === latestSaveRevision.current) {
        setQuiz(saved);
        setSaveState("saved");
      }
      router.push(`/quiz/${id}/preview`);
    } catch (caught) {
      if (caught instanceof ApiClientError && caught.code === "STALE_DRAFT") {
        recordAuthoringEvent("draft_conflict", "round");
        setSaveConflict(true);
        setSaveState("conflict");
        return;
      }
      recordAuthoringEvent("draft_save_failed", "round");
      setError(humanError(caught));
      setErrorIsRaw(true);
      if (revision === latestSaveRevision.current) setSaveState("error");
    }
  }

  async function uploadQuestionImage(file: File | null) {
    if (!file || !draft || mediaState !== "idle") return;
    const current = draft.questions[selectedIndex];
    const altText = current?.mediaAlt?.trim();
    if (!current || !altText) {
      setError(t("reportRound.editor.describeImage"));
      setErrorIsRaw(false);
      return;
    }
    const questionId = current.id;
    setError("");
    setErrorIsRaw(false);
    setMediaState("uploading");
    try {
      const { mediaId, downloadUrl } = await uploadScannedQuestionImage(file, altText, {
        onScanning: () => setMediaState("scanning"),
      });
      setDraft((latest) =>
        latest
          ? {
              ...latest,
              questions: latest.questions.map((question) =>
                question.id === questionId ? { ...question, mediaId, mediaAlt: altText } : question,
              ),
            }
          : latest,
      );
      setMediaPreviewUrl(downloadUrl);
    } catch (caught) {
      setError(humanError(caught));
      setErrorIsRaw(true);
    } finally {
      setMediaState("idle");
    }
  }

  function focusReadinessIssue(issue: RoundReadinessIssue) {
    if (issue.questionId) {
      setSelectedQuestionId(issue.questionId);
      setQuestionMapCollapsed(true);
      window.setTimeout(() => document.getElementById("prompt")?.focus(), 0);
      return;
    }
    window.setTimeout(() => document.getElementById("quiz-title")?.focus(), 0);
  }

  function openPublishedFindingInDraft(questionId: string) {
    if (!draft?.questions.some((candidate) => candidate.id === questionId)) return;
    setSelectedQuestionId(questionId);
    if (window.matchMedia("(max-width: 760px)").matches) setQuestionMapCollapsed(true);
    window.setTimeout(() => document.getElementById("prompt")?.focus(), 0);
  }

  const question = draft?.questions[selectedIndex];
  const recoveryPackInsertion = draft?.recoveryPackInsertions?.find(
    (insertion) =>
      insertion.diagnosticQuestionId === question?.id ||
      insertion.recheckQuestionId === question?.id,
  );
  const recoveryPackReferenceContent =
    recoveryPackInsertion?.updateBaseline?.content ?? recoveryPackInsertion?.originalContent;
  const linkedRecheck =
    question?.linkedRecheckQuestionId && draft
      ? draft.questions.find((candidate) => candidate.id === question.linkedRecheckQuestionId)
      : null;
  const readinessIssues = draft ? roundReadinessIssues(draft, uxBeta) : [];
  const issueQuestionIds = new Set(
    readinessIssues.flatMap((issue) => (issue.questionId ? [issue.questionId] : [])),
  );
  const localizedQuestionTypeLabels: Record<QuestionType, string> = {
    single_select: t("delivery.builder.type.single_select"),
    true_false: t("delivery.builder.type.true_false"),
    multi_select: t("delivery.builder.type.multi_select"),
    numeric: t(uxBeta ? "delivery.builder.type.numeric" : "delivery.builder.type.numericLegacy"),
    rating: t("delivery.builder.type.rating"),
    poll: t("delivery.builder.type.poll"),
    ranking: t("delivery.builder.type.ranking"),
    open_text: t("delivery.builder.type.open_text"),
    word_cloud: t("delivery.builder.type.word_cloud"),
  };
  const publishLimitReached = Boolean(
    quiz &&
    !quiz.currentVersionId &&
    entitlements?.maxPublishedQuizzes !== null &&
    entitlements?.maxPublishedQuizzes !== undefined &&
    publishedQuizCount >= entitlements.maxPublishedQuizzes,
  );
  const canRehearse =
    quiz?.id === id &&
    workspaceRole !== null &&
    canAccessRecoveryRehearsal({
      role: workspaceRole,
      recoveryRehearsal: productFeatures?.recoveryRehearsal === true,
      status: quiz.status,
    });
  const draftSaved =
    saveState === "saved" && !saveConflict && JSON.stringify(draft) === lastSavedJson.current;
  const savedDraftRevision = quiz?.draftRevision ?? 0;
  const templateSave =
    canEdit &&
    editorCreator?.userId &&
    editorCreator.workspaceId &&
    quiz?.id === id &&
    quiz.status !== "archived" ? (
      <PrivateRoundTemplateSave
        key={`${id}:${editorCreator.userId}:${editorCreator.workspaceId}`}
        source={{
          id,
          actorId: editorCreator.userId,
          workspaceId: editorCreator.workspaceId,
          revision: savedDraftRevision,
        }}
        available={Boolean(
          draftSaved &&
          draft?.title.trim() &&
          draft.questions.length &&
          !draftMutationBusy &&
          !recoverySnapshot &&
          mediaState === "idle" &&
          saveQueue.current.pending === 0 &&
          savedDraftRevision === serverRevision.current,
        )}
      />
    ) : null;
  const rehearsalDisabled = !draftSaved || draftMutationBusy || mediaState !== "idle";
  const openRehearsal = canRehearse
    ? () => {
        if (!rehearsalDisabled) router.push(`/quiz/${id}/rehearse`);
      }
    : undefined;
  const packUpdatePanels = draft?.recoveryPackInsertions?.map((insertion) => (
    <RecoveryPackUpdatePanel
      locale={locale}
      key={`${id}:${insertion.id}`}
      quizId={id}
      insertionId={insertion.id}
      title={(insertion.updateBaseline?.content ?? insertion.originalContent).title}
      referenceContent={insertion.updateBaseline?.content ?? insertion.originalContent}
      canEdit={canEdit}
      featureEnabled={Boolean(productFeatures?.recoveryPacks)}
      currentDraftRevision={serverRevision.current}
      draftSignature={JSON.stringify(draft)}
      draftSaved={draftSaved}
      mutationBusy={draftMutationBusy}
      receiptRetryable={
        packMutationRetryable &&
        packMutationAttempt.current !== null &&
        packMutationAttempt.current.expectedRevision === serverRevision.current &&
        packMutationAttempt.current.capturedJson === JSON.stringify(draft)
      }
      onReview={reviewRecoveryPackUpdate}
      onApply={applyRecoveryPackUpdate}
      onUndo={undoRecoveryPackUpdate}
    />
  ));
  const packFeedback = errorIsRaw
    ? packUpdateFeedback(locale, error)
    : { text: error, lang: locale };
  const mutationFieldsetStyle = { border: 0, padding: 0, margin: 0, minWidth: 0 };
  const canvasSnapshotLinks =
    quiz && productFeatures?.canvasBoards ? (
      <details className={builderStyles.references}>
        <summary>{workflowCopy.references}</summary>
        <CanvasArtifactLinks
          target={{ kind: "round", targetId: id }}
          editable={canEdit}
          disabled={draftMutationBusy}
        />
      </details>
    ) : null;

  if (!uxBeta) {
    const draftGuidance = readinessIssues[0];

    return (
      <fieldset disabled={draftMutationBusy} style={mutationFieldsetStyle}>
        <header className="shell topbar">
          <CreatorBrand productFeatures={productFeatures} />
          <div className="button-row">
            <span className="muted" role="status">
              {saveState === "saving"
                ? t("delivery.common.saving")
                : saveState === "saved"
                  ? t("delivery.common.saved")
                  : saveState === "conflict"
                    ? t("delivery.builder.editConflict")
                    : saveState === "error"
                      ? t("delivery.builder.saveFailed")
                      : ""}
            </span>
            <Link className="button-quiet small-button" href="/dashboard">
              {t("delivery.builder.dashboard")}
            </Link>
            <Link
              className="button-quiet small-button"
              href={contextualHelpHref("editor")}
              rel="noopener noreferrer"
              target="_blank"
            >
              {t("workspace.help")} <span aria-hidden="true">↗</span>
            </Link>
            <button
              className="button-quiet small-button"
              disabled={!draft?.questions.length || saveState === "saving"}
              onClick={() => void openPreview()}
              type="button"
            >
              {t("delivery.common.preview")}
            </button>
            {openRehearsal ? (
              <button
                className="button-quiet small-button"
                disabled={rehearsalDisabled}
                onClick={openRehearsal}
                type="button"
              >
                {t("reportRound.rehearsal.eyebrow")}
              </button>
            ) : null}
            {templateSave}
            {practiceAssignmentsAvailable &&
            quiz?.status === "published" &&
            quiz.currentVersionId ? (
              <Link className="button-quiet small-button" href={`/quiz/${id}/assign`}>
                {t("delivery.builder.assignPractice")}
              </Link>
            ) : null}
            <button
              className="button small-button"
              disabled={!draft?.questions.length || saveState === "saving" || publishLimitReached}
              onClick={() => void publish()}
              type="button"
            >
              {t("delivery.common.publish")}
            </button>
          </div>
        </header>
        <main className="shell page-main" id="main">
          <div className="page-heading">
            <div>
              <p className="eyebrow" lang="en-CA">
                Checkpoint set editor
              </p>
              <h1 style={{ fontSize: "clamp(2.4rem, 6vw, 4rem)" }}>
                {draft?.title ? (
                  <span lang="">{draft.title}</span>
                ) : (
                  <span lang="en-CA">Untitled checkpoint set</span>
                )}
              </h1>
            </div>
            {quiz ? (
              <span className="status-pill" lang="en-CA">
                {quiz.status}
              </span>
            ) : null}
          </div>
          {canvasSnapshotLinks}
          {canEdit && recoverySnapshot ? (
            <section className="notice" lang="en-CA" role="status">
              <strong>Unsaved local work is available</strong>
              <p>
                This browser preserved changes from{" "}
                <span lang={locale}>{formatDateTime(locale, recoverySnapshot.savedAt)}</span>.
              </p>
              <div className="button-row">
                <button
                  className="button small-button"
                  onClick={restoreRecoverySnapshot}
                  type="button"
                >
                  Restore local work
                </button>
                <button
                  className="button-quiet small-button"
                  onClick={dismissRecoverySnapshot}
                  type="button"
                >
                  Use server draft
                </button>
              </div>
            </section>
          ) : null}
          {saveConflict ? (
            <section className="error" lang="en-CA" role="alert">
              <strong>A newer server edit prevented this save</strong>
              <p>
                Your local work is preserved. Reload the current server draft, download your local
                copy, or duplicate it as a new checkpoint set.
              </p>
              <div className="button-row">
                <button
                  className="button small-button"
                  onClick={() => void reloadLatestDraft()}
                  type="button"
                >
                  Reload current
                </button>
                <button
                  className="button-quiet small-button"
                  onClick={preserveLocalCopy}
                  type="button"
                >
                  Preserve local copy
                </button>
                <button
                  className="button-quiet small-button"
                  onClick={() => void duplicateLocalDraft()}
                  type="button"
                >
                  Duplicate as new
                </button>
              </div>
            </section>
          ) : null}
          {error ? (
            <p className="error" lang={packFeedback.lang} role="alert">
              {packFeedback.text}
            </p>
          ) : null}
          {draftGuidance ? (
            <div
              className={`${validationAction ? "error" : "notice"} validation-guidance`}
              lang="en-CA"
              role={validationAction ? "alert" : undefined}
            >
              <strong>
                {validationAction
                  ? `Cannot ${validationAction} this checkpoint set yet`
                  : "Draft checklist"}
              </strong>
              <p>
                <strong>Source:</strong> {draftGuidance.source}
              </p>
              <p>
                <strong>How to fix:</strong> {draftGuidance.resolution}
              </p>
              <small>
                Your in-progress draft is still saved automatically. Only preview and publishing
                require every checkpoint to be complete.
              </small>
              {draftGuidance.questionIndex !== undefined &&
              draftGuidance.questionIndex !== selectedIndex ? (
                <button
                  className="button-quiet small-button"
                  onClick={() =>
                    setSelectedQuestionId(
                      draft?.questions[draftGuidance.questionIndex!]?.id ?? null,
                    )
                  }
                  type="button"
                >
                  Edit checkpoint {draftGuidance.questionIndex + 1}
                </button>
              ) : null}
            </div>
          ) : null}
          {publishLimitReached ? (
            <p className="notice" lang="en-CA">
              This plan&apos;s {entitlements?.maxPublishedQuizzes} published checkpoint set slots
              are in use. Archive a published set or compare plans before publishing this draft.
            </p>
          ) : null}
          {packUpdatePanels}
          {!draft ? (
            <p>{t("delivery.common.loading")}</p>
          ) : (
            <>
              <section className="panel" style={{ marginBottom: 22 }}>
                <div className="field">
                  <label htmlFor="quiz-title">{t("create.round.blank.titleLabel")}</label>
                  <input
                    aria-invalid={!draft.title.trim()}
                    className="input"
                    id="quiz-title"
                    lang=""
                    maxLength={160}
                    onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                    value={draft.title}
                  />
                </div>
                <div className="field">
                  <label htmlFor="quiz-description" lang="en-CA">
                    Description
                  </label>
                  <textarea
                    className="textarea"
                    id="quiz-description"
                    lang=""
                    maxLength={1000}
                    onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                    value={draft.description}
                  />
                </div>
                {roundExperiencesAvailable ? (
                  <ExperiencePicker
                    category={draft.category ?? "general"}
                    onCategoryChange={(category: RoundCategory) => setDraft({ ...draft, category })}
                    onPresetChange={(preset: ExperiencePresetId) =>
                      setDraft({ ...draft, experiencePreset: { id: preset, version: 1 } })
                    }
                    presetId={draft.experiencePreset?.id ?? "focus"}
                    rehearsalBrand={rehearsalBrand}
                  />
                ) : (
                  <p className="notice" lang="en-CA">
                    Round Experiences are not enabled for this workspace. Existing presentation
                    metadata is preserved and new sessions use Focus.
                  </p>
                )}
              </section>
              <div className="editor-layout">
                <QuestionNavigator
                  rankingPollsEnabled={Boolean(productFeatures?.rankingPolls)}
                  openTextPollsEnabled={Boolean(productFeatures?.openTextPolls)}
                  wordCloudPollsEnabled={Boolean(productFeatures?.wordCloudPolls)}
                  canReuseQuestions={canEdit}
                  draft={draft}
                  insertType={insertType}
                  onAddQuestion={addQuestion}
                  onInsertTypeChange={setInsertType}
                  onOpenQuestionReuse={openQuestionReuse}
                  onSelectQuestion={setSelectedQuestionId}
                  questionReuseOpen={questionReuseOpen}
                  selectedQuestionId={selectedQuestionId}
                  uxBeta={false}
                />
                <section className="panel" aria-label={t("delivery.builder.checkpoints")}>
                  {!question ? (
                    <div lang="en-CA">
                      <h2 style={{ fontSize: "1.7rem" }}>Add the first checkpoint</h2>
                      <p className="muted">Choose a response format for the signal you need.</p>
                    </div>
                  ) : (
                    <>
                      <div
                        className="toolbar"
                        style={{ justifyContent: "space-between", marginBottom: 22 }}
                      >
                        <span className="status-pill">
                          {localizedQuestionTypeLabels[question.type]}
                          {(question.delivery ?? "main") === "recheck"
                            ? ` · ${t("delivery.builder.linkedRecheck")}`
                            : ""}
                        </span>
                        <div className="button-row">
                          <button
                            className="button-quiet small-button"
                            disabled={selectedIndex === 0}
                            onClick={() => moveQuestion(question.id, -1)}
                            lang="en-CA"
                            type="button"
                          >
                            Move up
                          </button>
                          <button
                            className="button-quiet small-button"
                            disabled={selectedIndex === draft.questions.length - 1}
                            onClick={() => moveQuestion(question.id, 1)}
                            lang="en-CA"
                            type="button"
                          >
                            Move down
                          </button>
                          <button
                            className="button-quiet small-button"
                            onClick={() => duplicateQuestion(question.id)}
                            type="button"
                          >
                            {t("delivery.common.duplicate")}
                          </button>
                          {(question.delivery ?? "main") === "main" &&
                          question.type !== "poll" &&
                          question.type !== "rating" &&
                          question.type !== "ranking" &&
                          !isTextQuestion(question.type) &&
                          !question.linkedRecheckQuestionId ? (
                            <button
                              className="button-quiet small-button"
                              onClick={addLinkedRecheck}
                              lang="en-CA"
                              type="button"
                            >
                              Add linked recheck
                            </button>
                          ) : null}
                        </div>
                      </div>
                      <div className="field">
                        <label htmlFor="prompt" lang="en-CA">
                          Checkpoint prompt
                        </label>
                        <textarea
                          aria-invalid={!question.prompt.trim()}
                          className="textarea"
                          id="prompt"
                          lang=""
                          maxLength={500}
                          onChange={(event) =>
                            updateQuestion((item) => ({ ...item, prompt: event.target.value }))
                          }
                          value={question.prompt}
                        />
                      </div>
                      <DiagnosticDetails
                        onUpdateQuestion={updateQuestion}
                        question={question}
                        questions={draft.questions}
                        uxBeta={false}
                      />
                      <MediaEditor
                        mediaPreviewUrl={mediaPreviewUrl}
                        mediaState={mediaState}
                        mediaUploadsEnabled={mediaUploadsEnabled}
                        onRemoveImage={() => {
                          applyQuestionStructuralChange(
                            { ...question, mediaId: null, mediaAlt: null },
                            "Image removed.",
                          );
                          setMediaPreviewUrl("");
                        }}
                        onUpdateQuestion={updateQuestion}
                        onUploadImage={(file) => void uploadQuestionImage(file)}
                        question={question}
                        uxBeta={false}
                      />
                      <ResponseEditor
                        wordCloudLiveSupported
                        multiSelectPollsEnabled={Boolean(productFeatures?.multiSelectPolls)}
                        rankingPollsEnabled={Boolean(productFeatures?.rankingPolls)}
                        onStructuralChange={applyQuestionStructuralChange}
                        onUpdateChoiceQuestion={updateChoiceQuestion}
                        onUpdateQuestion={updateQuestion}
                        question={question}
                        uxBeta={false}
                      />
                      <DeliveryScoring
                        onUpdateQuestion={updateQuestion}
                        question={question}
                        uxBeta={uxBeta}
                      />
                      {question.sourceCitations?.length ? (
                        <details className="notice source-citations" lang="en-CA">
                          <summary>Source evidence for this generated draft</summary>
                          <p>
                            These citations support the original assistant proposal. Recheck them if
                            you change the checkpoint or answer.
                          </p>
                          <ul>
                            {question.sourceCitations.map((citation) => (
                              <li
                                key={`${citation.sourceDigest}-${citation.locator}-${citation.excerpt}`}
                                lang=""
                              >
                                <strong>
                                  {citation.sourceName} · {citation.locator}:
                                </strong>{" "}
                                “{citation.excerpt}”
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                      <button
                        className="button-danger"
                        lang="en-CA"
                        onClick={() => removeQuestion(question.id)}
                        type="button"
                      >
                        Delete checkpoint
                      </button>
                    </>
                  )}
                </section>
              </div>
            </>
          )}
        </main>
      </fieldset>
    );
  }

  return (
    <fieldset
      className={builderStyles.builder}
      lang={locale}
      disabled={draftMutationBusy}
      ref={workspaceLayout.builderRef}
      style={{ ...mutationFieldsetStyle, ...workspaceLayout.style }}
    >
      <BuilderCommandBar
        hostHref={
          canEdit && quiz?.status === "published" && quiz.currentVersionId
            ? `/host/setup/${id}`
            : undefined
        }
        hasUnpublishedChanges={Boolean(
          quiz?.currentVersionId &&
          draft &&
          (JSON.stringify(draft) !== lastSavedJson.current ||
            (quiz.publishedDraftRevision !== undefined &&
              quiz.publishedDraftRevision !== null &&
              quiz.publishedDraftRevision !== serverRevision.current)),
        )}
        disabled={draftMutationBusy}
        readOnly={!canEdit}
        onRetrySave={() => void retryDraftSave()}
        retrySaveDisabled={saveConflict || draftMutationBusy}
        assignHref={
          canEdit &&
          practiceAssignmentsAvailable &&
          quiz?.status === "published" &&
          quiz.currentVersionId
            ? `/quiz/${id}/assign`
            : undefined
        }
        canRedo={Boolean(structuralRedo)}
        canUndo={Boolean(structuralUndo)}
        inspectorOpen={!inspectorCollapsed}
        onPreview={() => void openPreview()}
        onPublish={() => void publish()}
        onRehearse={openRehearsal}
        onRedo={redoStructuralChange}
        onTitleChange={(title) => draft && setDraft({ ...draft, title })}
        onToggleInspector={toggleQuestionTools}
        onToggleQuestionMap={toggleQuestionNavigation}
        onUndo={undoStructuralChange}
        previewDisabled={!draft?.questions.length || saveState === "saving"}
        publishDisabled={
          !canEdit || !draft?.questions.length || saveState === "saving" || publishLimitReached
        }
        publishLabel={t("delivery.common.publish")}
        productFeatures={productFeatures}
        rehearsalDisabled={rehearsalDisabled}
        questionMapOpen={!questionMapCollapsed}
        saveState={saveState}
        status={quiz?.status}
        title={draft?.title ?? ""}
      />
      <main id="main">
        <h1 className="sr-only">
          {draft?.title ? (
            <span lang="">{draft.title}</span>
          ) : (
            t("delivery.builder.titlePlaceholder")
          )}
        </h1>
        {canEdit && recoverySnapshot ? (
          <section className={builderStyles.recoveryBanner} lang="en-CA" role="status">
            <div>
              <strong>Unsaved local work is available</strong>
              <p className="muted">
                This browser preserved changes from{" "}
                <span lang={locale}>{formatDateTime(locale, recoverySnapshot.savedAt)}</span>.
              </p>
            </div>
            <div className={builderStyles.bannerActions}>
              <button
                className="button small-button"
                onClick={restoreRecoverySnapshot}
                type="button"
              >
                Restore local work
              </button>
              <button
                className="button-quiet small-button"
                onClick={dismissRecoverySnapshot}
                type="button"
              >
                Use server draft
              </button>
            </div>
          </section>
        ) : null}
        {saveConflict ? (
          <section className={builderStyles.conflictBanner} lang="en-CA" role="alert">
            <div>
              <strong>A newer server edit prevented this save</strong>
              <p className="muted">
                Your local work is preserved. Reload the current server draft, download your local
                copy, or duplicate it as a new Round. Polling Pops will not merge changes
                automatically.
              </p>
            </div>
            <div className={builderStyles.bannerActions}>
              <button
                className="button small-button"
                onClick={() => void reloadLatestDraft()}
                type="button"
              >
                Reload current
              </button>
              <button
                className="button-quiet small-button"
                onClick={preserveLocalCopy}
                type="button"
              >
                Preserve local copy
              </button>
              <button
                className="button-quiet small-button"
                onClick={() => void duplicateLocalDraft()}
                type="button"
              >
                Duplicate as new
              </button>
            </div>
          </section>
        ) : null}
        {!draft ? (
          <p className={builderStyles.emptyCanvas}>{t("delivery.common.loading")}</p>
        ) : (
          <>
            {uxBeta && canEdit && questionReuseOpen ? (
              <RoundWorkspaceDialog
                open
                title={t("delivery.reuse.title")}
                onClose={closeQuestionReuse}
                returnFocusTo={
                  typeof document === "undefined"
                    ? null
                    : document.getElementById("open-private-question-bank")
                }
                className={builderStyles.reuseDialog}
              >
                <QuestionReusePicker
                  currentQuestionCount={draft.questions.length}
                  onCancel={closeQuestionReuse}
                  onReuse={reuseQuestions}
                  sources={questionReuseSources}
                />
              </RoundWorkspaceDialog>
            ) : null}
            <div
              className={builderStyles.workspace}
              ref={workspaceLayout.workspaceRef}
              data-inspector-collapsed={inspectorCollapsed}
              data-map-collapsed={questionMapCollapsed}
            >
              <QuestionNavigator
                modal={compactLayout}
                disabled={draftMutationBusy}
                readOnly={!canEdit}
                rankingPollsEnabled={Boolean(productFeatures?.rankingPolls)}
                openTextPollsEnabled={Boolean(productFeatures?.openTextPolls)}
                wordCloudPollsEnabled={Boolean(productFeatures?.wordCloudPolls)}
                canReuseQuestions={canEdit}
                collapsed={questionMapCollapsed}
                draft={draft}
                insertType={insertType}
                issueQuestionIds={issueQuestionIds}
                onAddQuestion={(type) => {
                  addQuestion(type);
                  if (compactLayout) {
                    setQuestionMapCollapsed(true);
                    window.requestAnimationFrame(() => document.getElementById("prompt")?.focus());
                  }
                }}
                onDeleteQuestion={removeQuestion}
                onDuplicateQuestion={duplicateQuestion}
                onInsertTypeChange={setInsertType}
                onMoveQuestion={moveQuestion}
                onOpenQuestionReuse={openQuestionReuse}
                onSelectQuestion={(questionId) => {
                  setSelectedQuestionId(questionId);
                  if (compactLayout) {
                    setQuestionMapCollapsed(true);
                    requestAnimationFrame(() =>
                      document.getElementById("round-active-question")?.focus(),
                    );
                  }
                }}
                onToggleCollapsed={toggleQuestionNavigation}
                questionReuseOpen={questionReuseOpen}
                selectedQuestionId={selectedQuestionId}
                uxBeta={uxBeta}
              />
              <RoundPaneResize
                pane="navigation"
                width={workspaceLayout.widths.navigation}
                otherWidth={inspectorCollapsed ? 0 : workspaceLayout.widths.tools}
                workspaceRef={workspaceLayout.workspaceRef}
                onChange={(value) => workspaceLayout.setWidth("navigation", value)}
                hidden={questionMapCollapsed}
              />
              {compactLayout && (!questionMapCollapsed || !inspectorCollapsed) ? (
                <button
                  type="button"
                  aria-hidden="true"
                  tabIndex={-1}
                  className={builderStyles.drawerBackdrop}
                  onClick={() => {
                    setQuestionMapCollapsed(true);
                    setInspectorCollapsed(true);
                  }}
                />
              ) : null}
              <section
                className={builderStyles.canvasColumn}
                inert={compactLayout && (!questionMapCollapsed || !inspectorCollapsed)}
              >
                <div className={builderStyles.contextToolbar}>
                  <div className={builderStyles.contextIdentity}>
                    <strong>
                      {workspaceCopy("Question {current} of {total}", {
                        current: draft.questions.length ? selectedIndex + 1 : 0,
                        total: draft.questions.length,
                      })}
                    </strong>
                    {question ? (
                      <span>
                        {workspaceCopy(
                          !questionTypeDefinition(question.type).scored ||
                            question.purpose === "opinion"
                            ? "Opinion activity"
                            : "Scored question",
                        )}
                      </span>
                    ) : null}
                  </div>
                  <div className={builderStyles.contextActions}>
                    {quiz && productFeatures?.canvasBoards ? (
                      <button
                        type="button"
                        onClick={(event) => {
                          resourceOpener.current = event.currentTarget;
                          setResourcePanel("references");
                        }}
                      >
                        {workspaceCopy("References")}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={(event) => {
                        resourceOpener.current = event.currentTarget;
                        setResourcePanel("review");
                      }}
                    >
                      {workspaceCopy("Review Round")}
                    </button>
                    {templateSave}
                  </div>
                </div>
                {!canEdit ? (
                  <p className={builderStyles.readOnlyNotice} role="status">
                    {workspaceCopy(
                      "Read-only Round. Preview is available; editing requires an owner or editor.",
                    )}
                  </p>
                ) : null}
                <div className={builderStyles.alertStack}>
                  {error ? (
                    <p className="error" lang={packFeedback.lang} role="alert">
                      {packFeedback.text}
                    </p>
                  ) : null}
                  {publishLimitReached ? (
                    <p className="notice" lang="en-CA">
                      This plan&apos;s {entitlements?.maxPublishedQuizzes} published{" "}
                      {uxBeta ? "Round" : "checkpoint set"} slots are in use. Archive a published
                      set or compare plans before publishing this draft.
                    </p>
                  ) : null}
                </div>
                <ReadinessSummary
                  action={validationAction}
                  entityLabel="Round"
                  issues={readinessIssues}
                  onSelectIssue={focusReadinessIssue}
                />

                {packUpdatePanels}
                {recoveryPackInsertion && recoveryPackReferenceContent ? (
                  <details className="notice" lang={locale}>
                    <summary>
                      {packInsertionUi("Recovery Pack facilitator references:")}{" "}
                      <span lang="">{recoveryPackReferenceContent.title}</span>
                      {" · "}
                      {packInsertionUi("version {version}", {
                        version:
                          recoveryPackInsertion.updateBaseline?.packVersion ??
                          recoveryPackInsertion.packVersion,
                      })}
                    </summary>
                    <p>
                      {packInsertionUi(
                        "These cards are frozen references from the accepted source baseline, initially copied with this Pack. Local checkpoint edits and source Pack changes do not update them until you accept a Pack update.",
                      )}{" "}
                      {packInsertionUi(
                        "Live explanation or worked-example playback is available in eligible new {artifact} sessions when enabled for the workspace. The facilitator explicitly selects a card after revealing the Pack diagnostic.",
                        { artifact: packInsertionUi("Round") },
                      )}
                    </p>
                    {recoveryPackReferenceContent.interventions.map((card) => (
                      <section key={card.id}>
                        <h3 lang="">{card.title}</h3>
                        <p lang="" style={{ whiteSpace: "pre-wrap" }}>
                          {card.body}
                        </p>
                        {card.citations.length ? (
                          <p className="muted">
                            {packInsertionUi("Sources:")}{" "}
                            <span lang="">
                              {card.citations
                                .map((citation) => `${citation.sourceName}, ${citation.locator}`)
                                .join("; ")}
                            </span>
                          </p>
                        ) : null}
                      </section>
                    ))}
                    <Link href="/recovery-packs">
                      {packInsertionUi("Open Recovery Pack library")}
                    </Link>
                  </details>
                ) : null}
                <section
                  aria-label={t("delivery.builder.question", { number: selectedIndex + 1 })}
                  className={builderStyles.canvas}
                  id="round-active-question"
                  tabIndex={-1}
                >
                  {!question ? (
                    <div className={builderStyles.emptyCanvas}>
                      <div>
                        <p className="eyebrow">{workspaceCopy("Ready to build")}</p>
                        <h2>{workspaceCopy("Add your first question")}</h2>
                        <p className="muted">
                          {workspaceCopy(
                            "Choose a question type from the question navigation to begin.",
                          )}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <>
                      <header className={builderStyles.canvasHeader}>
                        <div className={builderStyles.canvasMeta}>
                          <span className="status-pill">
                            {localizedQuestionTypeLabels[question.type]}
                            {(question.delivery ?? "main") === "recheck"
                              ? ` · ${t("delivery.builder.recheck")}`
                              : ""}
                          </span>
                        </div>
                        <div className={builderStyles.questionPaging}>
                          <button
                            type="button"
                            aria-label={workspaceCopy("Previous question")}
                            disabled={selectedIndex === 0}
                            onClick={() =>
                              setSelectedQuestionId(draft.questions[selectedIndex - 1]!.id)
                            }
                          >
                            ←
                          </button>
                          <button
                            type="button"
                            aria-label={workspaceCopy("Next question")}
                            disabled={selectedIndex >= draft.questions.length - 1}
                            onClick={() =>
                              setSelectedQuestionId(draft.questions[selectedIndex + 1]!.id)
                            }
                          >
                            →
                          </button>
                        </div>
                      </header>
                      <div className={builderStyles.canvasBody}>
                        <fieldset disabled={!canEdit} className={builderStyles.contentFields}>
                          <div className={builderStyles.promptField}>
                            <div className={builderStyles.promptHeading}>
                              <label htmlFor="prompt">{t("delivery.builder.questionPrompt")}</label>
                              <span>{formatNumber(locale, question.prompt.length)} / 500</span>
                            </div>
                            <textarea
                              aria-invalid={!question.prompt.trim()}
                              className={builderStyles.promptInput}
                              id="prompt"
                              lang=""
                              maxLength={500}
                              onChange={(event) =>
                                updateQuestion((item) => ({ ...item, prompt: event.target.value }))
                              }
                              placeholder={t("delivery.builder.questionPrompt")}
                              value={question.prompt}
                            />
                          </div>
                          <MediaEditor
                            mediaPreviewUrl={mediaPreviewUrl}
                            mediaState={mediaState}
                            mediaUploadsEnabled={mediaUploadsEnabled}
                            onRemoveImage={() => {
                              applyQuestionStructuralChange(
                                { ...question, mediaId: null, mediaAlt: null },
                                "Image removed.",
                              );
                              setMediaPreviewUrl("");
                            }}
                            onUpdateQuestion={updateQuestion}
                            onUploadImage={(file) => void uploadQuestionImage(file)}
                            question={question}
                            uxBeta={uxBeta}
                          />
                          <div className={builderStyles.canvasSection}>
                            <div className={builderStyles.canvasSectionHeading}>
                              <h2 lang={locale}>{authoringCopy.response}</h2>
                            </div>
                            <ResponseEditor
                              wordCloudLiveSupported
                              multiSelectPollsEnabled={Boolean(productFeatures?.multiSelectPolls)}
                              rankingPollsEnabled={Boolean(productFeatures?.rankingPolls)}
                              onStructuralChange={applyQuestionStructuralChange}
                              onUpdateChoiceQuestion={updateChoiceQuestion}
                              onUpdateQuestion={updateQuestion}
                              question={question}
                              uxBeta={uxBeta}
                            />
                          </div>
                        </fieldset>
                        {uxBeta ? (
                          <details className={builderStyles.settingsDisclosure}>
                            <summary>{t("delivery.builder.previewParticipant")}</summary>
                            <ParticipantPreview question={question} />
                          </details>
                        ) : null}
                      </div>
                    </>
                  )}
                </section>
              </section>
              <RoundPaneResize
                pane="tools"
                width={workspaceLayout.widths.tools}
                otherWidth={questionMapCollapsed ? 72 : workspaceLayout.widths.navigation}
                workspaceRef={workspaceLayout.workspaceRef}
                onChange={(value) => workspaceLayout.setWidth("tools", value)}
                hidden={inspectorCollapsed}
              />
              <QuestionInspector
                modal={compactLayout}
                question={question}
                questionNumber={selectedIndex + 1}
                uxBeta={uxBeta}
                readOnly={!canEdit}
                activeTab={inspectorTab}
                build={
                  question ? (
                    <>
                      <h3 lang={locale}>{authoringCopy.questionDelivery}</h3>
                      <p className={builderStyles.inspectorIntro} lang={locale}>
                        {authoringCopy.questionDeliveryHelp}
                      </p>
                      <DeliveryScoring
                        onUpdateQuestion={updateQuestion}
                        question={question}
                        uxBeta={uxBeta}
                      />
                      <RoundToolSection title={toolsCopy("Round settings")}>
                        <label className="field" htmlFor="quiz-description">
                          <span>{toolsCopy("Description")}</span>
                          <textarea
                            className="textarea"
                            id="quiz-description"
                            lang=""
                            maxLength={1000}
                            onChange={(event) =>
                              setDraft({ ...draft, description: event.target.value })
                            }
                            value={draft.description}
                          />
                        </label>
                        {roundExperiencesAvailable ? (
                          <ExperiencePicker
                            category={draft.category ?? "general"}
                            onCategoryChange={(category: RoundCategory) =>
                              setDraft({ ...draft, category })
                            }
                            onPresetChange={(preset: ExperiencePresetId) =>
                              setDraft({
                                ...draft,
                                experiencePreset: { id: preset, version: 1 },
                              })
                            }
                            presetId={draft.experiencePreset?.id ?? "focus"}
                            rehearsalBrand={rehearsalBrand}
                          />
                        ) : (
                          <p className="notice" lang="en-CA">
                            Round Experiences are not enabled for this workspace. Existing metadata
                            is preserved and new sessions use Focus.
                          </p>
                        )}
                      </RoundToolSection>
                    </>
                  ) : (
                    <p className={builderStyles.inspectorIntro}>
                      {toolsCopy("Add a question to see build settings.")}
                    </p>
                  )
                }
                collapsed={inspectorCollapsed}
                diagnose={
                  question ? (
                    <>
                      <h3>{toolsCopy("Diagnostic signal")}</h3>
                      <p className={builderStyles.inspectorIntro}>
                        {toolsCopy(
                          "Capture confidence, concepts, and misconception evidence for useful reports.",
                        )}
                      </p>
                      <DiagnosticDetails
                        onUpdateQuestion={updateQuestion}
                        question={question}
                        questions={draft.questions}
                        uxBeta={uxBeta}
                      />
                      {question.sourceCitations?.length ? (
                        <details className="notice source-citations">
                          <summary>{toolsCopy("Source evidence")}</summary>
                          <ul>
                            {question.sourceCitations.map((citation) => (
                              <li
                                key={`${citation.sourceDigest}-${citation.locator}-${citation.excerpt}`}
                                lang=""
                              >
                                <strong>
                                  {citation.sourceName} · {citation.locator}:
                                </strong>{" "}
                                “{citation.excerpt}”
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                    </>
                  ) : null
                }
                onTabChange={setInspectorTab}
                onToggle={toggleQuestionTools}
                recover={
                  question ? (
                    <>
                      <h3>{toolsCopy("Recovery path")}</h3>
                      <p className={builderStyles.inspectorIntro}>
                        {toolsCopy(
                          "Pair a second question to verify whether the concept recovered after support.",
                        )}
                      </p>
                      {linkedRecheck ? (
                        <div className={builderStyles.recoveryCard}>
                          <strong>{toolsCopy("Paired recheck")}</strong>
                          <p>
                            {linkedRecheck.prompt ? (
                              <span lang="">{linkedRecheck.prompt}</span>
                            ) : (
                              <span>{toolsCopy("Untitled recheck question")}</span>
                            )}
                          </p>
                          <a
                            className="button-quiet small-button"
                            href="#round-active-question"
                            onClick={(event) => {
                              event.preventDefault();
                              setSelectedQuestionId(linkedRecheck.id);
                              if (compactLayout) setInspectorCollapsed(true);
                              window.requestAnimationFrame(() =>
                                document.getElementById("round-active-question")?.focus(),
                              );
                            }}
                          >
                            {toolsCopy("Open recheck")}
                          </a>
                        </div>
                      ) : (question.delivery ?? "main") === "recheck" ? (
                        <div className={builderStyles.recoveryCard}>
                          <strong>{toolsCopy("This is a recheck question")}</strong>
                          <p>{toolsCopy("Use Diagnose to connect it to a main question.")}</p>
                        </div>
                      ) : question.type !== "poll" &&
                        question.type !== "rating" &&
                        question.type !== "ranking" &&
                        !isTextQuestion(question.type) ? (
                        <button className="button" onClick={addLinkedRecheck} type="button">
                          {toolsCopy("Add a recheck for this concept")}
                        </button>
                      ) : (
                        <p className="notice">
                          {toolsCopy(
                            "Opinion polls, ratings, rankings, and text responses do not use scored rechecks.",
                          )}
                        </p>
                      )}
                    </>
                  ) : null
                }
              />
            </div>
          </>
        )}
        {draft ? (
          <RoundWorkspaceDialog
            open={resourcePanel === "review"}
            title={workspaceCopy("Review Round")}
            onClose={() => setResourcePanel(null)}
            returnFocusTo={resourceOpener.current}
          >
            <ReadinessSummary
              action={validationAction}
              entityLabel="Round"
              issues={readinessIssues}
              onSelectIssue={(issue) => {
                setResourcePanel(null);
                focusReadinessIssue(issue);
              }}
            />
            <QuestionHealthPanel
              key={id}
              canEdit={canEdit}
              currentDraftRevision={serverRevision.current}
              draftSaved={
                saveState === "saved" &&
                !saveConflict &&
                JSON.stringify(draft) === lastSavedJson.current
              }
              featureEnabled={Boolean(productFeatures?.questionHealth)}
              onApplySuggestion={applyHealthSuggestion}
              onUndoSuggestion={undoHealthSuggestion}
              quizId={id}
            />
            <PublishedQuestionHealthPanel
              key={`${id}:${quiz?.currentVersionId ?? "unpublished"}`}
              canEdit={canEdit}
              draftQuestionIds={new Set(draft.questions.map((candidate) => candidate.id))}
              featureEnabled={Boolean(productFeatures?.questionHealth)}
              onOpenDraftQuestion={(questionId) => {
                setResourcePanel(null);
                openPublishedFindingInDraft(questionId);
              }}
              quizId={id}
              versionId={quiz?.currentVersionId ?? null}
            />
          </RoundWorkspaceDialog>
        ) : null}
        {quiz && productFeatures?.canvasBoards ? (
          <RoundWorkspaceDialog
            open={resourcePanel === "references"}
            title={workspaceCopy("References")}
            onClose={() => setResourcePanel(null)}
            returnFocusTo={resourceOpener.current}
          >
            <CanvasArtifactLinks
              target={{ kind: "round", targetId: id }}
              editable={canEdit}
              disabled={draftMutationBusy}
            />
          </RoundWorkspaceDialog>
        ) : null}
      </main>
    </fieldset>
  );
}
