import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  PrivateRoundTemplateSaveResponseSchema,
  PrivateRoundTemplateSaveSchema,
  PrivateRoundTemplateSourceResponseSchema,
  questionTypeDefinition,
  type QuestionDraft,
  type QuizDraft,
} from "@openround/contracts";
import { ApiClientError, apiFetch, AUTH_CHANGE_EVENT } from "../../lib/api";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../lib/idle-session";
import { confidenceControlCopy } from "../../lib/i18n/confidence-control-copy";
import { formatNumber } from "../../lib/i18n/format";
import {
  privateRoundTemplateCopy,
  privateRoundTemplatesHref,
} from "../../lib/i18n/private-round-template-copy";
import { privateRoundTemplateSaveCopy } from "../../lib/i18n/private-round-template-save-copy";
import { roundToolsCopy } from "../../lib/i18n/round-tools-copy";
import {
  clearPrivateTemplateIntent,
  readPrivateTemplateIntent,
  privateTemplateIntentKey,
  writePrivateTemplateIntent,
} from "../../lib/private-template-intent";
import { clientUuid } from "../../lib/uuid";
import { useLocale } from "../locale-provider";
import { authoringWorkflowCopy } from "./authoring-workflow-copy";
import { RoundWorkspaceDialog } from "./round-workspace-dialog";

type Source = { id: string; actorId: string; workspaceId: string; revision: number };
type Projection = { draft: QuizDraft; sourceRevision: number };
type SaveIntent = ReturnType<typeof PrivateRoundTemplateSaveSchema.parse>;
type Review =
  | { kind: "loading" | "previewFailed" | "stale" | "unavailable" | "limit" }
  | { kind: "preview"; projection: Projection }
  | { kind: "attempt"; intent: SaveIntent; projection?: Projection; saving: boolean }
  | { kind: "saved"; revision: number };

