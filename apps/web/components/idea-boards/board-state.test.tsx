import { isValidElement, type ReactElement, type ReactNode } from "react";
import type * as ReactModule from "react";
import type * as IdeaBoardClientModule from "../../lib/idea-board-client";
import type * as CanvasClientModule from "../canvas-boards/canvas-client";
import type * as WorkshopCanvasClientModule from "../canvas-boards/workshop-canvas-client";
import type { BoardLaunchUnavailableReason, IdeaBoardGuestView } from "@openround/contracts";
import {
  CANVAS_SCHEMA_VERSION,
  CanvasBoardGuestViewSchema,
  IdeaBoardCanvasSchema,
} from "@openround/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "../../lib/api";
import { boardFixture, boardGuestFixture, boardId } from "../../test-utils/idea-board";
import english from "../../lib/i18n/domains/idea-boards/en-CA";
import { BoardHost } from "./board-host";
import { IdeaBoardSetupEditor } from "./idea-board-setup-editor";
import { BoardGuest } from "./board-guest";
import { CanvasTemplateBrowserDialog } from "./canvas-template-library";
import { emptyIdeaDraft, IdeaComposer, type IdeaDraft } from "./idea-composer";
import { IdeaBoardIdeas } from "./idea-list";
import {
  PublishedWorkshopCanvas,
  WorkshopCanvasLauncher,
  type WorkshopCanvasAttempt,
} from "../canvas-boards/workshop-canvas-bridge";
import { WorkshopLayoutDialog } from "../canvas-boards/workshop-layout-dialog";
import { IdeaCanvasComposer } from "./idea-canvas-composer";

interface Hooks {
  cursor: number;
  slots: unknown[];
  effects: ReactModule.EffectCallback[];
}
const fixtures = vi.hoisted(() => ({
  hooks: null as Hooks | null,
  hostRead: vi.fn(),
  updateSetup: vi.fn(),
  hostActor: "user",
  hostWorkspace: "workspace",
  hostCanEdit: true,
  publicRead: vi.fn(),
  guestRead: vi.fn(),
  command: vi.fn(),
  refreshAccount: vi.fn(),
  submitIdea: vi.fn(),
  submitVotes: vi.fn(),
  uploadImage: vi.fn(),
  readAttachedCanvas: vi.fn(),
  listWorkshopCanvasLayouts: vi.fn(),
  readWorkshopCanvasLayout: vi.fn(),
  createAttachedCanvas: vi.fn(),
  navigate: vi.fn(),
  canvasLaunchUnavailable: undefined as BoardLaunchUnavailableReason | undefined,
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof ReactModule>();
  return {
    ...react,
    useId: () => {
      if (!fixtures.hooks) return react.useId();
      return `test-control-${fixtures.hooks.cursor++}`;
    },
    useCallback: <T extends (...args: never[]) => unknown>(
      callback: T,
      dependencies: ReactModule.DependencyList,
    ) => (fixtures.hooks ? callback : react.useCallback(callback, dependencies)),
    useState: <T,>(initial: T | (() => T)) => {
      if (!fixtures.hooks) return react.useState(initial);
      const hooks = fixtures.hooks;
      const index = hooks.cursor++;
      if (!(index in hooks.slots))
        hooks.slots[index] = typeof initial === "function" ? (initial as () => T)() : initial;
      return [
        hooks.slots[index] as T,
        (next: T | ((value: T) => T)) => {
          hooks.slots[index] =
            typeof next === "function" ? (next as (value: T) => T)(hooks.slots[index] as T) : next;
        },
      ];
    },
    useRef: <T,>(initial: T) => {
      if (!fixtures.hooks) return react.useRef(initial);
      const hooks = fixtures.hooks;
      const index = hooks.cursor++;
      if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
      return hooks.slots[index];
    },
    useEffect: (effect: ReactModule.EffectCallback) => {
      if (fixtures.hooks) fixtures.hooks.effects.push(effect);
      else react.useEffect(effect);
    },
    useLayoutEffect: (effect: ReactModule.EffectCallback) => {
      if (fixtures.hooks) fixtures.hooks.effects.push(effect);
      else react.useLayoutEffect(effect);
    },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: fixtures.navigate }) }));
vi.mock("../locale-provider", () => ({
  useLocale: () => ({
    locale: "en-CA",
    t: (key: keyof typeof english, values: Record<string, string | number> = {}) =>
      (english[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) =>
        String(values[name] ?? `{${name}}`),
      ),
  }),
}));
vi.mock("../workspace/workspace-provider", () => ({
  useWorkspace: () => ({
    creator: { userId: fixtures.hostActor, workspaceId: fixtures.hostWorkspace, role: "owner" },
    canEdit: fixtures.hostCanEdit,
    refreshAccount: fixtures.refreshAccount,
    productFeatures: {
      canvasBoards: true,
      canvasBoardsLaunchUnavailableReason: fixtures.canvasLaunchUnavailable,
    },
  }),
}));
vi.mock("../workspace/workspace-shell", () => ({
  WorkspaceShell: ({ children, actions }: { children: ReactNode; actions?: ReactNode }) => (
    <main>
      {actions}
      {children}
    </main>
  ),
}));
vi.mock("../brand", () => ({ Brand: () => <span>Polling Pops</span> }));
vi.mock("../../lib/idea-board-client", async (importOriginal) => ({
  ...(await importOriginal<typeof IdeaBoardClientModule>()),
  fetchIdeaBoard: fixtures.hostRead,
  updateIdeaBoardSetup: fixtures.updateSetup,
  fetchPublicIdeaBoard: fixtures.publicRead,
  fetchGuestIdeaBoard: fixtures.guestRead,
  commandIdeaBoard: fixtures.command,
  submitBoardIdea: fixtures.submitIdea,
  submitBoardVotes: fixtures.submitVotes,
  uploadIdeaBoardImage: fixtures.uploadImage,
}));
vi.mock("../canvas-boards/workshop-canvas-client", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkshopCanvasClientModule>()),
  readWorkshopCanvas: fixtures.readAttachedCanvas,
  listWorkshopCanvasLayouts: fixtures.listWorkshopCanvasLayouts,
  readWorkshopCanvasLayout: fixtures.readWorkshopCanvasLayout,
}));
vi.mock("../canvas-boards/canvas-client", async (importOriginal) => ({
  ...(await importOriginal<typeof CanvasClientModule>()),
  createCanvasWithOutcome: fixtures.createAttachedCanvas,
}));

