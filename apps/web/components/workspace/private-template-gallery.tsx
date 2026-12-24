"use client";

import {
  PrivateIdeaBoardTemplateDetailResponseSchema,
  PrivateIdeaBoardTemplateListResponseSchema,
  PrivateIdeaBoardTemplateUseResponseSchema,
  PrivateIdeaBoardTemplateUseSchema,
  PrivatePresentationTemplateDetailResponseSchema,
  PrivatePresentationTemplateListResponseSchema,
  PrivatePresentationTemplateUseResponseSchema,
  PrivatePresentationTemplateUseSchema,
  PrivateRoundTemplateDetailResponseSchema,
  PrivateRoundTemplateListResponseSchema,
  PrivateRoundTemplateUseResponseSchema,
  PrivateRoundTemplateUseSchema,
  type SupportedLocale,
} from "@openround/contracts";
import {
  PrivateSurveyTemplateDetailResponseSchema,
  PrivateSurveyTemplateListResponseSchema,
  PrivateSurveyTemplateUseResponseSchema,
  PrivateSurveyTemplateUseSchema,
} from "@openround/contracts/surveys";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ApiClientError, apiFetch, AUTH_CHANGE_EVENT } from "../../lib/api";
import {
  boardLaunchErrorKey,
  boardLaunchUnavailableKey,
  type BoardLaunchNoticeKey,
} from "../../lib/board-launch-availability";
import { privateIdeaBoardTemplateCopy } from "../../lib/i18n/private-idea-board-template-copy";
import { pluralCategory } from "../../lib/i18n/format";
import { privatePresentationTemplateCopy } from "../../lib/i18n/private-presentation-template-copy";
import { privateRoundTemplateCopy } from "../../lib/i18n/private-round-template-copy";
import { privateSurveyTemplateCopy } from "../../lib/i18n/private-survey-template-copy";
import { starterPreviewCopy } from "../../lib/i18n/starter-preview-copy";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../lib/idle-session";
import {
  clearPrivateTemplateIntent,
  readPrivateTemplateIntent,
  readPrivateTemplateUseIntents,
  privateTemplateIntentKey,
  writePrivateTemplateIntent,
} from "../../lib/private-template-intent";
import { clientUuid } from "../../lib/uuid";
import { useLocale } from "../locale-provider";
import { usePrivatePresentationPreview } from "./private-presentation-preview";
import { StarterTemplatePreview } from "./starter-template-preview";
import styles from "./template-gallery.module.css";
import { useWorkspace } from "./workspace-provider";

const formats = {
  "idea-board": {
    copy: privateIdeaBoardTemplateCopy,
    listSchema: PrivateIdeaBoardTemplateListResponseSchema,
    detailSchema: PrivateIdeaBoardTemplateDetailResponseSchema,
    useSchema: PrivateIdeaBoardTemplateUseSchema,
    draftHref: (result: unknown) =>
      `/boards/${encodeURIComponent(PrivateIdeaBoardTemplateUseResponseSchema.parse(result).board.id)}`,
    identityChanged: "IDEA_BOARD_TEMPLATE_IDENTITY_CHANGED",
    notFound: "IDEA_BOARD_TEMPLATE_NOT_FOUND",
  },
  round: {
    copy: (locale: SupportedLocale) => {
      const copy = privateRoundTemplateCopy(locale);
      return { ...copy, removeConfirmed: copy.remove, preview: undefined };
    },
    listSchema: PrivateRoundTemplateListResponseSchema,
    detailSchema: PrivateRoundTemplateDetailResponseSchema,
    useSchema: PrivateRoundTemplateUseSchema,
    draftHref: (result: unknown) =>
      `/quiz/${encodeURIComponent(PrivateRoundTemplateUseResponseSchema.parse(result).quiz.id)}`,
    identityChanged: "ROUND_TEMPLATE_IDENTITY_CHANGED",
    notFound: "ROUND_TEMPLATE_NOT_FOUND",
  },
  presentation: {
    copy: privatePresentationTemplateCopy,
    listSchema: PrivatePresentationTemplateListResponseSchema,
    detailSchema: PrivatePresentationTemplateDetailResponseSchema,
    useSchema: PrivatePresentationTemplateUseSchema,
    draftHref: (result: unknown) =>
      `/presentation/${encodeURIComponent(PrivatePresentationTemplateUseResponseSchema.parse(result).presentation.id)}`,
    identityChanged: "PRESENTATION_TEMPLATE_IDENTITY_CHANGED",
    notFound: "PRESENTATION_TEMPLATE_NOT_FOUND",
  },
  survey: {
    copy: privateSurveyTemplateCopy,
    listSchema: PrivateSurveyTemplateListResponseSchema,
    detailSchema: PrivateSurveyTemplateDetailResponseSchema,
    useSchema: PrivateSurveyTemplateUseSchema,
    draftHref: (result: unknown) =>
      `/surveys/${encodeURIComponent(PrivateSurveyTemplateUseResponseSchema.parse(result).survey.id)}`,
    identityChanged: "SURVEY_TEMPLATE_IDENTITY_CHANGED",
    notFound: "SURVEY_TEMPLATE_NOT_FOUND",
  },
};
type Format = keyof typeof formats;
type Summary = ReturnType<(typeof formats)[Format]["listSchema"]["parse"]>["templates"][number];
type Detail = ReturnType<(typeof formats)[Format]["detailSchema"]["parse"]>["template"];
type Selection = Pick<Summary, "id" | "title" | "description">;
type DraftDefaults = Pick<Selection, "title" | "description">;
type CopyAttempt = ReturnType<typeof PrivateRoundTemplateUseSchema.parse>;