export function PrivateRoundTemplateSave({
  source,
  available,
}: {
  source: Source;
  available: boolean;
}) {
  const { locale, t } = useLocale();
  const copy = privateRoundTemplateSaveCopy(locale);
  const templates = privateRoundTemplateCopy(locale);
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [accessChanged, setAccessChanged] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortController | null>(null);
  const blocked = useRef(false);
  const intentKey = privateTemplateIntentKey(
    "round",
    "save",
    source.actorId,
    source.workspaceId,
    source.id,
  );
  const scope = new URLSearchParams({
    expectedActorId: source.actorId,
    expectedWorkspaceId: source.workspaceId,
  });

  useEffect(() => {
    const invalidate = () => {
      pending.current?.abort();
      blocked.current = true;
      clearPrivateTemplateIntent(intentKey);
      setAccessChanged(true);
      setOpen(false);
      setReview(null);
    };
    const events = [AUTH_CHANGE_EVENT, SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT];
    for (const event of events) window.addEventListener(event, invalidate);
    return () => {
      pending.current?.abort();
      for (const event of events) window.removeEventListener(event, invalidate);
    };
  }, [intentKey]);

  async function loadPreview() {
    if (!available || blocked.current || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setReview({ kind: "loading" });
    try {
      const projection = PrivateRoundTemplateSourceResponseSchema.parse(
        await apiFetch<unknown>(
          `/v1/round-templates/source/${encodeURIComponent(source.id)}?${scope}`,
          {
            cache: "no-store",
            signal: request.signal,
          },
        ),
      );
      if (request.signal.aborted) return;
      setReview(
        projection.sourceRevision === source.revision
          ? { kind: "preview", projection }
          : { kind: "stale" },
      );
    } catch (error) {
      if (request.signal.aborted) return;
      const failure = terminalFailure(error);
      setReview({ kind: failure ?? "previewFailed" });
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }

  function openReview() {
    if (!available || blocked.current) return;
    setOpen(true);
    if (pending.current || review?.kind === "attempt") return;
    if (review?.kind === "saved" && review.revision === source.revision) return;
    const intent = readPrivateTemplateIntent(intentKey, PrivateRoundTemplateSaveSchema);
    if (intent?.sourceId === source.id.toLowerCase()) {
      setReview({ kind: "attempt", intent, saving: false });
      return;
    }
    if (intent) clearPrivateTemplateIntent(intentKey);
    void loadPreview();
  }

  function closeReview() {
    if (review?.kind === "loading") {
      pending.current?.abort();
      pending.current = null;
      setReview(null);
    }
    setOpen(false);
  }

  async function saveTemplate() {
    if (
      !available ||
      blocked.current ||
      pending.current ||
      (review?.kind !== "preview" && review?.kind !== "attempt")
    )
      return;
    if (review.kind === "preview" && review.projection.sourceRevision !== source.revision) return;
    // The server can recover a receipt for the exact attempt even if the source changed.
    const intent =
      review.kind === "attempt"
        ? review.intent
        : {
            id: clientUuid(),
            sourceId: source.id.toLowerCase(),
            sourceRevision: review.projection.sourceRevision,
          };
    const request = new AbortController();
    pending.current = request;
    const attempt = {
      kind: "attempt",
      intent,
      projection: review.projection,
      saving: true,
    } as const;
    setReview(attempt);
    writePrivateTemplateIntent(intentKey, intent);
    try {
      const { template } = PrivateRoundTemplateSaveResponseSchema.parse(
        await apiFetch<unknown>(`/v1/round-templates?${scope}`, {
          method: "POST",
          body: JSON.stringify(intent),
          signal: request.signal,
        }),
      );
      if (request.signal.aborted) return;
      if (template.id !== intent.id) throw new Error("Unexpected template save receipt");
      clearPrivateTemplateIntent(intentKey);
      setReview({ kind: "saved", revision: intent.sourceRevision });
    } catch (error) {
      if (request.signal.aborted) return;
      const failure = terminalFailure(error);
      if (failure) clearPrivateTemplateIntent(intentKey);
      setReview(failure ? { kind: failure } : { ...attempt, saving: false });
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }

  const changedRevision =
    review?.kind === "preview" && review.projection.sourceRevision !== source.revision;
  const saving = review?.kind === "attempt" && review.saving;
  return (
    <>
      <button
        aria-haspopup="dialog"
        className="button-quiet small-button"
        disabled={!available || accessChanged}
        onClick={openReview}
        ref={opener}
        type="button"
      >
        {copy.start}
      </button>
      <RoundWorkspaceDialog
        open={open}
        title={copy.review}
        onClose={closeReview}
        returnFocusTo={opener.current}
      >
        {review?.kind === "loading" ? <p role="status">{t("delivery.common.loading")}</p> : null}
        {review?.kind === "previewFailed" ? (
          <div className="stack-sm">
            <p role="alert">{copy.previewFailed}</p>
            <button
              className="button-quiet small-button"
              disabled={!available}
              onClick={() => void loadPreview()}
              type="button"
            >
              {t("delivery.common.retry")}
            </button>
          </div>
        ) : null}
        {review?.kind === "unavailable" ? <p role="alert">{copy.unavailable}</p> : null}
        {review?.kind === "limit" || review?.kind === "saved" ? (
          <div className="stack-sm">
            {review.kind === "limit" ? (
              <p role="alert">{copy.limit}</p>
            ) : (
              <p role="status">{copy.saved}</p>
            )}
            <div className="button-row">
              <Link className="button-quiet small-button" href={privateRoundTemplatesHref}>
                {templates.title}
              </Link>
            </div>
          </div>
        ) : null}
        {review?.kind === "stale" || changedRevision ? <p role="alert">{copy.stale}</p> : null}
        {review?.kind === "preview" || review?.kind === "attempt" ? (
          <>
            {review.projection?.sourceRevision === source.revision ? (
              <>
                <div className="notice">
                  <p>{copy.included}</p>
                  <p>{copy.omitted}</p>
                </div>
                <TemplateProjection draft={review.projection.draft} />
              </>
            ) : null}
            {review.kind === "attempt" && !saving ? <p role="alert">{copy.unconfirmed}</p> : null}
            {saving ? <p role="status">{t("delivery.common.saving")}</p> : null}
            <button
              aria-disabled={saving || undefined}
              className="button small-button"
              disabled={!available || changedRevision}
              onClick={() => void saveTemplate()}
              type="button"
            >
              {review.kind === "attempt" && !saving ? copy.retry : copy.save}
            </button>
          </>
        ) : null}
      </RoundWorkspaceDialog>
    </>
  );
}

function terminalFailure(error: unknown) {
  if (!(error instanceof ApiClientError)) return null;
  if (error.code === "ROUND_TEMPLATE_SOURCE_CHANGED") return "stale";
  if (error.code === "ROUND_TEMPLATE_LIMIT") return "limit";
  return [401, 403, 404, 409].includes(error.status) ? "unavailable" : null;
}

function PreviewSetting({
  label,
  children,
  authored,
}: {
  label: string;
  children: ReactNode;
  authored?: boolean;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd lang={authored ? "" : undefined}>{children}</dd>
    </div>
  );
}

function TemplateProjection({ draft }: { draft: QuizDraft }) {
  const { locale, t } = useLocale();
  const tools = roundToolsCopy(locale);
  const questionNumbers = new Map(
    draft.questions.map((question, index) => [question.id, index + 1]),
  );
  return (
    <div className="stack-sm">
      <h3 lang="">{draft.title}</h3>
      {draft.description ? <p lang="">{draft.description}</p> : null}
      <dl className="compact-definition-list">
        <PreviewSetting label={t("live.experience.categoryLabel")}>
          {t(`live.experience.category.${draft.category ?? "general"}`)}
        </PreviewSetting>
        <PreviewSetting label={t("live.experience.presetLabel")}>
          {t(`live.experience.preset.${draft.experiencePreset?.id ?? "focus"}.name`)}
        </PreviewSetting>
      </dl>
      <ol aria-label={t("delivery.builder.questions")} className="stack-sm">
        {draft.questions.map((question) => (
          <li key={question.id}>
            <details>
              <summary>
                {question.prompt ? (
                  <span lang="">{question.prompt}</span>
                ) : (
                  tools("Untitled question")
                )}
                {question.delivery === "recheck" ? ` · ${t("delivery.builder.recheck")}` : null}
              </summary>
              <TemplateQuestion
                question={question}
                recheckNumber={questionNumbers.get(question.linkedRecheckQuestionId ?? "")}
              />
            </details>
          </li>
        ))}
      </ol>
    </div>
  );
}

function TemplateQuestion({
  question,
  recheckNumber,
}: {
  question: QuestionDraft;
  recheckNumber?: number;
}) {
  const { locale, t } = useLocale();
  const tools = roundToolsCopy(locale);
  const authoring = authoringWorkflowCopy(locale);
  const copy = privateRoundTemplateSaveCopy(locale);
  const confidence = confidenceControlCopy[locale];
  const purpose =
    question.purpose ?? (questionTypeDefinition(question.type).scored ? "diagnostic" : "opinion");
  const purposes = {
    diagnostic: tools("Diagnostic"),
    practice: tools("Practice"),
    opinion: tools("Opinion"),
  };
  return (
    <div className="stack-sm">
      <dl className="compact-definition-list">
        <PreviewSetting label={t("delivery.builder.questionType")}>
          {t(`delivery.builder.type.${question.type}`)}
        </PreviewSetting>
        <PreviewSetting label={tools("Purpose")}>{purposes[purpose]}</PreviewSetting>
        <PreviewSetting label={t("delivery.builder.timeLimit")}>
          {authoring.seconds.replace("{count}", formatNumber(locale, question.timeLimitSeconds))}
        </PreviewSetting>
        <PreviewSetting label={t("delivery.builder.basePoints")}>
          {formatNumber(locale, question.basePoints)}
        </PreviewSetting>
        <PreviewSetting label={t("delivery.builder.confidence")}>
          {question.confidence === "required"
            ? copy.required
            : question.confidence === "optional"
              ? confidence.on
              : confidence.off}
        </PreviewSetting>
        {question.conceptKeys?.length ? (
          <PreviewSetting label={t("delivery.builder.concepts")} authored>
            {question.conceptKeys.join(", ")}
          </PreviewSetting>
        ) : null}
        {recheckNumber !== undefined ? (
          <PreviewSetting label={t("delivery.builder.linkedRecheck")}>
            {t("delivery.builder.question", { number: recheckNumber })}
          </PreviewSetting>
        ) : null}
        {question.explanation ? (
          <PreviewSetting label={t("delivery.builder.explanationAfterReveal")} authored>
            {question.explanation}
          </PreviewSetting>
        ) : null}
        {question.type === "ranking" ? (
          <PreviewSetting label={t("delivery.builder.rankingCount")}>
            {formatNumber(locale, question.rankCount ?? question.choices.length)}
          </PreviewSetting>
        ) : null}
        {question.maxSelections !== undefined ? (
          <PreviewSetting label={t("delivery.builder.pollMaximumSelections")}>
            {formatNumber(locale, question.maxSelections)}
          </PreviewSetting>
        ) : null}
        {question.type === "numeric" ? (
          <>
            <PreviewSetting label={t("delivery.builder.correctValue")} authored>
              {question.correctValue || "—"}
            </PreviewSetting>
            <PreviewSetting label={authoring.absoluteTolerance} authored>
              {question.tolerance || "—"}
            </PreviewSetting>
            {question.unit ? (
              <PreviewSetting label={authoring.optionalUnit} authored>
                {question.unit}
              </PreviewSetting>
            ) : null}
          </>
        ) : null}
        {question.type === "rating" ? (
          <>
            <PreviewSetting label={authoring.minimum}>
              {formatNumber(locale, question.min)}
            </PreviewSetting>
            {question.minLabel ? (
              <PreviewSetting label={authoring.minimumLabel} authored>
                {question.minLabel}
              </PreviewSetting>
            ) : null}
            <PreviewSetting label={authoring.maximum}>
              {formatNumber(locale, question.max)}
            </PreviewSetting>
            {question.maxLabel ? (
              <PreviewSetting label={authoring.maximumLabel} authored>
                {question.maxLabel}
              </PreviewSetting>
            ) : null}
          </>
        ) : null}
      </dl>
      {"choices" in question ? (
        <ul aria-label={t("delivery.builder.answerOptions")}>
          {question.choices.map((choice, index) => (
            <li key={choice.id}>
              {choice.label ? (
                <span lang="">{choice.label}</span>
              ) : (
                t("delivery.builder.answer", { number: index + 1 })
              )}
              {choice.isCorrect ? ` · ${t("delivery.builder.correctAnswer")}` : null}
              {choice.feedback ? <p lang="">{choice.feedback}</p> : null}
              {choice.misconceptionKey ? (
                <p>
                  {authoring.misconceptionLabel.replace(
                    "{number}",
                    formatNumber(locale, index + 1),
                  )}{" "}
                  · <span lang="">{choice.misconceptionKey}</span>
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
