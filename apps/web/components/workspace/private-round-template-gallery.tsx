"use client";

import {
  PrivateRoundTemplateDetailResponseSchema,
  PrivateRoundTemplateListResponseSchema,
  PrivateRoundTemplateUseResponseSchema,
  PrivateRoundTemplateUseSchema,
} from "@openround/contracts";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ApiClientError, apiFetch, AUTH_CHANGE_EVENT } from "../../lib/api";
import { pluralCategory } from "../../lib/i18n/format";
import { privateRoundTemplateCopy } from "../../lib/i18n/private-round-template-copy";
import { starterPreviewCopy } from "../../lib/i18n/starter-preview-copy";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../lib/idle-session";
import {
  clearRoundTemplateIntent,
  readRoundTemplateIntent,
  roundTemplateIntentKey,
  writeRoundTemplateIntent,
} from "../../lib/private-round-template-intent";
import { clientUuid } from "../../lib/uuid";
import { useLocale } from "../locale-provider";
import { StarterTemplatePreview } from "./starter-template-preview";
import styles from "./template-gallery.module.css";
import { useWorkspace } from "./workspace-provider";

type Summary = ReturnType<typeof PrivateRoundTemplateListResponseSchema.parse>["templates"][number];
type Detail = ReturnType<typeof PrivateRoundTemplateDetailResponseSchema.parse>["template"];
type DraftDefaults = Pick<Detail["draft"], "title" | "description">;
type CopyAttempt = ReturnType<typeof PrivateRoundTemplateUseSchema.parse>;

const sessionEvents = [AUTH_CHANGE_EVENT, SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT];

function denied(error: unknown) {
  return (
    error instanceof ApiClientError &&
    (error.status === 401 ||
      error.code === "UNAUTHORIZED" ||
      error.code === "ROUND_TEMPLATE_IDENTITY_CHANGED")
  );
}

export function PrivateRoundTemplateGallery() {
  const { locale } = useLocale();
  const { creator, canEdit, loading, error } = useWorkspace();
  const copy = privateRoundTemplateCopy(locale);
  return (
    <section aria-labelledby="my-round-templates">
      <h2 id="my-round-templates" className={styles.sectionTitle}>
        {copy.title}
      </h2>
      {loading ? (
        <p role="status">{starterPreviewCopy(locale).loading}</p>
      ) : creator && canEdit && !error ? (
        <PrivateRoundTemplateCatalog
          key={JSON.stringify([creator.userId, creator.workspaceId])}
          actorId={creator.userId}
          workspaceId={creator.workspaceId}
        />
      ) : (
        <p role="status">{copy.unavailable}</p>
      )}
    </section>
  );
}

