import { authoringDraftContentHash, type AuthoringJob } from "@openround/contracts";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import type * as ReactModule from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../lib/api";
import { sourcePackFixtures } from "../test-utils/recovery-pack-source";

const mocked = vi.hoisted(() => ({
  hooks: null as { cursor: number; slots: unknown[]; effects: Array<() => void> } | null,
  request: vi.fn(),
  insert: vi.fn(),
  push: vi.fn(),
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof ReactModule>()),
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
  useCallback: <T,>(callback: T) => callback,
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
  insert: `/v1/presentations/${presentationId}/blocks/source-proposals`,
};

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

async function editor(job: AuthoringJob) {
  mocked.request.mockImplementation((path, init) => {
    if (path === endpoints.status) {
      return Promise.resolve({ status: { enabled: true, monthlyLimit: null, used: 0 } });
    }
    if (path === endpoints.jobs) return Promise.resolve({ jobs: [job] });
    return mocked.insert(path, init);
  });
  const onInserted = vi.fn();
  const props: Parameters<typeof AuthoringAssistant>[0] = {
    artifactType: "presentation",
    canEdit: true,
    plain: true,
    insertionTarget: { presentationId, afterBlockId, expectedRevision: 8, onInserted },
  };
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
  return {
    onInserted,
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

describe("trusted source insertion in the Presentation editor", () => {
  it("retries the same reviewed intent after lost or malformed acknowledgements", async () => {
    const { job } = sourcePackFixtures();
    const view = await editor(job);
    mocked.insert.mockRejectedValueOnce(new TypeError("Connection lost"));
    await view.insert();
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