function harness(render: () => ReactNode) {
  const hooks: Hooks = { cursor: 0, slots: [], effects: [] };
  let tree: ReactNode;
  const cleanup: Array<() => void> = [];
  return {
    render() {
      hooks.cursor = 0;
      hooks.effects = [];
      fixtures.hooks = hooks;
      try {
        tree = render();
      } finally {
        fixtures.hooks = null;
      }
      return renderToStaticMarkup(tree);
    },
    mount() {
      for (const effect of hooks.effects) {
        const result = effect();
        if (result) cleanup.push(result);
      }
    },
    find(predicate: (element: ReactElement<Record<string, unknown>>) => boolean) {
      function visit(node: ReactNode): ReactElement<Record<string, unknown>> | undefined {
        if (Array.isArray(node)) {
          for (const child of node) {
            const found = visit(child);
            if (found) return found;
          }
          return;
        }
        if (!isValidElement<Record<string, unknown>>(node)) return;
        return predicate(node)
          ? node
          : (visit(node.props.children as ReactNode) ?? visit(node.props.actions as ReactNode));
      }
      const result = visit(tree);
      if (!result) throw new Error("Control missing");
      return result;
    },
    unmount() {
      cleanup.forEach((effect) => effect());
    },
  };
}
async function settle() {
  for (let index = 0; index < 10; index++) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  fixtures.canvasLaunchUnavailable = undefined;
  fixtures.hostActor = "00000000-0000-4000-8000-000000000032";
  fixtures.hostWorkspace = "00000000-0000-4000-8000-000000000042";
  fixtures.hostCanEdit = true;
  vi.stubGlobal("window", {
    location: { origin: "http://localhost" },
    localStorage: { getItem: () => "ab".repeat(32) },
  });
});
afterEach(() => {
  fixtures.hooks = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("idea board async state", () => {
  const plannedBoard = {
    ...boardFixture,
    status: "draft" as const,
    facilitatorSetup: {
      source: "reviewed_brief" as const,
      version: 1 as const,
      language: "en-CA" as const,
      agenda: "Facilitator-only warm-up",
      suggestedGroups: ["Capacity"],
      starterIdeas: ["Trial a shared calendar"],
    },
  };

  function setupEditor(host: ReturnType<typeof harness>) {
    return host.find((element) => element.type === IdeaBoardSetupEditor).props as Parameters<
      typeof IdeaBoardSetupEditor
    >[0];
  }

  function openCollection(host: ReturnType<typeof harness>) {
    return host.find(
      (element) =>
        element.type === "button" && element.props.children === english["boards.collect"],
    ).props as { disabled: boolean; onClick: () => void };
  }

  it("allows template reuse from a retained Board but blocks unsaved draft setup", async () => {
    fixtures.hostRead.mockResolvedValue(plannedBoard);
    fixtures.readAttachedCanvas.mockRejectedValue(new ApiClientError("Missing", "NOT_FOUND", 404));
    const host = harness(() => BoardHost({ id: boardId }));
    host.render();
    host.mount();
    await settle();

    const saveControl = (markup: string) =>
      markup.match(/<button[^>]*>Save as private template<\/button>/)?.[0];
    expect(saveControl(host.render())).toBeDefined();
    expect(saveControl(host.render())).not.toContain("disabled");
    const editor = setupEditor(host);
    editor.onChange({ ...editor.fields, title: "Unsaved title" });
    expect(saveControl(host.render())).toContain("disabled");
    editor.onDiscard();
    expect(saveControl(host.render())).not.toContain("disabled");
    fixtures.hostCanEdit = false;
    expect(saveControl(host.render())).toBeUndefined();
    host.unmount();
  });

  it("identifies the private template origin in a remixed draft setup", async () => {
    fixtures.hostRead.mockResolvedValue({
      ...plannedBoard,
      facilitatorSetup: {
        ...plannedBoard.facilitatorSetup,
        language: undefined,
        source: "private_template",
      },
    });
    const host = harness(() => BoardHost({ id: boardId }));
    host.render();
    host.mount();
    await settle();
    const markup = host.render();
    expect(markup).toContain("This setup came from a private Idea Board template.");
    expect(markup).toContain("Save draft setup");
    expect(setupEditor(host).editable).toBe(true);
    host.unmount();
  });

  it("keeps draft edits private across a same-workspace actor or permission change", async () => {
    fixtures.hostRead.mockResolvedValue(plannedBoard);
    const host = harness(() => BoardHost({ id: boardId }));
    host.render();
    host.mount();
    await settle();
    expect(host.render()).toContain("Facilitator-only warm-up");
    const editor = () =>
      host.find((element) => element.type === IdeaBoardSetupEditor).props as unknown as Parameters<
        typeof IdeaBoardSetupEditor
      >[0];
    editor().onChange({ ...editor().fields, title: "A private local edit" });
    host.render();
    let finish: (result: { board: typeof plannedBoard }) => void = () => undefined;
    fixtures.updateSetup.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const save = editor().onSave();
    fixtures.hostCanEdit = false;
    expect(host.render()).not.toContain("Facilitator-only warm-up");
    fixtures.hostCanEdit = true;
    fixtures.hostActor = "00000000-0000-4000-8000-000000000033";
    expect(host.render()).not.toContain("Facilitator-only warm-up");
    finish({ board: { ...plannedBoard, title: "A private local edit", revision: 2 } });
    await save;
    expect(host.render()).not.toContain("A private local edit");
    expect(fixtures.updateSetup).toHaveBeenCalledTimes(1);
    host.unmount();
  });

  it("shows private planning read-only after opening collection and keeps voting controls available", async () => {
    fixtures.hostRead.mockResolvedValue({ ...plannedBoard, status: "collecting" });
    const host = harness(() => BoardHost({ id: boardId }));
    host.render();
    host.mount();
    await settle();
    const html = host.render();
    expect(html).toContain("Facilitator-only warm-up");
    expect(html).toContain("Trial a shared calendar");
    expect(html).toContain("Save as private template");
    expect(html).toContain(english["boards.startVoting"]);
    expect(html).not.toContain("Save draft setup");
    host.unmount();
  });

  it("freezes an uncertain setup write and retries the exact original after polling a saved result", async () => {
    fixtures.hostRead.mockResolvedValue(plannedBoard);
    const host = harness(() => BoardHost({ id: boardId }));
    host.render();
    host.mount();
    await settle();
    host.render();
    const editor = () =>
      host.find((element) => element.type === IdeaBoardSetupEditor).props as unknown as Parameters<
        typeof IdeaBoardSetupEditor
      >[0];
    const edited = { ...editor().fields, title: "Reviewed workshop name" };
    editor().onChange(edited);
    host.render();
    fixtures.updateSetup.mockRejectedValueOnce(new TypeError("Connection interrupted"));
    await editor().onSave();
    host.render();
    const original = fixtures.updateSetup.mock.calls[0]![1];
    expect(original).toMatchObject({
      expectedRevision: plannedBoard.revision,
      title: edited.title,
      setupContext: { userId: fixtures.hostActor, workspaceId: fixtures.hostWorkspace },
    });
    expect(editor().phase).toBe("uncertain");
    const saved = { ...plannedBoard, title: edited.title, revision: 2 };
    fixtures.hostRead.mockResolvedValue(saved);
    await vi.advanceTimersByTimeAsync(5_000);
    fixtures.updateSetup.mockResolvedValueOnce({ board: saved });
    host.render();
    await editor().onSave();
    expect(fixtures.updateSetup.mock.calls[1]![1]).toEqual(original);
    expect(host.render()).toContain("Draft setup saved.");
    host.unmount();
  });

  it("stops waiting for a stalled setup save and retries the original intent with a fresh deadline", async () => {
    fixtures.hostRead.mockResolvedValue(plannedBoard);
    const host = harness(() => BoardHost({ id: boardId }));
    host.render();
    host.mount();
    await settle();
    host.render();
    const fields = { ...setupEditor(host).fields, title: "Reviewed workshop name" };
    setupEditor(host).onChange(fields);
    host.render();
    let finishOriginal: (result: { board: typeof plannedBoard }) => void = () => undefined;
    fixtures.updateSetup.mockReturnValueOnce(
      new Promise((resolve) => {
        finishOriginal = resolve;
      }),
    );
    const save = setupEditor(host).onSave();
    const [, original, originalSignal] = fixtures.updateSetup.mock.calls[0]!;
    const saved = { ...plannedBoard, title: fields.title, revision: 2 };
    fixtures.hostRead.mockResolvedValue(saved);

    await vi.advanceTimersByTimeAsync(14_999);
    host.render();
    expect(setupEditor(host).phase).toBe("saving");
    expect(originalSignal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(host.render()).toContain("Retry saving setup");
    expect(originalSignal.aborted).toBe(true);
    expect(setupEditor(host).fields).toEqual(fields);
    expect(openCollection(host).disabled).toBe(true);
    await save;

    let finishRetry: (result: { board: typeof plannedBoard }) => void = () => undefined;
    fixtures.updateSetup.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRetry = resolve;
      }),
    );
    const retry = setupEditor(host).onSave();
    const [, retried, retrySignal] = fixtures.updateSetup.mock.calls[1]!;
    expect(retried).toBe(original);
    expect(retrySignal.aborted).toBe(false);
    finishOriginal({ board: { ...saved, title: "Late response" } });
    await vi.advanceTimersByTimeAsync(14_999);
    host.render();
    expect(setupEditor(host).phase).toBe("saving");
    expect(setupEditor(host).fields).toEqual(fields);
    expect(retrySignal.aborted).toBe(false);
    finishRetry({ board: saved });
    await retry;
    await vi.advanceTimersByTimeAsync(1);
    expect(host.render()).toContain("Draft setup saved.");
    expect(retrySignal.aborted).toBe(false);
    host.unmount();
  });

  it("cancels a setup PATCH on unmount without putting it in the retry state", async () => {
    fixtures.hostRead.mockResolvedValue(plannedBoard);
    const host = harness(() => BoardHost({ id: boardId }));
    host.render();
    host.mount();
    await settle();
    host.render();
    setupEditor(host).onChange({ ...setupEditor(host).fields, title: "Edited title" });
    host.render();
    fixtures.updateSetup.mockReturnValueOnce(new Promise(() => undefined));
    const save = setupEditor(host).onSave();
    const signal = fixtures.updateSetup.mock.calls[0]![2] as AbortSignal;
    host.unmount();
    await settle();
    expect(signal.aborted).toBe(true);
    expect(host.render()).not.toContain("Retry saving setup");
    expect(vi.getTimerCount()).toBe(0);
    await save;
  });

  it("blocks opening collection until dirty setup edits are saved", async () => {
    fixtures.hostRead.mockResolvedValue(plannedBoard);
    const host = harness(() => BoardHost({ id: boardId }));
    host.render();
    host.mount();
    await settle();
    host.render();
    expect(openCollection(host).disabled).toBe(false);
    const fields = { ...setupEditor(host).fields, title: "Edited title" };
    setupEditor(host).onChange(fields);
    expect(host.render()).toContain(
      "Save or discard your setup changes before opening collection.",
    );
    expect(openCollection(host).disabled).toBe(true);
    openCollection(host).onClick();
    await settle();
    expect(fixtures.command).not.toHaveBeenCalled();

    const saved = { ...plannedBoard, title: fields.title, revision: 2 };
    fixtures.updateSetup.mockResolvedValueOnce({ board: saved });
    await setupEditor(host).onSave();
    host.render();
    expect(openCollection(host).disabled).toBe(false);
    fixtures.command.mockResolvedValueOnce({ ...saved, status: "collecting", revision: 3 });
    openCollection(host).onClick();
    await settle();
    expect(fixtures.command).toHaveBeenCalledWith(
      boardId,
      expect.objectContaining({
        expectedRevision: 2,
        command: { type: "collect", roundNumber: 1 },
      }),
      expect.any(AbortSignal),
    );
    host.unmount();
  });

  it("allows collection after restoring the saved fields or explicitly discarding setup edits", async () => {
    fixtures.hostRead.mockResolvedValue(plannedBoard);
    const host = harness(() => BoardHost({ id: boardId }));
    host.render();
    host.mount();
    await settle();
    host.render();
    const saved = setupEditor(host).fields;
    setupEditor(host).onChange({
      ...saved,
      notes: { ...saved.notes, suggestedGroups: ["Capacity", "New group", ""] },
    });
    host.render();
    expect(openCollection(host).disabled).toBe(true);
    setupEditor(host).onChange({
      ...saved,
      notes: { ...saved.notes, suggestedGroups: ["Capacity", "", ""] },
    });
    host.render();
    expect(openCollection(host).disabled).toBe(false);

    setupEditor(host).onChange({ ...saved, title: "Discarded title" });
    host.render();
    const form = harness(() => IdeaBoardSetupEditor(setupEditor(host)));
    form.render();
    const discard = form.find(
      (element) => element.type === "button" && element.props.children === "Discard setup changes",
    );
    (discard.props.onClick as () => void)();
    host.render();
    expect(setupEditor(host).fields).toEqual(saved);
    expect(openCollection(host).disabled).toBe(false);
    expect(fixtures.updateSetup).not.toHaveBeenCalled();
    expect(fixtures.command).not.toHaveBeenCalled();
    host.unmount();
  });

  it("preserves typed setup during a revision conflict until the facilitator loads the saved draft", async () => {
    fixtures.hostRead.mockResolvedValue(plannedBoard);
    const host = harness(() => BoardHost({ id: boardId }));
    host.render();
    host.mount();
    await settle();
    host.render();
    const editor = () =>
      host.find((element) => element.type === IdeaBoardSetupEditor).props as unknown as Parameters<
        typeof IdeaBoardSetupEditor
      >[0];
    const edited = { ...editor().fields, title: "My unsaved workshop name" };
    editor().onChange(edited);
    host.render();
    fixtures.hostRead.mockResolvedValue({
      ...plannedBoard,
      title: "Another saved title",
      revision: 2,
    });
    fixtures.updateSetup.mockRejectedValueOnce(new ApiClientError("Changed", "STALE_DRAFT", 409));
    await editor().onSave();
    expect(host.render()).toContain("Load saved setup");
    expect(editor().fields.title).toBe(edited.title);
    await editor().onSave();
    expect(fixtures.updateSetup).toHaveBeenCalledTimes(1);
    await editor().onReload();
    host.render();
    expect(editor().fields.title).toBe("Another saved title");
    host.unmount();
  });

  it("defaults desktop participation open, keeps its draft mounted, and respects explicit collapse", async () => {
    Object.assign(window, { innerWidth: 1280, matchMedia: () => ({ matches: true }) });
    fixtures.publicRead.mockResolvedValue(boardFixture);
    fixtures.guestRead.mockResolvedValue(boardGuestFixture);
    const view = harness(() => BoardGuest({ id: boardId }));
    view.render();
    view.mount();
    await settle();
    view.render();
    const draft = { ...emptyIdeaDraft(), body: "Private draft that survives closing the panel" };
    (
      view.find((element) => element.type === IdeaComposer).props.onChange as (
        draft: IdeaDraft,
      ) => void
    )(draft);
    view.render();
    const availability = view.find((element) => element.type === PublishedWorkshopCanvas).props
      .onAvailabilityChange as (available: boolean) => void;
    availability(true);
    view.render();
    expect(view.find((element) => element.type === "main").props["data-canvas"]).toBe(true);
    expect(view.find((element) => element.type === "aside").props.hidden).toBe(false);
    const trigger = view.find(
      (element) =>
        element.type === "button" &&
        element.props["aria-label"] ===
          "Your participation Submit idea — Close participation panel",
    );
    const focus = vi.fn();
    (trigger.props.ref as { current: unknown }).current = { focus };
    expect(view.find((element) => element.type === IdeaComposer).props.value).toEqual(draft);
    (
      view.find(
        (element) =>
          element.type === "button" &&
          element.props["aria-label"] ===
            "Your participation Submit idea — Close participation panel",
      ).props.onClick as () => void
    )();
    view.render();
    expect(view.find((element) => element.type === "aside").props.hidden).toBe(true);
    expect(view.render()).toContain("Continue your idea");
    expect(focus).toHaveBeenCalledOnce();
    expect(fixtures.submitIdea).not.toHaveBeenCalled();
    availability(false);
    view.render();
    availability(true);
    view.render();
    expect(view.find((element) => element.type === "aside").props.hidden).toBe(true);
    const open = view.find(
      (element) =>
        element.type === "button" && element.props["aria-label"] === "Continue your idea",
    );
    (open.props.onClick as () => void)();
    view.render();
    expect(() => view.find((element) => element.type === IdeaComposer)).toThrow("Control missing");
    const renderCanvas = view.find((element) => element.type === PublishedWorkshopCanvas).props
      .renderCanvas as (context: unknown) => ReactElement<Record<string, unknown>>;
    const composer = renderCanvas({
      board: CanvasBoardGuestViewSchema.parse({
        schemaVersion: 4,
        id: boardId,
        sourceBoardId: boardId,
        canvasSeq: 1,
        status: "active",
        objects: [],
        sourceBoard: boardGuestFixture.board,
      }),
      onInteract: vi.fn(),
    });
    expect(composer.type).toBe(IdeaCanvasComposer);
    expect(composer.props.value).toEqual(draft);
    (composer.props.onClose as () => void)();
    expect(view.render()).toContain("Continue your idea");
    view.unmount();
  });
  it("submits the final private canvas atomically and retries its exact intent inside the editor", async () => {
    fixtures.publicRead.mockResolvedValue(boardFixture);
    fixtures.guestRead.mockResolvedValue(boardGuestFixture);
    let rejectSubmission!: (error: unknown) => void;
    fixtures.submitIdea
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectSubmission = reject;
          }),
      )
      .mockResolvedValueOnce(boardGuestFixture);
    const view = harness(() => BoardGuest({ id: boardId }));
    view.render();
    view.mount();
    await settle();
    view.render();
    (
      view.find((element) => element.type === PublishedWorkshopCanvas).props
        .onAvailabilityChange as (value: boolean) => void
    )(true);
    view.render();
    (
      view.find(
        (element) => element.type === "button" && element.props["aria-label"] === "Create an idea",
      ).props.onClick as () => void
    )();
    view.render();
    const currentComposer = () => {
      const renderCanvas = view.find((element) => element.type === PublishedWorkshopCanvas).props
        .renderCanvas as (context: unknown) => ReactElement<Record<string, unknown>>;
      return renderCanvas({
        board: CanvasBoardGuestViewSchema.parse({
          schemaVersion: 4,
          id: boardId,
          sourceBoardId: boardId,
          canvasSeq: 1,
          status: "active",
          objects: [],
          sourceBoard: boardGuestFixture.board,
        }),
        onInteract: vi.fn(),
      });
    };
    const composer = currentComposer();
    const canvas = IdeaBoardCanvasSchema.parse({
      schemaVersion: 1,
      x: 400,
      y: 300,
      width: 200,
      height: 160,
      objects: [
        {
          id: "00000000-0000-4000-8000-000000000033",
          type: "sticky",
          x: 0,
          y: 0,
          width: 200,
          height: 160,
          text: "Fresh visual idea",
        },
      ],
    });
    const finalDraft = { ...emptyIdeaDraft(), body: "Fresh composition title", canvas };
    (composer.props.onChange as (value: IdeaDraft) => void)(finalDraft);
    (composer.props.onSubmit as (value: IdeaDraft) => void)(finalDraft);
    expect(fixtures.submitIdea).toHaveBeenCalledOnce();
    expect(fixtures.submitIdea.mock.calls[0]![2]).toMatchObject({
      body: finalDraft.body,
      canvas,
      roundNumber: 1,
    });
    expect(fixtures.submitIdea.mock.calls[0]![2].canvas).not.toBe(canvas);
    expect(fixtures.submitIdea.mock.calls[0]![2].canvas.objects).not.toBe(canvas.objects);
    const expectedInput = structuredClone(fixtures.submitIdea.mock.calls[0]![2]);
    view.render();
    expect(currentComposer().props).toMatchObject({
      disabled: true,
      collectionClosed: false,
      submitting: true,
    });
    rejectSubmission(new ApiClientError("Try again", "INTERNAL_ERROR", 503));
    await settle();
    view.render();
    const retryComposer = currentComposer();
    expect(retryComposer.props).toMatchObject({
      disabled: true,
      collectionClosed: false,
      submitting: false,
      submissionError: english["boards.error"],
    });
    expect(retryComposer.props.value).toEqual(finalDraft);
    (retryComposer.props.onRetry as () => void)();
    await settle();
    expect(fixtures.submitIdea.mock.calls[1]![2]).toEqual(expectedInput);
    expect(view.render()).toContain(english["boards.submitted"]);
    view.unmount();
  });
  it("keeps focused mobile intake visible when the first published canvas arrives", async () => {
    Object.assign(window, { innerWidth: 390, matchMedia: () => ({ matches: false }) });
    const input = { value: "An idea being composed" };
    vi.stubGlobal("document", { activeElement: input });
    fixtures.publicRead.mockResolvedValue(boardFixture);
    fixtures.guestRead.mockResolvedValue(boardGuestFixture);
    const view = harness(() => BoardGuest({ id: boardId }));
    view.render();
    view.mount();
    await settle();
    view.render();
    (view.find((element) => element.type === "aside").props.ref as { current: unknown }).current = {
      contains: (node: unknown) => node === input,
    };
    (
      view.find((element) => element.type === PublishedWorkshopCanvas).props
        .onAvailabilityChange as (available: boolean) => void
    )(true);
    view.render();
    expect(view.find((element) => element.type === "aside").props.hidden).toBe(false);
    expect(view.find((element) => element.type === "aside").props.inert).toBe(false);
    expect(document.activeElement).toBe(input);
    view.unmount();
  });
  it("offers a visible named participation action and phase cue when mobile intake starts collapsed", async () => {
    Object.assign(window, { innerWidth: 320, matchMedia: () => ({ matches: false }) });
    fixtures.publicRead.mockResolvedValue(boardFixture);
    fixtures.guestRead.mockResolvedValue(boardGuestFixture);
    const view = harness(() => BoardGuest({ id: boardId }));
    view.render();
    view.mount();
    await settle();
    view.render();
    (
      view.find((element) => element.type === PublishedWorkshopCanvas).props
        .onAvailabilityChange as (available: boolean) => void
    )(true);
    view.render();
    expect(view.find((element) => element.type === "aside").props.hidden).toBe(true);
    const trigger = view.find(
      (element) =>
        element.type === "button" &&
        element.props["aria-label"] === "Your participation Submit idea — Open participation panel",
    );
    const markup = renderToStaticMarkup(trigger);
    expect(markup).toContain("Your participation");
    expect(markup).toContain("Submit idea");
    expect(trigger.props["aria-expanded"]).toBe(false);
    (trigger.props.onClick as () => void)();
    view.render();
    expect(view.find((element) => element.type === "aside").props.hidden).toBe(false);
    view.unmount();
  });
  it.each([
    { name: "a server failure", failure: new ApiClientError("Try again", "INTERNAL_ERROR", 503) },
    { name: "an unknown network outcome", failure: new TypeError("Connection lost") },
  ])("retries the original rich idea snapshot after $name", async ({ failure }) => {
    fixtures.publicRead.mockResolvedValue(boardFixture);
    fixtures.guestRead.mockResolvedValue(boardGuestFixture);
    let rejectSubmission!: (error: unknown) => void;
    fixtures.submitIdea
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectSubmission = reject;
          }),
      )
      .mockResolvedValueOnce(boardGuestFixture);
    const imageId = "00000000-0000-4000-8000-000000000010";
    const draft: IdeaDraft = {
      body: "  Explain the rich idea  ",
      attachments: [{ mediaId: imageId, alt: "An already uploaded diagram" }],
      links: [
        { url: "https://example.com/post", label: "A useful caption", imageMediaId: imageId },
      ],
      sketch: {
        schemaVersion: 1,
        width: 1000,
        height: 600,
        elements: [
          {
            id: "00000000-0000-4000-8000-000000000011",
            type: "text",
            x: 30,
            y: 40,
            text: "Original diagram label",
            color: "blue",
            strokeWidth: 2,
            fontSize: 24,
          },
          {
            id: "00000000-0000-4000-8000-000000000012",
            type: "freehand",
            color: "ink",
            strokeWidth: 4,
            points: [
              [10, 20],
              [30, 40],
            ],
          },
        ],
      },
    };
    const expectedDraft = structuredClone(draft);
    const view = harness(() => BoardGuest({ id: boardId }));
    view.render();
    view.mount();
    await settle();
    view.render();
    const initialComposer = view.find((element) => element.type === IdeaComposer);
    (initialComposer.props.onChange as (value: IdeaDraft) => void)(draft);
    view.render();
    const composer = view.find((element) => element.type === IdeaComposer);
    (composer.props.onSubmit as () => void)();
    expect(fixtures.submitIdea).toHaveBeenCalledTimes(1);
    const originalInput = fixtures.submitIdea.mock.calls[0]![2];
    const expectedInput = {
      schemaVersion: 1,
      idempotencyKey: originalInput.idempotencyKey,
      roundNumber: boardGuestFixture.board.roundNumber,
      ...expectedDraft,
      body: expectedDraft.body.trim(),
    };
    expect(originalInput.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(originalInput).toEqual(expectedInput);

    // Parent state keeps its own submission intent even if a caller later mutates the draft.
    draft.body = "Changed after starting";
    draft.attachments[0]!.alt = "Changed image description";
    draft.attachments.push({ mediaId: "00000000-0000-4000-8000-000000000013", alt: "New image" });
    draft.links[0]!.label = "Changed caption";
    draft.links[0]!.imageMediaId = "00000000-0000-4000-8000-000000000013";
    const originalText = draft.sketch!.elements[0]!;
    if (originalText.type === "text") originalText.text = "Changed drawing text";
    const originalStroke = draft.sketch!.elements[1]!;
    if (originalStroke.type === "freehand") originalStroke.points[0]![0] = 999;
    draft.sketch!.elements.reverse();
    expect(originalInput).toEqual(expectedInput);
    rejectSubmission(failure);
    await settle();
    expect(view.render()).toContain("The request could not finish");
    expect(view.find((element) => element.type === IdeaComposer).props.disabled).toBe(true);
    const retry = view.find(
      (element) => element.type === "button" && element.props.children === "Retry",
    );
    (retry.props.onClick as () => void)();
    await settle();
    expect(fixtures.submitIdea).toHaveBeenCalledTimes(2);
    expect(fixtures.submitIdea.mock.calls[1]![2]).toEqual(expectedInput);
    expect(fixtures.submitIdea.mock.calls[1]![2].idempotencyKey).toBe(originalInput.idempotencyKey);
    expect(fixtures.submitIdea.mock.calls[1]![3]).not.toBe(fixtures.submitIdea.mock.calls[0]![3]);
    expect(fixtures.uploadImage).not.toHaveBeenCalled();
    expect(view.render()).toContain(english["boards.submitted"]);
    expect(view.find((element) => element.type === IdeaComposer).props.value).toEqual({
      body: "",
      attachments: [],
      links: [],
      sketch: null,
    });
    view.unmount();
  });

  it.each([
    { kind: "idea", late: "success" },
    { kind: "idea", late: "failure" },
    { kind: "votes", late: "success" },
    { kind: "votes", late: "failure" },
  ] as const)(
    "retires a hung $kind on round change and ignores its late $late while a new request is pending",
    async ({ kind, late }) => {
      const first: IdeaBoardGuestView = {
        ...boardGuestFixture,
        board: {
          ...boardGuestFixture.board,
          status: kind === "idea" ? "collecting" : "voting",
          roundNumber: 1,
          revision: 3,
        },
      };
      const second: IdeaBoardGuestView = {
        ...first,
        revision: 1,
        board: { ...first.board, title: "Reopened current round", roundNumber: 2, revision: 5 },
      };
      const ideaId = boardFixture.ideas[0]!.id;
      const receipt: IdeaBoardGuestView = {
        ...second,
        revision: kind === "votes" ? 2 : second.revision,
        hasVoted: kind === "votes",
        votedIdeaIds: kind === "votes" ? [ideaId] : [],
      };
      let resolveOld!: (value: IdeaBoardGuestView) => void;
      let rejectOld!: (error: unknown) => void;
      let resolveNew!: (value: IdeaBoardGuestView) => void;
      const submit = kind === "idea" ? fixtures.submitIdea : fixtures.submitVotes;
      // Deliberately ignore abort, modelling an already accepted request or an unresponsive
      // transport. Retirement must not depend on its promise settling.
      submit
        .mockImplementationOnce(
          () =>
            new Promise((resolve, reject) => {
              resolveOld = resolve;
              rejectOld = reject;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveNew = resolve;
            }),
        );
      fixtures.publicRead.mockResolvedValue(first.board);
      fixtures.guestRead.mockResolvedValue(first);
      const view = harness(() => BoardGuest({ id: boardId }));
      const draft = {
        ...emptyIdeaDraft(),
        body: "Private draft retained while the old request hangs",
      };
      function selectIdea() {
        (
          view.find((element) => element.type === IdeaBoardIdeas).props.onSelect as (
            id: string,
            checked: boolean,
          ) => void
        )(ideaId, true);
      }
      function submitCurrent() {
        if (kind === "idea")
          (view.find((element) => element.type === IdeaComposer).props.onSubmit as () => void)();
        else
          (
            view.find((element) => element.type === "form").props.onSubmit as (
              event: unknown,
            ) => void
          )({ preventDefault: vi.fn() });
      }
      function isDisabled() {
        return view.find(
          (element) => element.type === (kind === "idea" ? IdeaComposer : IdeaBoardIdeas),
        ).props.disabled;
      }
      view.render();
      view.mount();
      await settle();
      view.render();
      const pollSignal = fixtures.guestRead.mock.calls[0]![2] as AbortSignal;
      if (kind === "idea")
        (
          view.find((element) => element.type === IdeaComposer).props.onChange as (
            draft: IdeaDraft,
          ) => void
        )(draft);
      else selectIdea();
      view.render();
      submitCurrent();
      view.render();
      expect(submit).toHaveBeenCalledOnce();
      expect(isDisabled()).toBe(true);
      const oldSignal = submit.mock.calls[0]![3] as AbortSignal;
      expect(oldSignal).not.toBe(pollSignal);

      fixtures.publicRead.mockResolvedValue(second.board);
      fixtures.guestRead.mockResolvedValue(second);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(view.render()).toContain("Reopened current round");
      expect(oldSignal.aborted).toBe(true);
      expect(pollSignal.aborted).toBe(false);
      expect(fixtures.guestRead.mock.calls.at(-1)![2]).toBe(pollSignal);
      expect(isDisabled()).toBe(false);
      if (kind === "idea")
        expect(view.find((element) => element.type === IdeaComposer).props.value).toEqual(draft);
      else {
        expect(view.find((element) => element.type === IdeaBoardIdeas).props.selected).toEqual([]);
        selectIdea();
        view.render();
      }
      // Start the new-round request before resolving or rejecting the hung old one.
      submitCurrent();
      view.render();
      expect(submit).toHaveBeenCalledTimes(2);
      const nextInput = structuredClone(submit.mock.calls[1]![2]);
      expect(nextInput.roundNumber).toBe(2);
      expect(nextInput.idempotencyKey).not.toBe(submit.mock.calls[0]![2].idempotencyKey);
      const nextSignal = submit.mock.calls[1]![3] as AbortSignal;
      expect(nextSignal).not.toBe(oldSignal);
      expect(isDisabled()).toBe(true);

      if (late === "success")
        resolveOld({
          ...first,
          hasVoted: kind === "votes",
          votedIdeaIds: kind === "votes" ? [ideaId] : [],
        });
      else rejectOld(new ApiClientError("Late old request failure", "INTERNAL_ERROR", 503));
      await settle();
      const markup = view.render();
      expect(markup).not.toContain(english["boards.error"]);
      expect(markup).not.toContain(english["boards.submitted"]);
      expect(markup).not.toContain(english["boards.voteReceipt"]);
      expect(markup).toContain("Reopened current round");
      expect(isDisabled()).toBe(true);
      expect(nextSignal.aborted).toBe(false);
      expect(submit.mock.calls[1]![2]).toEqual(nextInput);
      // A late old finally must not release the current request's UI lock or ownership.
      submitCurrent();
      view.render();
      expect(submit).toHaveBeenCalledTimes(2);
      expect(isDisabled()).toBe(true);
      resolveNew(receipt);
      await settle();
      const saved = view.render();
      expect(saved).toContain(english[kind === "idea" ? "boards.submitted" : "boards.voteReceipt"]);
      expect(
        view.find(
          (element) => element.type === "button" && element.props["aria-label"] === "Refresh",
        ).props.disabled,
      ).toBe(false);
      if (kind === "idea")
        expect(view.find((element) => element.type === IdeaComposer).props.value).toEqual(
          emptyIdeaDraft(),
        );
      expect(submit).toHaveBeenCalledTimes(2);
      view.unmount();
    },
  );

  it("retries an unknown same-round ballot outcome with the exact envelope and a new mutation signal", async () => {
    const current: IdeaBoardGuestView = {
      ...boardGuestFixture,
      revision: 3,
      board: { ...boardGuestFixture.board, status: "voting", roundNumber: 2, revision: 7 },
    };
    const ideaId = boardFixture.ideas[0]!.id;
    fixtures.publicRead.mockResolvedValue(current.board);
    fixtures.guestRead.mockResolvedValue(current);
    fixtures.submitVotes
      .mockRejectedValueOnce(new TypeError("Connection lost"))
      .mockResolvedValueOnce({ ...current, revision: 4, hasVoted: true, votedIdeaIds: [ideaId] });
    const view = harness(() => BoardGuest({ id: boardId }));
    view.render();
    view.mount();
    await settle();
    view.render();
    (
      view.find((element) => element.type === IdeaBoardIdeas).props.onSelect as (
        id: string,
        checked: boolean,
      ) => void
    )(ideaId, true);
    view.render();
    (view.find((element) => element.type === "form").props.onSubmit as (event: unknown) => void)({
      preventDefault: vi.fn(),
    });
    await settle();
    expect(view.render()).toContain(english["boards.error"]);
    expect(view.find((element) => element.type === IdeaBoardIdeas).props.disabled).toBe(true);
    const original = structuredClone(fixtures.submitVotes.mock.calls[0]![2]);
    expect(original).toMatchObject({ expectedRevision: 3, roundNumber: 2, ideaIds: [ideaId] });
    (
      view.find((element) => element.type === "button" && element.props.children === "Retry").props
        .onClick as () => void
    )();
    await settle();
    expect(fixtures.submitVotes).toHaveBeenCalledTimes(2);
    expect(fixtures.submitVotes.mock.calls[1]![2]).toEqual(original);
    expect(fixtures.submitVotes.mock.calls[1]![3]).not.toBe(fixtures.submitVotes.mock.calls[0]![3]);
    expect(view.render()).toContain(english["boards.voteReceipt"]);
    view.unmount();
  });

  it("keeps the private draft across a reopened round and ignores a late old idea receipt", async () => {
    const first = {
      ...boardGuestFixture,
      board: { ...boardGuestFixture.board, roundNumber: 1, revision: 3 },
      hasVoted: false,
    };
    const second = {
      ...boardGuestFixture,
      revision: 1,
      hasVoted: false,
      board: { ...boardGuestFixture.board, roundNumber: 2, revision: 5 },
    };
    fixtures.publicRead.mockResolvedValue(first.board);
    fixtures.guestRead.mockResolvedValue(first);
    let resolveOld!: (value: IdeaBoardGuestView) => void;
    fixtures.submitIdea
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValueOnce(second);
    const view = harness(() => BoardGuest({ id: boardId }));
    view.render();
    view.mount();
    await settle();
    view.render();
    const draft = { ...emptyIdeaDraft(), body: "A private idea kept through reopening" };
    (
      view.find((element) => element.type === IdeaComposer).props.onChange as (
        draft: IdeaDraft,
      ) => void
    )(draft);
    view.render();
    (view.find((element) => element.type === IdeaComposer).props.onSubmit as () => void)();
    expect(fixtures.submitIdea.mock.calls[0]![2].roundNumber).toBe(1);
    fixtures.publicRead.mockResolvedValue(second.board);
    fixtures.guestRead.mockResolvedValue(second);
    await vi.advanceTimersByTimeAsync(5_000);
    view.render();
    expect(view.find((element) => element.type === IdeaComposer).props.value).toEqual(draft);
    resolveOld(first);
    await settle();
    expect(view.render()).not.toContain(english["boards.submitted"]);
    expect(view.find((element) => element.type === IdeaComposer).props.value).toEqual(draft);
    (view.find((element) => element.type === IdeaComposer).props.onSubmit as () => void)();
    await settle();
    expect(fixtures.submitIdea.mock.calls[1]![2]).toMatchObject({
      body: draft.body,
      roundNumber: 2,
    });
    expect(fixtures.submitIdea.mock.calls[1]![2].idempotencyKey).not.toBe(
      fixtures.submitIdea.mock.calls[0]![2].idempotencyKey,
    );
    view.unmount();
  });

  it("acknowledges an exact same-round idea receipt overtaken by a newer board poll", async () => {
    const first = { ...boardGuestFixture, board: { ...boardGuestFixture.board, revision: 3 } };
    const newer = { ...first, board: { ...first.board, revision: 4, title: "Newest board title" } };
    fixtures.publicRead.mockResolvedValue(first.board);
    fixtures.guestRead.mockResolvedValue(first);
    let resolveReceipt!: (value: IdeaBoardGuestView) => void;
    fixtures.submitIdea.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveReceipt = resolve;
        }),
    );
    const view = harness(() => BoardGuest({ id: boardId }));
    view.render();
    view.mount();
    await settle();
    view.render();
    (
      view.find((element) => element.type === IdeaComposer).props.onChange as (
        value: IdeaDraft,
      ) => void
    )({ ...emptyIdeaDraft(), body: "Known successful idea" });
    view.render();
    (view.find((element) => element.type === IdeaComposer).props.onSubmit as () => void)();
    fixtures.publicRead.mockResolvedValue(newer.board);
    fixtures.guestRead.mockResolvedValue(newer);
    await vi.advanceTimersByTimeAsync(5_000);
    view.render();
    resolveReceipt(first);
    await settle();
    expect(view.render()).toContain("Newest board title");
    expect(view.find((element) => element.type === IdeaComposer).props.value).toEqual(
      emptyIdeaDraft(),
    );
    expect(view.find((element) => element.type === IdeaComposer).props.disabled).toBe(false);
    expect(fixtures.submitIdea).toHaveBeenCalledOnce();
    view.unmount();
  });

  it("retires a hung acknowledgement refresh without leaving loading or releasing the next mutation", async () => {
    const first = { ...boardGuestFixture, board: { ...boardGuestFixture.board, revision: 3 } };
    const newer = { ...first, board: { ...first.board, revision: 4 } };
    const reopened = {
      ...first,
      revision: 1,
      board: { ...first.board, roundNumber: 2, revision: 5, title: "Current reopened workspace" },
    };
    let resolveOldReceipt!: (value: IdeaBoardGuestView) => void;
    let resolveOldRefresh!: (value: IdeaBoardGuestView["board"]) => void;
    let resolveCurrentReceipt!: (value: IdeaBoardGuestView) => void;
    fixtures.submitIdea
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOldReceipt = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveCurrentReceipt = resolve;
          }),
      );
    fixtures.publicRead.mockResolvedValue(first.board);
    fixtures.guestRead.mockResolvedValue(first);
    const view = harness(() => BoardGuest({ id: boardId }));
    function submitDraft(body: string) {
      (
        view.find((element) => element.type === IdeaComposer).props.onChange as (
          draft: IdeaDraft,
        ) => void
      )({ ...emptyIdeaDraft(), body });
      view.render();
      (view.find((element) => element.type === IdeaComposer).props.onSubmit as () => void)();
    }
    view.render();
    view.mount();
    await settle();
    view.render();
    submitDraft("Accepted before its board snapshot became stale");
    fixtures.publicRead.mockResolvedValue(newer.board);
    fixtures.guestRead.mockResolvedValue(newer);
    await vi.advanceTimersByTimeAsync(5_000);
    view.render();
    // The exact successful acknowledgement starts reconciliation under the same mutation.
    fixtures.publicRead.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOldRefresh = resolve;
        }),
    );
    resolveOldReceipt(first);
    await settle();
    expect(view.render()).toContain(english["boards.loading"]);
    const refreshSignal = fixtures.publicRead.mock.calls.at(-1)![1] as AbortSignal;
    expect(refreshSignal).toBe(fixtures.submitIdea.mock.calls[0]![3]);
    fixtures.publicRead.mockResolvedValue(reopened.board);
    fixtures.guestRead.mockResolvedValue(reopened);
    await vi.advanceTimersByTimeAsync(5_000);
    const reopenedMarkup = view.render();
    expect(refreshSignal.aborted).toBe(true);
    expect(reopenedMarkup).not.toContain(english["boards.loading"]);
    expect(view.find((element) => element.type === IdeaComposer).props.disabled).toBe(false);
    submitDraft("New request owns the lock");
    view.render();
    expect(fixtures.submitIdea).toHaveBeenCalledTimes(2);
    expect(view.find((element) => element.type === IdeaComposer).props.disabled).toBe(true);
    // This obsolete read ignores cancellation and settles after the next write begins.
    resolveOldRefresh(first.board);
    await settle();
    const currentMarkup = view.render();
    expect(currentMarkup).toContain("Current reopened workspace");
    expect(currentMarkup).not.toContain(english["boards.loading"]);
    expect(view.find((element) => element.type === IdeaComposer).props.disabled).toBe(true);
    expect(view.find((element) => element.type === IdeaComposer).props.value).toEqual({
      ...emptyIdeaDraft(),
      body: "New request owns the lock",
    });
    resolveCurrentReceipt(reopened);
    await settle();
    view.render();
    expect(view.find((element) => element.type === IdeaComposer).props.disabled).toBe(false);
    expect(view.find((element) => element.type === IdeaComposer).props.value).toEqual(
      emptyIdeaDraft(),
    );
    view.unmount();
  });

  it("allows a fresh ballot after reopening, retains current choices on poll, and rejects late old-round responses", async () => {
    const first = {
      ...boardGuestFixture,
      revision: 1,
      hasVoted: true,
      votedIdeaIds: [boardFixture.ideas[0]!.id],
      board: { ...boardGuestFixture.board, status: "closed" as const, roundNumber: 1, revision: 4 },
    };
    const second = {
      ...boardGuestFixture,
      revision: 2,
      hasVoted: false,
      board: { ...boardGuestFixture.board, status: "voting" as const, roundNumber: 2, revision: 7 },
    };
    fixtures.publicRead.mockResolvedValue(first.board);
    fixtures.guestRead.mockResolvedValue(first);
    let resolveOld!: (value: IdeaBoardGuestView) => void;
    fixtures.submitVotes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    const view = harness(() => BoardGuest({ id: boardId }));
    view.render();
    view.mount();
    await settle();
    expect(view.render()).toContain(english["boards.voteReceipt"]);
    fixtures.publicRead.mockResolvedValue(second.board);
    fixtures.guestRead.mockResolvedValue(second);
    await vi.advanceTimersByTimeAsync(5_000);
    view.render();
    const ideaId = boardFixture.ideas[0]!.id;
    (
      view.find((element) => element.type === IdeaBoardIdeas).props.onSelect as (
        id: string,
        checked: boolean,
      ) => void
    )(ideaId, true);
    fixtures.guestRead.mockResolvedValue({ ...second, revision: 3 });
    await vi.advanceTimersByTimeAsync(5_000);
    view.render();
    expect(view.find((element) => element.type === IdeaBoardIdeas).props.selected).toEqual([
      ideaId,
    ]);
    (view.find((element) => element.type === "form").props.onSubmit as (event: unknown) => void)({
      preventDefault: vi.fn(),
    });
    expect(fixtures.submitVotes.mock.calls[0]![2]).toMatchObject({
      expectedRevision: 3,
      roundNumber: 2,
      ideaIds: [ideaId],
    });
    const third = {
      ...second,
      revision: 4,
      board: { ...second.board, roundNumber: 3, revision: 9 },
    };
    fixtures.publicRead.mockResolvedValue(third.board);
    fixtures.guestRead.mockResolvedValue(third);
    await vi.advanceTimersByTimeAsync(5_000);
    view.render();
    expect(view.find((element) => element.type === IdeaBoardIdeas).props.selected).toEqual([]);
    resolveOld({ ...first, revision: 4, board: second.board });
    await settle();
    expect(view.render()).not.toContain(english["boards.voteReceipt"]);
    expect(view.find((element) => element.type === IdeaBoardIdeas).props.selected).toEqual([]);
    view.unmount();
  });

  it("preserves a rejected stale command and rebases it only after an explicit retry", async () => {
    const group = { id: "00000000-0000-4000-8000-000000000008", name: "Synthetic group" };
    const initial = { ...boardFixture, groups: [group] };
    fixtures.hostRead.mockResolvedValueOnce(initial).mockResolvedValue({ ...initial, revision: 5 });
    fixtures.command
      .mockRejectedValueOnce(new ApiClientError("Changed", "STALE_DRAFT", 409))
      .mockResolvedValue({
        ...initial,
        revision: 6,
        ideas: [{ ...initial.ideas[0]!, groupId: group.id }],
      });
    const view = harness(() => BoardHost({ id: boardId }));
    view.render();
    view.mount();
    await settle();
    view.render();
    const select = view.find((element) => element.type === "select");
    (select.props.onChange as (event: { target: { value: string } }) => void)({
      target: { value: group.id },
    });
    await settle();
    expect(fixtures.command).toHaveBeenCalledTimes(1);
    expect(view.render()).toContain("The request could not finish");
    const retry = view.find(
      (element) => element.type === "button" && element.props.children === "Retry",
    );
    (retry.props.onClick as () => void)();
    await settle();
    expect(fixtures.command).toHaveBeenCalledTimes(2);
    const original = fixtures.command.mock.calls[0]![1];
    const retried = fixtures.command.mock.calls[1]![1];
    expect(original.expectedRevision).toBe(1);
    expect(retried.expectedRevision).toBe(5);
    expect(retried.command).toEqual(original.command);
    expect(retried.idempotencyKey).not.toBe(original.idempotencyKey);
    expect(view.render()).toContain('value="00000000-0000-4000-8000-000000000008" selected=""');
    view.unmount();
  });

  it("rechecks Canvas launch availability after a denial with a stale account snapshot", async () => {
    fixtures.hostRead.mockResolvedValue(boardFixture);
    fixtures.readAttachedCanvas.mockRejectedValue(new ApiClientError("Missing", "NOT_FOUND", 404));
    fixtures.createAttachedCanvas.mockRejectedValueOnce(
      new ApiClientError("Paused", "ROOM_CLOSED", 409, undefined, {
        boardLaunchUnavailableReason: "operational_pause",
      }),
    );
    fixtures.refreshAccount
      .mockImplementationOnce(async () => {
        fixtures.canvasLaunchUnavailable = "organization_restricted";
      })
      .mockImplementationOnce(async () => {
        fixtures.canvasLaunchUnavailable = undefined;
      });
    const host = harness(() => BoardHost({ id: boardId }));
    const launcher = harness(() =>
      WorkshopCanvasLauncher(
        host.find((element) => element.type === WorkshopCanvasLauncher).props as Parameters<
          typeof WorkshopCanvasLauncher
        >[0],
      ),
    );
    const button = (view: ReturnType<typeof harness>, label: string) =>
      view.find((element) => element.type === "button" && element.props.children === label);

    host.render();
    host.mount();
    await settle();
    host.render();
    launcher.render();
    launcher.mount();
    await settle();
    (button(launcher, english["canvas.workshop.add"]).props.onClick as () => void)();
    await settle();
    host.render();
    expect(launcher.render()).toContain(english["boards.launch.operationalPause"]);
    expect(fixtures.refreshAccount).not.toHaveBeenCalled();

    (button(host, english["boards.refresh"]).props.onClick as () => void)();
    await settle();
    expect(fixtures.refreshAccount).toHaveBeenCalledTimes(1);
    host.render();
    const restricted = launcher.render();
    expect(restricted).toContain(english["boards.launch.organizationRestricted"]);
    expect(restricted).not.toContain(english["boards.launch.operationalPause"]);
    expect(button(launcher, english["canvas.workshop.add"]).props.disabled).toBe(true);
    expect(button(host, english["boards.startVoting"]).props.disabled).toBe(false);

    (button(host, english["boards.refresh"]).props.onClick as () => void)();
    await settle();
    expect(fixtures.refreshAccount).toHaveBeenCalledTimes(2);
    host.render();
    const recovered = launcher.render();
    expect(recovered).not.toContain(english["boards.launch.organizationRestricted"]);
    expect(recovered).not.toContain(english["boards.launch.operationalPause"]);
    expect(button(launcher, english["canvas.workshop.add"]).props.disabled).toBe(false);
    launcher.unmount();
    host.unmount();
  });

  it("offers native templates only after confirming that the board has no linked Canvas", async () => {
    let rejectLookup = (_error: Error) => {};
    fixtures.readAttachedCanvas.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectLookup = reject;
      }),
    );
    fixtures.readAttachedCanvas.mockResolvedValueOnce({ id: "existing-canvas" });
    const attempt: { current: WorkshopCanvasAttempt | null } = { current: null };
    const view = harness(() =>
      WorkshopCanvasLauncher({
        board: plannedBoard,
        attempt,
        launchDenial: undefined,
        onLaunchDenialChange: vi.fn(),
      }),
    );
    expect(view.render()).toContain(english["canvas.workshop.add"]);
    view.mount();
    expect(view.render()).not.toContain("Explore templates");

    rejectLookup(new ApiClientError("Unavailable", "UNAVAILABLE", 503));
    await settle();
    const failed = view.render();
    expect(failed).toContain(english["canvas.workshop.loadError"]);
    expect(failed).toContain(english["canvas.workshop.add"]);
    expect(failed).not.toContain("Explore templates");
    const retry = view.find(
      (element) => element.type === "button" && element.props.children === english["boards.retry"],
    );
    (retry.props.onClick as () => void)();
    view.render();
    view.mount();
    await settle();
    const found = view.render();
    expect(found).toContain('href="/canvas/existing-canvas"');
    expect(found).not.toContain("Explore templates");
    expect(found).not.toContain(english["canvas.workshop.add"]);
    expect(fixtures.createAttachedCanvas).not.toHaveBeenCalled();
    view.unmount();
  });

  it("creates a blank Canvas while the attachment lookup is still pending", async () => {
    let rejectLookup = (_error: Error) => {};
    fixtures.readAttachedCanvas.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectLookup = reject;
      }),
    );
    fixtures.createAttachedCanvas.mockResolvedValueOnce({
      board: { id: "blank-canvas" },
      outcome: "created",
    });
    const attempt: { current: WorkshopCanvasAttempt | null } = { current: null };
    const view = harness(() =>
      WorkshopCanvasLauncher({
        board: plannedBoard,
        attempt,
        launchDenial: undefined,
        onLaunchDenialChange: vi.fn(),
      }),
    );
    view.render();
    view.mount();
    const add = view.find(
      (element) =>
        element.type === "button" && element.props.children === english["canvas.workshop.add"],
    );
    (add.props.onClick as () => void)();
    await settle();
    const input = fixtures.createAttachedCanvas.mock.calls[0]![0];
    expect(input).toMatchObject({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      sourceBoardId: plannedBoard.id,
      boardType: "workshop",
    });
    expect(input).not.toHaveProperty("templateId");
    rejectLookup(new ApiClientError("Missing", "NOT_FOUND", 404));
    await settle();
    const found = view.render();
    expect(found).toContain('href="/canvas/blank-canvas"');
    expect(found).not.toContain("Explore templates");
    expect(fixtures.navigate).toHaveBeenCalledExactlyOnceWith("/canvas/blank-canvas");
    expect(attempt.current).toBeNull();
    view.unmount();
  });

  it("reuses the reviewed workshop layout reference on an exact retry", async () => {
    fixtures.readAttachedCanvas.mockRejectedValue(new ApiClientError("Missing", "NOT_FOUND", 404));
    fixtures.createAttachedCanvas
      .mockRejectedValueOnce(new TypeError("Connection lost"))
      .mockResolvedValueOnce({ board: { id: "copied-canvas" }, outcome: "replayed" });
    const attempt: { current: WorkshopCanvasAttempt | null } = { current: null };
    const view = harness(() =>
      WorkshopCanvasLauncher({
        board: plannedBoard,
        attempt,
        launchDenial: undefined,
        onLaunchDenialChange: vi.fn(),
      }),
    );
    view.render();
    view.mount();
    await settle();
    view.render();
    const reuse = view.find(
      (element) =>
        element.type === "button" && element.props.children === "Reuse a workshop layout",
    );
    (reuse.props.onClick as (event: { currentTarget: HTMLButtonElement }) => void)({
      currentTarget: {} as HTMLButtonElement,
    });
    view.render();
    const choose = view.find((element) => typeof element.props.onUse === "function");
    const ref = {
      canvasId: "00000000-0000-4000-8000-000000000043",
      canvasSeq: 12,
      format: "structured" as const,
    };
    (choose.props.onUse as (layout: typeof ref) => void)(ref);
    await settle();
    expect(attempt.current?.input).toMatchObject({
      sourceBoardId: plannedBoard.id,
      workshopLayout: ref,
    });
    expect(attempt.current?.input).not.toHaveProperty("templateId");
    view.render();
    const retry = view.find(
      (element) => element.type === "button" && element.props.children === english["boards.retry"],
    );
    (retry.props.onClick as () => void)();
    await settle();
    expect(fixtures.createAttachedCanvas).toHaveBeenCalledTimes(2);
    expect(fixtures.createAttachedCanvas.mock.calls[1]![0]).toEqual(
      fixtures.createAttachedCanvas.mock.calls[0]![0],
    );
    expect(fixtures.navigate).toHaveBeenCalledExactlyOnceWith("/canvas/copied-canvas");
    view.unmount();
  });

  it("discloses when the workshop layout preview can copy only top-level items", async () => {
    vi.stubGlobal("window", { ...window, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    const flatId = "00000000-0000-4000-8000-000000000043";
    const structuredId = "00000000-0000-4000-8000-000000000044";
    const objects = [{ type: "frame", x: 0, y: 0, width: 120, height: 100, color: "blue" }];
    fixtures.listWorkshopCanvasLayouts.mockResolvedValue({
      canvases: [
        { id: flatId, title: "Large workshop" },
        { id: structuredId, title: "Small workshop" },
      ],
      nextCursor: null,
    });
    const flatRef = { canvasId: flatId, canvasSeq: 12 };
    fixtures.readWorkshopCanvasLayout
      .mockResolvedValueOnce({ ref: flatRef, objects })
      .mockResolvedValueOnce({
        ref: { canvasId: structuredId, canvasSeq: 13, format: "structured" },
        objects,
      });
    const onUse = vi.fn();
    const view = harness(() =>
      WorkshopLayoutDialog({
        userId: fixtures.hostActor,
        workspaceId: fixtures.hostWorkspace,
        targetBoardId: boardId,
        returnFocus: {} as HTMLButtonElement,
        onClose: vi.fn(),
        onUse,
      }),
    );
    view.render();
    view.mount();
    await settle();
    const select = async (id: string) => {
      view.render();
      const picker = view.find((element) => element.type === "select");
      (picker.props.onChange as (event: { currentTarget: { value: string } }) => void)({
        currentTarget: { value: id },
      });
      await settle();
      return view.render();
    };
    const notice = "Only the top-level frames, sticky notes, and shapes shown here will be copied.";
    expect(await select(flatId)).toContain(notice);
    const use = view.find((element) => element.props.children === "Use workshop layout");
    (use.props.onClick as () => void)();
    expect(onUse).toHaveBeenCalledExactlyOnceWith(flatRef);
    expect(await select(structuredId)).not.toContain(notice);
    view.unmount();
  });

  it("clears a stale workshop layout and starts again with an explicitly reviewed revision", async () => {
    fixtures.readAttachedCanvas.mockRejectedValue(new ApiClientError("Missing", "NOT_FOUND", 404));
    fixtures.createAttachedCanvas
      .mockRejectedValueOnce(new ApiClientError("Stale layout", "WORKSHOP_LAYOUT_UNAVAILABLE", 409))
      .mockResolvedValueOnce({ board: { id: "copied-canvas" }, outcome: "created" });
    const attempt: { current: WorkshopCanvasAttempt | null } = { current: null };
    const view = harness(() =>
      WorkshopCanvasLauncher({
        board: plannedBoard,
        attempt,
        launchDenial: undefined,
        onLaunchDenialChange: vi.fn(),
      }),
    );
    view.render();
    view.mount();
    await settle();
    const review = async (canvasSeq: number) => {
      view.render();
      const reuse = view.find(
        (element) =>
          element.type === "button" && element.props.children === "Reuse a workshop layout",
      );
      (reuse.props.onClick as (event: { currentTarget: HTMLButtonElement }) => void)({
        currentTarget: {} as HTMLButtonElement,
      });
      view.render();
      const choose = view.find((element) => typeof element.props.onUse === "function");
      const ref = { canvasId: "00000000-0000-4000-8000-000000000043", canvasSeq };
      (choose.props.onUse as (layout: typeof ref) => void)(ref);
      await settle();
    };

    await review(12);
    expect(view.render()).toContain("The workshop layout changed or is unavailable.");
    expect(attempt.current).toBeNull();
    expect(fixtures.createAttachedCanvas).toHaveBeenCalledTimes(1);
    expect(fixtures.navigate).not.toHaveBeenCalled();

    await review(13);
    expect(fixtures.createAttachedCanvas.mock.calls[1]![0]).toMatchObject({
      workshopLayout: { canvasSeq: 13 },
    });
    expect(fixtures.createAttachedCanvas.mock.calls[1]![0].operationId).not.toBe(
      fixtures.createAttachedCanvas.mock.calls[0]![0].operationId,
    );
    expect(fixtures.navigate).toHaveBeenCalledExactlyOnceWith("/canvas/copied-canvas");
    view.unmount();
  });

  it("offers to open a competing Canvas attachment without leaving the board", async () => {
    fixtures.readAttachedCanvas.mockRejectedValue(new ApiClientError("Missing", "NOT_FOUND", 404));
    fixtures.createAttachedCanvas.mockResolvedValueOnce({
      board: { id: "existing-canvas" },
      outcome: "existing",
    });
    const attempt: { current: WorkshopCanvasAttempt | null } = { current: null };
    const view = harness(() =>
      WorkshopCanvasLauncher({
        board: plannedBoard,
        attempt,
        launchDenial: undefined,
        onLaunchDenialChange: vi.fn(),
      }),
    );
    view.render();
    view.mount();
    await settle();
    view.render();
    const explore = view.find(
      (element) => element.type === "button" && element.props.children === "Explore templates",
    );
    (explore.props.onClick as (event: { currentTarget: HTMLButtonElement }) => void)({
      currentTarget: {} as HTMLButtonElement,
    });
    view.render();
    const browser = view.find((element) => element.type === CanvasTemplateBrowserDialog)
      .props as unknown as Parameters<typeof CanvasTemplateBrowserDialog>[0];
    browser.onUse("flow-to-action");
    await settle();

    expect(fixtures.navigate).not.toHaveBeenCalled();
    expect(attempt.current).toBeNull();
    const found = view.render();
    expect(found).toContain('href="/canvas/existing-canvas"');
    expect(found).toContain(english["canvas.workshop.open"]);
    expect(found).not.toContain("Template library");
    const status = view.find((element) => element.props.role === "status");
    expect(status.props.children).toBe(
      "Another action already attached a canvas to this Idea Board.",
    );
    const link = view.find((element) => element.props.href === "/canvas/existing-canvas");
    expect(link.props["aria-describedby"]).toBe(status.props.id);
    view.unmount();
  });

  it("retries the original Canvas template attachment across a refresh that pauses new launches", async () => {
    fixtures.readAttachedCanvas.mockRejectedValue(new ApiClientError("Missing", "NOT_FOUND", 404));
    fixtures.createAttachedCanvas
      .mockRejectedValueOnce(new TypeError("Connection lost"))
      .mockResolvedValueOnce({ board: { id: "canvas" }, outcome: "replayed" });
    const attempt: { current: WorkshopCanvasAttempt | null } = { current: null };
    let board = boardFixture;
    const onLaunchDenialChange = vi.fn();
    const renderLauncher = () =>
      WorkshopCanvasLauncher({ board, attempt, launchDenial: undefined, onLaunchDenialChange });
    const button = (view: ReturnType<typeof harness>, label: string) =>
      view.find((element) => element.type === "button" && element.props.children === label);
    const launch = harness(renderLauncher);
    fixtures.canvasLaunchUnavailable = "operational_pause";
    launch.render();
    launch.mount();
    await settle();
    expect(launch.render()).toContain(english["boards.launch.operationalPause"]);
    expect(button(launch, english["canvas.workshop.add"]).props.disabled).toBe(true);
    expect(launch.render()).not.toContain("Explore templates");

    fixtures.canvasLaunchUnavailable = undefined;
    launch.render();
    const opener = {} as HTMLButtonElement;
    (
      button(launch, "Explore templates").props.onClick as (event: {
        currentTarget: HTMLButtonElement;
      }) => void
    )({ currentTarget: opener });
    const browserMarkup = launch.render();
    expect(browserMarkup).toContain("Template library");
    expect(browserMarkup).toContain("Search templates");
    expect(browserMarkup).toContain("Flow to action");
    const browser = () =>
      launch.find((element) => element.type === CanvasTemplateBrowserDialog)
        .props as unknown as Parameters<typeof CanvasTemplateBrowserDialog>[0];
    expect(browser().returnFocus).toBe(opener);
    browser().onClose();
    expect(launch.render()).not.toContain("Template library");
    expect(fixtures.createAttachedCanvas).not.toHaveBeenCalled();
    (
      button(launch, "Explore templates").props.onClick as (event: {
        currentTarget: HTMLButtonElement;
      }) => void
    )({ currentTarget: opener });
    launch.render();
    browser().onUse("flow-to-action");
    await settle();
    const original = fixtures.createAttachedCanvas.mock.calls[0]![0];
    expect(original).toEqual({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      workspaceId: fixtures.hostWorkspace,
      title: board.title,
      boardType: "workshop",
      sourceBoardId: board.id,
      operationId: expect.any(String),
      templateId: "flow-to-action",
    });
    expect(fixtures.createAttachedCanvas.mock.calls[0]![2]).toEqual({
      userId: fixtures.hostActor,
      workspaceId: fixtures.hostWorkspace,
    });
    expect(attempt.current?.input).toEqual(original);
    expect(launch.render()).not.toContain("Explore templates");
    expect(launch.render()).not.toContain("Template library");
    launch.unmount();

    fixtures.canvasLaunchUnavailable = "operational_pause";
    board = { ...board, title: "Retitled workshop" };
    const refreshed = harness(renderLauncher);
    refreshed.render();
    refreshed.mount();
    await settle();
    expect(refreshed.render()).toContain(english["boards.launch.operationalPause"]);
    expect(refreshed.render()).not.toContain("Explore templates");
    const retry = button(refreshed, english["boards.retry"]);
    expect(retry.props.disabled).toBe(false);
    (retry.props.onClick as () => void)();
    await settle();
    expect(fixtures.createAttachedCanvas.mock.calls[1]![0]).toEqual(original);
    expect(attempt.current).toBeNull();
    expect(refreshed.render()).toContain('href="/canvas/canvas"');
    expect(fixtures.navigate).toHaveBeenCalledExactlyOnceWith("/canvas/canvas");
    refreshed.unmount();
  });

  it("discards a template dialog from a previous actor in the same workspace", async () => {
    fixtures.readAttachedCanvas.mockRejectedValue(new ApiClientError("Missing", "NOT_FOUND", 404));
    const attempt: { current: WorkshopCanvasAttempt | null } = { current: null };
    const view = harness(() =>
      WorkshopCanvasLauncher({
        board: plannedBoard,
        attempt,
        launchDenial: undefined,
        onLaunchDenialChange: vi.fn(),
      }),
    );
    view.render();
    view.mount();
    await settle();
    view.render();
    const explore = view.find(
      (element) => element.type === "button" && element.props.children === "Explore templates",
    );
    (explore.props.onClick as (event: { currentTarget: HTMLButtonElement }) => void)({
      currentTarget: {} as HTMLButtonElement,
    });
    view.render();
    const browser = view.find((element) => element.type === CanvasTemplateBrowserDialog)
      .props as unknown as Parameters<typeof CanvasTemplateBrowserDialog>[0];

    fixtures.hostActor = "00000000-0000-4000-8000-000000000033";
    const changed = view.render();
    expect(changed).not.toContain("Template library");
    expect(changed).not.toContain("Explore templates");
    fixtures.hostActor = "00000000-0000-4000-8000-000000000032";
    const restored = view.render();
    expect(restored).not.toContain("Template library");
    expect(restored).not.toContain("Explore templates");
    browser.onUse("flow-to-action");
    await settle();
    expect(fixtures.createAttachedCanvas).not.toHaveBeenCalled();
    expect(attempt.current).toBeNull();
    view.unmount();
  });

  it.each(["host", "guest"] as const)(
    "keeps revalidating a closed %s board and clears retained text after deletion",
    async (kind) => {
      const closed = { ...boardFixture, status: "closed" as const, countsVisible: true };
      const missing = new ApiClientError("Deleted", "NOT_FOUND", 404);
      fixtures.hostRead.mockResolvedValueOnce(closed).mockRejectedValue(missing);
      fixtures.publicRead.mockResolvedValueOnce(closed).mockRejectedValue(missing);
      fixtures.guestRead.mockResolvedValue({ ...boardGuestFixture, board: closed });
      const view = harness(() =>
        kind === "host" ? BoardHost({ id: boardId }) : BoardGuest({ id: boardId }),
      );
      view.render();
      view.mount();
      await settle();
      expect(view.render()).toContain("Synthetic accessible idea");
      await vi.advanceTimersByTimeAsync(5_000);
      await settle();
      expect(view.render()).not.toContain("Synthetic accessible idea");
      view.unmount();
    },
  );

  it.each(["host", "guest"] as const)(
    "clears a closed %s board when an explicit refresh reports expiry",
    async (kind) => {
      const closed = { ...boardFixture, status: "closed" as const, countsVisible: true };
      const expired = new ApiClientError("Expired", "NOT_FOUND", 410);
      fixtures.hostRead.mockResolvedValueOnce(closed).mockRejectedValue(expired);
      fixtures.publicRead.mockResolvedValueOnce(closed).mockRejectedValue(expired);
      fixtures.guestRead.mockResolvedValue({ ...boardGuestFixture, board: closed });
      const view = harness(() =>
        kind === "host" ? BoardHost({ id: boardId }) : BoardGuest({ id: boardId }),
      );
      view.render();
      view.mount();
      await settle();
      expect(view.render()).toContain("Synthetic accessible idea");
      const refresh = view.find(
        (element) =>
          element.type === "button" &&
          (kind === "guest"
            ? element.props["aria-label"] === "Refresh"
            : element.props.children === "Refresh"),
      );
      (refresh.props.onClick as () => void)();
      await settle();
      expect(view.render()).not.toContain("Synthetic accessible idea");
      view.unmount();
    },
  );
});
