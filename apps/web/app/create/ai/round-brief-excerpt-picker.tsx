import { useEffect, useId, useRef, useState } from "react";
import {
  authoringDocumentMimeTypes,
  RoundBriefDocumentSchema,
  roundBriefExcerptLimits,
  type SupportedLocale,
} from "@openround/contracts";
import { ApiClientError, apiFetch } from "../../../lib/api";
import { roundBriefExcerptCopy } from "../../../lib/i18n/round-brief-excerpt-copy";
import {
  previewPastedRoundBriefSource,
  type RoundBriefExcerptSelection,
} from "../../../lib/round-brief-excerpts";
import styles from "./round-brief-excerpt-picker.module.css";
import sourceStyles from "./round-brief-source-picker.module.css";

type Copy = ReturnType<typeof roundBriefExcerptCopy>;
type Mode = "pastedText" | "document";
const modes = ["pastedText", "document"] as const;
const sectionLimit = roundBriefExcerptLimits.selectedSections;

const documentErrors = {
  ROUND_BRIEF_DOCUMENT_EMPTY: "documentEmpty",
  ROUND_BRIEF_DOCUMENT_ENCRYPTED: "documentEncrypted",
  ROUND_BRIEF_DOCUMENT_UNREADABLE: "documentUnreadable",
  ROUND_BRIEF_DOCUMENT_REJECTED: "documentRejected",
  ROUND_BRIEF_DOCUMENT_SCAN_UNAVAILABLE: "scannerUnavailable",
  ROUND_BRIEF_DOCUMENT_BUSY: "documentBusy",
} as const satisfies Record<string, keyof Copy>;

type DocumentType = keyof typeof authoringDocumentMimeTypes;
const documentTypes = Object.keys(authoringDocumentMimeTypes) as DocumentType[];
const acceptedDocuments = [
  ...documentTypes.map((type) => `.${type}`),
  ...Object.values(authoringDocumentMimeTypes),
].join(",");

type Inspection =
  | { phase: "pending" }
  | { phase: "error"; message: keyof Copy }
  | { phase: "ready"; source: RoundBriefExcerptSelection; selectedIds: Set<string> };

function documentType(name: string): DocumentType | undefined {
  const fileName = name.trim().toLowerCase();
  return documentTypes.find((type) => fileName.endsWith(`.${type}`));
}

function validateDocument(file: File) {
  const sourceType = documentType(file.name);
  if (!sourceType) return "documentType";
  if (file.size > roundBriefExcerptLimits.documentBytes) return "documentSize";
  if (!file.size) return "documentEmpty";
  const name = RoundBriefDocumentSchema.shape.sourceName.safeParse(file.name);
  if (!name.success) return "documentInvalid";
  return { file, sourceType, sourceName: name.data };
}

function documentError(error: unknown): keyof Copy {
  if (error instanceof ApiClientError) {
    if (Object.hasOwn(documentErrors, error.code)) {
      return documentErrors[error.code as keyof typeof documentErrors];
    }
    if ([401, 403, 404, 409].includes(error.status)) return "documentAccess";
    if ([400, 415, 422].includes(error.status)) return "documentInvalid";
    if (error.status === 413) return "documentSize";
    if (error.status === 429) return "documentBusy";
  }
  return "documentError";
}

function readDocument(file: File, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const abortRead = () => reader.abort();
    reader.onloadend = () => {
      signal.removeEventListener("abort", abortRead);
      const result = typeof reader.result === "string" ? reader.result : "";
      const separator = result.indexOf(",");
      if (separator === -1) reject(new Error("Could not read document data"));
      else resolve(result.slice(separator + 1));
    };
    reader.readAsDataURL(file);
    signal.addEventListener("abort", abortRead, { once: true });
  });
}

