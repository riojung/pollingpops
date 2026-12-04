import {
  PRESENTATION_TEXT_LANGUAGES,
  authoringDraftContentHash,
  type AuthoringJob,
  type PresentationTextLanguage,
} from "@openround/contracts";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import type * as ReactModule from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../lib/api";
import { ApiClientError } from "../lib/api";
import { sourcePackFixtures } from "../test-utils/recovery-pack-source";

const mocked = vi.hoisted(() => ({
  hooks: null as { cursor: number; slots: unknown[]; effects: Array<() => void> } | null,
  request: vi.fn(),
  insert: vi.fn(),
  push: vi.fn(),
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof ReactModule>()),
  useId: () => "source-output-language",
  useState: <T,>(initial: T | (() => T)) => {
    const hooks = mocked.hooks!;
    const index = hooks.cursor++;
    if (!(index in hooks.slots))
      hooks.slots[index] = typeof initial === "function" ? (initial as () => T)() : initial;
    return [
      hooks.slots[index] as T,
      (value: T | ((current: T) => T)) => {
        hooks.slots[index] =
          typeof value === "function"
            ? (value as (current: T) => T)(hooks.slots[index] as T)
            : value;
      },
    ];
  },
  useRef: <T,>(initial: T) => {
    const hooks = mocked.hooks!;
    const index = hooks.cursor++;
    hooks.slots[index] ??= { current: initial };
    return hooks.slots[index];
  },
  useCallback: <T,>(callback: T, deps: ReactModule.DependencyList) => {
    const hooks = mocked.hooks!;
    const index = hooks.cursor++;
    const previous = hooks.slots[index] as
      { callback: T; deps: ReactModule.DependencyList } | undefined;
    if (previous && deps.every((value, i) => value === previous.deps[i])) return previous.callback;
    hooks.slots[index] = { callback, deps };
    return callback;
  },
  useEffect: (effect: () => void, deps: ReactModule.DependencyList) => {
    const hooks = mocked.hooks!;
    const index = hooks.cursor++;
    const previous = hooks.slots[index] as ReactModule.DependencyList | undefined;
    if (previous && deps.every((value, i) => value === previous[i])) return;
    hooks.slots[index] = deps;
    hooks.effects.push(effect);
  },
}));
vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof ApiModule>()),
  apiFetch: mocked.request,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocked.push }) }));
vi.mock("./locale-provider", () => ({
  useLocale: () => ({ locale: "en-CA", t: (key: string) => key }),
}));
vi.mock("./workspace/workspace-provider", () => ({
  useWorkspace: () => ({ creator: { userId: "editor", workspaceId: "workspace" }, canEdit: true }),
}));

import { AuthoringAssistant } from "./authoring-assistant";

const presentationId = "10000000-0000-4000-8000-000000000020";
const afterBlockId = "10000000-0000-4000-8000-000000000021";
const insertedBlockIds = [
  "10000000-0000-4000-8000-000000000022",
  "10000000-0000-4000-8000-000000000023",
  "10000000-0000-4000-8000-000000000024",
];
const endpoints = {
  status: "/v1/authoring/status",
  jobs: "/v1/authoring/jobs",
  create: "/v1/authoring/jobs?expectedWorkspaceId=workspace",
  createLocalized: "/v1/authoring/jobs/localized?expectedWorkspaceId=workspace",
  insert: `/v1/presentations/${presentationId}/blocks/source-proposals`,
};

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

async function assistant(
  props: Parameters<typeof AuthoringAssistant>[0],
  jobs: AuthoringJob[],
  outputLocales?: PresentationTextLanguage[],
) {
  mocked.request.mockImplementation((path, init) => {
    if (path === endpoints.status) {
      return Promise.resolve({
        status: {
          enabled: true,
          monthlyLimit: null,
          used: 0,
          ...(outputLocales ? { outputLocales } : {}),
        },
      });
    }
    if (path === endpoints.jobs) return Promise.resolve({ jobs });
    return mocked.insert(path, init);
  });
  const slots: unknown[] = [];
  function render() {
    const wrapper = AuthoringAssistant(props)!;
    const Component = wrapper.type as (props: typeof wrapper.props) => ReactNode;
    const hooks = { cursor: 0, slots, effects: [] as Array<() => void> };
    mocked.hooks = hooks;
    try {
      return elements(Component(wrapper.props));
    } finally {
      mocked.hooks = null;
      hooks.effects.forEach((effect) => effect());
    }
  }
  render();
  await Promise.resolve();
  return render;
}

