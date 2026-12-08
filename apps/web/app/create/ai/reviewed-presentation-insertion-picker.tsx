import {
  InsertSourcePresentationBriefSlidesSchema,
  PresentationDraftSchema,
  sourcePresentationBriefDestinationVersion,
  type PresentationDraft,
  type SupportedLocale,
} from "@openround/contracts";
import { useEffect, useId, useRef, useState } from "react";
import { ApiClientError, apiFetch } from "../../../lib/api";
import { formatDateTime, formatNumber } from "../../../lib/i18n/format";
import { reviewedPresentationInsertionCopy } from "../../../lib/i18n/reviewed-presentation-insertion-copy";
import { contentSlideTitle } from "../../../lib/presentation-builder";
import styles from "./reviewed-brief-presentation.module.css";

const beginning = "beginning";
const idSchema = InsertSourcePresentationBriefSlidesSchema.shape.mutationId;

type Deck = {
  id: string;
  workspaceId: string;
  title: string;
  status: "draft" | "published" | "archived";
  updatedAt?: string;
};
type SavedDraft = { revision: number; blocks: PresentationDraft["blocks"]; compatible: boolean };
export type ReviewedPresentationInsertionTarget = {
  id: string;
  expectedRevision: number;
  afterBlockId: string | null;
};

function deckOptions(
  decks: Deck[],
  locale: SupportedLocale,
  copy: ReturnType<typeof reviewedPresentationInsertionCopy>,
) {
  const titleCounts = new Map<string, number>();
  const summaries = decks.map(({ id, title, updatedAt }) => {
    // Native options collapse whitespace in their visible and accessible names.
    title = title.trim().replace(/\s+/gu, " ");
    titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
    return { id, title, updatedAt };
  });
  const idsByLabel = new Map<string, string[]>();
  const options = summaries.map(({ id, title, updatedAt }) => {
    let label = title;
    if (
      (titleCounts.get(title) ?? 0) > 1 &&
      typeof updatedAt === "string" &&
      Number.isFinite(Date.parse(updatedAt))
    ) {
      const updated = formatDateTime(locale, updatedAt, { dateStyle: "short", timeStyle: "short" });
      label = `${copy.deckUpdated.replace("{date}", updated)} · ${title}`;
    }
    const matchingIds = idsByLabel.get(label) ?? [];
    matchingIds.push(id);
    idsByLabel.set(label, matchingIds);
    return { id, title, label };
  });

  const usedLabels = new Set([copy.chooseDeck, ...idsByLabel.keys()]);
  const numberedLabels = new Map<string, string>();
  for (const [label, ids] of idsByLabel) {
    if (ids.length === 1 && label !== copy.chooseDeck) continue;
    let index = 0;
    // Keep numbers stable if the list order changes. Put them first on narrow screens.
    for (const id of ids.sort()) {
      let numbered;
      do {
        index += 1;
        numbered = `${formatNumber(locale, index)}. ${label}`;
      } while (usedLabels.has(numbered));
      usedLabels.add(numbered);
      numberedLabels.set(id, numbered);
    }
  }
  return options.map(({ id, title, label }) => ({
    id,
    title,
    label: numberedLabels.get(id) ?? label,
  }));
}

