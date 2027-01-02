import type { PresentationBlockDraft } from "@openround/contracts";
import { useState } from "react";
import { hasPresentationRecheckCue } from "./presentation-recheck-cue";
import { authoredSpatialBlockTitle, nativeSlideTitleLanguage } from "./presentation-spatial-editor";
import styles from "./presentation-stage-rehearsal.module.css";

type OutlineProps = {
  visibleBlocks: readonly PresentationBlockDraft[];
  currentBlockId?: string;
  onJump: (blockId: string) => void;
};

function CueOutlineContent({ visibleBlocks, currentBlockId, onJump }: OutlineProps) {
  const cues = visibleBlocks.flatMap((block, index) =>
    block.kind === "content" && hasPresentationRecheckCue(block.speakerNotes)
      ? [
          {
            id: block.id,
            number: index + 1,
            title: authoredSpatialBlockTitle(block),
            lang: nativeSlideTitleLanguage(block) ?? "",
          },
        ]
      : [],
  );
  return (
    <div className={styles.content}>
      {cues.length ? (
        <ul className={styles.cueOutline}>
          {cues.map(({ id, number, title, lang }) => (
            <li key={id}>
              <button
                aria-current={id === currentBlockId ? "step" : undefined}
                className="button-quiet small-button"
                onClick={() => onJump(id)}
                type="button"
              >
                Slide {number}
                {title ? (
                  <>
                    {" · "}
                    <span lang={lang}>{title}</span>
                  </>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.help}>
          No visible slides have a recheck cue. Add one in Notes or unhide a slide with a cue.
        </p>
      )}
    </div>
  );
}

export function PresentationRecheckCueOutline(props: OutlineProps) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details
      className={styles.rehearsal}
      lang="en-CA"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>Recheck cues</summary>
      {expanded ? <CueOutlineContent {...props} /> : null}
    </details>
  );
}
