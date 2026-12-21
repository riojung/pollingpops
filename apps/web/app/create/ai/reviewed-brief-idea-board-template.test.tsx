import type { IdeaBoardHostView, RoundBrief } from "@openround/contracts";
import type * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../../../lib/api";
import { ApiClientError, AUTH_CHANGE_EVENT } from "../../../lib/api";
import {
  ReviewedBriefIdeaBoard,
  useReviewedBriefIdeaBoard,
  type SourceIdeaBoardSetupReview,
} from "./reviewed-brief-idea-board";

type EffectSlot = { deps: readonly unknown[]; cleanup: void | (() => void) };
type TestHooks = { cursor: number; slots: unknown[]; effects: (() => void)[] };
const fixture = vi.hoisted(() => ({
  hooks: null as TestHooks | null,
  request: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: fixture.replace }) }));
vi.mock("../../../lib/api", async (original) => ({
  ...(await original<typeof ApiModule>()),
  apiFetch: fixture.request,
}));
vi.mock("../../../components/locale-provider", async () => {
  const { default: messages } = await import("../../../lib/i18n/domains/idea-boards/en-CA");
  return {
    useLocale: () => ({ locale: "en-CA", t: (key: keyof typeof messages) => messages[key] }),
  };
});
vi.mock("react", async (original) => {
  const react = await original<typeof React>();
  function registerEffect(
    effect: React.EffectCallback,
    deps: readonly unknown[],
    originalEffect: typeof react.useEffect,
  ) {
    const hooks = fixture.hooks;
    if (!hooks) return originalEffect(effect, deps);
    const index = hooks.cursor++;
    const previous = hooks.slots[index] as EffectSlot | undefined;
    if (previous?.deps.every((value, i) => Object.is(value, deps[i]))) return;
    hooks.effects.push(() => {
      previous?.cleanup?.();
      hooks.slots[index] = { deps, cleanup: effect() } satisfies EffectSlot;
    });
  }
  return {
    ...react,
    useState<T>(initial: T | (() => T)) {
      const hooks = fixture.hooks;
      if (!hooks) return react.useState(initial);
      const index = hooks.cursor++;
      if (!(index in hooks.slots))
        hooks.slots[index] = typeof initial === "function" ? (initial as () => T)() : initial;
      return [
        hooks.slots[index],
        (next: T | ((current: T) => T)) => {
          hooks.slots[index] =
            typeof next === "function"
              ? (next as (current: T) => T)(hooks.slots[index] as T)
              : next;
        },
      ];
    },
    useRef<T>(initial: T) {
      const hooks = fixture.hooks;
      if (!hooks) return react.useRef(initial);
      return (hooks.slots[hooks.cursor++] ??= { current: initial });
    },
    useEffect(effect: React.EffectCallback, deps: readonly unknown[]) {
      return registerEffect(effect, deps, react.useEffect);
    },
    useLayoutEffect(effect: React.EffectCallback, deps: readonly unknown[]) {
      return registerEffect(effect, deps, react.useLayoutEffect);
    },
  };
});

