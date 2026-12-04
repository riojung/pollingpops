"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AuthoringApplyReceiptV1Schema,
  AuthoringJobSchema,
  PRESENTATION_TEXT_LANGUAGES,
  authoringDraftContentHash,
  type AuthoringJob,
  type AuthoringSourceType,
  type PresentationTextLanguage,
} from "@openround/contracts";
import { ApiClientError, apiFetch, humanError } from "../lib/api";
import { isAiAuthoringUnavailable } from "../lib/authoring-ai-availability";
import {
  authoringApplyCanceled,
  canCancelAuthoringJob,
  requestAuthoringApply,
  verifyAuthoringJobCancellation,
} from "../lib/authoring-job-cancellation";
import { authoringJobCancellationCopy } from "../lib/i18n/authoring-job-cancellation-copy";
import { presentationTextLanguageDisplay } from "../lib/i18n/presentation-text-language-display";
import { clientUuid } from "../lib/uuid";
import {
  authoringProposalSelectionCount,
  defaultAuthoringProposalSelection,
  toggleContentSlideProposal,
  toggleQuestionProposal,
  type AuthoringProposalSelection,
} from "../lib/authoring-proposals";
import { recordAuthoringEvent, recordCreationEvent } from "./workspace/product-events";
import { useLocale } from "./locale-provider";
import { useWorkspace } from "./workspace/workspace-provider";
import {
  RecoveryPackSourceProposalPanel,
  type RecoveryPackSourceTarget,
} from "./recovery-pack-source";
import { packSourceCopy } from "../lib/i18n/pack-source-copy";

interface AuthoringStatus {
  enabled: boolean;
  fileUploadAvailable?: boolean;
  outputLocales?: PresentationTextLanguage[];
  monthlyLimit: number | null;
  used: number;
  remaining: number | null;
}

type AuthoringAvailability =
  | { kind: "checking" }
  | { kind: "ready"; status: AuthoringStatus }
  | { kind: "request-unavailable"; sourceMode: SourceMode }
  | { kind: "needs-check"; detail: string };
type SourceMode = "pasted_text" | "file";

function canSubmitSource(
  status: AuthoringStatus | null,
  sourceMode: SourceMode,
  sourceReceiptPending: boolean,
) {
  return (
    sourceReceiptPending ||
    (status?.enabled === true &&
      status.remaining !== 0 &&
      (sourceMode !== "file" || status.fileUploadAvailable !== false))
  );
}

interface AuthoringAssistantProps {
  canEdit: boolean;
  plain?: boolean;
  trackCreation?: boolean;
  terminology?: "legacy" | "round";
  artifactType?: "round" | "presentation" | "recovery_pack";
  recoveryPackTarget?: RecoveryPackSourceTarget;
  insertionTarget?: {
    presentationId: string;
    expectedRevision: number;
    afterBlockId: string | null;
    onInserted: (insertedBlockIds: string[]) => void;
  };
}

const sourceTypes: Record<
  Exclude<AuthoringSourceType, "pasted_text">,
  { mimeType: string; label: string }
> = {
  pdf: { mimeType: "application/pdf", label: "PDF" },
  docx: {
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    label: "Word",
  },
  pptx: {
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    label: "PowerPoint",
  },
};

function fileType(file: File) {
  const extension = file.name.split(".").pop()?.toLocaleLowerCase();
  return extension === "pdf" || extension === "docx" || extension === "pptx" ? extension : null;
}

class LocalizedAuthoringError extends Error {}

interface PendingApply {
  jobId: string;
  mutationId: string;
  path: string;
  body: string;
  insertion: { presentationId: string; expectedRevision: number } | null;
  hasSelectedBlocks: boolean;
  unconfirmed: boolean;
}

function readBase64(file: File, readError: string, encodeError: string) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new LocalizedAuthoringError(readError));
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const separator = result.indexOf(",");
      if (separator < 0) reject(new LocalizedAuthoringError(encodeError));
      else resolve(result.slice(separator + 1));
    };
    reader.readAsDataURL(file);
  });
}

export function AuthoringAssistant(props: AuthoringAssistantProps) {
  const { creator, canEdit } = useWorkspace();
  if (!creator) return null;
  return (
    <WorkspaceAuthoringAssistant
      {...props}
      key={`${creator.userId}:${creator.workspaceId}`}
      canEdit={props.canEdit && canEdit}
      workspaceId={creator.workspaceId}
    />
  );
}

