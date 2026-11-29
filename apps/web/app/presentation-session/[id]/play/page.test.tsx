import { renderToStaticMarkup } from "react-dom/server";
import type * as ReactModule from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PresentationParticipantSnapshotSchema,
  type PresentationParticipantSnapshot,
} from "@openround/contracts";
import { withEnglishLocale } from "../../../../test-utils/english-locale";
import * as api from "../../../../lib/api";
import * as realtime from "../../../../lib/presentation-realtime";
import * as sound from "../../../../lib/sound";
import PresentationParticipantPage from "./page";

const fixtures = vi.hoisted(() => ({
  nextSnapshot: null as PresentationParticipantSnapshot | null,
  router: { replace: vi.fn() },
  captureConnectionEffect: false,
  connectionEffect: undefined as ReactModule.EffectCallback | undefined,
}));

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof ReactModule>();
  return {
    ...react,
    useEffect: (effect: ReactModule.EffectCallback, dependencies?: ReactModule.DependencyList) => {
      if (fixtures.captureConnectionEffect && dependencies?.includes(fixtures.router))
        fixtures.connectionEffect = effect;
      react.useEffect(effect, dependencies);
    },
    useState: <T,>(initial: T | (() => T)) => {
      if (initial === null && fixtures.nextSnapshot) {
        const snapshot = fixtures.nextSnapshot;
        fixtures.nextSnapshot = null;
        return react.useState(snapshot as T);
      }
      return react.useState(initial);
    },
  };
});

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "presentation-session" }),
  usePathname: () => "/presentation-session/presentation-session/play",
  useRouter: () => fixtures.router,
}));