const brief: RoundBrief = {
  title: "Community garden",
  objective: "Plan a resident workshop.",
  language: "en-CA",
  audience: "Residents",
  durationMinutes: 30,
  style: "Facilitated workshop",
  assumptions: [],
};
const source: SourceIdeaBoardSetupReview = {
  jobId: "dda0eeac-b357-4b33-98cc-41873e9ca029",
  proposalRevision: "a".repeat(64),
  basis: "reviewed-brief",
  suggestions: [
    { kind: "prompt", text: "Which change would help?", citations: [] },
    { kind: "agenda", text: "Compare the options first.", citations: [] },
  ],
};
const template = {
  id: "efca4c25-b4c4-4bdb-9698-9d79ebddba9e",
  title: "Private workshop",
  description: "Private template wording",
  createdAt: "2026-11-01T12:00:00.000Z",
};
const settings = {
  identityMode: "alias",
  moderationEnabled: false,
  voteBudget: 7,
  ref: { id: template.id, digest: "d".repeat(64) },
};
const saved = {
  board: {
    id: template.id,
    schemaVersion: 1,
    title: brief.title,
    description: source.suggestions[0]!.text,
    identityMode: "alias",
    moderationEnabled: false,
    voteBudget: 7,
    ideasVisible: false,
    status: "draft",
    closesAt: "2026-11-10T12:00:00.000Z",
    expiresAt: "2026-11-17T12:00:00.000Z",
    roundNumber: 1,
    revision: 0,
    participantLimit: 50,
    createdAt: "2026-11-03T12:00:00.000Z",
    groups: [],
    ideas: [],
    totalIdeas: 0,
    participantCount: 0,
    countsVisible: true,
    roundHistory: [],
    roundHistoryIdeas: [],
    facilitatorSetup: {
      source: "reviewed_brief",
      version: 1,
      language: "en-CA",
      agenda: "",
      suggestedGroups: [],
      starterIdeas: [],
    },
  } satisfies IdeaBoardHostView,
};
const props = {
  actorId: "2448a49d-2287-4e81-9413-cda294724211",
  workspaceId: "bac95b4e-416d-47ae-bfbe-b9318b7263cb",
  available: true,
  workspaceReady: true,
  onIdentityChanged: vi.fn(),
};
const scope = `expectedActorId=${props.actorId}&expectedWorkspaceId=${props.workspaceId}`;
const cleanups: (() => void)[] = [];
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function controls() {
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  const hooks: TestHooks = { cursor: 0, slots: [], effects: [] };
  cleanups.push(() => {
    for (const slot of hooks.slots) (slot as EffectSlot | undefined)?.cleanup?.();
  });
  function render(available = true) {
    hooks.cursor = 0;
    fixture.hooks = hooks;
    try {
      return useReviewedBriefIdeaBoard({ ...props, available });
    } finally {
      fixture.hooks = null;
      hooks.effects.splice(0).forEach((effect) => effect());
    }
  }
  return {
    render,
    markup: () =>
      renderToStaticMarkup(<ReviewedBriefIdeaBoard locale="en-CA" review={render().review!} />),
  };
}

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  fixture.request.mockReset();
  fixture.replace.mockReset();
  props.onIdentityChanged.mockReset();
  vi.unstubAllGlobals();
});

