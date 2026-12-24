import type { QuizDraft } from "@openround/contracts";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import type * as ReactModule from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../../lib/api";
import { ApiClientError, AUTH_CHANGE_EVENT } from "../../lib/api";
import { PrivateTemplateGallery } from "./private-template-gallery";
import { StarterTemplatePreview } from "./starter-template-preview";

interface Hooks {
  cursor: number;
  slots: unknown[];
  effects: (() => void)[];
}
type Effect = {
  deps: ReactModule.DependencyList;
  cleanup?: () => void;
};

const mocked = vi.hoisted(() => ({
  hooks: null as Hooks | null,
  fetch: vi.fn(),
  push: vi.fn(),
  canEdit: true,
}));

vi.mock("react", async (original) => {
  const react = await original<typeof ReactModule>();
  function effect(
    run: ReactModule.EffectCallback,
    deps: ReactModule.DependencyList,
    useEffect: typeof react.useEffect,
  ) {
    if (!mocked.hooks) return useEffect(run, deps);
    const hooks = mocked.hooks;
    const index = hooks.cursor++;
    const previous = hooks.slots[index] as Effect | undefined;
    if (previous?.deps.every((value, offset) => Object.is(value, deps[offset]))) return;
    const slot: Effect = { deps };
    hooks.slots[index] = slot;
    hooks.effects.push(() => {
      previous?.cleanup?.();
      slot.cleanup = run() || undefined;
    });
  }
  return {
    ...react,
    useCallback: <T extends (...args: never[]) => unknown>(
      callback: T,
      deps: ReactModule.DependencyList,
    ) => {
      if (!mocked.hooks) return react.useCallback(callback, deps);
      const hooks = mocked.hooks;
      const index = hooks.cursor++;
      const previous = hooks.slots[index] as
        { callback: T; deps: ReactModule.DependencyList } | undefined;
      if (previous?.deps.every((value, offset) => Object.is(value, deps[offset])))
        return previous.callback;
      hooks.slots[index] = { callback, deps };
      return callback;
    },
    useRef: <T,>(initial: T) => {
      if (!mocked.hooks) return react.useRef(initial);
      const hooks = mocked.hooks;
      const index = hooks.cursor++;
      return (hooks.slots[index] ??= { current: initial });
    },
    useState: <T,>(initial: T | (() => T)) => {
      if (!mocked.hooks) return react.useState(initial);
      const hooks = mocked.hooks;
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
    useEffect: (run: ReactModule.EffectCallback, deps: ReactModule.DependencyList) =>
      effect(run, deps, react.useEffect),
    useLayoutEffect: (run: ReactModule.EffectCallback, deps: ReactModule.DependencyList) =>
      effect(run, deps, react.useLayoutEffect),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocked.push }) }));
vi.mock("../locale-provider", () => ({
  useLocale: () => ({ locale: "en-CA", t: (key: string) => key }),
}));
vi.mock("./workspace-provider", () => ({
  useWorkspace: () => ({
    canEdit: mocked.canEdit,
    creator: {
      userId: "00000000-0000-4000-8000-000000000001",
      workspaceId: "00000000-0000-4000-8000-000000000002",
    },
  }),
}));
vi.mock("../../lib/api", async (original) => ({
  ...(await original<typeof ApiModule>()),
  apiFetch: mocked.fetch,
}));

const templateId = "00000000-0000-4000-8000-000000000003";
const quizId = "00000000-0000-4000-8000-000000000004";
const draft: QuizDraft = {
  title: "Check the handoff",
  description: "Practice the shift change",
  experiencePreset: { id: "focus", version: 1 },
  questions: [
    {
      id: "00000000-0000-4000-8000-000000000005",
      type: "single_select",
      prompt: "What should the shift lead record?",
      choices: [
        { id: "00000000-0000-4000-8000-000000000006", label: "A pending issue", isCorrect: true },
        {
          id: "00000000-0000-4000-8000-000000000007",
          label: "The temperature outdoors",
          isCorrect: false,
        },
      ],
      timeLimitSeconds: 30,
      basePoints: 1000,
      purpose: "practice",
      explanation: "",
      mediaId: null,
      mediaAlt: null,
    },
  ],
};
const summary = {
  id: templateId,
  title: draft.title,
  description: draft.description,
  questionCount: draft.questions.length,
  createdAt: "2026-12-17T00:00:00.000Z",
};
const query =
  "expectedActorId=00000000-0000-4000-8000-000000000001&expectedWorkspaceId=00000000-0000-4000-8000-000000000002";
