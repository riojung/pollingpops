import { isValidElement, type ReactElement, type ReactNode } from "react";
import type * as ReactModule from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SurveyDraftSchema } from "@openround/contracts/surveys";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, AUTH_CHANGE_EVENT } from "../../lib/api";
import type * as ApiModule from "../../lib/api";
import { flushPromises, hookHarness } from "../canvas-artifact-links/test-support";
import { PrivateTemplateSaveReview } from "./private-template-save-review";
import { PrivateTemplateGallery } from "./private-template-gallery";
import { PresentationTemplateSlides } from "./presentation-template-preview";
import { StarterTemplatePreview } from "./starter-template-preview";

const ids = {
  actor: "00000000-0000-4000-8000-000000000001",
  workspace: "00000000-0000-4000-8000-000000000002",
  source: "00000000-0000-4000-8000-000000000003",
  template: "00000000-0000-4000-8000-000000000004",
  presentation: "00000000-0000-4000-8000-000000000005",
  request: "00000000-0000-4000-8000-000000000006",
};
const mocked = vi.hoisted(() => ({
  fetch: vi.fn(),
  push: vi.fn(),
  uuid: vi.fn(),
  presentations: true,
  surveyPages: true,
  ideaBoards: true,
  ideaBoardLaunchUnavailable: undefined as "operational_pause" | undefined,
  canEdit: true,
}));
vi.mock("react", async (original) => {
  const { hookReact } = await import("../canvas-artifact-links/test-support");
  const hooks = hookReact(await original<typeof ReactModule>());
  return { ...hooks, useLayoutEffect: hooks.useEffect };
});
vi.mock("../editor/round-workspace-dialog", () => ({
  RoundWorkspaceDialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? children : null,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocked.push }) }));
vi.mock("../locale-provider", () => ({
  useLocale: () => ({ locale: "en-CA", t: (key: string) => key }),
}));
vi.mock("./workspace-provider", () => ({
  useWorkspace: () => ({
    canEdit: mocked.canEdit,
    creator: { userId: ids.actor, workspaceId: ids.workspace },
    productFeatures: {
      presentations: mocked.presentations,
      surveys: true,
      surveyPages: mocked.surveyPages,
      ideaBoards: mocked.ideaBoards,
      ideaBoardsLaunchUnavailableReason: mocked.ideaBoardLaunchUnavailable,
    },
  }),
}));
vi.mock("../../lib/api", async (original) => ({
  ...(await original<typeof ApiModule>()),
  apiFetch: mocked.fetch,
}));
vi.mock("../../lib/uuid", () => ({ clientUuid: mocked.uuid }));

const draft = {
  schemaVersion: 2,
  title: "Team handoff",
  description: "Practice the shift change.",
  blocks: [
    {
      id: "00000000-0000-4000-8000-000000000007",
      kind: "content",
      layout: "title_body",
      textElements: [
        {
          id: "00000000-0000-4000-8000-000000000008",
          role: "title",
          text: "A sanitized slide title",
          region: "middle_center",
          order: 0,
        },
      ],
      mediaId: null,
      mediaAlt: null,
      speakerNotes: "",
    },
  ],
};
const summary = {
  id: ids.template,
  title: draft.title,
  description: draft.description,
  blockCount: draft.blocks.length,
  createdAt: "2026-12-17T12:00:00.000Z",
};
const receipt = { template: { ...summary, draft } };
const draftWithImage = {
  ...draft,
  blocks: [
    {
      ...draft.blocks[0]!,
      mediaId: ids.presentation,
      mediaAlt: "Reference image",
    },
    { ...draft.blocks[0]!, id: ids.request },
  ],
};
const scope = `expectedActorId=${ids.actor}&expectedWorkspaceId=${ids.workspace}`;
const base = "/v1/presentation-templates";
const missingMedia = () =>
  new ApiClientError("Image unavailable", "PRESENTATION_TEMPLATE_MEDIA_UNAVAILABLE", 409);

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

function click(node: ReactNode, label: string) {
  const button = elements(node).find(
    (entry) => entry.type === "button" && entry.props.children === label,
  );
  expect(button, label).toBeDefined();
  (button!.props.onClick as () => void)();
}

let view: ReturnType<typeof hookHarness<ReactNode>> | undefined;
let storage: Map<string, string>;
beforeEach(() => {
  mocked.fetch.mockReset();
  mocked.push.mockReset();
  mocked.uuid.mockReset().mockReturnValue(ids.request);
  mocked.presentations = true;
  mocked.surveyPages = true;
  mocked.ideaBoards = true;
  mocked.ideaBoardLaunchUnavailable = undefined;
  mocked.canEdit = true;
  storage = new Map();
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      sessionStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
        key: (index: number) => [...storage.keys()][index] ?? null,
        get length() {
          return storage.size;
        },
      },
    }),
  );
});
afterEach(() => {
  view?.unmount();
  vi.unstubAllGlobals();
});

