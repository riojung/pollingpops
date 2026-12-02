import type * as ReactModule from "react";
import type * as RealtimeModule from "../../../lib/realtime";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SessionSnapshotSchema,
  type BrandTheme,
  type CompetitionStandings,
  type QnaSpotlightResponse,
  type SessionSnapshot,
} from "@openround/contracts";
import { resolveExperienceTheme } from "@openround/experience";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import liveTheme from "../../../components/round-live-theme.module.css";
import { experienceThemeStyle } from "../../../lib/theme";
import PresenterPage from "./page";

const fixtures = vi.hoisted(() => ({
  snapshot: null as SessionSnapshot | null,
  stateIndex: 0,
  sessionId: "11111111-1111-4111-8111-111111111111",
  holdFinalStandings: false,
  synchronized: false,
  socketActive: false,
  policyKey: undefined as string | undefined,
  embedded: false,
  spotlight: null as QnaSpotlightResponse["spotlight"],
}));

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof ReactModule>();
  return {
    ...react,
    useState: <T,>(initial: T) => {
      const index = fixtures.stateIndex++;
      if (index === 0) return [fixtures.snapshot, vi.fn()];
      if (index === 1 && fixtures.holdFinalStandings)
        return [{ sessionId: fixtures.sessionId, mode: "held" }, vi.fn()];
      if (index === 6 && fixtures.spotlight) return ["presenter-pass", vi.fn()];
      if (index === 7) return [fixtures.synchronized, vi.fn()];
      if (index === 9) return [fixtures.embedded, vi.fn()];
      return [initial, vi.fn()];
    },
    useRef: <T,>(initial: T) => ({ current: initial }),
    useMemo: <T,>(factory: () => T) => factory(),
    useEffect: vi.fn(),
    useLayoutEffect: vi.fn(),
    useSyncExternalStore: <T,>(
      _subscribe: (listener: () => void) => () => void,
      getSnapshot: () => T,
      getServerSnapshot?: () => T,
    ) => (getServerSnapshot ?? getSnapshot)(),
  };
});
vi.mock("next/navigation", () => ({
  useParams: () => ({ sessionId: fixtures.sessionId, policyKey: fixtures.policyKey }),
}));
vi.mock("../../../components/locale-provider", () => ({
  useLocale: () => ({ locale: "en-CA", t: (key: string) => key }),
}));
vi.mock("../../../lib/realtime", async (importOriginal) => ({
  ...(await importOriginal<typeof RealtimeModule>()),
  createRealtimeClient: () => ({ active: fixtures.socketActive }),
}));
vi.mock("./use-projector-spotlight", () => ({
  useProjectorSpotlight: (_socket: unknown, _sessionId: string, credential: string) =>
    credential ? fixtures.spotlight : null,
}));

function snapshot(brandTheme: BrandTheme | null): SessionSnapshot {
  return SessionSnapshotSchema.parse({
    mode: "live",
    stateSchemaVersion: 4,
    sessionId: fixtures.sessionId,
    code: "1234567",
    version: 1,
    seq: 1,
    phase: "lobby",
    answerRevealed: false,
    roundId: null,
    roundKind: "main",
    sourceRoundId: null,
    questionIndex: null,
    questionPosition: null,
    questionCount: 1,
    question: null,
    deadline: null,
    participants: [],
    answerCount: 0,
    lobbyLocked: false,
    settings: {
      audienceLimit: 20,
      scoringMode: "accuracy",
      resultVisibility: "private",
      allowLateJoin: true,
      nicknamePolicy: "friendly_only",
    },
    brandTheme,
    experienceTheme: resolveExperienceTheme({ category: "general", brandTheme }),
    pausedRemainingMs: null,
    intervention: null,
  });
}

const brand = {
  organizationName: "Frozen workspace",
  primaryColor: "#17334A",
  accentColor: "#006B80",
};

beforeEach(() => {
  fixtures.snapshot = null;
  fixtures.stateIndex = 0;
  fixtures.holdFinalStandings = false;
  fixtures.synchronized = false;
  fixtures.socketActive = false;
  fixtures.policyKey = undefined;
  fixtures.embedded = false;
  fixtures.spotlight = null;
});