const endpoint = `/v1/round-templates/${templateId}`;

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

function mount() {
  const child = elements(PrivateTemplateGallery({ kind: "round" })).find(
    ({ props }) => "actorId" in props,
  );
  if (!child) throw new Error("Expected the authorized catalog");
  const Catalog = child.type as (props: Record<string, unknown>) => ReactNode;
  const props = child.props;
  const hooks: Hooks = { cursor: 0, slots: [], effects: [] };
  function render() {
    hooks.cursor = 0;
    mocked.hooks = hooks;
    let tree: ReactNode;
    try {
      tree = Catalog(props);
    } finally {
      mocked.hooks = null;
    }
    hooks.effects.splice(0).forEach((run) => run());
    return tree;
  }
  function dialog() {
    const preview = elements(render()).find(({ type }) => type === StarterTemplatePreview);
    if (!preview) throw new Error("Expected a template preview");
    return preview.props as unknown as React.ComponentProps<typeof StarterTemplatePreview>;
  }
  async function preview() {
    const trigger = elements(render()).find(({ type }) => type === "button");
    if (!trigger) throw new Error("Expected a template preview button");
    await (trigger.props.onClick as () => Promise<void>)();
    return dialog();
  }
  return { render, dialog, preview };
}

beforeEach(() => {
  mocked.canEdit = true;
  mocked.push.mockReset();
  mocked.fetch
    .mockReset()
    .mockResolvedValueOnce({ templates: [summary] })
    .mockResolvedValueOnce({ template: { ...summary, draft } });
  const values = new Map<string, string>();
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      sessionStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
        key: (index: number) => [...values.keys()][index] ?? null,
        get length() {
          return values.size;
        },
      },
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("private Round template gallery", () => {
  it("previews saved questions and an experience, and retries unchanged edited defaults", async () => {
    mocked.fetch
      .mockRejectedValueOnce(new Error("connection lost"))
      .mockResolvedValueOnce({ quiz: { id: quizId } });
    const view = mount();
    view.render();
    await Promise.resolve();
    const first = await view.preview();
    const markup = renderToStaticMarkup(<StarterTemplatePreview {...first} />);
    expect(markup).toContain("What should the shift lead record?");
    expect(markup).toContain("A pending issue");
    expect(markup).toContain("live.experience.preset.focus.name");
    expect(mocked.fetch).toHaveBeenNthCalledWith(
      1,
      `/v1/round-templates?${query}`,
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(mocked.fetch).toHaveBeenNthCalledWith(
      2,
      `${endpoint}?${query}`,
      expect.objectContaining({ cache: "no-store" }),
    );
    const title = elements(first.metadata).find(({ type }) => type === "input");
    (title?.props.onChange as (event: unknown) => void)({ target: { value: "A fresh handoff" } });
    view.dialog().onUse?.();
    await Promise.resolve();
    const retry = view.dialog();
    expect(retry.useLabel).toBe("Retry creating draft");
    expect(elements(retry.metadata).find(({ type }) => type === "input")?.props.disabled).toBe(
      true,
    );
    retry.onUse?.();
    await Promise.resolve();
    const copyCalls = mocked.fetch.mock.calls.slice(2);
    expect(copyCalls.map(([path]) => path)).toEqual([
      `${endpoint}/use?${query}`,
      `${endpoint}/use?${query}`,
    ]);
    expect(copyCalls[0]?.[1].body).toEqual(copyCalls[1]?.[1].body);
    expect(JSON.parse(copyCalls[0]?.[1].body)).toEqual({
      requestId: expect.any(String),
      title: "A fresh handoff",
      description: draft.description,
    });
    expect(mocked.push).toHaveBeenCalledExactlyOnceWith(`/quiz/${quizId}`);
  });

  it("ignores a late successful copy after the session changes", async () => {
    let complete: (value: unknown) => void = () => {};
    mocked.fetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const view = mount();
    view.render();
    await Promise.resolve();
    (await view.preview()).onUse?.();
    window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
    complete({ quiz: { id: quizId } });
    await Promise.resolve();
    expect(mocked.push).not.toHaveBeenCalled();
    const markup = renderToStaticMarkup(view.render());
    expect(markup).toContain("unavailable with your current workspace access");
    expect(markup).not.toContain(draft.title);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("recovers an edited copy intent after remounting the catalog", async () => {
    mocked.fetch
      .mockRejectedValueOnce(new Error("connection lost"))
      .mockResolvedValueOnce({ templates: [summary] })
      .mockResolvedValueOnce({ template: { ...summary, draft } })
      .mockResolvedValueOnce({ quiz: { id: quizId } });
    const view = mount();
    view.render();
    await Promise.resolve();
    const first = await view.preview();
    const input = elements(first.metadata).find(({ type }) => type === "input")!;
    (input.props.onChange as (event: unknown) => void)({ target: { value: "A fresh handoff" } });
    view.dialog().onUse?.();
    await Promise.resolve();
    const sent = mocked.fetch.mock.calls[2]?.[1].body;

    const remounted = mount();
    remounted.render();
    await Promise.resolve();
    const retry = await remounted.preview();
    expect(retry.useLabel).toBe("Retry creating draft");
    expect(elements(retry.metadata).find(({ type }) => type === "input")?.props.value).toBe(
      "A fresh handoff",
    );
    retry.onUse?.();
    await Promise.resolve();
    expect(mocked.fetch.mock.calls[5]?.[1].body).toBe(sent);
    expect(mocked.push).toHaveBeenCalledExactlyOnceWith(`/quiz/${quizId}`);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("retires a rejected attempt and restores template controls", async () => {
    mocked.fetch
      .mockRejectedValueOnce(new ApiClientError("Unavailable", "ROUND_EXPERIENCE_UNAVAILABLE", 403))
      .mockResolvedValueOnce({ template: { ...summary, draft } });
    const view = mount();
    view.render();
    await Promise.resolve();
    (await view.preview()).onUse?.();
    await Promise.resolve();

    const rejected = view.dialog();
    expect(renderToStaticMarkup(<StarterTemplatePreview {...rejected} />)).toContain(
      "This template is unavailable for creating a draft.",
    );
    expect(elements(rejected.metadata).find(({ type }) => type === "input")?.props.disabled).toBe(
      false,
    );
    expect(
      elements(rejected.actionNotice).some(({ props }) => props.children === "Remove template"),
    ).toBe(true);
    expect(window.sessionStorage.length).toBe(0);
    rejected.onClose();
    const reopened = await view.preview();
    expect(reopened.useLabel).toBe("Create Round draft");
  });

  it("removes a template only after confirmation", async () => {
    mocked.fetch.mockResolvedValueOnce(undefined);
    const view = mount();
    view.render();
    await Promise.resolve();
    const first = await view.preview();
    const remove = elements(first.actionNotice).find(({ type }) => type === "button");
    (remove?.props.onClick as () => void)();
    expect(mocked.fetch).toHaveBeenCalledTimes(2);
    const confirmation = elements(view.dialog().actionNotice).find(
      ({ props }) => props.children === "Remove template",
    );
    (confirmation?.props.onClick as () => void)();
    await Promise.resolve();
    expect(mocked.fetch).toHaveBeenLastCalledWith(
      `${endpoint}?${query}`,
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(renderToStaticMarkup(view.render())).toContain("Template removed.");
  });
});
