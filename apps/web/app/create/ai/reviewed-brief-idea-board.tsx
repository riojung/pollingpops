import {
  CreateReviewedBriefIdeaBoardResponseSchema,
  CreateReviewedBriefIdeaBoardSchema,
  CreateSourceIdeaBoardBriefDraftSchema,
  PrivateIdeaBoardTemplateListResponseSchema,
  PrivateIdeaBoardTemplateSettingsResponseSchema,
  type CreateReviewedBriefIdeaBoard,
  type CreateSourceIdeaBoardBriefDraft,
  type RoundBrief,
  type SourceIdeaBoardBriefProposal,
  type SupportedLocale,
} from "@openround/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ApiClientError, apiFetch } from "../../../lib/api";
import { aiCreationDirectionCopy } from "../../../lib/i18n/ai-creation-direction-copy";
import { boardLaunchErrorKey } from "../../../lib/board-launch-availability";
import { privateIdeaBoardTemplateCopy } from "../../../lib/i18n/private-idea-board-template-copy";
import { reviewedIdeaBoardCopy } from "../../../lib/i18n/reviewed-idea-board-copy";
import { reviewedIdeaBoardTemplateCopy } from "../../../lib/i18n/reviewed-idea-board-template-copy";
import { reviewedBriefGenerationCopy } from "../../../lib/i18n/reviewed-brief-generation-copy";
import { roundBriefCopy } from "../../../lib/i18n/round-brief-copy";
import { roundQuestionProposalCopy } from "../../../lib/i18n/round-question-proposal-copy";
import { clientUuid } from "../../../lib/uuid";
import { ReviewedBriefIdeaBoardPreview } from "./reviewed-brief-idea-board-preview";
import {
  ReviewedPrivateTemplatePicker,
  useReviewedPrivateTemplate,
} from "./reviewed-private-template-picker";
import styles from "./round-brief.module.css";

type CitedSuggestion = SourceIdeaBoardBriefProposal["suggestions"][number];
type Suggestion = Omit<CitedSuggestion, "citations"> & {
  id: string;
  citations?: CitedSuggestion["citations"];
};

export type SourceIdeaBoardSetupReview = {
  jobId: string;
  proposalRevision: string;
  basis?: "reviewed-brief";
  suggestions: SourceIdeaBoardBriefProposal["suggestions"];
};

export function ideaBoardSuggestions(brief: RoundBrief): Suggestion[] {
  const copy = reviewedIdeaBoardCopy(brief.language);
  const fromTitle = (text: string) => text.replace("{title}", () => brief.title);
  return [
    { id: "prompt", kind: "prompt", text: brief.objective },
    { id: "agenda", kind: "agenda", text: fromTitle(copy.agendaSuggestion) },
    { id: "group-1", kind: "group", text: copy.nearTerm },
    { id: "group-2", kind: "group", text: copy.later },
    { id: "starter-1", kind: "starter", text: fromTitle(copy.starterOne) },
    { id: "starter-2", kind: "starter", text: fromTitle(copy.starterTwo) },
  ];
}

export function selectedIdeaBoardSetup(
  suggestions: readonly Suggestion[],
  selected: ReadonlySet<string>,
) {
  const approved = suggestions.filter(({ id }) => selected.has(id));
  const texts = (kind: Suggestion["kind"]) =>
    approved.filter((item) => item.kind === kind).map(({ text }) => text.normalize("NFC").trim());
  return {
    description: texts("prompt")[0] ?? "",
    notes: {
      agenda: texts("agenda")[0] ?? "",
      suggestedGroups: texts("group"),
      starterIdeas: texts("starter"),
    },
  };
}

type DraftError =
  | "unavailable"
  | "invalid"
  | "paused"
  | "resultPaused"
  | "stale"
  | "draftUnconfirmed"
  | "templateUnavailable";
type DraftAttempt = CreateReviewedBriefIdeaBoard | CreateSourceIdeaBoardBriefDraft;

const ideaBoardTemplates = {
  endpoint: "/v1/idea-board-templates",
  projectionPath: "settings",
  identityChangedCode: "IDEA_BOARD_TEMPLATE_IDENTITY_CHANGED",
  parseList: (response: unknown) => PrivateIdeaBoardTemplateListResponseSchema.parse(response),
  parseProjection: (response: unknown) =>
    PrivateIdeaBoardTemplateSettingsResponseSchema.parse(response).settings,
};

