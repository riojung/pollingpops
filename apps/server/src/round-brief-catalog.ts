import { createHash } from "node:crypto";
import {
  RoundBriefInputsSchema,
  roundBriefLimits,
  type RoundBriefCatalogRefs,
  type RoundBriefInputs,
  type StarterId,
  type SupportedLocale,
} from "@openround/contracts";
import { roundBriefCatalogRoundDigest, type QuizRecord, type Repository } from "@openround/db";
import { STARTER_CONTENT_VERSION } from "./starter-localization.js";
import { starterSummariesForLocale } from "./starters.js";

type StarterSelection = { id: StarterId; locale: SupportedLocale };

export class RoundBriefCatalogStaleError extends Error {
  constructor(
    message: string,
    readonly unavailable = false,
  ) {
    super(message);
  }
}

function projectRound(quiz: QuizRecord) {
  const { title, description } = quiz.draft;
  const ref = { id: quiz.id, revision: quiz.draftRevision ?? 0 };
  const text = { title, description };
  return {
    ref: {
      ...ref,
      digest: roundBriefCatalogRoundDigest(quiz.workspaceId, ref, text),
    },
    ...text,
  };
}

function projectStarter({ id, locale }: StarterSelection) {
  const summary = starterSummariesForLocale(locale).find((entry) => entry.id === id);
  if (!summary) throw new RoundBriefCatalogStaleError("Built-in starter is unavailable", true);
  const ref = { id, locale, contentVersion: STARTER_CONTENT_VERSION };
  const audience = summary.guide?.audience
    .slice(0, roundBriefLimits.audience)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trimEnd();
  const text = {
    title: summary.title,
    description: summary.description,
    audience,
    durationMinutes: summary.guide?.minutes,
  };
  return {
    ref: {
      ...ref,
      digest: createHash("sha256")
        .update(JSON.stringify(["round-brief-starter-v1", ref, text]))
        .digest("hex"),
    },
    ...text,
  };
}

export function assertRoundBriefStarterCurrent(
  approved: NonNullable<RoundBriefCatalogRefs["starter"]>,
  current = projectStarter(approved).ref,
) {
  if (approved.contentVersion !== current.contentVersion || approved.digest !== current.digest)
    throw new RoundBriefCatalogStaleError("The built-in starter changed. Review inputs again.");
}

export async function previewRoundBriefCatalog(
  repository: Repository,
  workspaceId: string,
  { roundId, starter }: { roundId?: string; starter?: StarterSelection },
): Promise<RoundBriefInputs> {
  let round: RoundBriefInputs["round"];
  if (roundId) {
    // Look up the Round in My workspace.
    const quiz = await repository.getQuiz(workspaceId, roundId);
    if (
      !quiz ||
      quiz.workspaceId !== workspaceId ||
      quiz.id !== roundId ||
      quiz.status === "archived"
    )
      throw new RoundBriefCatalogStaleError("Library Round is unavailable", true);
    const projected = RoundBriefInputsSchema.shape.round.unwrap().safeParse(projectRound(quiz));
    if (!projected.success)
      throw new RoundBriefCatalogStaleError("Library Round is unavailable", true);
    round = projected.data;
  }
  let builtIn: RoundBriefInputs["starter"];
  if (starter) {
    const projected = RoundBriefInputsSchema.shape.starter
      .unwrap()
      .safeParse(projectStarter(starter));
    if (!projected.success)
      throw new RoundBriefCatalogStaleError("Built-in starter is unavailable", true);
    builtIn = projected.data;
  }
  return { round, starter: builtIn };
}

export async function resolveRoundBriefCatalog(
  repository: Repository,
  workspaceId: string,
  refs?: RoundBriefCatalogRefs,
): Promise<RoundBriefInputs | undefined> {
  if (!refs) return undefined;
  const catalog = await previewRoundBriefCatalog(repository, workspaceId, {
    roundId: refs.round?.id,
    starter: refs.starter,
  });
  if (
    refs.round &&
    (refs.round.revision !== catalog.round?.ref.revision ||
      refs.round.digest !== catalog.round.ref.digest)
  )
    throw new RoundBriefCatalogStaleError("The Library Round changed. Review inputs again.");
  if (refs.starter) assertRoundBriefStarterCurrent(refs.starter, catalog.starter?.ref);
  return catalog;
}
