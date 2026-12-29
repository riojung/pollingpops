import {
  PrivateIdeaBoardTemplateSaveResponseSchema,
  PrivateIdeaBoardTemplateSaveSchema,
  PrivateIdeaBoardTemplateSourceResponseSchema,
  PrivatePresentationTemplateSaveResponseSchema,
  PrivatePresentationTemplateSaveSchema,
  PrivatePresentationTemplateSourceResponseSchema,
} from "@openround/contracts";
import {
  PrivateSurveyTemplateSaveResponseSchema,
  PrivateSurveyTemplateSaveSchema,
  PrivateSurveyTemplateSourceResponseSchema,
} from "@openround/contracts/surveys";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEventHandler,
} from "react";
import { ApiClientError, apiFetch, AUTH_CHANGE_EVENT } from "../../lib/api";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../lib/idle-session";
import {
  privateIdeaBoardTemplateCopy,
  privateIdeaBoardTemplatesHref,
} from "../../lib/i18n/private-idea-board-template-copy";
import {
  privatePresentationTemplateCopy,
  privatePresentationTemplatesHref,
} from "../../lib/i18n/private-presentation-template-copy";
import {
  privateSurveyTemplateCopy,
  privateSurveyTemplatesHref,
} from "../../lib/i18n/private-survey-template-copy";
import { reviewedPresentationPlaceholderCopy } from "../../lib/i18n/reviewed-presentation-style-copy";
import {
  clearPrivateTemplateIntent,
  privateTemplateIntentKey,
  readPrivateTemplateIntent,
  writePrivateTemplateIntent,
} from "../../lib/private-template-intent";
import { clientUuid } from "../../lib/uuid";
import { RoundWorkspaceDialog } from "../editor/round-workspace-dialog";
import { PrivateIdeaBoardTemplatePreview } from "../idea-boards/private-idea-board-template-preview";
import { useLocale } from "../locale-provider";
import { GuardedLink } from "../navigation-guard";
import { PresentationTemplateSlides } from "./presentation-template-preview";
import { usePrivatePresentationPreview } from "./private-presentation-preview";
import { SurveyTemplateQuestions } from "./survey-template-questions";

const formats = {
  "idea-board": {
    copy: privateIdeaBoardTemplateCopy,
    href: privateIdeaBoardTemplatesHref,
    source: PrivateIdeaBoardTemplateSourceResponseSchema,
    save: PrivateIdeaBoardTemplateSaveSchema,
    response: PrivateIdeaBoardTemplateSaveResponseSchema,
  },
  presentation: {
    copy: privatePresentationTemplateCopy,
    href: privatePresentationTemplatesHref,
    source: PrivatePresentationTemplateSourceResponseSchema,
    save: PrivatePresentationTemplateSaveSchema,
    response: PrivatePresentationTemplateSaveResponseSchema,
  },
  survey: {
    copy: privateSurveyTemplateCopy,
    href: privateSurveyTemplatesHref,
    source: PrivateSurveyTemplateSourceResponseSchema,
    save: PrivateSurveyTemplateSaveSchema,
    response: PrivateSurveyTemplateSaveResponseSchema,
  },
};
type Format = keyof typeof formats;

type Source = { id: string; actorId: string; workspaceId: string; revision: number };
type Projection = ReturnType<(typeof formats)[Format]["source"]["parse"]>;
type Intent = ReturnType<(typeof formats)[Format]["save"]["parse"]>;
type Failure = "accessChanged" | "unavailable" | "stale" | "limit" | "mediaUnavailable";
type Review =
  | { kind: "loading" | "previewFailed" | "saved" | Failure }
  | { kind: "preview"; projection: Projection }
  | { kind: "attempt"; projection?: Projection; saving: boolean };

function terminalFailure(error: unknown, kind: Format): Failure | undefined {
  const codePrefix = `${kind.toUpperCase().replaceAll("-", "_")}_TEMPLATE_`;
  if (!(error instanceof ApiClientError)) return;
  if (
    [401, 403].includes(error.status) ||
    error.code === `${codePrefix}IDENTITY_CHANGED` ||
    (kind !== "idea-board" && error.code === "NOT_FOUND")
  )
    return "accessChanged";
  if (error.code === `${codePrefix}SOURCE_CHANGED` || error.code === "IDEMPOTENCY_CONFLICT")
    return "stale";
  if (kind === "presentation" && error.code === "PRESENTATION_TEMPLATE_MEDIA_UNAVAILABLE")
    return "mediaUnavailable";
  if (error.code === `${codePrefix}LIMIT`) return "limit";
  if (error.code === `${codePrefix}SOURCE_UNAVAILABLE` || [400, 404].includes(error.status))
    return "unavailable";
}