export function RoundBriefExcerptChoices({
  source,
  selectedIds,
  locale,
  disabled,
  onToggle,
  showInstructions,
}: {
  source: RoundBriefExcerptSelection;
  selectedIds: ReadonlySet<string>;
  locale: SupportedLocale;
  disabled: boolean;
  onToggle: (id: string, checked: boolean) => void;
  showInstructions?: boolean;
}) {
  const copy = roundBriefExcerptCopy(locale);
  const instructionsId = useId();
  return (
    <fieldset
      aria-describedby={showInstructions ? instructionsId : undefined}
      className={styles.sections}
      disabled={disabled}
    >
      <legend dir="auto">{source.sourceName}</legend>
      {showInstructions ? (
        <p className={styles.status} id={instructionsId}>
          {copy.selectionInstructions.replace("{limit}", sectionLimit.toLocaleString(locale))}
        </p>
      ) : null}
      {source.truncated ? <p className={styles.status}>{copy.sourceLimited}</p> : null}
      <ul className={styles.sectionList} role="list">
        {source.sections.map((section) => {
          const checked = selectedIds.has(section.id);
          return (
            <li className={styles.section} key={section.id}>
              <label className={styles.sectionLabel}>
                <input
                  checked={checked}
                  disabled={!checked && selectedIds.size >= sectionLimit}
                  onChange={(event) => onToggle(section.id, event.target.checked)}
                  type="checkbox"
                />
                <span dir="auto" lang="en-CA">
                  {section.locator}
                </span>
              </label>
              <p className={styles.sectionText} dir="auto">
                {section.text}
              </p>
              {section.truncated ? <p className={styles.status}>{copy.sectionLimited}</p> : null}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

export function RoundBriefExcerptPicker({
  actorId,
  workspaceId,
  locale,
  disabled,
  needsSelection,
  onChange,
}: {
  actorId: string;
  workspaceId: string;
  locale: SupportedLocale;
  disabled: boolean;
  needsSelection: boolean;
  onChange: (selection: RoundBriefExcerptSelection | null, needsSelection: boolean) => void;
}) {
  const copy = roundBriefExcerptCopy(locale);
  const controlsId = useId();
  const guidanceId = `${controlsId}-guidance`;
  const feedbackId = `${controlsId}-feedback`;
  const disclosureButton = useRef<HTMLButtonElement>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);

  useEffect(() => () => activeRequest.current?.abort(), []);

  const size = (roundBriefExcerptLimits.documentBytes / 1_000_000).toLocaleString(locale);
  const limit = sectionLimit.toLocaleString(locale);
  const pending = inspection?.phase === "pending";
  const preview = inspection?.phase === "ready" ? inspection : null;
  const document = file ? validateDocument(file) : null;
  const error =
    typeof document === "string"
      ? document
      : inspection?.phase === "error"
        ? inspection.message
        : null;
  const feedback = error
    ? copy[error]
        .replace("{size}", size)
        .replace("{characters}", roundBriefExcerptLimits.pastedCharacters.toLocaleString(locale))
    : !expanded && needsSelection
      ? pending
        ? copy.inspectingDocument
        : copy.previewBlocked
      : null;

  function resetInspection(needsSelection: boolean) {
    activeRequest.current?.abort();
    activeRequest.current = null;
    setInspection(null);
    onChange(null, needsSelection);
  }

  function changeMode(nextMode: Mode | null) {
    setMode(nextMode);
    setText("");
    setFile(null);
    resetInspection(false);
  }

  function updateText(value: string) {
    setText(value);
    resetInspection(Boolean(value));
    if (value.length > roundBriefExcerptLimits.pastedCharacters) {
      setInspection({ phase: "error", message: "textTooLong" });
    }
  }

  function inspectText() {
    resetInspection(true);
    const source = previewPastedRoundBriefSource(text, copy.pastedText);
    setInspection(
      source
        ? { phase: "ready", source, selectedIds: new Set() }
        : { phase: "error", message: "textEmpty" },
    );
  }

  function updateFile(nextFile: File | null) {
    setFile(nextFile);
    resetInspection(Boolean(nextFile));
  }

  async function inspectDocument() {
    if (activeRequest.current || !document || typeof document === "string") return;
    const { file, sourceType, sourceName } = document;

    const request = new AbortController();
    const { signal } = request;
    activeRequest.current = request;
    setInspection({ phase: "pending" });
    onChange(null, true);
    try {
      const data = await readDocument(file, signal);
      if (signal.aborted) return;

      const source = RoundBriefDocumentSchema.parse(
        await apiFetch("/v1/authoring/round-brief/document", {
          method: "POST",
          body: JSON.stringify({
            actorId,
            workspaceId,
            sourceType,
            sourceName,
            mimeType: authoringDocumentMimeTypes[sourceType],
            encoding: "base64",
            data,
          }),
          cache: "no-store",
          signal,
        }),
      );
      if (signal.aborted || activeRequest.current !== request) return;
      if (source.sourceType !== sourceType || source.sourceName !== sourceName) {
        setInspection({ phase: "error", message: "documentError" });
        return;
      }
      setInspection({ phase: "ready", source, selectedIds: new Set() });
    } catch (error) {
      if (!signal.aborted && activeRequest.current === request) {
        setInspection({ phase: "error", message: documentError(error) });
      }
    } finally {
      if (activeRequest.current === request) activeRequest.current = null;
    }
  }

  function toggleSection(id: string, checked: boolean) {
    if (!preview) return;
    const selectedIds = new Set(preview.selectedIds);
    if (!checked) selectedIds.delete(id);
    else if (selectedIds.size < sectionLimit) selectedIds.add(id);
    const sections = preview.source.sections.filter((section) => selectedIds.has(section.id));
    setInspection({ ...preview, selectedIds });
    onChange(sections.length ? { ...preview.source, sections } : null, !sections.length);
  }

  return (
    <div className={sourceStyles.picker}>
      <button
        aria-controls={controlsId}
        aria-describedby={feedback ? feedbackId : undefined}
        aria-expanded={expanded}
        className={`button-quiet ${sourceStyles.toggle}`}
        disabled={disabled}
        onClick={() => setExpanded(!expanded)}
        ref={disclosureButton}
        type="button"
      >
        {copy.addSource}
      </button>
      {feedback ? (
        <p
          className={error ? `error ${styles.error}` : styles.status}
          id={feedbackId}
          role={error ? "alert" : "status"}
        >
          {feedback}
        </p>
      ) : null}
      <div className={sourceStyles.options} hidden={!expanded} id={controlsId}>
        <div className={styles.actions}>
          {modes.map((value) => (
            <button
              aria-pressed={mode === value}
              className={`button-quiet ${styles.mode}`}
              disabled={disabled}
              key={value}
              onClick={() => {
                if (mode !== value) changeMode(value);
              }}
              type="button"
            >
              {copy[value]}
            </button>
          ))}
        </div>
        {mode === "pastedText" ? (
          <>
            <label className="field">
              <span>{copy.pasteSourceText}</span>
              <textarea
                aria-describedby={guidanceId}
                autoComplete="off"
                className="textarea"
                dir="auto"
                disabled={disabled}
                onChange={(event) => updateText(event.target.value)}
                rows={4}
                spellCheck={false}
                value={text}
              />
            </label>
            <p className={styles.status} id={guidanceId}>
              {copy.pastedTextGuidance}
            </p>
          </>
        ) : mode === "document" ? (
          <>
            <label className="field">
              <span>{copy.chooseDocument}</span>
              <input
                accept={acceptedDocuments}
                aria-describedby={guidanceId}
                className={`input ${styles.file}`}
                disabled={disabled}
                onChange={(event) => updateFile(event.target.files?.[0] ?? null)}
                type="file"
              />
            </label>
            <p className={styles.status} id={guidanceId}>
              {copy.documentGuidance.replace("{size}", size)}
            </p>
          </>
        ) : null}
        {mode ? (
          <div className={styles.actions}>
            {mode === "pastedText" ? (
              <button
                className="button-quiet"
                disabled={
                  disabled || !text || text.length > roundBriefExcerptLimits.pastedCharacters
                }
                onClick={inspectText}
                type="button"
              >
                {copy.inspectText}
              </button>
            ) : (
              <button
                aria-disabled={pending || undefined}
                className={`button-quiet ${styles.scan}`}
                disabled={disabled || !document || typeof document === "string"}
                onClick={inspectDocument}
                type="button"
              >
                {copy.inspectDocument}
              </button>
            )}
            {text || file ? (
              <button
                className="button-quiet"
                disabled={disabled}
                onClick={() => {
                  changeMode(null);
                  setExpanded(false);
                  disclosureButton.current?.focus();
                }}
                type="button"
              >
                {copy.removeSource}
              </button>
            ) : null}
          </div>
        ) : null}
        <p className={styles.status} role="status">
          {pending
            ? copy.inspectingDocument
            : preview
              ? copy.selectionCount
                  .replace("{count}", preview.selectedIds.size.toLocaleString(locale))
                  .replace("{limit}", limit)
              : ""}
        </p>
        {preview ? (
          <RoundBriefExcerptChoices
            disabled={disabled}
            locale={locale}
            onToggle={toggleSection}
            selectedIds={preview.selectedIds}
            showInstructions
            source={preview.source}
          />
        ) : null}
      </div>
    </div>
  );
}