describe("Round Q&A projector spotlight", () => {
  beforeEach(() => {
    fixtures.snapshot = snapshot(null);
    fixtures.synchronized = true;
    fixtures.spotlight = { questionId: "private-question-id", body: "Why is <this> the answer?" };
  });

  it("replaces the normal stage with authored text and retains the presenter header", () => {
    const html = renderToStaticMarkup(PresenterPage());
    expect(html).toContain('data-testid="qna-projector-spotlight"');
    expect(html).toContain('lang="">Why is &lt;this&gt; the answer?</h1>');
    expect(html).toContain("Close presenter");
    expect(html).not.toContain("private-question-id");
    expect(html).not.toContain("1234567");
    expect(html).not.toContain("live.presenter.joinAtSite");
  });

  it.each(["embed policy", "iframe", "unsynchronized", "finished"] as const)(
    "suppresses spotlight on a %s view",
    (view) => {
      if (view === "embed policy") fixtures.policyKey = "embed-policy";
      if (view === "iframe") fixtures.embedded = true;
      if (view === "unsynchronized") fixtures.synchronized = false;
      if (view === "finished" && fixtures.snapshot) fixtures.snapshot.phase = "finished";
      const html = renderToStaticMarkup(PresenterPage());
      expect(html).not.toContain("qna-projector-spotlight");
      expect(html).not.toContain("Why is");
    },
  );
});

describe("presenter on-demand intermediate standings", () => {
  it.each([true, false])("offers final hold only with an eligibility signal (%s)", (eligible) => {
    const room = snapshot(null);
    fixtures.synchronized = true;
    fixtures.snapshot = {
      ...room,
      phase: "question_open",
      settings: { ...room.settings, resultVisibility: "leaderboard", standingsTiming: "on_demand" },
      intermediateStandingsHeld: eligible ? true : undefined,
    };
    const html = renderToStaticMarkup(PresenterPage());
    expect(html.includes("live.experience.holdFinalStandings")).toBe(eligible);
    expect(html).not.toContain('data-testid="competition-dashboard"');
  });

  it.each([undefined, "on_demand"] as const)(
    "renders the raw score fallback only for automatic rooms (%s)",
    (standingsTiming) => {
      const room = snapshot(null);
      fixtures.snapshot = {
        ...room,
        phase: "leaderboard",
        settings: { ...room.settings, resultVisibility: "leaderboard", standingsTiming },
        question: {
          id: "11111111-1111-4111-8111-111111111112",
          type: "single_select",
          prompt: "Which answer fits?",
          confidence: "off",
          choices: [],
          timeLimitSeconds: 30,
          basePoints: 100,
          mediaId: null,
          mediaAlt: null,
        },
        participants: [
          {
            id: "11111111-1111-4111-8111-111111111113",
            nickname: "Legacy participant",
            score: 100,
            connected: true,
            rank: 1,
          },
        ],
      };
      const html = renderToStaticMarkup(PresenterPage());
      expect(html.includes("Legacy participant")).toBe(standingsTiming === undefined);
    },
  );
});