const sessionEvents = [AUTH_CHANGE_EVENT, SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT];

function denied(error: unknown, identityChanged: string) {
  return (
    error instanceof ApiClientError &&
    (error.status === 401 || error.code === "UNAUTHORIZED" || error.code === identityChanged)
  );
}

export function PrivateTemplateGallery({ kind }: { kind: Format }) {
  const { locale, t } = useLocale();
  const { creator, canEdit, loading, error, productFeatures } = useWorkspace();
  const copy = formats[kind].copy(locale);
  const heading = `my-${kind}-templates`;
  const boardLaunchUnavailable = boardLaunchUnavailableKey(
    productFeatures?.ideaBoardsLaunchUnavailableReason,
  );
  return (
    <section aria-labelledby={heading}>
      <h2 id={heading} className={styles.sectionTitle}>
        {copy.title}
      </h2>
      {loading ? (
        <p role="status">{starterPreviewCopy(locale).loading}</p>
      ) : creator && canEdit && !error ? (
        <PrivateTemplateCatalog
          key={JSON.stringify([kind, creator.userId, creator.workspaceId])}
          kind={kind}
          actorId={creator.userId}
          workspaceId={creator.workspaceId}
          creationEnabled={
            kind === "round" ||
            (kind === "idea-board"
              ? productFeatures?.ideaBoards === true && !boardLaunchUnavailable
              : Boolean(productFeatures?.[kind === "survey" ? "surveys" : "presentations"]))
          }
          boardUnavailable={
            kind === "idea-board"
              ? t(boardLaunchUnavailable ?? "boards.creation.workshopUnavailable")
              : undefined
          }
          surveyPages={Boolean(productFeatures?.surveyPages)}
        />
      ) : (
        <p role="status">{copy.unavailable}</p>
      )}
    </section>
  );
}