export function PrivateTemplateSaveReview({
  kind,
  source,
  saved,
  allowNewSave,
  open,
  onClose,
  onPendingChange,
  onGalleryNavigate,
}: {
  kind: Format;
  source: Source;
  saved: boolean;
  allowNewSave: boolean;
  open: boolean;
  onClose: () => void;
  onPendingChange: (pending: boolean) => void;
  onGalleryNavigate?: MouseEventHandler<HTMLAnchorElement>;
}) {
  const { locale, t } = useLocale();
  const format = formats[kind];
  const copy = format.copy(locale);
  const endpoint = `/v1/${kind}-templates`;
  const [review, setReview] = useState<Review>({ kind: "loading" });
  const active = useRef(false);
  const previewRequest = useRef<AbortController | null>(null);
  const saveRequest = useRef<AbortController | null>(null);
  const pending = useRef<Intent | null>(null);
  const savedRevision = useRef<number | null>(null);
  const sourceId = source.id.toLowerCase();
  const intentKey = privateTemplateIntentKey(
    kind,
    "save",
    source.actorId,
    source.workspaceId,
    sourceId,
  );
  const scope = new URLSearchParams({
    expectedActorId: source.actorId,
    expectedWorkspaceId: source.workspaceId,
  }).toString();

  useLayoutEffect(() => {
    active.current = true;
    const intent = readPrivateTemplateIntent(intentKey, format.save);
    if (intent?.sourceId === sourceId) {
      pending.current = intent;
      setReview({ kind: "attempt", saving: false });
    } else if (intent) {
      clearPrivateTemplateIntent(intentKey);
    }
    const invalidate = () => {
      active.current = false;
      previewRequest.current?.abort();
      saveRequest.current?.abort();
      pending.current = null;
      clearPrivateTemplateIntent(intentKey);
      setReview({ kind: "accessChanged" });
    };
    const events = [AUTH_CHANGE_EVENT, SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT];
    for (const event of events) window.addEventListener(event, invalidate);
    return () => {
      active.current = false;
      previewRequest.current?.abort();
      saveRequest.current?.abort();
      for (const event of events) window.removeEventListener(event, invalidate);
    };
  }, [format, intentKey, sourceId]);

  const hasPendingSave = review.kind === "attempt";
  useEffect(() => {
    onPendingChange(hasPendingSave);
  }, [hasPendingSave, onPendingChange]);

  const loadPreview = useCallback(async () => {
    if (!allowNewSave || !active.current || previewRequest.current || saveRequest.current) return;
    const request = new AbortController();
    previewRequest.current = request;
    setReview({ kind: "loading" });
    try {
      const projection = format.source.parse(
        await apiFetch(`${endpoint}/source/${encodeURIComponent(sourceId)}?${scope}`, {
          cache: "no-store",
          signal: request.signal,
        }),
      );
      if (request.signal.aborted) return;
      setReview(
        projection.sourceRevision === source.revision
          ? { kind: "preview", projection }
          : { kind: "stale" },
      );
    } catch (error) {
      if (request.signal.aborted) return;
      const failure = terminalFailure(error, kind);
      if (failure === "accessChanged") active.current = false;
      setReview({ kind: failure ?? "previewFailed" });
    } finally {
      if (previewRequest.current === request) previewRequest.current = null;
    }
  }, [allowNewSave, endpoint, format, kind, scope, sourceId, source.revision]);

  useEffect(() => {
    if (!open || !active.current || saveRequest.current || pending.current) return;
    if (savedRevision.current === source.revision) {
      setReview({ kind: "saved" });
      return;
    }
    if (!allowNewSave) {
      setReview({ kind: "unavailable" });
      return;
    }
    if (!saved) return;
    void loadPreview();
    return () => {
      previewRequest.current?.abort();
      previewRequest.current = null;
    };
  }, [allowNewSave, loadPreview, open, saved, source.revision]);

  const projection = "projection" in review ? review.projection : undefined;
  const current =
    allowNewSave && saved && projection?.sourceRevision === source.revision
      ? projection
      : undefined;
  const previewDraft = open && current && "blocks" in current.draft ? current.draft : undefined;
  const privatePreview = usePrivatePresentationPreview(
    previewDraft,
    previewDraft
      ? { actorId: source.actorId, workspaceId: source.workspaceId, presentationId: sourceId }
      : undefined,
  );

  async function saveTemplate() {
    if (!open || !active.current || saveRequest.current) return;
    const intent =
      pending.current ??
      (current && !privatePreview.blocked
        ? { id: clientUuid(), sourceId, sourceRevision: current.sourceRevision }
        : null);
    if (!intent) return;
    const request = new AbortController();
    saveRequest.current = request;
    pending.current = intent;
    writePrivateTemplateIntent(intentKey, intent);
    setReview({ kind: "attempt", projection, saving: true });
    const timeout = setTimeout(() => {
      if (request.signal.aborted || saveRequest.current !== request) return;
      request.abort();
      saveRequest.current = null;
      setReview({ kind: "attempt", projection, saving: false });
    }, 15_000);
    try {
      const { template } = format.response.parse(
        await apiFetch(`${endpoint}?${scope}`, {
          method: "POST",
          body: JSON.stringify(intent),
          cache: "no-store",
          signal: request.signal,
        }),
      );
      if (request.signal.aborted) return;
      if (template.id !== intent.id) throw new Error("Unexpected template save receipt");
      pending.current = null;
      clearPrivateTemplateIntent(intentKey);
      savedRevision.current = intent.sourceRevision;
      setReview({ kind: "saved" });
    } catch (error) {
      if (request.signal.aborted) return;
      const failure = terminalFailure(error, kind);
      if (failure) {
        pending.current = null;
        clearPrivateTemplateIntent(intentKey);
        if (failure === "accessChanged") active.current = false;
      }
      setReview(failure ? { kind: failure } : { kind: "attempt", projection, saving: false });
    } finally {
      clearTimeout(timeout);
      if (saveRequest.current === request) saveRequest.current = null;
    }
  }

  const saving = review.kind === "attempt" && review.saving;
  return (
    <RoundWorkspaceDialog open={open} title={copy.save.review} onClose={onClose}>
      {review.kind === "accessChanged" ? (
        <p role="alert">{copy.unavailable}</p>
      ) : allowNewSave && !saved && !hasPendingSave && review.kind !== "saved" ? (
        <p role="status">{copy.save.waiting}</p>
      ) : (
        <>
          {review.kind === "loading" ? <p role="status">{t("delivery.common.loading")}</p> : null}
          {review.kind === "previewFailed" || review.kind === "mediaUnavailable" ? (
            <>
              <p role="alert">
                {review.kind === "mediaUnavailable"
                  ? privatePresentationTemplateCopy(locale).save.mediaUnavailable
                  : copy.save.previewFailed}
              </p>
              <button className="button-quiet" type="button" onClick={() => void loadPreview()}>
                {t("delivery.common.retry")}
              </button>
            </>
          ) : null}
          {review.kind === "unavailable" ? <p role="alert">{copy.save.unavailable}</p> : null}
          {review.kind === "stale" || (review.kind === "preview" && !current) ? (
            <p role="alert">{copy.save.stale}</p>
          ) : null}
          {current ? (
            <>
              <p>{copy.save.included}</p>
              {kind === "presentation" ? (
                <p className="muted">{reviewedPresentationPlaceholderCopy(locale).authorGuide}</p>
              ) : null}
              <h3 dir="auto" lang="">
                {current.draft.title}
              </h3>
              {current.draft.description ? (
                <p dir="auto" lang="">
                  {current.draft.description}
                </p>
              ) : null}
              {"identityMode" in current.draft ? (
                <>
                  <PrivateIdeaBoardTemplatePreview draft={current.draft} />
                  <p>{privateIdeaBoardTemplateCopy(locale).copyNote}</p>
                </>
              ) : "items" in current.draft ? (
                <SurveyTemplateQuestions
                  key={current.sourceRevision}
                  draft={current.draft}
                  locale={locale}
                />
              ) : (
                <PresentationTemplateSlides
                  key={current.sourceRevision}
                  draft={current.draft}
                  contentLocale={locale}
                  privatePreview={open ? privatePreview : undefined}
                />
              )}
            </>
          ) : null}
          {review.kind === "attempt" && !saving ? (
            <p role="alert">{copy.save.unconfirmed}</p>
          ) : null}
          {saving ? <p role="status">{t("delivery.common.saving")}</p> : null}
          {current || review.kind === "attempt" ? (
            <button
              className="button"
              disabled={saving || (!hasPendingSave && privatePreview.blocked)}
              type="button"
              onClick={() => void saveTemplate()}
            >
              {review.kind === "attempt" && !saving ? copy.save.retry : copy.save.save}
            </button>
          ) : null}
          {review.kind === "saved" || review.kind === "limit" ? (
            <>
              {review.kind === "saved" ? (
                <p role="status">{copy.save.saved}</p>
              ) : (
                <p role="alert">{copy.save.limit}</p>
              )}
              <GuardedLink className="button-quiet" href={format.href} onClick={onGalleryNavigate}>
                {copy.title}
              </GuardedLink>
            </>
          ) : null}
        </>
      )}
    </RoundWorkspaceDialog>
  );
}