afterEach(() => {
  fixtures.captureConnectionEffect = false;
  fixtures.connectionEffect = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function snapshot(overrides: Record<string, unknown> = {}) {
  return PresentationParticipantSnapshotSchema.parse({
    sessionId: "11111111-1111-4111-8111-111111111111",
    artifactType: "presentation",
    presentationId: "22222222-2222-4222-8222-222222222222",
    presentationVersionId: "33333333-3333-4333-8333-333333333333",
    projection: "participant",
    participantId: "44444444-4444-4444-8444-444444444444",
    title: "Authored presentation title",
    code: "1234567",
    status: "active",
    phase: "content",
    currentBlockIndex: 0,
    blockCount: 1,
    revision: 3,
    seq: 3,
    serverTime: "2026-11-03T12:00:00.000Z",
    questionOpenedAt: null,
    questionClosesAt: null,
    acceptingResponses: false,
    settings: { timeMode: "flex", trustMode: "learning" },
    currentBlock: {
      id: "55555555-5555-4555-8555-555555555555",
      kind: "content",
      layout: "title",
      design: { theme: "sunset", font: "serif", spacing: "compact" },
      textElements: [
        {
          id: "title",
          role: "title",
          text: "Authored slide title",
          region: "top_center",
          order: 0,
        },
      ],
      mediaId: null,
      mediaAlt: null,
    },
    participantCount: 2,
    responseSubmitted: false,
    responseResult: null,
    standing: null,
    finishedAt: null,
    ...overrides,
  });
}

describe("Presentation participant workspace", () => {
  it("keeps the visible and accessible brand readable on the light header before connecting", () => {
    const markup = renderToStaticMarkup(withEnglishLocale(<PresentationParticipantPage />));
    const header = markup.match(/<header\b[^>]*>([\s\S]*?)<\/header>/)?.[1];
    expect(header).not.toContain('data-inverted="true"');
    expect(header).not.toContain('style="color:white"');
    expect(header).toContain('<span class="sr-only">Polling Pops</span>');
    expect(header).toContain('class="brand-name"');
    expect(header).toContain("Display &amp; sound");
  });

  it("retains authored slide design and puts response guidance before the slide", () => {
    fixtures.nextSnapshot = snapshot();
    const markup = renderToStaticMarkup(withEnglishLocale(<PresentationParticipantPage />));
    expect(markup).toContain('data-kind="content"');
    expect(markup).toContain('data-design-theme="sunset"');
    expect(markup).toContain("Authored slide title");
    expect(markup.indexOf("No response is collected on this slide.")).toBeLessThan(
      markup.indexOf('data-layout="title"'),
    );
    expect(markup).not.toContain("Submit response");
  });

  it.each([false, true])("preserves disabled choices when the response is saved=%s", (saved) => {
    fixtures.nextSnapshot = snapshot({
      phase: saved ? "question_open" : "question_reveal",
      responseSubmitted: saved,
      currentBlock: {
        id: "55555555-5555-4555-8555-555555555555",
        kind: "question",
        question: {
          id: "66666666-6666-4666-8666-666666666666",
          type: "single_select",
          prompt: "Authored response prompt",
          choices: [
            { id: "77777777-7777-4777-8777-777777777777", label: "First authored choice" },
            { id: "88888888-8888-4888-8888-888888888888", label: "Second authored choice" },
          ],
          timeLimitSeconds: 30,
          basePoints: 100,
          confidence: "off",
          mediaId: null,
          mediaAlt: null,
        },
      },
    });
    const markup = renderToStaticMarkup(withEnglishLocale(<PresentationParticipantPage />));
    expect(markup).toContain("Authored response prompt");
    expect(markup.match(/<button[^>]*aria-pressed="false"[^>]*disabled=""/g)).toHaveLength(2);
    expect(markup).not.toContain("Submit response");
    expect(markup).toContain(
      saved ? "Response saved." : "The facilitator has closed this question.",
    );
  });

  it("shows chart values only for results disclosed for the current activity", () => {
    const blockId = "55555555-5555-4555-8555-555555555555";
    const choices = [
      { id: "77777777-7777-4777-8777-777777777777", label: "Examples" },
      { id: "88888888-8888-4888-8888-888888888888", label: "Practice" },
    ];
    const revealed = snapshot({
      phase: "question_reveal",
      currentBlock: {
        id: blockId,
        kind: "question",
        question: {
          id: "66666666-6666-4666-8666-666666666666",
          type: "poll",
          prompt: "Which activities would help?",
          choices,
          maxSelections: 2,
          timeLimitSeconds: 30,
          basePoints: 0,
          mediaId: null,
          mediaAlt: null,
        },
      },
      opinionSummary: {
        kind: "poll",
        blockId,
        maxSelections: 2,
        responseCount: 2,
        totalSelections: 3,
        choices: choices.map(({ id, label }, index) => ({
          choiceId: id,
          label,
          count: 2 - index,
          percentOfRespondents: 100 - 50 * index,
        })),
      },
    });
    fixtures.nextSnapshot = revealed;
    const results = renderToStaticMarkup(withEnglishLocale(<PresentationParticipantPage />));
    expect(results).toContain('data-opinion-result-bar="true" style="width:100%"');
    expect(results).toContain('data-opinion-result-bar="true" style="width:50%"');
    expect(results).toContain("<caption>Poll selections by choice</caption>");

    fixtures.nextSnapshot = { ...revealed, phase: "question_open", acceptingResponses: true };
    const open = renderToStaticMarkup(withEnglishLocale(<PresentationParticipantPage />));
    expect(open).toContain("Which activities would help?");
    expect(open).not.toContain("Poll results");
    expect(open).not.toContain("data-opinion-result-bar");
  });

  it("plays each fresh connected cue once across initial reads and reconnects", async () => {
    const initial = snapshot();
    const slide = (seq: number): PresentationParticipantSnapshot => ({
      ...initial,
      seq,
      revision: seq,
      currentBlock: { ...initial.currentBlock!, id: `slide-${seq}` },
    });
    const playCue = vi.spyOn(sound, "playPresentationCue").mockImplementation(() => {});
    vi.spyOn(api, "apiFetch").mockResolvedValue({ snapshot: slide(4) });
    const createController = vi.spyOn(realtime, "createPresentationRealtimeController");
    createController.mockReturnValue({
      start: vi.fn(),
      stop: vi.fn(),
      reconcile: vi.fn(),
      applySnapshot: vi.fn(),
      command: vi.fn(),
      submitResponse: vi.fn(),
      canMutate: vi.fn(),
      needsFallbackPolling: vi.fn(),
      latest: vi.fn(),
    });
    vi.stubGlobal("sessionStorage", { getItem: () => "participant-token" });
    vi.stubGlobal("window", { setInterval: vi.fn(), clearInterval: vi.fn() });
    fixtures.captureConnectionEffect = true;
    renderToStaticMarkup(withEnglishLocale(<PresentationParticipantPage />));
    const dispose = fixtures.connectionEffect?.();

    const [controller] = createController.mock.calls[0]!;
    controller.onConnectionState("connecting");
    controller.onSnapshot(initial);
    controller.onConnectionState("connected");
    controller.onSnapshot(await controller.fetchSnapshot());
    expect(playCue).not.toHaveBeenCalled();

    const live = slide(5);
    controller.onSnapshot(live);
    controller.onSnapshot({ ...live, participantCount: 4 });
    controller.onConnectionState("reconciling");
    controller.onSnapshot(slide(6));
    controller.onConnectionState("connected");
    expect(playCue.mock.calls).toEqual([["advance"]]);

    controller.onSnapshot(slide(7));
    dispose?.();
    controller.onSnapshot(slide(8));
    expect(playCue.mock.calls).toEqual([["advance"], ["advance"]]);
  });
});