function review(
  kind: React.ComponentProps<typeof PrivateTemplateSaveReview>["kind"] = "presentation",
) {
  const source = { id: ids.source, actorId: ids.actor, workspaceId: ids.workspace, revision: 5 };
  let saved = true;
  let allowNewSave = true;
  const onPendingChange = vi.fn();
  const mounted = hookHarness<ReactNode>(() =>
    PrivateTemplateSaveReview({
      kind,
      source,
      saved,
      allowNewSave,
      open: true,
      onClose: () => {},
      onPendingChange,
    }),
  );
  view = mounted;
  return {
    ...mounted,
    source,
    setSaved: (value: boolean) => (saved = value),
    setAllowNewSave: (value: boolean) => (allowNewSave = value),
    onPendingChange,
  };
}

function gallery(
  kind: React.ComponentProps<typeof PrivateTemplateGallery>["kind"] = "presentation",
) {
  const child = elements(PrivateTemplateGallery({ kind })).find(({ props }) => "actorId" in props)!;
  const Catalog = child.type as (props: Record<string, unknown>) => ReactNode;
  const mounted = hookHarness(() => Catalog(child.props));
  view = mounted;
  return {
    ...mounted,
    dialog() {
      const preview = elements(mounted.render()).find(
        ({ type }) => type === StarterTemplatePreview,
      );
      expect(preview).toBeDefined();
      return preview!.props as unknown as React.ComponentProps<typeof StarterTemplatePreview>;
    },
  };
}