export function ReviewedPresentationInsertionPicker({
  available,
  canSave,
  locale,
  locked,
  refresh,
  retry,
  saving,
  workspaceId,
  onCancel,
  onConfirm,
  onIdentityChanged,
}: {
  available: boolean;
  canSave: boolean;
  locale: SupportedLocale;
  locked: boolean;
  refresh: number;
  retry: boolean;
  saving: boolean;
  workspaceId: string;
  onCancel: () => void;
  onConfirm: (destination?: ReviewedPresentationInsertionTarget) => void;
  onIdentityChanged: () => void;
}) {
  const copy = reviewedPresentationInsertionCopy(locale);
  const select = useRef<HTMLSelectElement>(null);
  const deckInput = useId();
  const positionInput = useId();
  const [decks, setDecks] = useState<Deck[] | null>(null);
  const [deckId, setDeckId] = useState("");
  const [readRetry, setReadRetry] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; draft: SavedDraft | null } | null>(null);
  const [selected, setSelected] = useState<{ draft: SavedDraft; position: string } | null>(null);
  const key = `${deckId}/${refresh}/${readRetry}`;
  const draft = loaded?.key === key ? loaded.draft : null;
  const position = draft && selected?.draft === draft ? selected.position : "";
  const waiting = available && loaded?.key !== key;
  const readFailed = available && loaded?.key === key && (deckId ? !draft : !decks);

  useEffect(() => select.current?.focus(), []);
  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    const init = { cache: "no-store", signal: controller.signal } as const;
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 15_000);

    async function read() {
      try {
        if (!deckId) {
          const { presentations } = await apiFetch<{ presentations: Deck[] }>(
            "/v1/presentations",
            init,
          );
          if (!active) return;
          const options = presentations.filter(
            (deck) =>
              deck.workspaceId === workspaceId &&
              (deck.status === "draft" || deck.status === "published") &&
              idSchema.safeParse(deck.id).success &&
              typeof deck.title === "string",
          );
          setDecks(options);
          setLoaded({ key, draft: null });
          return;
        }

        const { presentation } = await apiFetch<{
          presentation: Deck & { draft: unknown; draftRevision: number };
        }>(`/v1/presentations/${deckId}`, init);
        if (!active) return;
        if (presentation.workspaceId !== workspaceId) {
          onIdentityChanged();
          return;
        }
        if (
          presentation.id !== deckId ||
          (presentation.status !== "draft" && presentation.status !== "published") ||
          !Number.isSafeInteger(presentation.draftRevision) ||
          presentation.draftRevision < 0
        ) {
          setLoaded({ key, draft: null });
          return;
        }
        const saved = PresentationDraftSchema.parse(presentation.draft);
        setLoaded({
          key,
          draft: {
            revision: presentation.draftRevision,
            blocks: saved.blocks,
            compatible: sourcePresentationBriefDestinationVersion(saved) !== null,
          },
        });
      } catch (error) {
        if (!active) return;
        if (error instanceof ApiClientError && error.status === 401) {
          onIdentityChanged();
          return;
        }
        if (!deckId) setDecks(null);
        setLoaded({ key, draft: null });
      } finally {
        window.clearTimeout(timeout);
      }
    }

    void read();
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [available, deckId, key, onIdentityChanged, workspaceId]);

  return (
    <div className={styles.insertion}>
      <div>
        <label htmlFor={deckInput}>{copy.deck}</label>
        <select
          id={deckInput}
          ref={select}
          disabled={locked || !available}
          value={deckId}
          onChange={(event) => {
            const nextDeck = event.currentTarget.value;
            if (nextDeck && !decks?.some(({ id }) => id === nextDeck)) return;
            setLoaded(null);
            setSelected(null);
            setDeckId(nextDeck);
          }}
        >
          <option value="">{copy.chooseDeck}</option>
          {decks &&
            deckOptions(decks, locale, copy).map(({ id, title, label }) => (
              <option key={id} value={id} lang={label === title ? "" : locale}>
                {label}
              </option>
            ))}
        </select>
      </div>
      <div>
        <label htmlFor={positionInput}>{copy.position}</label>
        <select
          id={positionInput}
          value={position}
          disabled={locked || !available || !draft?.compatible}
          onChange={(event) => draft && setSelected({ draft, position: event.currentTarget.value })}
        >
          <option value="">{copy.choosePosition}</option>
          {draft?.compatible ? (
            <>
              <option value={beginning}>{copy.beginning}</option>
              {draft.blocks.map((block, index) => {
                const title =
                  (block.kind === "content"
                    ? contentSlideTitle(block)
                    : block.question.prompt
                  ).trim() ||
                  (block.kind === "content" ? copy.untitledSlide : copy.untitledActivity);
                return (
                  <option key={block.id} value={block.id}>
                    {copy.after
                      .replace("{number}", formatNumber(locale, index + 1))
                      .replace("{title}", () => title)}
                  </option>
                );
              })}
            </>
          ) : null}
        </select>
      </div>
      {waiting ? (
        <p role="status" className="muted">
          {copy.loading}
        </p>
      ) : null}
      {!waiting && decks?.length === 0 ? (
        <p role="status" className="muted">
          {copy.empty}
        </p>
      ) : null}
      {draft?.compatible === false ? (
        <p role="status" className="muted">
          {copy.incompatible}
        </p>
      ) : null}
      {readFailed ? (
        <div className="button-row">
          <p role="status">{copy.readFailed}</p>
          <button
            className="button-quiet"
            type="button"
            disabled={locked}
            onClick={() => setReadRetry((value) => value + 1)}
          >
            {copy.retryRead}
          </button>
        </div>
      ) : null}
      <div className="button-row">
        <button
          className="button"
          type="button"
          disabled={saving || !canSave || (!retry && (!draft?.compatible || !position))}
          onClick={() => {
            if (retry) onConfirm();
            else if (draft?.compatible && position)
              onConfirm({
                id: deckId,
                expectedRevision: draft.revision,
                afterBlockId: position === beginning ? null : position,
              });
          }}
        >
          {saving ? copy.inserting : retry ? copy.retry : copy.confirm}
        </button>
        <button className="button-quiet" type="button" disabled={locked} onClick={onCancel}>
          {copy.cancel}
        </button>
      </div>
    </div>
  );
}
