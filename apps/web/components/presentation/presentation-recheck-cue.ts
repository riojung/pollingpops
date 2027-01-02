const heading = "Recheck cue";

export const PRESENTATION_RECHECK_CUE = `${heading}\nRevisit this point and check what the audience understands.`;

export function findPresentationRecheckCueHeading(notes: string) {
  let offset = 0;
  for (const line of notes.split(/(\r\n?|\n)/)) {
    if (line.trim() === heading) {
      const start = offset + line.indexOf(heading);
      return { start, end: start + heading.length };
    }
    offset += line.length;
  }
  return null;
}

export function hasPresentationRecheckCue(notes: string): boolean {
  return findPresentationRecheckCueHeading(notes) !== null;
}