describe("private Presentation templates", () => {
  it("waits for editor changes to save and posts only the previewed revision", async () => {
    const editor = review();
    editor.setSaved(false);
    expect(renderToStaticMarkup(editor.render())).toContain("Wait for your changes to save");
    expect(mocked.fetch).not.toHaveBeenCalled();

    mocked.fetch
      .mockResolvedValueOnce({ sourceRevision: editor.source.revision, draft })
      .mockResolvedValueOnce(receipt);
    mocked.uuid.mockReturnValue(ids.template);
    editor.setSaved(true);
    editor.render();
    await flushPromises();
    const preview = editor.render();
    expect(renderToStaticMarkup(preview)).toContain("A sanitized slide title");
    expect(renderToStaticMarkup(preview)).toContain("Images shown in this preview are included");
    expect(
      elements(preview).find(({ type }) => type === PresentationTemplateSlides)?.props,
    ).toMatchObject({
      privatePreview: {
        scope: {
          expectedIdentity: { actorId: ids.actor, workspaceId: ids.workspace },
          presentationId: ids.source,
        },
      },
    });
    expect(mocked.fetch.mock.calls.map(([path]) => path)).toEqual([
      `${base}/source/${ids.source}?${scope}`,
    ]);
    click(preview, "Save private template");
    await flushPromises();
    expect(mocked.fetch).toHaveBeenLastCalledWith(
      `${base}?${scope}`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ id: ids.template, sourceId: ids.source, sourceRevision: 5 }),
      }),
    );
    expect(renderToStaticMarkup(editor.render())).toContain(
      "/templates?type=presentations&amp;scope=private",
    );
  });

  it("blocks a fresh save until the visible image loads and keeps an observed failure when leaving the slide", async () => {
    const editor = review();
    mocked.uuid.mockReturnValue(ids.template);
    mocked.fetch
      .mockResolvedValueOnce({ sourceRevision: editor.source.revision, draft: draftWithImage })
      .mockRejectedValueOnce(new TypeError("connection lost"));
    const privatePreview = () =>
      (
        elements(editor.render()).find(({ type }) => type === PresentationTemplateSlides)!
          .props as React.ComponentProps<typeof PresentationTemplateSlides>
      ).privatePreview!;
    const button = (label: string) =>
      elements(editor.render()).find(
        ({ type, props }) => type === "button" && props.children === label,
      )!;

    editor.render();
    await flushPromises();
    expect(button("Save private template").props.disabled).toBe(true);
    click(editor.render(), "Save private template");
    expect(mocked.fetch).toHaveBeenCalledOnce();
    const firstVisit = privatePreview();
    firstVisit.onVerification(ids.presentation, "unavailable");
    privatePreview().navigate(1);
    expect(privatePreview().slide).toBe(1);
    expect(button("Save private template").props.disabled).toBe(true);
    privatePreview().retry();
    expect(privatePreview().slide).toBe(0);
    firstVisit.onVerification(ids.presentation, "loaded");
    expect(button("Save private template").props.disabled).toBe(true);
    privatePreview().onVerification(ids.presentation, "loaded");
    expect(button("Save private template").props.disabled).toBe(false);
    click(editor.render(), "Save private template");
    await flushPromises();
    privatePreview().onVerification(ids.presentation, "unavailable");
    expect(button("Retry save").props.disabled).toBe(false);
    mocked.fetch.mockResolvedValueOnce({ template: summary });
    click(editor.render(), "Retry save");
    await flushPromises();
    expect(mocked.fetch.mock.calls[2]![1].body).toBe(mocked.fetch.mock.calls[1]![1].body);
    expect(renderToStaticMarkup(editor.render())).toContain("Private template saved.");
  });

  it("recovers the same uncertain save after a reload, even when the source revision moves", async () => {
    const editor = review();
    mocked.uuid.mockReturnValue(ids.template);
    mocked.fetch
      .mockResolvedValueOnce({ sourceRevision: editor.source.revision, draft })
      .mockRejectedValueOnce(new TypeError("connection lost"))
      .mockResolvedValueOnce(receipt);
    editor.render();
    await flushPromises();
    click(editor.render(), "Save private template");
    await flushPromises();
    editor.unmount();
    editor.source.revision++;
    click(editor.render(), "Retry save");
    await flushPromises();
    expect(mocked.fetch.mock.calls[2]![1].body).toBe(mocked.fetch.mock.calls[1]![1].body);
    expect(mocked.uuid).toHaveBeenCalledTimes(1);
    expect(storage.size).toBe(0);
  });

  it("offers an exact save retry when new saves are paused and the source has unsaved edits", async () => {
    const editor = review();
    const intentKey = `pollingpops:private-presentation-template:v1:${ids.actor}:${ids.workspace}:save:${ids.source}`;
    const intent = { id: ids.template, sourceId: ids.source, sourceRevision: 4 };
    storage.set(intentKey, JSON.stringify(intent));
    editor.setSaved(false);
    editor.setAllowNewSave(false);
    editor.render();
    const pending = editor.render();
    expect(editor.onPendingChange).toHaveBeenLastCalledWith(true);
    expect(mocked.fetch).not.toHaveBeenCalled();
    mocked.fetch.mockResolvedValueOnce(receipt);
    click(pending, "Retry save");
    await flushPromises();
    expect(mocked.fetch).toHaveBeenCalledExactlyOnceWith(
      `${base}?${scope}`,
      expect.objectContaining({ method: "POST", body: JSON.stringify(intent) }),
    );
    expect(renderToStaticMarkup(editor.render())).toContain("Private template saved.");
    expect(storage.size).toBe(0);
  });

  it("does not load a new review while template saving is paused", () => {
    const editor = review();
    editor.setAllowNewSave(false);
    editor.render();
    expect(renderToStaticMarkup(editor.render())).not.toContain(">Save private template</button>");
    expect(mocked.fetch).not.toHaveBeenCalled();
  });

  it("fails closed for a stale saved revision", async () => {
    const editor = review();
    mocked.fetch.mockResolvedValueOnce({ sourceRevision: editor.source.revision + 1, draft });
    editor.render();
    await flushPromises();
    const markup = renderToStaticMarkup(editor.render());
    expect(markup).toContain("saved Presentation changed");
    expect(markup).not.toContain("A sanitized slide title");
    expect(markup).not.toContain(">Save private template</button>");
  });

  it("requires a fresh review when an image becomes unavailable before a save is confirmed", async () => {
    const editor = review();
    mocked.fetch
      .mockResolvedValueOnce({ sourceRevision: editor.source.revision, draft })
      .mockRejectedValueOnce(missingMedia())
      .mockRejectedValueOnce(missingMedia());
    editor.render();
    await flushPromises();
    click(editor.render(), "Save private template");
    await flushPromises();

    const failed = editor.render();
    expect(renderToStaticMarkup(failed)).toContain("Replace or remove the image in the editor");
    expect(renderToStaticMarkup(failed)).not.toContain("Retry save");
    expect(storage.size).toBe(0);
    click(failed, "delivery.common.retry");
    await flushPromises();
    const secondReview = renderToStaticMarkup(editor.render());
    expect(secondReview).toContain("Replace or remove the image in the editor");
    expect(secondReview).not.toContain("Save private template");
    expect(mocked.fetch.mock.calls[2]![0]).toBe(`${base}/source/${ids.source}?${scope}`);
  });

  it("creates a separate editable draft by replaying the same edited values after a network failure", async () => {
    mocked.fetch
      .mockResolvedValueOnce({ templates: [summary] })
      .mockResolvedValueOnce(receipt)
      .mockRejectedValueOnce(new TypeError("connection lost"))
      .mockResolvedValueOnce({ presentation: { id: ids.presentation } });
    const catalog = gallery();
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    await flushPromises();
    const first = catalog.dialog();
    expect(renderToStaticMarkup(<StarterTemplatePreview {...first} />)).toContain(
      "A sanitized slide title",
    );
    expect(first.useNote).toContain("images shown in this preview");
    expect(first.content).toMatchObject({
      kind: "presentation",
      privatePreview: {
        scope: {
          expectedIdentity: { actorId: ids.actor, workspaceId: ids.workspace },
          presentationId: ids.template,
        },
      },
    });
    const title = elements(first.metadata).find(({ type }) => type === "input")!;
    (title.props.onChange as (event: { target: { value: string } }) => void)({
      target: { value: "New handoff presentation" },
    });
    catalog.dialog().onUse?.();
    await flushPromises();
    const retry = catalog.dialog();
    expect(retry.useLabel).toBe("Retry creating draft");
    expect(elements(retry.metadata).find(({ type }) => type === "input")?.props.disabled).toBe(
      true,
    );
    retry.onUse?.();
    await flushPromises();
    expect(mocked.fetch.mock.calls[2]![0]).toBe(`${base}/${ids.template}/use?${scope}`);
    expect(mocked.fetch.mock.calls[2]![1].body).toBe(
      JSON.stringify({
        requestId: ids.request,
        title: "New handoff presentation",
        description: draft.description,
      }),
    );
    expect(mocked.fetch.mock.calls[3]![1].body).toBe(mocked.fetch.mock.calls[2]![1].body);
    expect(mocked.push).toHaveBeenCalledOnce();
    expect(mocked.push).toHaveBeenCalledWith(`/presentation/${ids.presentation}`);
  });

  it("recovers a pending copy when image verification fails on the preview", async () => {
    const intentKey = `pollingpops:private-presentation-template:v1:${ids.actor}:${ids.workspace}:use:${ids.template}`;
    const intent = { requestId: ids.request, title: draft.title, description: draft.description };
    storage.set(intentKey, JSON.stringify(intent));
    mocked.fetch
      .mockResolvedValueOnce({ templates: [summary] })
      .mockRejectedValueOnce(missingMedia())
      .mockResolvedValueOnce({ presentation: { id: ids.presentation } });
    const catalog = gallery();
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    await flushPromises();

    const unavailable = catalog.dialog();
    expect(unavailable.recoveryWithoutPreview).toBe(true);
    expect(unavailable.useLabel).toBe("Retry creating draft");
    expect(renderToStaticMarkup(unavailable.actionNotice)).toContain(
      "An image in this template is no longer available.",
    );
    expect(renderToStaticMarkup(unavailable.actionNotice)).not.toContain("Remove template");
    unavailable.onUse?.();
    await flushPromises();
    expect(mocked.fetch.mock.calls[2]![1].body).toBe(JSON.stringify(intent));
    expect(mocked.push).toHaveBeenCalledWith(`/presentation/${ids.presentation}`);
    expect(storage.size).toBe(0);
  });

  it("allows removal after the server rejects a copy because an image is unavailable", async () => {
    mocked.fetch
      .mockResolvedValueOnce({ templates: [summary] })
      .mockResolvedValueOnce(receipt)
      .mockRejectedValueOnce(missingMedia())
      .mockResolvedValueOnce(undefined);
    const catalog = gallery();
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    await flushPromises();
    catalog.dialog().onUse?.();
    await flushPromises();

    const unavailable = catalog.dialog();
    expect(unavailable.content).toBeUndefined();
    expect(unavailable.onUse).toBeUndefined();
    expect(renderToStaticMarkup(unavailable.actionNotice)).toContain(
      "An image in this template is no longer available.",
    );
    expect(storage.size).toBe(0);
    click(unavailable.actionNotice, "Remove template");
    click(catalog.dialog().actionNotice, "Remove saved template");
    await flushPromises();
    expect(mocked.fetch).toHaveBeenLastCalledWith(
      `${base}/${ids.template}?${scope}`,
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("retries gallery preview after an image becomes unavailable and retains edited remix defaults", async () => {
    mocked.fetch
      .mockResolvedValueOnce({ templates: [summary] })
      .mockResolvedValueOnce(receipt)
      .mockRejectedValueOnce(missingMedia())
      .mockRejectedValueOnce(missingMedia())
      .mockResolvedValueOnce(receipt)
      .mockResolvedValueOnce({ presentation: { id: ids.presentation } });
    const catalog = gallery();
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    await flushPromises();
    const field = (tag: string) =>
      elements(catalog.dialog().metadata).find(({ type }) => type === tag)!.props;
    function change(tag: string, value: string) {
      (field(tag).onChange as (event: { target: { value: string } }) => void)({
        target: { value },
      });
    }
    change("input", "Edited title");
    change("textarea", "Edited description");
    catalog.dialog().onUse?.();
    await flushPromises();
    expect(catalog.dialog().useLabel).toBe("Create Presentation draft");
    for (let attempt = 0; attempt < 2; attempt++) {
      click(catalog.dialog().actionNotice, "Try again");
      await flushPromises();
      expect(mocked.fetch).toHaveBeenLastCalledWith(
        `${base}/${ids.template}?${scope}`,
        expect.objectContaining({ cache: "no-store" }),
      );
    }
    expect(field("input").value).toBe("Edited title");
    expect(field("textarea").value).toBe("Edited description");
    catalog.dialog().onUse?.();
    await flushPromises();
    expect(mocked.fetch).toHaveBeenLastCalledWith(
      `${base}/${ids.template}/use?${scope}`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          requestId: ids.request,
          title: "Edited title",
          description: "Edited description",
        }),
      }),
    );
    expect(mocked.uuid).toHaveBeenCalledTimes(2);
  });

  it("requires removal confirmation and treats a missing template as a successful retry", async () => {
    mocked.fetch
      .mockResolvedValueOnce({ templates: [summary] })
      .mockResolvedValueOnce(receipt)
      .mockRejectedValueOnce(new TypeError("connection lost"))
      .mockRejectedValueOnce(new ApiClientError("missing", "PRESENTATION_TEMPLATE_NOT_FOUND", 404));
    const catalog = gallery();
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    await flushPromises();
    click(catalog.dialog().actionNotice, "Remove template");
    expect(mocked.fetch).toHaveBeenCalledTimes(2);
    click(catalog.dialog().actionNotice, "Remove saved template");
    await flushPromises();
    click(catalog.dialog().actionNotice, "Remove saved template");
    await flushPromises();
    expect(mocked.fetch).toHaveBeenLastCalledWith(
      `${base}/${ids.template}?${scope}`,
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(renderToStaticMarkup(catalog.render())).toContain("Template removed.");
  });

  it("allows preview and removal while fresh draft creation is disabled", async () => {
    mocked.presentations = false;
    mocked.fetch.mockResolvedValueOnce({ templates: [summary] }).mockResolvedValueOnce(receipt);
    const catalog = gallery();
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    await flushPromises();
    const dialog = catalog.dialog();
    expect(dialog.onUse).toBeUndefined();
    expect(dialog.metadata).toBeUndefined();
    expect(dialog.useNote).toBe("templateLibrary.presentationUnavailable");
    click(dialog.actionNotice, "Remove template");
    expect(renderToStaticMarkup(<StarterTemplatePreview {...catalog.dialog()} />)).toContain(
      "Remove saved template",
    );
  });

  it("recovers a pending draft after returning to a gallery whose template was removed", async () => {
    mocked.fetch
      .mockResolvedValueOnce({ templates: [summary] })
      .mockResolvedValueOnce(receipt)
      .mockRejectedValueOnce(new TypeError("connection lost"))
      .mockResolvedValueOnce({ templates: [] })
      .mockResolvedValueOnce({ presentation: { id: ids.presentation } });
    const original = gallery();
    original.render();
    await flushPromises();
    click(original.render(), "Preview");
    await flushPromises();
    original.dialog().onUse?.();
    await flushPromises();
    original.unmount();

    mocked.presentations = false;
    const reopened = gallery();
    reopened.render();
    await flushPromises();
    click(reopened.render(), "Retry creating draft");
    reopened.dialog().onUse?.();
    await flushPromises();
    expect(mocked.fetch.mock.calls[4]![1].body).toBe(mocked.fetch.mock.calls[2]![1].body);
    expect(mocked.uuid).toHaveBeenCalledTimes(1);
    expect(mocked.push).toHaveBeenCalledWith(`/presentation/${ids.presentation}`);
    expect(storage.size).toBe(0);
  });

  it("withdraws private catalog content when creator authority changes during a request", async () => {
    let resolve: (result: typeof receipt) => void = () => {};
    mocked.fetch.mockResolvedValueOnce({ templates: [summary] }).mockReturnValueOnce(
      new Promise((complete) => {
        resolve = complete;
      }),
    );
    const catalog = gallery();
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    const { signal } = mocked.fetch.mock.calls[1]![1];
    window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
    resolve(receipt);
    await flushPromises();
    expect(signal.aborted).toBe(true);
    expect(renderToStaticMarkup(catalog.render())).not.toContain(draft.title);
  });
});

