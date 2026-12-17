import { isValidElement, type ReactElement, type ReactNode } from "react";
import type * as ReactModule from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, hookHarness } from "../canvas-artifact-links/test-support";
import { ApiClientError, AUTH_CHANGE_EVENT } from "../../lib/api";
import type * as ApiModule from "../../lib/api";
import { PrivateRoundTemplateSave } from "./private-round-template-save";
import { RoundWorkspaceDialog } from "./round-workspace-dialog";

const mocks = vi.hoisted(() => {
  const templateId = "78d44042-fd79-495c-bee7-9a10044dcafe";
  return { fetch: vi.fn(), uuid: vi.fn(() => templateId), templateId };
});
vi.mock("react", async (original) => {
  const { hookReact } = await import("../canvas-artifact-links/test-support");
  return hookReact(await original<typeof ReactModule>());
});
vi.mock("./round-workspace-dialog", () => ({
  RoundWorkspaceDialog: (props: { open: boolean; children: ReactNode }) =>
    props.open ? props.children : null,
}));
vi.mock("../locale-provider", () => ({
  useLocale: () => ({ locale: "en-CA", t: (key: string) => key }),
}));
vi.mock("../../lib/api", async (original) => ({
  ...(await original<typeof ApiModule>()),
  apiFetch: mocks.fetch,
}));
vi.mock("../../lib/uuid", () => ({ clientUuid: mocks.uuid }));

const source = {
  id: "ec3ac158-c5ac-45a3-8a5f-15b69ee0346a",
  actorId: "c4937af8-2c1c-4709-8068-bf60bc829b45",
  workspaceId: "e0fb55d0-224a-4b78-a583-031b05ab992b",
  revision: 3,
};
const query = `expectedActorId=${source.actorId}&expectedWorkspaceId=${source.workspaceId}`;
const previewPath = `/v1/round-templates/source/${source.id}?${query}`;
const savesPath = `/v1/round-templates?${query}`;
const recheckId = "3ea773c8-d430-4dcb-ad91-756cbd8967a5";
const mainQuestion = {
  id: "d681891c-84ea-49f4-82b9-c8c5c4e008c8",
  type: "numeric",
  prompt: "Projected diagnostic prompt",
  delivery: "main",
  linkedRecheckQuestionId: recheckId,
  timeLimitSeconds: 25,
  basePoints: 1000,
  explanation: "Projected diagnostic explanation",
  mediaId: null,
  mediaAlt: null,
  correctValue: "42",
  tolerance: "1",
  unit: "km",
};
const preview = {
  sourceRevision: source.revision,
  draft: {
    title: "Projected Round title",
    description: "Projected Round description",
    category: "general",
    experiencePreset: { id: "focus", version: 1 },
    questions: [
      mainQuestion,
      {
        ...mainQuestion,
        id: recheckId,
        prompt: "Projected follow-up prompt",
        delivery: "recheck",
        linkedRecheckQuestionId: null,
      },
    ],
  },
};
const receipt = {
  template: {
    id: mocks.templateId,
    title: preview.draft.title,
    description: preview.draft.description,
    questionCount: preview.draft.questions.length,
    createdAt: "2026-12-17T17:30:00.000Z",
  },
};

function nodes(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  return isValidElement<Record<string, unknown>>(node)
    ? [node, ...nodes(node.props.children as ReactNode)]
    : [];
}

function button(tree: ReactNode, label: string) {
  return nodes(tree).find((node) => node.type === "button" && node.props.children === label)?.props;
}

function openPreview(tree: ReactNode) {
  (button(tree, "Save as private template")!.onClick as () => void)();
}

function confirm(tree: ReactNode, label = "Save private template") {
  (button(tree, label)!.onClick as () => void)();
}

let available: boolean;
let revision: number;
let editorSource: typeof source;
let sessionItems: Map<string, string>;
let view: ReturnType<typeof hookHarness<ReactElement>>;
beforeEach(() => {
  sessionItems = new Map();
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      sessionStorage: {
        getItem: (key: string) => sessionItems.get(key) ?? null,
        setItem: (key: string, value: string) => sessionItems.set(key, value),
        removeItem: (key: string) => sessionItems.delete(key),
      },
    }),
  );
  mocks.fetch.mockReset();
  mocks.uuid.mockClear();
  available = true;
  revision = source.revision;
  editorSource = source;
  view = hookHarness(() =>
    PrivateRoundTemplateSave({ source: { ...editorSource, revision }, available }),
  );
});
afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
});