function WorkspaceAuthoringAssistant({
  canEdit,
  workspaceId,
  plain = false,
  trackCreation = false,
  terminology = "legacy",
  artifactType = "round",
  insertionTarget,
  recoveryPackTarget,
}: AuthoringAssistantProps & { workspaceId: string }) {
  const router = useRouter();
  const { locale, t } = useLocale();
  const packSourceUi = packSourceCopy(locale);
  const cancellation = authoringJobCancellationCopy(locale);
  const assistantId = useId();
  const outputLanguageId = `${assistantId}-output-language`;
  const [availability, setAvailability] = useState<AuthoringAvailability>({ kind: "checking" });
  const status = availability.kind === "ready" ? availability.status : null;
  const latestStatus = useRef<AuthoringStatus | null>(null);
  const [jobs, setJobs] = useState<AuthoringJob[]>([]);
  const [canceledApplyJobs, setCanceledApplyJobs] = useState<ReadonlySet<string>>(new Set());
  const [historyError, setHistoryError] = useState("");
  const [sourceMode, setSourceMode] = useState<SourceMode>("pasted_text");
  const [sourceName, setSourceName] = useState(() => t("delivery.assistant.pastedSource"));
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [outputLocale, setOutputLocale] = useState<PresentationTextLanguage | "">("");
  const [busy, setBusy] = useState(false);
  const [applyingId, setApplyingId] = useState("");
  const [cancelingId, setCancelingId] = useState("");
  const [proposalSelections, setProposalSelections] = useState<
    Record<string, AuthoringProposalSelection>
  >({});
  const [error, setError] = useState("");
  const [errorIsLocalized, setErrorIsLocalized] = useState(false);
  const [expanded, setExpanded] = useState(plain);
  const [sourceGeneration, setSourceGeneration] = useState(0);
  const [sourceReceiptPending, setSourceReceiptPending] = useState(false);
  const mounted = useRef(true);
  const submitting = useRef(false);
  const sourceRequestId = useRef<string | null>(null);
  const applying = useRef(false);
  const canceling = useRef(false);
  const pendingApplies = useRef(new Map<string, PendingApply>());
  const submissionGeneration = useRef(0);
  const availabilityGeneration = useRef(0);
  const historyGeneration = useRef(0);
  const fileUploadBlocked = status?.enabled === true && status.fileUploadAvailable === false;
  const fileSelectionDisabled = !status?.enabled || fileUploadBlocked;
  const outputLanguages = PRESENTATION_TEXT_LANGUAGES.filter(
    ({ code }) => code === outputLocale || status?.outputLocales?.includes(code),
  );
  // A Pack action's temporary busy state gates new submissions, not a source
  // request already in flight. Keep permission and source-generation fences.
  const sourcePermission = useRef(canEdit);
  if (sourcePermission.current !== canEdit) {
    sourcePermission.current = canEdit;
    submissionGeneration.current += 1;
  }

  function sourceChanged() {
    sourceRequestId.current = null;
    setSourceReceiptPending(false);
    submissionGeneration.current += 1;
    setSourceGeneration((current) => current + 1);
    recoveryPackTarget?.onSourceChanged?.();
  }

  const publishAvailability = useCallback((next: AuthoringAvailability) => {
    latestStatus.current = next.kind === "ready" ? next.status : null;
    setAvailability(next);
  }, []);

  const checkAvailability = useCallback(async () => {
    const generation = ++availabilityGeneration.current;
    const current = () => mounted.current && generation === availabilityGeneration.current;
    publishAvailability({ kind: "checking" });
    try {
      const { status } = await apiFetch<{ status: AuthoringStatus }>("/v1/authoring/status", {
        cache: "no-store",
      });
      if (current()) publishAvailability({ kind: "ready", status });
    } catch (caught) {
      if (current()) publishAvailability({ kind: "needs-check", detail: humanError(caught) });
    }
  }, [publishAvailability]);

  const refreshHistory = useCallback(async () => {
    const generation = ++historyGeneration.current;
    const current = () => mounted.current && generation === historyGeneration.current;
    try {
      const { jobs } = await apiFetch<{ jobs: AuthoringJob[] }>("/v1/authoring/jobs", {
        cache: "no-store",
      });
      if (!current()) return;
      setJobs(jobs);
      setHistoryError("");
    } catch (caught) {
      if (current()) setHistoryError(humanError(caught));
    }
  }, []);

  function confirmApplyCancellation(jobId: string) {
    setCanceledApplyJobs((current) => new Set(current).add(jobId));
    void refreshHistory();
    void checkAvailability();
  }

  useEffect(() => {
    mounted.current = true;
    void checkAvailability();
    void refreshHistory();
    return () => {
      mounted.current = false;
      submissionGeneration.current += 1;
      availabilityGeneration.current += 1;
      historyGeneration.current += 1;
    };
  }, [checkAvailability, refreshHistory]);

  useEffect(() => {
    if (!jobs.some((job) => job.status === "pending" || job.status === "processing")) return;
    const timer = window.setTimeout(() => void refreshHistory(), 2_000);
    return () => window.clearTimeout(timer);
  }, [jobs, refreshHistory]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const canReplay = sourceReceiptPending && sourceRequestId.current !== null;
    if (
      submitting.current ||
      !canEdit ||
      recoveryPackTarget?.disabled ||
      !canSubmitSource(latestStatus.current, sourceMode, canReplay)
    )
      return;
    submitting.current = true;
    const generation = ++submissionGeneration.current;
    setBusy(true);
    setError("");
    setErrorIsLocalized(false);
    if (trackCreation && artifactType !== "recovery_pack")
      recordCreationEvent("creation_started", "source", artifactType);
    let requestId: string | undefined;
    try {
      let body: Record<string, unknown>;
      if (sourceMode === "pasted_text") {
        body = { sourceType: "pasted_text", sourceName, text };
      } else {
        if (!file) throw new LocalizedAuthoringError(t("delivery.assistant.error.chooseFile"));
        if (file.size > 6_000_000)
          throw new LocalizedAuthoringError(t("delivery.assistant.error.fileSize"));
        const type = fileType(file);
        if (!type) throw new LocalizedAuthoringError(t("delivery.assistant.error.fileType"));
        body = {
          sourceType: type,
          sourceName: file.name,
          mimeType: sourceTypes[type].mimeType,
          encoding: "base64",
          data: await readBase64(
            file,
            t("delivery.assistant.error.readFile"),
            t("delivery.assistant.error.encodeFile"),
          ),
        };
      }
      if (
        !mounted.current ||
        !sourcePermission.current ||
        generation !== submissionGeneration.current ||
        !canSubmitSource(latestStatus.current, sourceMode, canReplay)
      )
        return;
      requestId = sourceRequestId.current ?? clientUuid();
      sourceRequestId.current = requestId;
      const path = outputLocale ? "/v1/authoring/jobs/localized" : "/v1/authoring/jobs";
      const { job } = await apiFetch<{ job: AuthoringJob }>(
        `${path}?expectedWorkspaceId=${encodeURIComponent(workspaceId)}`,
        {
          method: "POST",
          body: JSON.stringify({ ...body, requestId, ...(outputLocale ? { outputLocale } : {}) }),
        },
      );
      if (!mounted.current) return;
      const { id } = job;
      if (sourceRequestId.current === requestId) {
        sourceRequestId.current = null;
        setSourceReceiptPending(false);
      }
      setJobs((current) => [job, ...current.filter((entry) => entry.id !== id)]);
      if (sourcePermission.current && generation === submissionGeneration.current) {
        setText("");
        setFile(null);
      }
      void checkAvailability();
      void refreshHistory();
    } catch (caught) {
      if (
        mounted.current &&
        sourcePermission.current &&
        generation === submissionGeneration.current
      ) {
        const unavailable = isAiAuthoringUnavailable(caught);
        if (
          requestId &&
          sourceRequestId.current === requestId &&
          !unavailable &&
          (!(caught instanceof ApiClientError) || caught.status >= 500)
        ) {
          // A lost response can leave a committed job to be recovered by request ID.
          setSourceReceiptPending(true);
        }
        if (unavailable) {
          availabilityGeneration.current += 1;
          publishAvailability({ kind: "request-unavailable", sourceMode });
        } else if (
          caught instanceof ApiClientError &&
          caught.status === 402 &&
          caught.code === "AUTHORING_LIMIT"
        ) {
          availabilityGeneration.current += 1;
          publishAvailability({ kind: "needs-check", detail: humanError(caught) });
        } else {
          setError(humanError(caught));
          setErrorIsLocalized(caught instanceof LocalizedAuthoringError);
        }
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function prepareApply(job: AuthoringJob): [string, PendingApply] | undefined {
    if (!job.output || job.canceledAt || canceledApplyJobs.has(job.id)) return;
    const selection = selectionFor(job);
    const presentationSelection = {
      ...(job.output.contentSlideProposals
        ? { selectedContentSlideIds: selection.selectedContentSlideIds }
        : {}),
      selectedQuestionIds: selection.selectedQuestionIds,
    };
    const sortedPresentationSelection = {
      selectedContentSlideIds: presentationSelection.selectedContentSlideIds?.slice().sort(),
      selectedQuestionIds: [...presentationSelection.selectedQuestionIds].sort(),
    };
    const path = insertionTarget
      ? `/v1/presentations/${insertionTarget.presentationId}/blocks/source-proposals`
      : artifactType === "presentation"
        ? `/v1/authoring/jobs/${job.id}/apply-presentation`
        : `/v1/authoring/jobs/${job.id}/apply`;
    const proposalHash = authoringDraftContentHash(job.output);
    const body = insertionTarget
      ? {
          authoringJobId: job.id,
          proposalHash,
          ...presentationSelection,
          afterBlockId: insertionTarget.afterBlockId,
          expectedRevision: insertionTarget.expectedRevision,
        }
      : { proposalHash, ...(artifactType === "presentation" ? sortedPresentationSelection : {}) };
    // The identity treats the same selections as one intent. Replay the original ordering and bytes.
    const intent = JSON.stringify({
      workspaceId,
      path,
      ...body,
      ...(insertionTarget ? sortedPresentationSelection : {}),
    });
    const existing = pendingApplies.current.get(intent);
    if (existing) return [intent, existing];
    const mutationId = clientUuid();
    const pending = {
      jobId: job.id,
      mutationId,
      path,
      body: JSON.stringify({ ...body, mutationId }),
      insertion: insertionTarget
        ? {
            presentationId: insertionTarget.presentationId,
            expectedRevision: insertionTarget.expectedRevision,
          }
        : null,
      hasSelectedBlocks: authoringProposalSelectionCount(selection) > 0,
      unconfirmed: false,
    };
    pendingApplies.current.set(intent, pending);
    return [intent, pending];
  }

  async function apply(job: AuthoringJob, retry?: [string, PendingApply]) {
    if (
      artifactType === "recovery_pack" ||
      !sourcePermission.current ||
      applying.current ||
      canceling.current ||
      (retry && pendingApplies.current.get(retry[0]) !== retry[1])
    )
      return;
    applying.current = true;
    setApplyingId(job.id);
    setError("");
    setErrorIsLocalized(false);
    let navigating = false;
    let pending: PendingApply | undefined;
    try {
      const request = retry ?? prepareApply(job);
      if (!request) return;
      const [intent, application] = request;
      pending = application;
      const result = await requestAuthoringApply(() =>
        apiFetch<{
          quiz?: { id: string };
          presentation?: { id: string };
          insertedBlockIds?: string[];
          receipt?: unknown;
        }>(application.path, { method: "POST", body: application.body }),
      );
      if (result === authoringApplyCanceled) {
        pendingApplies.current.delete(intent);
        if (mounted.current && sourcePermission.current) confirmApplyCancellation(job.id);
        return;
      }
      if (!mounted.current || !sourcePermission.current) {
        pending.unconfirmed = true;
        return;
      }
      if (trackCreation) {
        recordCreationEvent("creation_completed", "source", artifactType);
        if (pending.hasSelectedBlocks) {
          recordAuthoringEvent("first_block_created", artifactType);
        }
      }
      if (pending.insertion) {
        const ids = result?.insertedBlockIds;
        if (
          !Array.isArray(ids) ||
          ids.length === 0 ||
          ids.some((id) => typeof id !== "string" || !id.trim()) ||
          new Set(ids).size !== ids.length
        ) {
          throw new LocalizedAuthoringError(t("delivery.assistant.error.openDraft"));
        }
        if (result.receipt !== undefined) {
          const receipt = AuthoringApplyReceiptV1Schema.safeParse(result.receipt);
          if (
            !receipt.success ||
            receipt.data.destination !== "presentation" ||
            receipt.data.artifactId.toLowerCase() !==
              pending.insertion.presentationId.toLowerCase() ||
            receipt.data.jobId.toLowerCase() !== job.id.toLowerCase() ||
            receipt.data.mutationId !== pending.mutationId ||
            receipt.data.draftRevision !== pending.insertion.expectedRevision + 1
          ) {
            throw new LocalizedAuthoringError(t("delivery.assistant.error.openDraft"));
          }
        }
        insertionTarget?.onInserted(ids);
        pendingApplies.current.delete(intent);
      } else {
        const id = artifactType === "presentation" ? result.presentation?.id : result.quiz?.id;
        if (!id) {
          throw new LocalizedAuthoringError(t("delivery.assistant.error.openDraft"));
        }
        router.push(`/${artifactType === "presentation" ? "presentation" : "quiz"}/${id}`);
        pendingApplies.current.delete(intent);
        navigating = true;
      }
    } catch (caught) {
      if (pending && (!(caught instanceof ApiClientError) || caught.status >= 500))
        pending.unconfirmed = true;
      if (mounted.current && sourcePermission.current) {
        setError(humanError(caught));
        setErrorIsLocalized(caught instanceof LocalizedAuthoringError);
      }
    } finally {
      if (!navigating) {
        applying.current = false;
        if (mounted.current) setApplyingId("");
      }
    }
  }

  const unconfirmedApplyFor = (jobId: string) =>
    [...pendingApplies.current].find(
      ([, pending]) =>
        pending.jobId === jobId &&
        pending.unconfirmed &&
        pending.insertion?.presentationId === insertionTarget?.presentationId,
    );

  async function cancelJob(job: AuthoringJob) {
    if (
      !sourcePermission.current ||
      recoveryPackTarget?.disabled ||
      !canCancelAuthoringJob(job) ||
      canceledApplyJobs.has(job.id) ||
      applying.current ||
      canceling.current ||
      unconfirmedApplyFor(job.id)
    )
      return;
    canceling.current = true;
    setCancelingId(job.id);
    setError("");
    setErrorIsLocalized(false);
    try {
      const result = await apiFetch<{ job: unknown }>(
        `/v1/authoring/jobs/${encodeURIComponent(job.id)}/cancel?expectedWorkspaceId=${encodeURIComponent(workspaceId)}`,
        { method: "POST" },
      );
      if (!mounted.current) return;
      verifyAuthoringJobCancellation(result.job, job.id);
      const canceled = AuthoringJobSchema.parse(result.job);
      // Invalidate a history read that may have captured the proposal before cancellation.
      historyGeneration.current += 1;
      setJobs((current) => current.map((entry) => (entry.id === job.id ? canceled : entry)));
      void checkAvailability();
    } catch (caught) {
      if (mounted.current && sourcePermission.current) {
        setError(humanError(caught));
        void refreshHistory();
      }
    } finally {
      canceling.current = false;
      if (mounted.current) setCancelingId("");
    }
  }

  function selectionFor(job: AuthoringJob) {
    return proposalSelections[job.id] ?? defaultAuthoringProposalSelection(job);
  }

  function updateContentSelection(job: AuthoringJob, proposalId: string) {
    setProposalSelections((current) => ({
      ...current,
      [job.id]: toggleContentSlideProposal(job, current[job.id], proposalId),
    }));
  }

  function updateQuestionSelection(job: AuthoringJob, questionId: string) {
    setProposalSelections((current) => ({
      ...current,
      [job.id]: toggleQuestionProposal(job, current[job.id], questionId),
    }));
  }

  let availabilityMessage = t("delivery.assistant.loadingAvailability");
  if (availability.kind === "needs-check" || availability.kind === "request-unavailable") {
    availabilityMessage = t("delivery.assistant.availabilityUnavailable");
  } else if (status?.enabled === false) {
    availabilityMessage = t("delivery.assistant.disabled");
  } else if (status) {
    availabilityMessage =
      status.monthlyLimit === null
        ? t(
            status.used === 1
              ? "delivery.assistant.allowanceUnlimited.one"
              : "delivery.assistant.allowanceUnlimited.other",
            { used: status.used },
          )
        : t("delivery.assistant.allowanceLimited", {
            used: status.used,
            limit: status.monthlyLimit,
          });
  }
  const retryDisabled = busy || availability.kind === "checking";

  function localizedStatusLabel(job: AuthoringJob, canceled: boolean) {
    if (canceled) return cancellation.canceled;
    if (job.status === "pending") return t("delivery.assistant.status.waiting");
    if (job.status === "processing") return t("delivery.assistant.status.creating");
    if (job.status === "ready") return t("delivery.assistant.status.ready");
    return t("delivery.assistant.status.attention");
  }

  return (
    <details
      className={plain ? "authoring-assistant" : "panel authoring-assistant"}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
      open={expanded}
    >
      <summary>
        {insertionTarget
          ? t("delivery.assistant.insertTrustedSource")
          : artifactType === "recovery_pack"
            ? packSourceUi("Draft a Recovery Pack from a trusted source")
            : artifactType === "presentation"
              ? t("delivery.assistant.draftPresentation")
              : t(
                  terminology === "round"
                    ? "delivery.assistant.draftQuestions"
                    : "delivery.assistant.draftCheckpoints",
                )}
      </summary>
      <p className="muted">
        {artifactType === "recovery_pack"
          ? packSourceUi(
              "Upload a private source or paste trusted text to propose a diagnostic, a different linked recheck, and a cited facilitator card for your review.",
            )
          : artifactType === "presentation"
            ? t("delivery.assistant.presentationDescription")
            : t(
                terminology === "round"
                  ? "delivery.assistant.roundDescription"
                  : "delivery.assistant.checkpointDescription",
              )}{" "}
        {t("delivery.assistant.securityDescription")}
      </p>
      {canEdit ? (
        <>
          <div className="notice" role="status">
            <div>{availabilityMessage}</div>
            {status?.enabled && status.remaining === 0 ? (
              <div>{t("delivery.assistant.allowanceExhausted")}</div>
            ) : null}
          </div>
          {availability.kind === "needs-check" ? (
            <p className="error" lang="en-CA" role="alert">
              {availability.detail}
            </p>
          ) : availability.kind === "request-unavailable" ? (
            <p className="error" role="alert">
              {t(
                availability.sourceMode === "file"
                  ? "delivery.assistant.fileRequestUnavailable"
                  : "delivery.assistant.disabled",
              )}
            </p>
          ) : null}
          <button
            className="button-quiet"
            type="button"
            aria-disabled={retryDisabled}
            onClick={() => {
              if (!retryDisabled) void checkAvailability();
            }}
          >
            {t("delivery.assistant.retryAvailability")}
          </button>
        </>
      ) : null}
      {error ? (
        <p className="error" lang={errorIsLocalized ? undefined : "en-CA"} role="alert">
          {error}
        </p>
      ) : null}
      {canEdit ? (
        <form onSubmit={submit}>
          <fieldset
            disabled={
              busy ||
              recoveryPackTarget?.disabled ||
              (!sourceReceiptPending && (status?.enabled === false || status?.remaining === 0))
            }
          >
            <legend>{t("delivery.assistant.sourceType")}</legend>
            <div
              className="button-row"
              role="group"
              aria-label={t("delivery.assistant.sourceType")}
            >
              <label className="checkbox-field">
                <input
                  checked={sourceMode === "pasted_text"}
                  name="authoring-source-mode"
                  onChange={() => {
                    sourceChanged();
                    setSourceMode("pasted_text");
                  }}
                  type="radio"
                />
                {t("delivery.assistant.pasteText")}
              </label>
              <label className="checkbox-field">
                <input
                  checked={sourceMode === "file"}
                  disabled={fileSelectionDisabled}
                  name="authoring-source-mode"
                  onChange={() => {
                    sourceChanged();
                    setSourceMode("file");
                  }}
                  type="radio"
                />
                {t("delivery.assistant.uploadPrivateFile")}
              </label>
            </div>
            {fileUploadBlocked ? (
              <p className="notice" role="status">
                {t("delivery.assistant.fileUploadUnavailable")}
              </p>
            ) : null}
            {sourceMode === "pasted_text" ? (
              <>
                <label className="field">
                  <span>{t("delivery.assistant.sourceName")}</span>
                  <input
                    className="input"
                    lang=""
                    maxLength={200}
                    onChange={(event) => {
                      sourceChanged();
                      setSourceName(event.target.value);
                    }}
                    required
                    value={sourceName}
                  />
                </label>
                <label className="field">
                  <span>{t("delivery.assistant.trustedText")}</span>
                  <textarea
                    className="textarea"
                    lang=""
                    maxLength={100_000}
                    minLength={50}
                    onChange={(event) => {
                      sourceChanged();
                      setText(event.target.value);
                    }}
                    placeholder={t("delivery.assistant.textPlaceholder")}
                    required
                    rows={8}
                    value={text}
                  />
                </label>
              </>
            ) : (
              <label className="field">
                <span>{t("delivery.assistant.privateFile")}</span>
                <input
                  accept=".pdf,.docx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                  className="input"
                  disabled={fileSelectionDisabled}
                  lang=""
                  onChange={(event) => {
                    sourceChanged();
                    setFile(event.target.files?.[0] ?? null);
                  }}
                  required
                  type="file"
                />
                <small>{t("delivery.assistant.fileHelp")}</small>
              </label>
            )}
            {outputLanguages.length ? (
              <div className="field">
                <label htmlFor={outputLanguageId}>{t("delivery.assistant.outputLanguage")}</label>
                <select
                  aria-describedby={`${outputLanguageId}-help`}
                  className="select"
                  id={outputLanguageId}
                  onChange={(event) => {
                    const nextLocale =
                      outputLanguages.find(({ code }) => code === event.target.value)?.code ?? "";
                    if (nextLocale === outputLocale) return;
                    sourceChanged();
                    setOutputLocale(nextLocale);
                  }}
                  value={outputLocale}
                >
                  <option value="">{t("delivery.assistant.outputLanguageDefault")}</option>
                  {outputLanguages.map(({ code }) => {
                    const display = presentationTextLanguageDisplay(code, locale);
                    return (
                      <option key={code} lang={display.lang} value={code}>
                        {display.text}
                      </option>
                    );
                  })}
                </select>
                <small id={`${outputLanguageId}-help`}>
                  {t("delivery.assistant.outputLanguageHelp")}
                </small>
              </div>
            ) : null}
            <button
              className="button"
              disabled={!canSubmitSource(status, sourceMode, sourceReceiptPending)}
              type="submit"
            >
              {busy ? t("delivery.assistant.uploading") : t("delivery.assistant.createProposal")}
            </button>
          </fieldset>
        </form>
      ) : (
        <p className="notice">{t("delivery.assistant.viewerNotice")}</p>
      )}

      {historyError ? (
        <p className="error" lang="en-CA" role="alert">
          {historyError}
        </p>
      ) : null}
      {jobs.length ? (
        <div
          className="authoring-job-list"
          aria-label={t("delivery.assistant.recentProposalsAria")}
        >
          <h3>{t("delivery.assistant.recentProposals")}</h3>
          {jobs.map((job) => {
            const jobId = `${assistantId}-job-${job.id}`;
            const selectionHelpId = `${jobId}-checkpoint-selection-help`;
            const outputLanguage = job.outputLocale
              ? presentationTextLanguageDisplay(job.outputLocale, locale)
              : null;
            const selection = selectionFor(job);
            const unconfirmedApply = unconfirmedApplyFor(job.id);
            const applyCanceled = canceledApplyJobs.has(job.id);
            const jobCanceled = Boolean(job.canceledAt) || applyCanceled;
            const canCancel =
              canEdit && !jobCanceled && canCancelAuthoringJob(job) && !unconfirmedApply;
            const isPackProposal =
              artifactType === "recovery_pack" &&
              recoveryPackTarget &&
              !applyCanceled &&
              (job.canceledAt || (job.status === "ready" && job.output));
            return (
              <article className="card" key={job.id}>
                <div className="button-row authoring-job-heading">
                  <div>
                    <strong lang="">{job.sourceName}</strong>
                    <p className="muted">
                      {localizedStatusLabel(job, jobCanceled)} ·{" "}
                      {t("delivery.assistant.attempt", { count: job.attempts })}
                    </p>
                    {outputLanguage ? (
                      <p className="muted">
                        {t("delivery.assistant.outputLanguage")} ·{" "}
                        <span lang={outputLanguage.lang}>{outputLanguage.text}</span>
                      </p>
                    ) : null}
                  </div>
                  <span className="status-pill" role="status">
                    {localizedStatusLabel(job, jobCanceled)}
                  </span>
                </div>
                {canCancel && !isPackProposal ? (
                  <button
                    className="button-quiet"
                    type="button"
                    disabled={Boolean(applyingId || cancelingId || recoveryPackTarget?.disabled)}
                    onClick={() => cancelJob(job)}
                  >
                    {cancelingId === job.id ? cancellation.canceling : cancellation.cancel}
                  </button>
                ) : null}
                {jobCanceled && canEdit && unconfirmedApply ? (
                  <button
                    className="button-quiet"
                    type="button"
                    disabled={Boolean(applyingId || cancelingId)}
                    onClick={() => apply(job, unconfirmedApply)}
                  >
                    {cancellation.retryApply}
                  </button>
                ) : null}
                {jobCanceled && artifactType === "round" && job.appliedQuizId ? (
                  <Link className="button-quiet" href={`/quiz/${job.appliedQuizId}`}>
                    {t("delivery.assistant.openDraft")}
                  </Link>
                ) : null}
                {job.error && !jobCanceled ? (
                  <p className="error" role="status">
                    {t("delivery.assistant.proposalFailed")} <span lang="en-CA">{job.error}</span>
                  </p>
                ) : null}
                {isPackProposal ? (
                  <RecoveryPackSourceProposalPanel
                    locale={locale}
                    key={`${job.id}:${sourceGeneration}`}
                    job={job}
                    canEdit={canEdit}
                    target={
                      cancelingId ? { ...recoveryPackTarget, disabled: true } : recoveryPackTarget
                    }
                    onCancelProposal={canCancel ? () => cancelJob(job) : undefined}
                    onProposalCanceled={() => confirmApplyCancellation(job.id)}
                    canceling={cancelingId === job.id}
                  />
                ) : artifactType !== "recovery_pack" && job.output && !jobCanceled ? (
                  <div className="authoring-proposal">
                    <h4 lang={job.outputLocale ?? ""}>{job.output.checkpointSet.title}</h4>
                    {artifactType === "presentation" && job.output.contentSlideProposals?.length ? (
                      <fieldset className="authoring-proposal-options">
                        <legend>{t("delivery.assistant.proposedSlides")}</legend>
                        {job.output.contentSlideProposals.map((proposal) => (
                          <label className="authoring-proposal-option" key={proposal.id}>
                            <input
                              checked={selection.selectedContentSlideIds.includes(proposal.id)}
                              onChange={() => updateContentSelection(job, proposal.id)}
                              type="checkbox"
                            />
                            <span>
                              <strong lang="">{proposal.title}</strong>
                              {proposal.body ? <small lang="">{proposal.body}</small> : null}
                              <small>
                                <span lang="en-CA">{proposal.layout.replace("_", " ")}</span> ·{" "}
                                <span lang="">{proposal.citations[0]?.locator}</span>
                              </small>
                            </span>
                          </label>
                        ))}
                      </fieldset>
                    ) : null}
                    {artifactType === "presentation" ? (
                      <p className="muted" id={selectionHelpId} lang={locale}>
                        {t("delivery.assistant.recoveryPaired")}
                      </p>
                    ) : null}
                    {job.output.checkpointSet.questions.map((question) => {
                      const promptId = `${jobId}-checkpoint-prompt-${question.id}`;
                      return (
                        <section className="authoring-question-proposal" key={question.id}>
                          {artifactType === "presentation" ? (
                            <input
                              aria-describedby={selectionHelpId}
                              aria-labelledby={promptId}
                              checked={selection.selectedQuestionIds.includes(question.id)}
                              lang={job.outputLocale ?? ""}
                              onChange={() => updateQuestionSelection(job, question.id)}
                              type="checkbox"
                            />
                          ) : null}
                          <div>
                            <p>
                              <strong>
                                {question.delivery === "recheck"
                                  ? t("delivery.builder.linkedRecheck")
                                  : terminology === "round"
                                    ? t("delivery.assistant.mainQuestion")
                                    : t("delivery.assistant.mainCheckpoint")}
                                :
                              </strong>{" "}
                              <span
                                id={artifactType === "presentation" ? promptId : undefined}
                                lang={job.outputLocale ?? ""}
                              >
                                {question.prompt}
                              </span>
                            </p>
                            <ul>
                              {job.output?.citations
                                .filter((citation) => citation.checkpointId === question.id)
                                .map((citation) => (
                                  <li key={`${citation.locator}-${citation.excerpt}`} lang="">
                                    <strong>{citation.locator}:</strong> “{citation.excerpt}”
                                  </li>
                                ))}
                            </ul>
                          </div>
                        </section>
                      );
                    })}
                    <p className="muted">
                      {t("delivery.assistant.generatedReview", {
                        provider: job.output.provider,
                        model: job.output.model,
                      })}
                    </p>
                    {job.output.conversionNotes?.length ? (
                      <div className="notice">
                        <strong>{t("delivery.assistant.conversionReview")}</strong>
                        <ul>
                          {job.output.conversionNotes.map((note) => (
                            <li key={note} lang="">
                              {note}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {artifactType === "round" && job.appliedQuizId ? (
                      <Link className="button-quiet" href={`/quiz/${job.appliedQuizId}`}>
                        {t("delivery.assistant.openDraft")}
                      </Link>
                    ) : canEdit ? (
                      <button
                        className="button"
                        disabled={
                          Boolean(applyingId || cancelingId) ||
                          (artifactType === "presentation" &&
                            authoringProposalSelectionCount(selection) === 0)
                        }
                        onClick={() => void apply(job)}
                        type="button"
                      >
                        {applyingId === job.id
                          ? insertionTarget
                            ? t("delivery.assistant.insertingBlocks")
                            : t("delivery.assistant.creatingDraft")
                          : insertionTarget
                            ? t("delivery.assistant.insertSelected", {
                                count: authoringProposalSelectionCount(selection),
                              })
                            : artifactType === "presentation"
                              ? t("delivery.assistant.createPresentation")
                              : t("delivery.assistant.createReviewDraft")}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : null}
    </details>
  );
}