const survey = SurveyDraftSchema.parse({
  schemaVersion: 3,
  title: "Training feedback",
  description: "Review the training.",
  items: [
    {
      required: true,
      question: {
        id: ids.source,
        type: "rating",
        prompt: "How useful was this session?",
        purpose: "opinion",
        confidence: "off",
        delivery: "main",
        basePoints: 0,
        timeLimitSeconds: 30,
        explanation: "",
        mediaId: null,
        mediaAlt: null,
        min: 1,
        max: 5,
        minLabel: "Not useful",
        maxLabel: "Very useful",
      },
    },
  ],
  pages: [
    {
      id: ids.presentation,
      title: "Training experience",
      description: "Think about your practice.",
      questionIds: [ids.source],
    },
  ],
});
const surveySummary = {
  id: ids.template,
  title: survey.title,
  description: survey.description,
  questionCount: survey.items.length,
  createdAt: summary.createdAt,
};
const surveyDetail = { template: { ...surveySummary, draft: survey } };
const surveyBase = "/v1/survey-templates";

describe("private Survey templates", () => {
  it("reviews the saved Survey revision and recovers the same save after a policy change", async () => {
    const editor = review("survey");
    editor.setSaved(false);
    expect(renderToStaticMarkup(editor.render())).toContain("Wait for your changes to save");
    expect(mocked.fetch).not.toHaveBeenCalled();

    mocked.uuid.mockReturnValue(ids.template);
    mocked.fetch
      .mockResolvedValueOnce({ sourceRevision: editor.source.revision, draft: survey })
      .mockRejectedValueOnce(
        new ApiClientError("policy changed", "SURVEY_TEMPLATE_POLICY_CHANGED", 409),
      )
      .mockResolvedValueOnce({ template: surveySummary });
    editor.setSaved(true);
    editor.render();
    await flushPromises();
    const preview = editor.render();
    expect(renderToStaticMarkup(preview)).toContain("How useful was this session?");
    expect(mocked.fetch).toHaveBeenCalledExactlyOnceWith(
      `${surveyBase}/source/${editor.source.id}?${scope}`,
      expect.objectContaining({ cache: "no-store" }),
    );
    click(preview, "Save private template");
    await flushPromises();
    expect(mocked.fetch).toHaveBeenLastCalledWith(
      `${surveyBase}?${scope}`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ id: ids.template, sourceId: ids.source, sourceRevision: 5 }),
      }),
    );
    editor.unmount();
    editor.source.revision++;
    click(editor.render(), "Retry save");
    await flushPromises();
    expect(mocked.fetch.mock.calls[2]![1].body).toBe(mocked.fetch.mock.calls[1]![1].body);
    expect(mocked.uuid).toHaveBeenCalledTimes(1);
    expect(storage.size).toBe(0);
    expect(renderToStaticMarkup(editor.render())).toContain(
      "/templates?type=surveys&amp;scope=private",
    );
  });

  it("renders the respondent preview and recovers the same remix with edited defaults", async () => {
    mocked.fetch
      .mockResolvedValueOnce({ templates: [surveySummary] })
      .mockResolvedValueOnce(surveyDetail)
      .mockRejectedValueOnce(new TypeError("connection lost"))
      .mockResolvedValueOnce({ survey: { id: ids.presentation } });
    const catalog = gallery("survey");
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    await flushPromises();
    const preview = catalog.dialog();
    const markup = renderToStaticMarkup(<StarterTemplatePreview {...preview} />);
    expect(markup).toContain("Training experience");
    expect(markup).toContain("How useful was this session?");
    expect(markup).toContain('type="radio"');
    expect(markup).not.toContain("Submit Survey");
    const title = elements(preview.metadata).find(({ type }) => type === "input")!;
    (title.props.onChange as (event: { target: { value: string } }) => void)({
      target: { value: "Follow-up training feedback" },
    });
    catalog.dialog().onUse?.();
    await flushPromises();
    mocked.surveyPages = false;
    const retry = catalog.dialog();
    expect(retry.useLabel).toBe("Retry creating draft");
    retry.onUse?.();
    await flushPromises();
    expect(mocked.fetch.mock.calls[2]![0]).toBe(`${surveyBase}/${ids.template}/use?${scope}`);
    expect(mocked.fetch.mock.calls[2]![1].body).toBe(
      JSON.stringify({
        requestId: ids.request,
        title: "Follow-up training feedback",
        description: survey.description,
      }),
    );
    expect(mocked.fetch.mock.calls[3]![1].body).toBe(mocked.fetch.mock.calls[2]![1].body);
    expect(mocked.push).toHaveBeenCalledExactlyOnceWith(`/surveys/${ids.presentation}`);
  });

  it("keeps the edited defaults when the server pauses page authoring before remix", async () => {
    mocked.fetch
      .mockResolvedValueOnce({ templates: [surveySummary] })
      .mockResolvedValueOnce(surveyDetail)
      .mockRejectedValueOnce(new ApiClientError("pages paused", "SURVEY_PAGES_NOT_ENABLED", 409));
    const catalog = gallery("survey");
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    await flushPromises();
    const fields = elements(catalog.dialog().metadata);
    const title = fields.find(({ type }) => type === "input")!;
    const description = fields.find(({ type }) => type === "textarea")!;
    const change = (field: ReactElement<Record<string, unknown>>, value: string) =>
      (field.props.onChange as (event: { target: { value: string } }) => void)({
        target: { value },
      });
    change(title, "A follow-up survey");
    change(
      elements(catalog.dialog().metadata).find(({ type }) => type === "textarea") ?? description,
      "Collect feedback after a week.",
    );
    catalog.dialog().onUse?.();
    await flushPromises();
    const reopened = catalog.dialog();
    expect(renderToStaticMarkup(reopened.actionNotice)).toContain(
      "Creating Surveys with pages is currently unavailable",
    );
    const updated = elements(reopened.metadata);
    expect(updated.find(({ type }) => type === "input")?.props.value).toBe("A follow-up survey");
    expect(updated.find(({ type }) => type === "textarea")?.props.value).toBe(
      "Collect feedback after a week.",
    );
    expect(storage.size).toBe(0);
    expect(mocked.push).not.toHaveBeenCalled();
  });

  it("still previews and removes saved paged templates when fresh remix is paused", async () => {
    mocked.surveyPages = false;
    mocked.fetch
      .mockResolvedValueOnce({ templates: [surveySummary] })
      .mockResolvedValueOnce(surveyDetail)
      .mockRejectedValueOnce(new ApiClientError("missing", "SURVEY_TEMPLATE_NOT_FOUND", 404));
    const catalog = gallery("survey");
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    await flushPromises();
    expect(catalog.dialog().onUse).toBeUndefined();
    expect(catalog.dialog().content?.kind).toBe("survey");
    click(catalog.dialog().actionNotice, "Remove template");
    expect(mocked.fetch).toHaveBeenCalledTimes(2);
    click(catalog.dialog().actionNotice, "Remove saved template");
    await flushPromises();
    expect(mocked.fetch).toHaveBeenLastCalledWith(
      `${surveyBase}/${ids.template}?${scope}`,
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(renderToStaticMarkup(catalog.render())).toContain("Template removed.");
  });
});