describe("private template settings in AI Idea Board review", () => {
  it("previews only the selected settings and freezes the exact source draft request on retry", async () => {
    fixture.request
      .mockResolvedValueOnce({ templates: [template] })
      .mockResolvedValueOnce({ settings })
      .mockRejectedValueOnce(new Error("Save response was lost"))
      .mockResolvedValueOnce(saved);
    const cut = controls();
    cut.render().openReview(brief, source);
    cut.render();
    await settle();
    expect(fixture.request).toHaveBeenNthCalledWith(
      1,
      `/v1/idea-board-templates?${scope}`,
      expect.objectContaining({ cache: "no-store" }),
    );
    cut.render().review!.select("0", true);
    cut.render().review!.template.select(template.id);
    expect(cut.render().review!.canSave).toBe(false);
    await settle();
    expect(fixture.request).toHaveBeenNthCalledWith(
      2,
      `/v1/idea-board-templates/${template.id}/settings?${scope}`,
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(cut.markup()).toContain("Private Idea Board template");
    expect(cut.markup()).toContain("Board nickname");
    expect(cut.markup()).toContain("Review ideas before publishing");
    expect(cut.markup()).toContain("Disabled");
    expect(cut.markup()).toContain("Votes per participant");
    expect(cut.markup()).toContain("<dd>7</dd>");
    expect(cut.markup()).not.toContain(template.description);
    await cut.render().review!.save();
    const body = fixture.request.mock.calls[2]?.[1].body;
    expect(JSON.parse(body)).toEqual({
      idempotencyKey: expect.any(String),
      setupContext: { userId: props.actorId, workspaceId: props.workspaceId },
      jobId: source.jobId,
      proposalRevision: source.proposalRevision,
      selection: [0],
      templateSettings: settings.ref,
    });
    await cut.render(false).review!.save();
    expect(fixture.request.mock.calls[3]?.[1].body).toBe(body);
    cut.render(false);
    expect(fixture.replace).toHaveBeenCalledWith(`/boards/${template.id}`);
  });

  it("keeps approvals and offers a new intent when the selected template is unavailable", async () => {
    fixture.request
      .mockResolvedValueOnce({ templates: [template] })
      .mockResolvedValueOnce({ settings })
      .mockRejectedValueOnce(
        new ApiClientError("Removed template", "IDEA_BOARD_TEMPLATE_SETTINGS_UNAVAILABLE", 409),
      )
      .mockResolvedValueOnce({ templates: [] })
      .mockResolvedValueOnce(saved);
    const cut = controls();
    cut.render().openReview(brief, source);
    cut.render();
    await settle();
    cut.render().review!.select("1", true);
    cut.render().review!.template.select(template.id);
    cut.render();
    await settle();
    await cut.render().review!.save();
    expect(cut.render().review!.canSave).toBe(false);
    expect(cut.render().review!.retrying).toBe(false);
    expect(cut.markup()).toContain("This Idea Board template is unavailable.");
    await settle();
    cut.render().review!.template.select("");
    expect(cut.render().review!.canSave).toBe(true);
    await cut.render().review!.save();
    const first = JSON.parse(fixture.request.mock.calls[2]?.[1].body);
    const next = JSON.parse(fixture.request.mock.calls[4]?.[1].body);
    expect(next.selection).toEqual([1]);
    expect(next.idempotencyKey).not.toBe(first.idempotencyKey);
    expect(next).not.toHaveProperty("templateSettings");
  });

  it("disables fresh save for a mismatched projection and clears it when the review is reopened", async () => {
    fixture.request
      .mockResolvedValueOnce({ templates: [template] })
      .mockResolvedValueOnce({
        settings: { ...settings, ref: { ...settings.ref, id: source.jobId } },
      })
      .mockResolvedValueOnce({ templates: [template] });
    const cut = controls();
    cut.render().openReview(brief, source);
    cut.render();
    await settle();
    cut.render().review!.select("0", true);
    cut.render().review!.template.select(template.id);
    cut.render();
    await settle();
    expect(cut.render().review!.canSave).toBe(false);
    expect(cut.markup()).not.toContain("Board nickname");
    cut.render().review!.closeReview();
    expect(cut.render().review).toBeUndefined();
    cut.render().openReview(brief, source);
    cut.render().review!.select("0", true);
    expect(cut.render().review!.canSave).toBe(true);
    expect(cut.render().review!.template.choice).toBeNull();
  });

  it("aborts in-flight template reads on auth change and never loads templates for browser previews", async () => {
    fixture.request.mockResolvedValueOnce({ templates: [template] });
    const cut = controls();
    cut.render().openReview(brief);
    expect(cut.markup()).not.toContain("Private Idea Board template");
    expect(fixture.request).not.toHaveBeenCalled();
    cut.render().review!.closeReview();
    cut.render().openReview(brief, { ...source, basis: undefined });
    cut.render();
    await settle();
    let resolveSettings: (payload: { settings: typeof settings }) => void = () => {};
    fixture.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSettings = resolve;
        }),
    );
    cut.render().review!.template.select(template.id);
    cut.render();
    window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
    const signal = fixture.request.mock.calls[1]?.[1].signal as AbortSignal;
    expect(signal.aborted).toBe(true);
    resolveSettings({ settings });
    await settle();
    expect(cut.markup()).not.toContain("Board nickname");
  });
});