describe("saving a private Round template", () => {
  it("reviews the saved projection without writing and saves only after confirmation", async () => {
    mocks.fetch.mockResolvedValueOnce(preview);
    openPreview(view.render());
    await flushPromises();
    const tree = view.render();
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain("Projected Round title");
    expect(markup).toContain("Projected Round description");
    expect(markup).toContain("Projected diagnostic prompt");
    expect(markup).toContain("Projected diagnostic explanation");
    expect(markup).toContain("Projected follow-up prompt");
    expect(markup).toContain("Recheck");
    expect(markup).toContain("media");
    expect(markup).toContain("provenance");
    expect(mocks.fetch.mock.calls.map(([path]) => path)).toEqual([previewPath]);

    mocks.fetch.mockResolvedValueOnce(receipt);
    confirm(tree);
    await flushPromises();
    const [path, request] = mocks.fetch.mock.calls[1]!;
    expect(path).toBe(savesPath);
    expect(request.method).toBe("POST");
    expect(JSON.parse(request.body)).toEqual({
      id: receipt.template.id,
      sourceId: source.id,
      sourceRevision: source.revision,
    });
    expect(renderToStaticMarkup(view.render())).toContain(
      "/templates?type=rounds&amp;scope=private",
    );
  });

  it("keeps the exact uncertain save request after closing and reopening the review", async () => {
    mocks.fetch.mockResolvedValueOnce(preview).mockRejectedValueOnce(new TypeError("network"));
    openPreview(view.render());
    await flushPromises();
    confirm(view.render());
    await flushPromises();

    const dialog = nodes(view.render()).find((node) => node.type === RoundWorkspaceDialog);
    (dialog!.props.onClose as () => void)();
    openPreview(view.render());
    mocks.fetch.mockResolvedValueOnce(receipt);
    confirm(view.render(), "Retry save");
    await flushPromises();
    expect(mocks.uuid).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls.slice(1).map(([path, result]) => [path, result.body])).toEqual([
      [savesPath, mocks.fetch.mock.calls[1]![1].body],
      [savesPath, mocks.fetch.mock.calls[1]![1].body],
    ]);
  });

  it.each([false, true])(
    "recovers the original save after a reload when the source revision changed: %s",
    async (changedRevision) => {
      mocks.fetch.mockResolvedValueOnce(preview).mockRejectedValueOnce(new TypeError("network"));
      openPreview(view.render());
      await flushPromises();
      confirm(view.render());
      await flushPromises();

      const originalSave = mocks.fetch.mock.calls[1]![1].body;
      expect([...sessionItems.values()].map((value) => JSON.parse(value))).toEqual([
        { id: receipt.template.id, sourceId: source.id, sourceRevision: source.revision },
      ]);
      view.unmount();
      if (changedRevision) revision++;
      const reopenedEditor = view.render();
      expect(mocks.fetch.mock.calls).toHaveLength(2);
      openPreview(reopenedEditor);
      expect(mocks.fetch.mock.calls).toHaveLength(2);

      const retry = view.render();
      expect(button(retry, "Save private template")).toBeUndefined();
      expect(renderToStaticMarkup(retry)).toContain("The save could not be confirmed.");
      expect(renderToStaticMarkup(retry)).not.toContain(preview.draft.title);
      available = false;
      expect(button(view.render(), "Retry save")?.disabled).toBe(true);
      available = true;
      mocks.fetch.mockResolvedValueOnce(receipt);
      confirm(view.render(), "Retry save");
      await flushPromises();

      expect(mocks.uuid).toHaveBeenCalledTimes(1);
      expect(mocks.fetch.mock.calls[2]).toEqual([
        savesPath,
        expect.objectContaining({ method: "POST", body: originalSave }),
      ]);
      expect(renderToStaticMarkup(view.render())).toContain("Private template saved.");
      expect(sessionItems.size).toBe(0);
    },
  );

  it("retains the original save if the editor reloads before it receives a response", async () => {
    let respond: (value: typeof receipt) => void = () => {};
    mocks.fetch.mockResolvedValueOnce(preview).mockReturnValueOnce(
      new Promise<typeof receipt>((resolve) => {
        respond = resolve;
      }),
    );
    openPreview(view.render());
    await flushPromises();
    confirm(view.render());
    const request = mocks.fetch.mock.calls[1]![1];
    view.unmount();
    expect(request.signal.aborted).toBe(true);
    respond(receipt);
    await flushPromises();

    openPreview(view.render());
    mocks.fetch.mockResolvedValueOnce(receipt);
    confirm(view.render(), "Retry save");
    await flushPromises();
    expect(mocks.fetch.mock.calls[2]![1].body).toBe(request.body);
    expect(mocks.uuid).toHaveBeenCalledTimes(1);
    expect(sessionItems.size).toBe(0);
  });

  it.each(["actorId", "workspaceId", "id"] as const)(
    "keeps the uncertain attempt scoped to the original %s",
    async (scopeField) => {
      mocks.fetch.mockResolvedValueOnce(preview).mockRejectedValueOnce(new TypeError("network"));
      openPreview(view.render());
      await flushPromises();
      confirm(view.render());
      await flushPromises();
      view.unmount();

      editorSource = { ...source, [scopeField]: "71437972-9808-4b33-9d0e-7bd68dcdff0b" };
      mocks.fetch.mockResolvedValueOnce(preview);
      openPreview(view.render());
      await flushPromises();
      const tree = view.render();

      expect(button(tree, "Retry save")).toBeUndefined();
      expect(button(tree, "Save private template")).toBeDefined();
      expect(mocks.fetch.mock.calls[2]![1].method).toBeUndefined();
    },
  );

  it("rejects a preview whose saved revision is already ahead of the editor", async () => {
    mocks.fetch.mockResolvedValueOnce({ ...preview, sourceRevision: source.revision + 1 });
    openPreview(view.render());
    await flushPromises();
    const tree = view.render();
    expect(button(tree, "Save private template")).toBeUndefined();
    expect(renderToStaticMarkup(tree)).toContain("Reload the Round");
    expect(mocks.fetch.mock.calls).toHaveLength(1);
  });

  it("blocks dirty and outdated drafts from confirming a save", async () => {
    available = false;
    expect(button(view.render(), "Save as private template")?.disabled).toBe(true);
    available = true;
    mocks.fetch.mockResolvedValueOnce(preview);
    openPreview(view.render());
    await flushPromises();
    available = false;
    expect(button(view.render(), "Save private template")?.disabled).toBe(true);
    available = true;
    revision++;
    expect(button(view.render(), "Save private template")?.disabled).toBe(true);
    expect(mocks.fetch.mock.calls).toHaveLength(1);
  });

  it("retires the preview when the server reports that the source revision changed", async () => {
    mocks.fetch
      .mockResolvedValueOnce(preview)
      .mockRejectedValueOnce(new TypeError("network"))
      .mockRejectedValueOnce(new ApiClientError("conflict", "ROUND_TEMPLATE_SOURCE_CHANGED", 409));
    openPreview(view.render());
    await flushPromises();
    confirm(view.render());
    await flushPromises();
    view.unmount();
    revision++;
    openPreview(view.render());
    confirm(view.render(), "Retry save");
    await flushPromises();
    const tree = view.render();
    expect(mocks.fetch.mock.calls[2]![1].body).toBe(mocks.fetch.mock.calls[1]![1].body);
    expect(button(tree, "Retry save")).toBeUndefined();
    expect(renderToStaticMarkup(tree)).toContain("Reload the Round");
    expect(sessionItems.size).toBe(0);
  });

  it("clears an uncertain save when the account changes", async () => {
    mocks.fetch.mockResolvedValueOnce(preview).mockRejectedValueOnce(new TypeError("network"));
    openPreview(view.render());
    await flushPromises();
    confirm(view.render());
    await flushPromises();
    expect(sessionItems.size).toBe(1);

    window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));

    const tree = view.render();
    expect(sessionItems.size).toBe(0);
    expect(button(tree, "Save as private template")?.disabled).toBe(true);
    expect(renderToStaticMarkup(tree)).not.toContain("The save could not be confirmed.");
  });

  it("drops an in-flight preview and blocks new actions when the account changes", async () => {
    let respond: (value: typeof preview) => void = () => {};
    mocks.fetch.mockReturnValueOnce(
      new Promise<typeof preview>((resolve) => {
        respond = resolve;
      }),
    );
    openPreview(view.render());
    window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
    respond(preview);
    await flushPromises();
    const tree = view.render();
    expect(button(tree, "Save as private template")?.disabled).toBe(true);
    expect(button(tree, "Save private template")).toBeUndefined();
    expect(renderToStaticMarkup(tree)).not.toContain("Projected Round title");
  });
});