describe("presenter final standings hold", () => {
  const winningResult: CompetitionStandings = {
    status: "final",
    completedScoredQuestions: 1,
    totalScoredQuestions: 1,
    totalParticipants: 2,
    scoringMode: "accuracy",
    timeMode: "timed",
    tieBreak: "score_correct_time",
    entries: [100, 0].map((score, index) => ({
      id: `22222222-2222-4222-8222-22222222222${index}`,
      nickname: index === 0 ? "First guest" : "Second guest",
      score,
      previousRank: null,
      rank: index + 1,
      tied: false,
      pointsToLeader: 100 - score,
      pointsToNextRank: index === 0 ? null : 100,
    })),
  };

  function renderFinal(standings?: Partial<CompetitionStandings>) {
    const room = snapshot(null);
    fixtures.holdFinalStandings = true;
    fixtures.snapshot = {
      ...room,
      phase: "finished",
      settings: { ...room.settings, resultVisibility: standings ? "leaderboard" : "private" },
      competitionStandings: standings ? { ...winningResult, ...standings } : undefined,
    };
    return renderToStaticMarkup(PresenterPage());
  }

  it("holds the entire competition dashboard and its names on a dedicated display", () => {
    const html = renderFinal({});
    expect(html).toContain("live.experience.revealFinalStandings");
    expect(html).not.toContain('data-testid="competition-dashboard"');
    expect(html).not.toContain("First guest");
  });

  it.each([true, false])("allows local reveal only while the socket is active (%s)", (active) => {
    fixtures.socketActive = active;
    const html = renderFinal({});
    const button = html.match(/<button[^>]*>live\.experience\.revealFinalStandings<\/button>/)?.[0];
    expect(button).toBeDefined();
    expect(button?.includes('disabled=""')).toBe(!active);
  });

  it.each([
    ["a private Round", undefined],
    ["an opinion Round", { status: "unscored", entries: [], completedScoredQuestions: 0 }],
    ["a finish before release", { status: "waiting", entries: [], completedScoredQuestions: 0 }],
    ["a single guest", { entries: [winningResult.entries[0]!] }],
    [
      "an all-zero score",
      { entries: winningResult.entries.map((entry) => ({ ...entry, score: 0 })) },
    ],
  ] as const)("keeps the ordinary finish for %s", (_example, standings) => {
    const html = renderFinal(
      standings ? { ...standings, entries: [...standings.entries] } : undefined,
    );
    expect(html).not.toContain("live.experience.revealFinalStandings");
    expect(html).toContain(
      standings ? 'data-testid="competition-dashboard"' : "live.presenter.thankYou",
    );
  });

  it("keeps existing standings on embed routes even if the tab has an armed hold", () => {
    fixtures.policyKey = "fixture-embed-policy";
    const html = renderFinal({});
    expect(html).not.toContain("live.experience.revealFinalStandings");
    expect(html).toContain('data-testid="competition-dashboard"');
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("presenter frozen workspace appearance", () => {
  it.each([
    ["light", "light"],
    ["light", "dark"],
    ["dark", "light"],
    ["dark", "dark"],
  ] as const)(
    "mounts the shared %s room palette with a %s personal interface",
    (roomMode, personalMode) => {
      fixtures.snapshot = snapshot({ ...brand, colorMode: roomMode });
      vi.stubGlobal("document", { documentElement: { dataset: { colorMode: personalMode } } });

      const shell = PresenterPage();
      expect(shell.props.className).toBe(`live-shell ${liveTheme.shell}`);
      expect(shell.props["data-workspace-color-mode"]).toBe(roomMode);
      expect(shell.props.style).toEqual(experienceThemeStyle(fixtures.snapshot.experienceTheme));
      // Render the boundary itself without running unrelated realtime child effects.
      const markup = renderToStaticMarkup(<div {...shell.props} children={undefined} />);
      expect(markup).toContain(`data-workspace-color-mode="${roomMode}"`);
      expect(markup).toContain(
        `--experience-surface:${fixtures.snapshot.experienceTheme.tokens.surface}`,
      );
      expect(markup).toContain(
        `--experience-text:${fixtures.snapshot.experienceTheme.tokens.text}`,
      );
    },
  );

  it.each([null, brand])(
    "uses the authored frozen experience for a mode-absent brand %j",
    (brandTheme) => {
      fixtures.snapshot = snapshot(brandTheme);
      const shell = PresenterPage();
      expect(shell.props.className).toBe(`live-shell ${liveTheme.shell}`);
      expect(shell.props["data-workspace-color-mode"]).toBeUndefined();
      expect(shell.props.style).toEqual(experienceThemeStyle(fixtures.snapshot.experienceTheme));
    },
  );

  it("keeps the loading shell unchanged before a frozen snapshot arrives", () => {
    const shell = PresenterPage();
    expect(shell.props.className).toBe("live-shell");
    expect(shell.props["data-workspace-color-mode"]).toBeUndefined();
    expect(shell.props.style).toBeUndefined();
  });
});