function PrivateRoundTemplateCatalog({
  actorId,
  workspaceId,
}: {
  actorId: string;
  workspaceId: string;
}) {
  const { locale, t } = useLocale();
  const copy = privateRoundTemplateCopy(locale);
  const previewCopy = starterPreviewCopy(locale);
  const router = useRouter();
  const query = new URLSearchParams({ expectedActorId: actorId, expectedWorkspaceId: workspaceId });
  const listEndpoint = `/v1/round-templates?${query}`;
  const [templates, setTemplates] = useState<Summary[] | "loading" | "error">("loading");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [detail, setDetail] = useState<Detail | "loading" | "error">("loading");
  const [defaults, setDefaults] = useState<DraftDefaults>({ title: "", description: "" });
  const [busy, setBusy] = useState<"copy" | "remove" | null>(null);
  const [error, setError] = useState<"unconfirmed" | "copyUnavailable" | "removeFailed" | null>(
    null,
  );
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const access = useRef(false);
  const listRequest = useRef<AbortController | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const attempts = useRef(new Map<string, CopyAttempt>());
  const intentKey = useCallback(
    (id: string) => roundTemplateIntentKey("use", actorId, workspaceId, id),
    [actorId, workspaceId],
  );

  function abortRequests() {
    listRequest.current?.abort();
    detailRequest.current?.abort();
    mutation.current?.abort();
  }

  const invalidate = useCallback(() => {
    access.current = false;
    abortRequests();
    for (const id of attempts.current.keys()) clearRoundTemplateIntent(intentKey(id));
    attempts.current.clear();
    setTemplates([]);
    setSummary(null);
    setDetail("loading");
    setDefaults({ title: "", description: "" });
    setInvalid(true);
  }, [intentKey]);

  useLayoutEffect(() => {
    access.current = true;
    sessionEvents.forEach((event) => window.addEventListener(event, invalidate));
    return () => {
      access.current = false;
      abortRequests();
      sessionEvents.forEach((event) => window.removeEventListener(event, invalidate));
    };
  }, [invalidate]);

  const refresh = useCallback(async () => {
    if (!access.current) return;
    listRequest.current?.abort();
    const request = new AbortController();
    listRequest.current = request;
    setTemplates("loading");
    try {
      const response = PrivateRoundTemplateListResponseSchema.parse(
        await apiFetch(listEndpoint, { cache: "no-store", signal: request.signal }),
      );
      if (access.current && !request.signal.aborted) setTemplates(response.templates);
    } catch (caught) {
      if (!access.current || request.signal.aborted) return;
      if (denied(caught)) invalidate();
      else setTemplates("error");
    }
  }, [invalidate, listEndpoint]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function templateEndpoint(id: string, action = "") {
    return `/v1/round-templates/${encodeURIComponent(id)}${action}?${query}`;
  }

  async function preview(item: Summary) {
    if (!access.current || mutation.current) return;
    const pending =
      attempts.current.get(item.id) ??
      readRoundTemplateIntent(intentKey(item.id), PrivateRoundTemplateUseSchema);
    if (pending) attempts.current.set(item.id, pending);
    detailRequest.current?.abort();
    const request = new AbortController();
    detailRequest.current = request;
    setSummary(item);
    setDetail("loading");
    setError(pending ? "unconfirmed" : null);
    setConfirmRemove(false);
    setRemoved(false);
    try {
      const { template } = PrivateRoundTemplateDetailResponseSchema.parse(
        await apiFetch(templateEndpoint(item.id), { cache: "no-store", signal: request.signal }),
      );
      if (!access.current || request.signal.aborted) return;
      if (template.id !== item.id) throw new Error("Unexpected template");
      const { title, description } = attempts.current.get(item.id) ?? template.draft;
      setDefaults({ title, description });
      setDetail(template);
    } catch (caught) {
      if (!access.current || request.signal.aborted) return;
      if (denied(caught)) invalidate();
      else setDetail("error");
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
    if (!access.current || !summary || mutation.current) return;
    const { id } = summary;
    const previous = attempts.current.get(id);
    if (!previous && (typeof detail === "string" || !defaults.title.trim())) return;
    const attempt = previous ?? {
      requestId: clientUuid(),
      title: defaults.title.trim(),
      description: defaults.description.trim(),
    };
    attempts.current.set(id, attempt);
    // Only the remix defaults and request ID are needed to recover the same draft.
    const key = intentKey(id);
    writeRoundTemplateIntent(key, attempt);
    const request = new AbortController();
    mutation.current = request;
    setBusy("copy");
    setError(null);
    const timeout = setTimeout(() => {
      if (!access.current || request.signal.aborted || mutation.current !== request) return;
      request.abort();
      mutation.current = null;
      setBusy(null);
      setError("unconfirmed");
    }, 15_000);
    let opening = false;
    try {
      const { quiz } = PrivateRoundTemplateUseResponseSchema.parse(
        await apiFetch(templateEndpoint(id, "/use"), {
          method: "POST",
          body: JSON.stringify(attempt),
          cache: "no-store",
          signal: request.signal,
        }),
      );
      if (!access.current || request.signal.aborted) return;
      attempts.current.delete(id);
      clearRoundTemplateIntent(key);
      router.push(`/quiz/${encodeURIComponent(quiz.id)}`);
      opening = true;
    } catch (caught) {
      if (!access.current || request.signal.aborted) return;
      if (denied(caught)) {
        invalidate();
      } else if (
        caught instanceof ApiClientError &&
        [400, 403, 404, 409, 410].includes(caught.status)
      ) {
        attempts.current.delete(id);
        clearRoundTemplateIntent(key);
        setError("copyUnavailable");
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
      typeof detail === "string" ||
      mutation.current ||
      attempts.current.has(detail.id)
    )
      return;
    const { id } = detail;
    const request = new AbortController();
    mutation.current = request;
    setBusy("remove");
    setError(null);
    try {
      try {
        await apiFetch(templateEndpoint(id), {
          method: "DELETE",
          cache: "no-store",
          signal: request.signal,
        });
      } catch (caught) {
        if (!(caught instanceof ApiClientError && caught.code === "ROUND_TEMPLATE_NOT_FOUND")) {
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
      if (denied(caught)) invalidate();
      else setError("removeFailed");
    } finally {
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

  const ready = typeof detail === "object";
  const attempt = summary ? attempts.current.get(summary.id) : undefined;
  const locked = Boolean(busy || attempt);
  const presetId = ready ? (detail.draft.experiencePreset?.id ?? "focus") : "focus";
  return (
    <>
      {removed ? (
        <p role="status" tabIndex={-1} ref={(element) => element?.focus()}>
          {copy.removed}
        </p>
      ) : null}
      {templates.length ? (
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
              <p>
                {t(
                  pluralCategory(locale, item.questionCount) === "one"
                    ? "pages.home.authoring.questionCount.one"
                    : "pages.home.authoring.questionCount.other",
                  { count: item.questionCount },
                )}
              </p>
              <div className={styles.cardActions}>
                <button className="button-quiet" type="button" onClick={() => void preview(item)}>
                  {t("starter.preview")}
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
          content={ready ? { kind: "round", draft: detail.draft } : undefined}
          uiLocale={locale}
          contentLocale={locale}
          closeLabel={t("delivery.common.close")}
          onClose={closePreview}
          loading={detail === "loading"}
          error={detail === "error" ? previewCopy.loadError : undefined}
          onRetry={() => void preview(summary)}
          metadata={
            ready ? (
              <>
                <p>
                  {t("live.experience.presetLabel")} ·{" "}
                  {t(`live.experience.preset.${presetId}.name`)}
                </p>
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
                    maxLength={1000}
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
          onUse={() => void createDraft()}
          recoveryWithoutPreview={Boolean(attempt && detail === "error")}
          useDisabled={Boolean(busy || confirmRemove || (!attempt && !defaults.title.trim()))}
          useLabel={busy === "copy" ? copy.creating : attempt ? copy.retryCopy : copy.create}
          actionNotice={
            <>
              {error ? <p role="alert">{copy[error]}</p> : null}
              {ready && !attempt ? (
                confirmRemove ? (
                  <>
                    <p role="status">{copy.confirmRemove}</p>
                    <div className={styles.cardActions}>
                      <button
                        className="button-quiet"
                        disabled={Boolean(busy)}
                        type="button"
                        onClick={() => setConfirmRemove(false)}
                      >
                        {t("delivery.common.cancel")}
                      </button>
                      <button
                        className="button-quiet"
                        disabled={Boolean(busy)}
                        type="button"
                        onClick={() => void removeTemplate()}
                      >
                        {copy.remove}
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    className="button-quiet"
                    disabled={Boolean(busy)}
                    type="button"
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