function PrivateTemplateCatalog({
  kind,
  actorId,
  workspaceId,
  creationEnabled,
  boardUnavailable,
  surveyPages,
}: {
  kind: Format;
  actorId: string;
  workspaceId: string;
  creationEnabled: boolean;
  boardUnavailable?: string;
  surveyPages: boolean;
}) {
  const { locale, t } = useLocale();
  const format = formats[kind];
  const copy = format.copy(locale);
  const previewCopy = starterPreviewCopy(locale);
  const router = useRouter();
  const query = new URLSearchParams({ expectedActorId: actorId, expectedWorkspaceId: workspaceId });
  const endpoint = `/v1/${kind}-templates`;
  const listEndpoint = `${endpoint}?${query}`;
  const [templates, setTemplates] = useState<Summary[] | "loading" | "error">("loading");
  const [summary, setSummary] = useState<Selection | null>(null);
  const [detail, setDetail] = useState<
    Detail | "loading" | "error" | "missing" | "mediaUnavailable"
  >("loading");
  const [defaults, setDefaults] = useState<DraftDefaults>({ title: "", description: "" });
  const [busy, setBusy] = useState<"copy" | "remove" | null>(null);
  const [error, setError] = useState<
    "unconfirmed" | "copyUnavailable" | "pagedUnavailable" | "removeFailed" | null
  >(null);
  const [launchDenial, setLaunchDenial] = useState<BoardLaunchNoticeKey>();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const restoreRemoveFocus = useRef(false);
  const focusCancellation = useCallback(
    (element: HTMLButtonElement | null) => element?.focus(),
    [],
  );
  const focusRemoval = useCallback((element: HTMLButtonElement | null) => {
    if (element && restoreRemoveFocus.current) {
      restoreRemoveFocus.current = false;
      element.focus();
    }
  }, []);
  const [removed, setRemoved] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const ready = typeof detail === "object";
  const draft = ready ? detail.draft : undefined;
  const mediaUnavailable = detail === "mediaUnavailable";
  const previewDraft = draft && "blocks" in draft ? draft : undefined;
  const privatePreview = usePrivatePresentationPreview(
    previewDraft,
    previewDraft && summary ? { actorId, workspaceId, presentationId: summary.id } : undefined,
  );
  const pagesUnavailable = Boolean(draft && "pages" in draft && kind === "survey" && !surveyPages);
  const canCreate = creationEnabled && !pagesUnavailable && !mediaUnavailable;
  const canRemove = ready || mediaUnavailable;
  const access = useRef(false);
  const listRequest = useRef<AbortController | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const attempts = useRef(new Map<string, CopyAttempt>());
  const intentKey = useCallback(
    (id: string) => privateTemplateIntentKey(kind, "use", actorId, workspaceId, id),
    [kind, actorId, workspaceId],
  );

  function abortRequests() {
    listRequest.current?.abort();
    detailRequest.current?.abort();
    mutation.current?.abort();
  }

  const invalidate = useCallback(() => {
    access.current = false;
    abortRequests();
    for (const id of attempts.current.keys()) clearPrivateTemplateIntent(intentKey(id));
    attempts.current.clear();
    setTemplates([]);
    setSummary(null);
    setDetail("loading");
    setDefaults({ title: "", description: "" });
    setInvalid(true);
  }, [intentKey]);

  useLayoutEffect(() => {
    access.current = true;
    if (kind !== "round") {
      attempts.current = readPrivateTemplateUseIntents(
        kind,
        actorId,
        workspaceId,
        format.useSchema,
      );
    }
    sessionEvents.forEach((event) => window.addEventListener(event, invalidate));
    return () => {
      access.current = false;
      abortRequests();
      sessionEvents.forEach((event) => window.removeEventListener(event, invalidate));
    };
  }, [actorId, format, invalidate, kind, workspaceId]);

  const refresh = useCallback(async () => {
    if (!access.current) return;
    listRequest.current?.abort();
    const request = new AbortController();
    listRequest.current = request;
    setTemplates("loading");
    try {
      const response = format.listSchema.parse(
        await apiFetch(listEndpoint, { cache: "no-store", signal: request.signal }),
      );
      if (access.current && !request.signal.aborted) setTemplates(response.templates);
    } catch (caught) {
      if (!access.current || request.signal.aborted) return;
      if (denied(caught, format.identityChanged)) invalidate();
      else setTemplates("error");
    }
  }, [format, invalidate, listEndpoint]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function templateEndpoint(id: string, action = "") {
    return `${endpoint}/${encodeURIComponent(id)}${action}?${query}`;
  }

  async function preview(item: Selection, retainDefaults = false) {
    if (!access.current || mutation.current) return;
    const pending =
      attempts.current.get(item.id) ??
      readPrivateTemplateIntent(intentKey(item.id), format.useSchema);
    if (pending) attempts.current.set(item.id, pending);
    detailRequest.current?.abort();
    const request = new AbortController();
    detailRequest.current = request;
    setSummary(item);
    setDetail("loading");
    if (kind === "presentation" && !retainDefaults) {
      const { title, description } = pending ?? item;
      setDefaults({ title, description });
    }
    setError(pending ? "unconfirmed" : null);
    setLaunchDenial(undefined);
    setConfirmRemove(false);
    restoreRemoveFocus.current = false;
    setRemoved(false);
    try {
      const { template } = format.detailSchema.parse(
        await apiFetch(templateEndpoint(item.id), { cache: "no-store", signal: request.signal }),
      );
      if (!access.current || request.signal.aborted) return;
      if (template.id !== item.id) throw new Error("Unexpected template");
      const attempt = attempts.current.get(item.id);
      if (attempt || !retainDefaults) {
        const { title, description } = attempt ?? template.draft;
        setDefaults({ title, description });
      }
      setDetail(template);
    } catch (caught) {
      if (!access.current || request.signal.aborted) return;
      if (denied(caught, format.identityChanged)) {
        invalidate();
      } else if (
        kind === "presentation" &&
        caught instanceof ApiClientError &&
        caught.code === "PRESENTATION_TEMPLATE_MEDIA_UNAVAILABLE"
      ) {
        setDetail("mediaUnavailable");
      } else if (
        (kind === "survey" || kind === "idea-board") &&
        caught instanceof ApiClientError &&
        caught.code === format.notFound
      ) {
        setDetail("missing");
        if (!pending) setError("copyUnavailable");
        setTemplates((current) =>
          Array.isArray(current) ? current.filter((template) => template.id !== item.id) : current,
        );
      } else {
        setDetail("error");
      }
    }
  }

  function closePreview() {
    if (mutation.current) return;
    detailRequest.current?.abort();
    setSummary(null);
    setDetail("loading");
    setDefaults({ title: "", description: "" });
  }

  async function createDraft() {
    if (!access.current || !summary || mutation.current || confirmRemove) return;
    const { id } = summary;
    const previous = attempts.current.get(id);
    if (
      !previous &&
      (!canCreate || typeof detail === "string" || privatePreview.blocked || !defaults.title.trim())
    )
      return;
    const result = format.useSchema.safeParse(previous ?? { requestId: clientUuid(), ...defaults });
    if (!result.success) {
      setError("copyUnavailable");
      return;
    }
    const attempt = result.data;
    attempts.current.set(id, attempt);
    // Only the remix defaults and request ID are needed to recover the same draft.
    const key = intentKey(id);
    writePrivateTemplateIntent(key, attempt);
    const request = new AbortController();
    mutation.current = request;
    setBusy("copy");
    setError(null);
    setLaunchDenial(undefined);
    const timeout = setTimeout(() => {
      if (!access.current || request.signal.aborted || mutation.current !== request) return;
      request.abort();
      mutation.current = null;
      setBusy(null);
      setError("unconfirmed");
    }, 15_000);
    let opening = false;
    try {
      const receipt = await apiFetch(templateEndpoint(id, "/use"), {
        method: "POST",
        body: JSON.stringify(attempt),
        cache: "no-store",
        signal: request.signal,
      });
      if (!access.current || request.signal.aborted) return;
      const href = format.draftHref(receipt);
      router.push(href);
      attempts.current.delete(id);
      clearPrivateTemplateIntent(key);
      opening = true;
    } catch (caught) {
      if (!access.current || request.signal.aborted) return;
      const launchDenialKey = kind === "idea-board" ? boardLaunchErrorKey(caught) : undefined;
      if (denied(caught, format.identityChanged)) {
        invalidate();
      } else if (launchDenialKey) {
        attempts.current.delete(id);
        clearPrivateTemplateIntent(key);
        setLaunchDenial(launchDenialKey);
      } else if (
        caught instanceof ApiClientError &&
        caught.code !== "SURVEY_TEMPLATE_POLICY_CHANGED" &&
        [400, 403, 404, 409, 410].includes(caught.status)
      ) {
        attempts.current.delete(id);
        clearPrivateTemplateIntent(key);
        if (kind === "presentation" && caught.code === "PRESENTATION_TEMPLATE_MEDIA_UNAVAILABLE") {
          setDetail("mediaUnavailable");
        } else {
          if (kind !== "round" && caught.code === format.notFound) {
            setDetail("missing");
            setTemplates((current) =>
              Array.isArray(current) ? current.filter((item) => item.id !== id) : current,
            );
          }
          setError(
            caught.code === "SURVEY_PAGES_NOT_ENABLED" ? "pagedUnavailable" : "copyUnavailable",
          );
        }
      } else {
        setError("unconfirmed");
      }
    } finally {
      clearTimeout(timeout);
      if (access.current && !request.signal.aborted && !opening) {
        mutation.current = null;
        setBusy(null);
      }
    }
  }

  async function removeTemplate() {
    if (
      !access.current ||
      !confirmRemove ||
      !summary ||
      !canRemove ||
      mutation.current ||
      attempts.current.has(summary.id)
    )
      return;
    const { id } = summary;
    const request = new AbortController();
    mutation.current = request;
    setBusy("remove");
    setError(null);
    const timeout = setTimeout(() => {
      if (!access.current || request.signal.aborted || mutation.current !== request) return;
      request.abort();
      mutation.current = null;
      setBusy(null);
      setError("removeFailed");
    }, 15_000);
    try {
      try {
        await apiFetch(templateEndpoint(id), {
          method: "DELETE",
          cache: "no-store",
          signal: request.signal,
        });
      } catch (caught) {
        if (!(caught instanceof ApiClientError && caught.code === format.notFound)) {
          throw caught;
        }
      }
      if (!access.current || request.signal.aborted) return;
      mutation.current = null;
      closePreview();
      setTemplates((current) =>
        Array.isArray(current) ? current.filter((template) => template.id !== id) : current,
      );
      setRemoved(true);
    } catch (caught) {
      if (!access.current || request.signal.aborted) return;
      if (denied(caught, format.identityChanged)) invalidate();
      else setError("removeFailed");
    } finally {
      clearTimeout(timeout);
      if (access.current && !request.signal.aborted) {
        mutation.current = null;
        setBusy(null);
      }
    }
  }

  if (invalid) return <p role="status">{copy.unavailable}</p>;
  if (templates === "loading") return <p role="status">{previewCopy.loading}</p>;
  if (templates === "error") {
    return (
      <div>
        <p role="alert">{previewCopy.catalogError}</p>
        <button className="button-quiet" type="button" onClick={() => void refresh()}>
          {previewCopy.retry}
        </button>
      </div>
    );
  }

  const attempt = summary ? attempts.current.get(summary.id) : undefined;
  const locked = Boolean(busy || attempt);
  const missingAttempts =
    kind !== "round"
      ? [...attempts.current].filter(([id]) => !templates.some((item) => item.id === id))
      : [];
  return (
    <>
      {removed ? (
        <p role="status" tabIndex={-1} ref={(element) => element?.focus()}>
          {copy.removed}
        </p>
      ) : null}
      {templates.length || missingAttempts.length ? (
        <div className={styles.starterGrid}>
          {templates.map((item) => (
            <article className={styles.templateCard} key={item.id}>
              <h3 lang="" dir="auto">
                {item.title}
              </h3>
              {item.description ? (
                <p lang="" dir="auto">
                  {item.description}
                </p>
              ) : null}
              {"blockCount" in item || "questionCount" in item ? (
                <p>
                  {t(
                    "blockCount" in item
                      ? "templateLibrary.blockCount"
                      : `pages.home.authoring.questionCount.${
                          pluralCategory(locale, item.questionCount) === "one" ? "one" : "other"
                        }`,
                    { count: "blockCount" in item ? item.blockCount : item.questionCount },
                  )}
                </p>
              ) : null}
              <div className={styles.cardActions}>
                <button className="button-quiet" type="button" onClick={() => void preview(item)}>
                  {copy.preview ?? t("starter.preview")}
                </button>
              </div>
            </article>
          ))}
          {missingAttempts.map(([id, { title, description }]) => (
            <article className={styles.templateCard} key={id}>
              <h3 lang="" dir="auto">
                {title}
              </h3>
              <p>{copy.unconfirmed}</p>
              <div className={styles.cardActions}>
                <button
                  className="button-quiet"
                  type="button"
                  onClick={() => {
                    if (!access.current || mutation.current) return;
                    setSummary({ id, title, description });
                    setDetail("missing");
                    setError("unconfirmed");
                    setLaunchDenial(undefined);
                    setConfirmRemove(false);
                    setRemoved(false);
                  }}
                >
                  {copy.retryCopy}
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <p>{copy.empty}</p>
      )}
      {summary ? (
        <StarterTemplatePreview
          id={summary.id}
          title={summary.title}
          description={summary.description}
          content={
            draft
              ? "blocks" in draft
                ? {
                    kind: "presentation",
                    draft,
                    privatePreview,
                  }
                : "items" in draft
                  ? { kind: "survey", draft, nativePreview: true }
                  : "identityMode" in draft
                    ? { kind: "idea-board", draft }
                    : { kind: "round", draft }
              : undefined
          }
          uiLocale={locale}
          contentLocale={locale}
          closeLabel={t("pages.common.close")}
          onClose={closePreview}
          loading={detail === "loading"}
          error={detail === "error" ? previewCopy.loadError : undefined}
          onRetry={() => void preview(summary, kind === "presentation")}
          metadata={
            ready && (canCreate || attempt) ? (
              <>
                {kind === "round" && draft && "questions" in draft ? (
                  <p>
                    {t("live.experience.presetLabel")} ·{" "}
                    {t(`live.experience.preset.${draft.experiencePreset?.id ?? "focus"}.name`)}
                  </p>
                ) : null}
                <label className="field">
                  <span>{copy.draftTitle}</span>
                  <input
                    className="input"
                    dir="auto"
                    disabled={locked || confirmRemove}
                    maxLength={160}
                    onChange={(event) => setDefaults({ ...defaults, title: event.target.value })}
                    value={defaults.title}
                  />
                </label>
                <label className="field">
                  <span>{copy.draftDescription}</span>
                  <textarea
                    className="textarea"
                    dir="auto"
                    disabled={locked || confirmRemove}
                    maxLength={kind === "idea-board" ? 2000 : 1000}
                    onChange={(event) =>
                      setDefaults({ ...defaults, description: event.target.value })
                    }
                    rows={2}
                    value={defaults.description}
                  />
                </label>
              </>
            ) : undefined
          }
          onUse={canCreate || attempt ? () => void createDraft() : undefined}
          useNote={
            kind === "idea-board"
              ? privateIdeaBoardTemplateCopy(locale).copyNote
              : kind === "presentation" && ready && (canCreate || attempt)
                ? privatePresentationTemplateCopy(locale).useNote
                : canCreate || attempt || mediaUnavailable
                  ? undefined
                  : kind === "survey"
                    ? creationEnabled
                      ? privateSurveyTemplateCopy(locale).pagedUnavailable
                      : t("templateLibrary.surveyUnavailable")
                    : t("templateLibrary.presentationUnavailable")
          }
          recoveryWithoutPreview={Boolean(
            attempt && (detail === "error" || detail === "missing" || mediaUnavailable),
          )}
          useDisabled={Boolean(
            busy ||
            confirmRemove ||
            (!attempt && (privatePreview.blocked || !defaults.title.trim())),
          )}
          useLabel={
            busy === "copy"
              ? kind === "presentation"
                ? t("templateLibrary.creatingPresentation")
                : copy.creating
              : attempt
                ? copy.retryCopy
                : copy.create
          }
          actionNotice={
            <>
              {launchDenial ? <p role="alert">{t(launchDenial)}</p> : null}
              {kind === "idea-board" && !canCreate && !attempt ? (
                <p role="status">{boardUnavailable}</p>
              ) : null}
              {error ? (
                <p role="alert">
                  {error === "pagedUnavailable"
                    ? privateSurveyTemplateCopy(locale).pagedUnavailable
                    : copy[error]}
                </p>
              ) : null}
              {mediaUnavailable ? (
                <>
                  <p role="alert">{privatePresentationTemplateCopy(locale).mediaUnavailable}</p>
                  <button
                    className="button-quiet"
                    type="button"
                    disabled={Boolean(busy || confirmRemove)}
                    onClick={() => void preview(summary, true)}
                  >
                    {previewCopy.retry}
                  </button>
                </>
              ) : null}
              {canRemove && !attempt ? (
                confirmRemove ? (
                  <>
                    <p role="status">{copy.confirmRemove}</p>
                    <div className={styles.cardActions}>
                      <button
                        className="button-quiet"
                        disabled={Boolean(busy)}
                        type="button"
                        ref={focusCancellation}
                        onClick={() => {
                          restoreRemoveFocus.current = true;
                          setConfirmRemove(false);
                        }}
                      >
                        {t("pages.folders.cancel")}
                      </button>
                      <button
                        className="button-quiet"
                        disabled={Boolean(busy)}
                        type="button"
                        onClick={() => void removeTemplate()}
                      >
                        {copy.removeConfirmed}
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    className="button-quiet"
                    disabled={Boolean(busy)}
                    type="button"
                    ref={focusRemoval}
                    onClick={() => setConfirmRemove(true)}
                  >
                    {copy.remove}
                  </button>
                )
              ) : null}
            </>
          }
        />
      ) : null}
    </>
  );
}