async function editor(job: AuthoringJob, otherJobs: AuthoringJob[] = []) {
  const onInserted = vi.fn();
  const props: Parameters<typeof AuthoringAssistant>[0] = {
    artifactType: "presentation",
    canEdit: true,
    plain: true,
    insertionTarget: { presentationId, afterBlockId, expectedRevision: 8, onInserted },
  };
  const render = await assistant(props, [job, ...otherJobs]);
  return {
    onInserted,
    render,
    target: props.insertionTarget!,
    async insert() {
      const button = render().find(
        ({ type, props }) =>
          type === "button" && props.children === "delivery.assistant.insertSelected",
      )!;
      expect(button.props.disabled).toBe(false);
      (button.props.onClick as () => void)();
      await Promise.resolve();
    },
    toggleSlide(index: number) {
      const option = render().filter(
        ({ props }) => props.className === "authoring-proposal-option",
      )[index]!;
      const input = elements(option).find(({ type }) => type === "input")!;
      (input.props.onChange as () => void)();
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("trusted-source output language", () => {
  const text = "Trusted learning material for creating a diagnostic and a recheck.";
  const source = {
    sourceType: "pasted_text",
    sourceName: "delivery.assistant.pastedSource",
    text,
  };

  function input(
    render: () => ReturnType<typeof elements>,
    name: "select" | "textarea",
    value: string,
  ) {
    const field = render().find(({ type }) => type === name)!;
    (field.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
  }

  function submit(render: () => ReturnType<typeof elements>) {
    const form = render().find(({ type }) => type === "form")!;
    return (form.props.onSubmit as (event: { preventDefault: () => void }) => Promise<void>)({
      preventDefault: vi.fn(),
    });
  }

  it.each([[undefined], [[]], [["fr"]]] satisfies Array<[PresentationTextLanguage[] | undefined]>)(
    "keeps the current default request when advertised languages are %j",
    async (outputLocales) => {
      const { job } = sourcePackFixtures();
      const render = await assistant({ canEdit: true, plain: true }, [], outputLocales);
      expect(render().find(({ type }) => type === "select")?.props.value).toBe(
        outputLocales?.length ? "" : undefined,
      );
      mocked.insert.mockResolvedValue({ job });
      input(render, "textarea", text);
      await submit(render);
      expect(mocked.insert).toHaveBeenCalledExactlyOnceWith(endpoints.create, {
        method: "POST",
        body: expect.any(String),
      });
      expect(JSON.parse(mocked.insert.mock.lastCall![1].body)).toEqual({
        ...source,
        requestId: expect.any(String),
      });
    },
  );

  it.each(["round", "presentation", "recovery_pack", "insertion"] as const)(
    "offers all supported languages and submits the explicit selection for %s",
    async (destination) => {
      const { job } = sourcePackFixtures();
      const localizedJob = { ...job, outputLocale: "fr" as const };
      const outputLocales = PRESENTATION_TEXT_LANGUAGES.map(({ code }) => code);
      const render = await assistant(
        {
          canEdit: true,
          plain: true,
          artifactType: destination === "insertion" ? "presentation" : destination,
          ...(destination === "insertion"
            ? {
                insertionTarget: {
                  presentationId,
                  afterBlockId,
                  expectedRevision: 8,
                  onInserted: vi.fn(),
                },
              }
            : {}),
        },
        [localizedJob],
        outputLocales,
      );
      expect(
        render()
          .filter(({ type }) => type === "option")
          .map(({ props }) => props.value),
      ).toEqual(["", ...outputLocales]);
      expect(
        render().find(({ type, props }) => type === "option" && props.value === "fr")?.props
          .children,
      ).toBe("French");
      expect(
        render().some(({ type, props }) => type === "span" && props.children === "French"),
      ).toBe(true);

      mocked.insert.mockResolvedValue({ job: localizedJob });
      input(render, "textarea", text);
      input(render, "select", "fr");
      await submit(render);
      expect(mocked.insert).toHaveBeenCalledExactlyOnceWith(endpoints.createLocalized, {
        method: "POST",
        body: expect.any(String),
      });
      expect(JSON.parse(mocked.insert.mock.lastCall![1].body)).toEqual({
        ...source,
        outputLocale: "fr",
        requestId: expect.any(String),
      });
    },
  );

  it.each(["creation", "insertion"] as const)(
    "names checkpoint selections from their generated prompts during Presentation %s",
    async (destination) => {
      const { job } = sourcePackFixtures();
      const prompts = ["Comment former deux groupes égaux ?", "Comment partager équitablement ?"];
      const localizedJob: AuthoringJob = {
        ...job,
        id: "10000000-0000-4000-8000-000000000079",
        outputLocale: "fr",
        output: {
          ...job.output!,
          checkpointSet: {
            ...job.output!.checkpointSet,
            questions: job.output!.checkpointSet.questions.map((question, index) => ({
              ...question,
              prompt: prompts[index]!,
            })),
          },
        },
      };
      const render =
        destination === "insertion"
          ? (await editor(localizedJob, [job])).render
          : await assistant({ artifactType: "presentation", canEdit: true, plain: true }, [
              localizedJob,
              job,
            ]);
      const checkpointInputs = () =>
        render()
          .filter(({ props }) => props.className === "authoring-question-proposal")
          .map((question) => elements(question).find(({ type }) => type === "input")!);
      const nodes = render();
      const inputs = checkpointInputs();
      const labels = inputs.map(({ props }) => props["aria-labelledby"]);
      const expectedQuestions = [localizedJob, job].flatMap(({ outputLocale, output }) =>
        output!.checkpointSet.questions.map(({ prompt }) => ({ lang: outputLocale ?? "", prompt })),
      );
      expect(inputs).toHaveLength(expectedQuestions.length);
      expect(new Set(labels).size).toBe(inputs.length);
      inputs.forEach(({ props }, index) => {
        const { lang, prompt } = expectedQuestions[index]!;
        expect(props).toMatchObject({ type: "checkbox", lang, checked: true });
        expect(props["aria-label"]).toBeUndefined();
        expect(
          nodes.find((node) => node.props.id === props["aria-labelledby"])?.props,
        ).toMatchObject({ lang, children: prompt });
        expect(
          nodes.find((node) => node.props.id === props["aria-describedby"])?.props,
        ).toMatchObject({ lang: "en-CA", children: "delivery.assistant.recoveryPaired" });
      });

      (inputs[2]!.props.onChange as () => void)();
      expect(checkpointInputs().map(({ props }) => props.checked)).toEqual([
        true,
        true,
        false,
        false,
      ]);
      expect(checkpointInputs().map(({ props }) => props["aria-labelledby"])).toEqual(labels);
    },
  );

  it("retries an explicit selection exactly and starts a new request when the locale changes", async () => {
    const render = await assistant({ canEdit: true, plain: true }, [], ["fr", "ko"]);
    mocked.insert.mockRejectedValue(new TypeError("Connection lost"));
    input(render, "textarea", text);
    input(render, "select", "fr");
    await submit(render);
    const first = mocked.insert.mock.lastCall!;
    const firstBody = JSON.parse(first[1].body);
    expect(first[0]).toBe(endpoints.createLocalized);
    await submit(render);
    expect(mocked.insert.mock.lastCall).toEqual(first);

    input(render, "select", "ko");
    mocked.insert.mockRejectedValueOnce(new ApiClientError("Route missing", "NOT_FOUND", 404));
    await submit(render);
    expect(mocked.insert).toHaveBeenCalledTimes(3);
    const korean = mocked.insert.mock.lastCall!;
    expect(korean[0]).toBe(endpoints.createLocalized);
    expect(JSON.parse(korean[1].body)).toMatchObject({ outputLocale: "ko" });
    expect(JSON.parse(korean[1].body).requestId).not.toBe(firstBody.requestId);

    input(render, "select", "");
    await submit(render);
    const defaultRequest = mocked.insert.mock.lastCall!;
    expect(defaultRequest[0]).toBe(endpoints.create);
    const defaultBody = JSON.parse(defaultRequest[1].body);
    expect(defaultBody).not.toHaveProperty("outputLocale");
    expect(defaultBody.requestId).not.toBe(JSON.parse(korean[1].body).requestId);
  });
});

describe("trusted source insertion in the Presentation editor", () => {
  it("cancels a ready proposal only when explicitly requested and removes its review", async () => {
    const { job } = sourcePackFixtures();
    const view = await editor(job);
    const cancel = view
      .render()
      .find(({ type, props }) => type === "button" && props.children === "Cancel proposal")!;
    expect(cancel.props.disabled).toBe(false);
    expect(mocked.insert).not.toHaveBeenCalled();
    mocked.insert.mockResolvedValueOnce({
      job: { ...job, status: "failed", output: null, canceledAt: job.updatedAt },
    });
    await (cancel.props.onClick as () => Promise<void>)();
    await Promise.resolve();
    expect(mocked.insert).toHaveBeenCalledExactlyOnceWith(
      `/v1/authoring/jobs/${job.id}/cancel?expectedWorkspaceId=workspace`,
      { method: "POST" },
    );
    const nodes = view.render();
    expect(nodes.find(({ props }) => props.className === "status-pill")?.props.children).toBe(
      "Proposal canceled.",
    );
    expect(nodes.some(({ props }) => props.children === "delivery.assistant.insertSelected")).toBe(
      false,
    );
  });

  it.each(["pending", "processing"] as const)(
    "cancels a %s job while ignoring an older history read",
    async (status) => {
      const { job } = sourcePackFixtures();
      const queued = { ...job, status, output: null };
      const ready = { ...job };
      let poll: () => void = () => undefined;
      vi.stubGlobal("window", {
        setTimeout: (callback: () => void) => {
          poll = callback;
          return 1;
        },
        clearTimeout: vi.fn(),
      });
      const view = await editor(queued);
      const cancel = view
        .render()
        .find(({ type, props }) => type === "button" && props.children === "Cancel proposal")!;
      const ordinary = mocked.request.getMockImplementation()!;
      let finishHistory: (value: { jobs: AuthoringJob[] }) => void = () => undefined;
      mocked.request.mockImplementation((path, init) => {
        if (path === endpoints.jobs) {
          return new Promise<{ jobs: AuthoringJob[] }>((resolve) => {
            finishHistory = resolve;
          });
        }
        return ordinary(path, init);
      });
      poll();
      mocked.insert.mockResolvedValueOnce({
        job: { ...queued, status: "failed", canceledAt: job.updatedAt },
      });
      await (cancel.props.onClick as () => Promise<void>)();
      finishHistory({ jobs: [ready] });
      await Promise.resolve();
      const nodes = view.render();
      expect(nodes.find(({ props }) => props.className === "status-pill")?.props.children).toBe(
        "Proposal canceled.",
      );
      expect(
        nodes.some(({ props }) => props.children === "delivery.assistant.insertSelected"),
      ).toBe(false);
    },
  );

  it.each([false, true])(
    "replays the exact saved insertion after external cancellation (receipt absent: %s)",
    async (canceled) => {
      const { job } = sourcePackFixtures();
      const queued: AuthoringJob = {
        ...job,
        id: "10000000-0000-4000-8000-000000000079",
        status: "pending",
        output: null,
      };
      let poll: () => void = () => undefined;
      vi.stubGlobal("window", {
        setTimeout: (callback: () => void) => {
          poll = callback;
          return 1;
        },
        clearTimeout: vi.fn(),
      });
      const view = await editor(job, [queued]);
      mocked.insert.mockRejectedValueOnce(new TypeError("Connection lost"));
      await view.insert();
      const first = mocked.insert.mock.calls[0]!;
      mocked.request.mockResolvedValueOnce({
        jobs: [{ ...job, status: "failed", output: null, canceledAt: job.updatedAt }, queued],
      });
      poll();
      await Promise.resolve();
      const nodes = view.render();
      expect(
        nodes.some(({ props }) => props.children === "delivery.assistant.insertSelected"),
      ).toBe(false);
      const retry = nodes.find(
        ({ type, props }) => type === "button" && props.children === "Retry exact application",
      )!;
      expect(retry.props.disabled).toBe(false);
      if (canceled) {
        mocked.insert.mockRejectedValueOnce(new ApiClientError("Conflict", "CONFLICT", 409));
        await (retry.props.onClick as () => Promise<void>)();
        expect(
          view.render().some(({ props }) => props.children === "Retry exact application"),
        ).toBe(true);
        mocked.insert.mockRejectedValueOnce(
          new ApiClientError("Canceled", "AUTHORING_JOB_CANCELED", 409),
        );
      } else {
        mocked.insert.mockResolvedValueOnce({ insertedBlockIds });
      }
      await (retry.props.onClick as () => Promise<void>)();
      expect(mocked.insert.mock.calls).toEqual(Array<unknown>(canceled ? 3 : 2).fill(first));
      if (canceled) expect(view.onInserted).not.toHaveBeenCalled();
      else expect(view.onInserted).toHaveBeenCalledExactlyOnceWith(insertedBlockIds);
      expect(view.render().some(({ props }) => props.children === "Retry exact application")).toBe(
        false,
      );
    },
  );

  it("retries the same reviewed intent after lost or malformed acknowledgements", async () => {
    const { job } = sourcePackFixtures();
    const view = await editor(job);
    mocked.insert.mockRejectedValueOnce(new TypeError("Connection lost"));
    await view.insert();
    expect(
      view
        .render()
        .some(({ type, props }) => type === "button" && props.children === "Cancel proposal"),
    ).toBe(false);
    const first = mocked.insert.mock.calls[0]!;
    const firstBody = JSON.parse(first[1].body);
    const receipt = {
      schemaVersion: 1,
      destination: "presentation",
      artifactId: presentationId,
      jobId: job.id,
      mutationId: firstBody.mutationId,
      draftRevision: 9,
    };
    mocked.insert
      .mockResolvedValueOnce({ insertedBlockIds: "invalid" })
      .mockResolvedValueOnce({ insertedBlockIds, receipt: { ...receipt, draftRevision: 10 } })
      .mockResolvedValueOnce({ insertedBlockIds, receipt })
      .mockResolvedValue({ insertedBlockIds });

    await view.insert();
    expect(mocked.insert.mock.calls[1]).toEqual(first);
    expect(view.onInserted).not.toHaveBeenCalled();
    await view.insert();
    expect(mocked.insert.mock.calls[2]).toEqual(first);
    expect(view.onInserted).not.toHaveBeenCalled();
    await view.insert();
    expect(mocked.insert.mock.calls[3]).toEqual(first);
    expect(view.onInserted).toHaveBeenCalledExactlyOnceWith(insertedBlockIds);
    expect(mocked.push).not.toHaveBeenCalled();

    expect(first[0]).toBe(endpoints.insert);
    expect(firstBody).toEqual({
      authoringJobId: job.id,
      proposalHash: authoringDraftContentHash(job.output),
      selectedQuestionIds: job.output!.checkpointSet.questions.map(({ id }) => id),
      afterBlockId,
      expectedRevision: 8,
      mutationId: expect.any(String),
    });
    await view.insert();
    expect(JSON.parse(mocked.insert.mock.calls[4]![1].body).mutationId).not.toBe(
      firstBody.mutationId,
    );
    expect(view.onInserted).toHaveBeenCalledTimes(2);
  });

  it("replays the original insertion for the same selections and uses new mutations for changes", async () => {
    const { job } = sourcePackFixtures();
    job.output!.contentSlideProposals = ["First", "Second"].map((title, index) => ({
      id: `10000000-0000-4000-8000-00000000003${index}`,
      kind: "content",
      layout: "section",
      title,
      body: "",
      citations: [{ locator: "paragraph 1", excerpt: "Review the reference" }],
    }));
    const view = await editor(job);
    mocked.insert.mockRejectedValue(new TypeError("Connection lost"));
    const send = async () => {
      await view.insert();
      return JSON.parse(mocked.insert.mock.lastCall![1].body);
    };

    const first = await send();
    const firstRequest = mocked.insert.mock.lastCall;
    view.toggleSlide(0);
    const fewerSlides = await send();
    expect(fewerSlides.selectedContentSlideIds).toEqual(first.selectedContentSlideIds.slice(1));
    expect(fewerSlides.mutationId).not.toBe(first.mutationId);
    view.toggleSlide(0);
    mocked.insert.mockResolvedValueOnce({
      insertedBlockIds,
      receipt: {
        schemaVersion: 1,
        destination: "presentation",
        artifactId: presentationId,
        jobId: job.id,
        mutationId: first.mutationId,
        draftRevision: 9,
      },
    });
    await view.insert();
    expect(mocked.insert.mock.lastCall).toEqual(firstRequest);
    expect(view.onInserted).toHaveBeenCalledExactlyOnceWith(insertedBlockIds);

    const reordered = await send();
    expect(reordered.selectedContentSlideIds).toEqual([...first.selectedContentSlideIds].reverse());
    expect(reordered.mutationId).not.toBe(first.mutationId);
    view.target.afterBlockId = null;
    const moved = await send();
    expect(moved.mutationId).not.toBe(reordered.mutationId);
    view.target.expectedRevision += 1;
    const revised = await send();
    expect(revised.mutationId).not.toBe(moved.mutationId);
    expect(await send()).toEqual(revised);
    view.target.presentationId = "10000000-0000-4000-8000-000000000025";
    const otherDeck = await send();
    expect(otherDeck.mutationId).not.toBe(revised.mutationId);
    expect(mocked.insert.mock.lastCall![0]).toContain(view.target.presentationId);
    job.output!.checkpointSet.title = "Updated proposal";
    const updatedProposal = await send();
    expect(updatedProposal.proposalHash).not.toBe(otherDeck.proposalHash);
    expect(updatedProposal.mutationId).not.toBe(otherDeck.mutationId);
    expect(await send()).toEqual(updatedProposal);
  });
});