describe("private Idea Board templates", () => {
  const boardBase = "/v1/idea-board-templates";
  const boardDraft = {
    title: "Workshop retrospective",
    description: "What should we change?",
    identityMode: "alias",
    moderationEnabled: true,
    voteBudget: 7,
    facilitatorNotes: {
      agenda: "Warm-up",
      suggestedGroups: ["Tools"],
      starterIdeas: ["Rotate the facilitator"],
    },
  };
  const boardSummary = {
    id: ids.template,
    title: boardDraft.title,
    description: boardDraft.description,
    createdAt: summary.createdAt,
  };
  const boardDetail = { template: { ...boardSummary, draft: boardDraft } };

  it("reviews the saved settings and private notes, then posts only the reviewed revision", async () => {
    const editor = review("idea-board");
    editor.setSaved(false);
    editor.render();
    expect(mocked.fetch).not.toHaveBeenCalled();
    editor.setSaved(true);
    mocked.uuid.mockReturnValue(ids.template);
    mocked.fetch
      .mockResolvedValueOnce({ sourceRevision: editor.source.revision, draft: boardDraft })
      .mockResolvedValueOnce({ template: boardSummary });
    editor.render();
    await flushPromises();
    const preview = editor.render();
    const markup = renderToStaticMarkup(preview);
    for (const content of [
      boardDraft.title,
      boardDraft.description,
      "boards.alias",
      "7",
      "Warm-up",
      "Tools",
      "Rotate the facilitator",
      "Participant activity",
      "attached sources",
    ]) {
      expect(markup).toContain(content);
    }
    expect(mocked.fetch.mock.calls[0]![0]).toBe(`${boardBase}/source/${ids.source}?${scope}`);
    click(preview, "Save private template");
    await flushPromises();
    expect(mocked.fetch).toHaveBeenLastCalledWith(
      `${boardBase}?${scope}`,
      expect.objectContaining({
        body: JSON.stringify({
          id: ids.template,
          sourceId: ids.source,
          sourceRevision: editor.source.revision,
        }),
      }),
    );
    expect(renderToStaticMarkup(editor.render())).toContain("My Idea Board templates");
  });

  it("does not mount a private catalog for viewers", () => {
    mocked.canEdit = false;
    expect(
      elements(PrivateTemplateGallery({ kind: "idea-board" })).some(
        ({ props }) => "actorId" in props,
      ),
    ).toBe(false);
    expect(mocked.fetch).not.toHaveBeenCalled();
  });

  it("preserves edited defaults when a fresh use is blocked by a Board launch pause", async () => {
    mocked.fetch
      .mockResolvedValueOnce({ templates: [boardSummary] })
      .mockResolvedValueOnce(boardDetail)
      .mockRejectedValueOnce(
        new ApiClientError("Paused", "ROOM_CLOSED", 409, undefined, {
          boardLaunchUnavailableReason: "operational_pause",
        }),
      )
      .mockResolvedValueOnce({ board: { id: ids.presentation } });
    const catalog = gallery("idea-board");
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    await flushPromises();
    const description = "Workshop with amended timing";
    const prompt = elements(catalog.dialog().metadata).find(({ type }) => type === "textarea")!;
    (prompt.props.onChange as (event: { target: { value: string } }) => void)({
      target: { value: description },
    });
    catalog.dialog().onUse?.();
    await flushPromises();

    const paused = catalog.dialog();
    expect(renderToStaticMarkup(paused.actionNotice)).toContain("boards.launch.operationalPause");
    expect(paused.useLabel).toBe("Create Idea Board draft");
    const keptPrompt = elements(paused.metadata).find(({ type }) => type === "textarea")!;
    expect(keptPrompt.props.value).toBe(description);
    expect(keptPrompt.props.disabled).toBe(false);
    expect(storage.size).toBe(0);

    mocked.uuid.mockReturnValue(ids.source);
    paused.onUse?.();
    await flushPromises();
    expect(JSON.parse(mocked.fetch.mock.calls[3]![1].body)).toEqual({
      requestId: ids.source,
      title: boardDraft.title,
      description,
    });
    expect(mocked.push).toHaveBeenCalledExactlyOnceWith(`/boards/${ids.presentation}`);
  });

  it("recovers a committed use while fresh Board creation is paused", async () => {
    mocked.ideaBoardLaunchUnavailable = "operational_pause";
    const attempt = { requestId: ids.request, title: "Changed", description: "Retained prompt" };
    storage.set(
      `pollingpops:private-idea-board-template:v1:${ids.actor}:${ids.workspace}:use:${ids.template}`,
      JSON.stringify(attempt),
    );
    mocked.fetch
      .mockResolvedValueOnce({ templates: [boardSummary] })
      .mockResolvedValueOnce(boardDetail)
      .mockResolvedValueOnce({ board: { id: ids.presentation } });
    const catalog = gallery("idea-board");
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    await flushPromises();

    expect(catalog.dialog().useLabel).toBe("Retry creating draft");
    catalog.dialog().onUse?.();
    await flushPromises();
    expect(mocked.fetch.mock.calls[2]![1].body).toBe(JSON.stringify(attempt));
    expect(mocked.push).toHaveBeenCalledExactlyOnceWith(`/boards/${ids.presentation}`);
    expect(storage.size).toBe(0);
  });

  it("keeps a long edited prompt and retries the exact request after a lost response", async () => {
    mocked.fetch
      .mockResolvedValueOnce({ templates: [boardSummary] })
      .mockResolvedValueOnce(boardDetail)
      .mockRejectedValueOnce(new TypeError("connection lost"))
      .mockResolvedValueOnce({ board: { id: ids.presentation } });
    const catalog = gallery("idea-board");
    catalog.render();
    await flushPromises();
    click(catalog.render(), "Preview");
    await flushPromises();
    const preview = catalog.dialog();
    expect(renderToStaticMarkup(<StarterTemplatePreview {...preview} />)).toContain("Warm-up");
    const field = elements(preview.metadata).find(({ type }) => type === "textarea")!;
    expect(field.props.maxLength).toBe(2000);
    const description = "a".repeat(1900);
    (field.props.onChange as (event: { target: { value: string } }) => void)({
      target: { value: description },
    });
    catalog.dialog().onUse?.();
    await flushPromises();
    const retry = catalog.dialog();
    expect(retry.useLabel).toBe("Retry creating draft");
    retry.onUse?.();
    await flushPromises();
    expect(mocked.fetch.mock.calls[2]![0]).toBe(`${boardBase}/${ids.template}/use?${scope}`);
    expect(JSON.parse(mocked.fetch.mock.calls[2]![1].body)).toEqual({
      requestId: ids.request,
      title: boardDraft.title,
      description,
    });
    expect(mocked.fetch.mock.calls[3]![1].body).toBe(mocked.fetch.mock.calls[2]![1].body);
    expect(mocked.push).toHaveBeenCalledExactlyOnceWith(`/boards/${ids.presentation}`);
  });
});