export function useReviewedBriefIdeaBoard({
  actorId,
  available,
  onIdentityChanged,
  workspaceId,
  workspaceReady,
}: {
  actorId: string;
  available: boolean;
  onIdentityChanged: () => void;
  workspaceId: string;
  workspaceReady: boolean;
}) {
  const router = useRouter();
  const [preview, setPreview] = useState<{
    brief: RoundBrief;
    source?: SourceIdeaBoardSetupReview;
  } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [attempt, setAttempt] = useState<DraftAttempt | null>(null);
  const [error, setError] = useState<DraftError | null>(null);
  const [saving, setSaving] = useState(false);
  const [boardId, setBoardId] = useState<string | null>(null);
  const creationId = useRef<string | null>(null);
  const operation = useRef<AbortController | null>(null);
  const brief = preview?.brief;
  const source = preview?.source;
  const template = useReviewedPrivateTemplate(
    { actorId, workspaceId, enabled: available && Boolean(source), onIdentityChanged },
    ideaBoardTemplates,
  );
  const suggestions =
    source?.suggestions.map((suggestion, index) => ({ ...suggestion, id: String(index) })) ??
    (brief ? ideaBoardSuggestions(brief) : []);
  const draftHref = boardId ? `/boards/${boardId}` : null;
  // A frozen request can recover its receipt after rollout changes. The API gates fresh writes.
  const canSave =
    !saving &&
    error !== "stale" &&
    (attempt !== null ||
      (available && selected.size > 0 && (!template.choice || Boolean(template.projection))));

  useLayoutEffect(
    () => () => {
      operation.current?.abort();
      operation.current = null;
    },
    [],
  );
  useEffect(() => {
    if (workspaceReady && draftHref) router.replace(draftHref);
  }, [draftHref, router, workspaceReady]);

  function openReview(nextBrief: RoundBrief, nextSource?: SourceIdeaBoardSetupReview) {
    if (!available || preview) return false;
    creationId.current = null;
    template.select("");
    setSelected(new Set());
    setError(null);
    setPreview({ brief: nextBrief, source: nextSource });
    return true;
  }

  function closeReview() {
    if (!attempt) setPreview(null);
  }

  function select(id: string, include: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (include) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function selectTemplate(id: string) {
    template.select(id);
    if (error === "templateUnavailable") setError(null);
  }

  async function save() {
    if (!brief || !canSave || operation.current || boardId) return;
    const context = {
      idempotencyKey: attempt?.idempotencyKey ?? creationId.current ?? clientUuid(),
      setupContext: { userId: actorId, workspaceId },
    };
    const input =
      attempt ??
      (source
        ? CreateSourceIdeaBoardBriefDraftSchema.safeParse({
            ...context,
            jobId: source.jobId,
            proposalRevision: source.proposalRevision,
            selection: suggestions.flatMap(({ id }, index) => (selected.has(id) ? [index] : [])),
            ...(template.projection ? { templateSettings: template.projection.ref } : {}),
          }).data
        : CreateReviewedBriefIdeaBoardSchema.safeParse({
            ...context,
            reviewed: true,
            title: brief.title,
            language: brief.language,
            ...selectedIdeaBoardSetup(suggestions, selected),
          }).data);
    if (!input) {
      setError("invalid");
      return;
    }
    creationId.current = input.idempotencyKey;
    const request = new AbortController();
    const timeout = window.setTimeout(() => request.abort(), 15_000);
    operation.current = request;
    setAttempt(input);
    setSaving(true);
    setError(null);
    try {
      const response = await apiFetch(
        "jobId" in input
          ? "/v1/idea-boards/source-brief-drafts"
          : "/v1/idea-boards/reviewed-brief-drafts",
        {
          method: "POST",
          body: JSON.stringify(input),
          cache: "no-store",
          signal: request.signal,
        },
      );
      if (operation.current !== request) return;
      if (request.signal.aborted) throw new Error("Draft creation timed out");
      const { board } = CreateReviewedBriefIdeaBoardResponseSchema.parse(response);
      setBoardId(board.id);
    } catch (caught) {
      if (operation.current !== request) return;
      if (caught instanceof ApiClientError) {
        if (caught.status === 401 || caught.code === "SETUP_CONTEXT_CHANGED") {
          onIdentityChanged();
          return;
        }
        if (source && caught.code === "IDEA_BOARD_TEMPLATE_SETTINGS_UNAVAILABLE") {
          creationId.current = null;
          setAttempt(null);
          setError("templateUnavailable");
          template.rejectProjection();
          return;
        }
        if (
          source &&
          (caught.code === "IDEA_BOARD_BRIEF_PROPOSAL_UNAVAILABLE" ||
            caught.code === "IDEA_BOARD_BRIEF_SOURCE_CHANGED")
        ) {
          setAttempt(null);
          setError("stale");
          return;
        }
        if (source && caught.code === "ROUND_BRIEF_RESULT_PAUSED") {
          setAttempt(null);
          setError("resultPaused");
          return;
        }
        const launchDenial = boardLaunchErrorKey(caught);
        if (
          launchDenial ||
          caught.status === 403 ||
          caught.status === 404 ||
          caught.code === "VALIDATION_ERROR" ||
          caught.code === "IDEMPOTENCY_CONFLICT"
        ) {
          // Launch denial follows receipt lookup. Other access failures can mask a prior save.
          if (launchDenial || !attempt) setAttempt(null);
          setError(
            launchDenial === "boards.launch.operationalPause"
              ? "paused"
              : caught.code === "VALIDATION_ERROR"
                ? "invalid"
                : "unavailable",
          );
          return;
        }
      }
      setError("draftUnconfirmed");
    } finally {
      window.clearTimeout(timeout);
      if (operation.current === request) {
        operation.current = null;
        setSaving(false);
      }
    }
  }

  return {
    openReview,
    review: brief && {
      available,
      brief,
      canSave,
      closeReview,
      draftHref,
      error,
      retrying: attempt !== null,
      save,
      saving,
      select,
      selectTemplate,
      selected,
      source: source ? (source.basis ?? "citations") : undefined,
      suggestions,
      template,
    },
  };
}

export function ReviewedBriefIdeaBoard({
  locale,
  review,
}: {
  locale: SupportedLocale;
  review: NonNullable<ReturnType<typeof useReviewedBriefIdeaBoard>["review"]>;
}) {
  const {
    available,
    brief,
    canSave,
    closeReview,
    draftHref,
    error,
    retrying,
    save,
    saving,
    select,
    selectTemplate,
    selected,
    source,
    suggestions,
    template,
  } = review;
  const copy = reviewedIdeaBoardCopy(locale);
  const briefCopy = roundBriefCopy(locale);
  const heading = useRef<HTMLHeadingElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const templateInput = useRef<HTMLSelectElement>(null);
  const draftError =
    error === "templateUnavailable"
      ? null
      : (error ?? (!available && !retrying && !draftHref ? "unavailable" : null));

  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (error === "stale") backButton.current?.focus();
    else if (error === "templateUnavailable") templateInput.current?.focus();
    else if (error && canSave) saveButton.current?.focus();
  }, [canSave, error]);

  return (
    <section
      aria-labelledby="reviewed-idea-board-heading"
      className={styles.previewPanel}
      lang={locale}
    >
      <header className={styles.panelHeader}>
        <h2 id="reviewed-idea-board-heading" ref={heading} tabIndex={-1}>
          {copy.review}
        </h2>
        <p>{copy.guide}</p>
        {!source ? <p>{aiCreationDirectionCopy(locale).previewOnly}</p> : null}
        {source ? (
          <p>
            {source === "reviewed-brief"
              ? reviewedBriefGenerationCopy(locale).review
              : copy.citationGuide}
          </p>
        ) : null}
      </header>
      <dl className={styles.reviewFields}>
        <dt>{briefCopy.title}</dt>
        <dd lang={brief.language} dir="auto">
          {brief.title}
        </dd>
      </dl>
      {source ? (
        <ReviewedPrivateTemplatePicker
          review={template}
          locale={locale}
          copy={{
            ...reviewedIdeaBoardTemplateCopy(locale),
            empty: privateIdeaBoardTemplateCopy(locale).empty,
          }}
          disabled={retrying || Boolean(draftHref) || !available || error === "stale"}
          inputRef={templateInput}
          onSelect={selectTemplate}
        />
      ) : null}
      <ul className={styles.setupSuggestions}>
        {suggestions.map(({ citations, id, kind, text }) => {
          const suggestionId = `idea-board-suggestion-${id}`;
          return (
            <li className={styles.inputCard} key={id}>
              <p id={suggestionId} lang={brief.language} dir="auto">
                {text}
              </p>
              {citations?.length ? (
                <div className={styles.setupCitations}>
                  <strong>{copy.citations}</strong>
                  <ul className={styles.reviewExcerpts}>
                    {citations.map(({ sourceId, locator, quote }) => (
                      <li key={`${sourceId}:${quote}`}>
                        <span lang="en-CA">{locator}</span>
                        <blockquote dir="auto" lang="">
                          {quote}
                        </blockquote>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <label className={styles.historyOption}>
                <input
                  aria-describedby={suggestionId}
                  checked={selected.has(id)}
                  disabled={retrying || Boolean(draftHref) || !available || error === "stale"}
                  onChange={(event) => select(id, event.target.checked)}
                  type="checkbox"
                />
                {copy[kind]}
              </label>
            </li>
          );
        })}
      </ul>
      <ReviewedBriefIdeaBoardPreview
        locale={locale}
        language={brief.language}
        title={brief.title.normalize("NFC").trim()}
        settings={template.projection ?? undefined}
        {...selectedIdeaBoardSetup(suggestions, selected)}
      />
      {draftError ? (
        <p className="error" role="alert">
          {draftError === "draftUnconfirmed" ? briefCopy.draftUnconfirmed : copy[draftError]}
        </p>
      ) : null}
      <div className={styles.actions}>
        {draftHref ? (
          <Link className="button" href={draftHref}>
            {copy.open}
          </Link>
        ) : (
          <>
            <button
              className="button-quiet"
              type="button"
              onClick={closeReview}
              ref={backButton}
              disabled={retrying}
            >
              {roundQuestionProposalCopy(locale).back}
            </button>
            <button
              className="button"
              type="button"
              ref={saveButton}
              disabled={!canSave}
              onClick={() => void save()}
            >
              {saving ? briefCopy.creatingDraft : retrying ? briefCopy.retryDraft : copy.create}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
