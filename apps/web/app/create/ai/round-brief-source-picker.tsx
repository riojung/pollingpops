import { useEffect, useId, useState } from "react";
import {
  LibraryItemsResponseSchema,
  StarterIdSchema,
  StartersResponseSchema,
  type StarterId,
  type StarterSummary,
  type SupportedLocale,
} from "@openround/contracts";
import {
  emptyDiscoverySnapshot,
  LibraryDiscoveryPager,
} from "../../../components/workspace/library-discovery/client";
import { apiFetch } from "../../../lib/api";
import { roundBriefInputCopy } from "../../../lib/i18n/round-brief-input-copy";
import styles from "./round-brief-source-picker.module.css";

export interface RoundBriefSourceSelection {
  roundId: string;
  starterId: StarterId | "";
}

type Copy = ReturnType<typeof roundBriefInputCopy>;
const libraryKey = "active-rounds";

async function readRoundPage(cursor: string | null, signal: AbortSignal) {
  const params = new URLSearchParams({ kind: "round", status: "active" });
  if (cursor) params.set("cursor", cursor);
  const { items, nextCursor } = LibraryItemsResponseSchema.parse(
    await apiFetch(`/v1/library/items?${params}`, { cache: "no-store", signal }),
  );
  return {
    items: items.filter(
      (item) => item.artifactType === "round" && item.status !== "archived" && item.title.trim(),
    ),
    nextCursor,
  };
}

function LibraryRoundPicker({
  copy,
  selected,
  onChange,
  disabled,
}: {
  copy: Copy;
  selected: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const [snapshot, setSnapshot] = useState(emptyDiscoverySnapshot);
  const [pager] = useState(() => new LibraryDiscoveryPager(setSnapshot));

  useEffect(() => {
    pager.start(libraryKey, readRoundPage);
    return () => pager.clear();
  }, [pager]);

  const { items, nextCursor, phase } = snapshot;
  const pending = phase === "loading" || phase === "more";
  const failed = phase === "error" || phase === "page-error";

  function loadPage() {
    if (phase === "error") pager.refresh(libraryKey);
    else pager.more(libraryKey, nextCursor);
  }

  return (
    <div className={styles.field}>
      <label className="field">
        <span>{copy.libraryRound}</span>
        <select
          className="select"
          dir="auto"
          disabled={disabled || (!selected && !items.length && pending)}
          onChange={(event) => onChange(event.target.value)}
          value={selected}
        >
          <option value="">{copy.none}</option>
          {selected && !items.some(({ id }) => id === selected) ? (
            <option value={selected}>{copy.selected}</option>
          ) : null}
          {items.map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
      </label>
      {pending || failed ? (
        <p className={styles.status} role="status">
          {pending ? copy.loading : copy.loadError}
        </p>
      ) : null}
      {failed || nextCursor ? (
        <button
          className="button-quiet"
          disabled={disabled || pending}
          onClick={loadPage}
          type="button"
        >
          {failed ? copy.retry : copy.loadMore}
        </button>
      ) : null}
    </div>
  );
}

type StarterCatalog = StarterSummary[] | "loading" | "error";

function BuiltInStarterPicker({
  copy,
  locale,
  selected,
  onChange,
  disabled,
}: {
  copy: Copy;
  locale: SupportedLocale;
  selected: StarterId | "";
  onChange: (value: StarterId | "") => void;
  disabled: boolean;
}) {
  const [catalog, setCatalog] = useState<StarterCatalog>("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function load() {
      try {
        const { starters } = StartersResponseSchema.parse(
          await apiFetch(`/v1/starters?locale=${locale}`, { cache: "no-store", signal }),
        );
        if (!signal.aborted) setCatalog(starters);
      } catch {
        if (!signal.aborted) setCatalog("error");
      }
    }

    void load();
    return () => controller.abort();
  }, [locale, attempt]);

  const items = Array.isArray(catalog) ? catalog : [];

  function selectStarter(value: string) {
    if (!value) onChange("");
    else {
      const starter = StarterIdSchema.safeParse(value);
      if (starter.success) onChange(starter.data);
    }
  }

  return (
    <div className={styles.field}>
      <label className="field">
        <span>{copy.starter}</span>
        <select
          className="select"
          dir="auto"
          disabled={disabled || (!selected && catalog === "loading")}
          onChange={(event) => selectStarter(event.target.value)}
          value={selected}
        >
          <option value="">{copy.none}</option>
          {selected && !items.some(({ id }) => id === selected) ? (
            <option value={selected}>{copy.selected}</option>
          ) : null}
          {items.map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
      </label>
      {typeof catalog === "string" ? (
        <p className={styles.status} role="status">
          {catalog === "loading" ? copy.loading : copy.loadError}
        </p>
      ) : null}
      {catalog === "error" ? (
        <button
          className="button-quiet"
          disabled={disabled}
          onClick={() => {
            setCatalog("loading");
            setAttempt((value) => value + 1);
          }}
          type="button"
        >
          {copy.retry}
        </button>
      ) : null}
    </div>
  );
}

export function RoundBriefSourcePicker({
  locale,
  selection,
  starterLocale = locale,
  onChange,
  disabled,
}: {
  locale: SupportedLocale;
  selection: RoundBriefSourceSelection;
  starterLocale?: SupportedLocale;
  onChange: (selection: RoundBriefSourceSelection) => void;
  disabled: boolean;
}) {
  const copy = roundBriefInputCopy(locale);
  const controlsId = useId();
  const [disclosure, setDisclosure] = useState(() => {
    const hasSelection = Boolean(selection.roundId || selection.starterId);
    return { started: hasSelection, expanded: hasSelection };
  });

  return (
    <div className={styles.picker}>
      <button
        aria-controls={controlsId}
        aria-expanded={disclosure.expanded}
        className={`button-quiet ${styles.toggle}`}
        disabled={disabled}
        onClick={() => setDisclosure({ started: true, expanded: !disclosure.expanded })}
        type="button"
      >
        {copy.addSources}
      </button>
      <div className={styles.options} hidden={!disclosure.expanded} id={controlsId}>
        {disclosure.started ? (
          <>
            <LibraryRoundPicker
              copy={copy}
              disabled={disabled}
              onChange={(roundId) => onChange({ ...selection, roundId })}
              selected={selection.roundId}
            />
            <BuiltInStarterPicker
              key={starterLocale}
              copy={copy}
              disabled={disabled}
              locale={starterLocale}
              onChange={(starterId) => onChange({ ...selection, starterId })}
              selected={selection.starterId}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}
