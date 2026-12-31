import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import type * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page, {
  metadata,
} from "../../../app/library/published-slide/[presentationId]/[versionId]/[slideId]/page";
import { SESSION_LOGOUT_EVENT } from "../../../lib/idle-session";
import { AUTH_CHANGE_EVENT } from "../../../lib/api";
import { hookHarness, flushPromises } from "../../canvas-artifact-links/test-support";
import { PublishedSlideReader } from "./published-slide-reader";

const browser = vi.hoisted(() => ({
  userId: "actor-a",
  workspaceId: "workspace-a",
  loading: false,
  refreshAccount: vi.fn(async () => undefined),
}));
vi.mock("react", async (original) => {
  const { hookReact } = await import("../../canvas-artifact-links/test-support");
  return hookReact(await original<typeof React>());
});
vi.mock("../../locale-provider", () => ({
  useLocale: () => ({
    locale: "en-CA",
    t: (key: string) =>
      ({ "common.loading": "Loading…", "workspace.retry": "Try again" })[key] ?? key,
  }),
}));
vi.mock("../workspace-provider", () => ({
  WorkspaceProvider: ({ children }: { children: ReactNode }) => children,
  useWorkspace: () => ({
    creator: { userId: browser.userId, workspaceId: browser.workspaceId },
    loading: browser.loading,
    productFeatures: { workspaceShell: true },
    refreshAccount: browser.refreshAccount,
  }),
}));

const ids = {
  presentationId: "00000000-0000-4000-8000-000000000001",
  versionId: "00000000-0000-4000-8000-000000000002",
  slideId: "00000000-0000-4000-8000-000000000003",
};
const slide = {
  ...ids,
  presentationTitle: "Audience training",
  texts: [
    { role: "title", text: "Open <strong>discussion</strong>" },
    { role: "body", text: "First line\n\nSecond line <script>" },
  ],
};
const fetchSlide = vi.fn<typeof fetch>();
const unmount: Array<() => void> = [];

function pendingResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

function reader(getProps: () => ComponentProps<typeof PublishedSlideReader> = () => ids) {
  const view = hookHarness(() => {
    const wrapper = PublishedSlideReader(getProps());
    const child = wrapper.props.children as ReactElement<
      ComponentProps<typeof PublishedSlideReader>
    >;
    const component = child.type as (props: typeof child.props) => ReactNode;
    return component(child.props);
  });
  unmount.push(view.unmount);
  return {
    markup: () => renderToStaticMarkup(view.render()),
    retry: () => {
      const button = elements(view.render()).find((node) => node.type === "button");
      expect(button).toBeDefined();
      (button?.props.onClick as () => void)();
    },
  };
}

beforeEach(() => {
  browser.userId = "actor-a";
  browser.workspaceId = "workspace-a";
  browser.loading = false;
  browser.refreshAccount.mockClear();
  fetchSlide.mockReset();
  vi.stubGlobal("fetch", fetchSlide);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
});

afterEach(() => {
  unmount.splice(0).forEach((cleanup) => cleanup());
  vi.unstubAllGlobals();
});

describe("published Library slide reader", () => {
  it("uses generic private route metadata and renders the exact authored text with heading semantics", async () => {
    fetchSlide.mockResolvedValueOnce(Response.json(slide));
    const page = await Page({ params: Promise.resolve(ids) });
    expect(metadata).toMatchObject({
      title: "Published slide",
      robots: { index: false, follow: false, nocache: true, noarchive: true },
      referrer: "no-referrer",
    });
    const view = reader(() => page.props);
    expect(view.markup()).toContain("Loading…");
    await flushPromises();
    expect(fetchSlide).toHaveBeenCalledExactlyOnceWith(
      `/v1/library/presentations/${ids.presentationId}/versions/${ids.versionId}/slides/${ids.slideId}`,
      expect.objectContaining({
        cache: "no-store",
        credentials: "include",
        signal: expect.any(AbortSignal),
      }),
    );
    const markup = view.markup();
    expect(markup).toContain('href="/library"');
    expect(markup).toContain("Audience training</h2>");
    expect(markup).toContain("Open &lt;strong&gt;discussion&lt;/strong&gt;</h3>");
    expect(markup).toContain("First line\n\nSecond line &lt;script&gt;</p>");
    expect(markup).not.toMatch(/<(script|form|input|textarea|img|iframe|button)\b/);
  });

  it("preserves a legacy slide ID spelling and the language of authored text", async () => {
    const target = { ...ids, slideId: "A0000000-0000-4000-8000-000000000003" };
    fetchSlide.mockResolvedValueOnce(
      Response.json({
        ...slide,
        ...target,
        texts: [{ role: "body", text: "引き継ぎを確認してください。", lang: "ja" }],
      }),
    );
    const view = reader(() => target);
    view.markup();
    await flushPromises();
    expect(fetchSlide).toHaveBeenCalledOnce();
    expect(fetchSlide.mock.calls[0]?.[0]).toBe(
      `/v1/library/presentations/${target.presentationId}/versions/${target.versionId}/slides/${target.slideId}`,
    );
    expect(view.markup()).toContain('<p lang="ja" dir="auto">引き継ぎを確認してください。</p>');
  });

  it("uses a generic unavailable message and permits retry after a transient response", async () => {
    fetchSlide.mockResolvedValueOnce(
      Response.json({ error: { message: "private failure" } }, { status: 503 }),
    );
    fetchSlide.mockResolvedValueOnce(
      Response.json({ error: { message: "private reason" } }, { status: 404 }),
    );
    const view = reader();
    view.markup();
    await flushPromises();
    expect(view.markup()).toContain("Try again");
    expect(view.markup()).not.toContain("private failure");
    view.retry();
    expect(view.markup()).toContain("Loading…");
    await flushPromises();
    const markup = view.markup();
    expect(markup).toContain("This published slide is unavailable.");
    expect(markup).toContain('href="/library"');
    expect(markup).not.toMatch(/private reason|Try again|Audience training/);
  });

  it.each([
    ["mismatched", { ...slide, versionId: ids.slideId }],
    ["empty", { ...slide, texts: [] }],
  ])(
    "discards a previous workspace response and treats a %s slide as unavailable",
    async (_label, next) => {
      const previous = pendingResponse();
      fetchSlide.mockReturnValueOnce(previous.promise);
      fetchSlide.mockResolvedValueOnce(Response.json(next));
      const view = reader();
      view.markup();
      const signal = fetchSlide.mock.calls[0]?.[1]?.signal;
      browser.workspaceId = "workspace-b";
      expect(view.markup()).toContain("Loading…");
      expect(signal?.aborted).toBe(true);
      previous.resolve(Response.json(slide));
      await flushPromises();
      const markup = view.markup();
      expect(markup).toContain("This published slide is unavailable.");
      expect(markup).not.toContain("Audience training");
    },
  );

  it("revalidates visible content on auth change and stops reading on logout", async () => {
    const next = pendingResponse();
    fetchSlide.mockResolvedValueOnce(Response.json(slide));
    fetchSlide.mockReturnValueOnce(next.promise);
    const view = reader();
    view.markup();
    await flushPromises();
    expect(view.markup()).toContain("Audience training");
    window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
    expect(browser.refreshAccount).toHaveBeenCalledOnce();
    expect(view.markup()).not.toContain("Audience training");
    const signal = fetchSlide.mock.calls[1]?.[1]?.signal;
    window.dispatchEvent(new Event(SESSION_LOGOUT_EVENT));
    expect(signal?.aborted).toBe(true);
    next.resolve(Response.json(slide));
    await flushPromises();
    expect(view.markup()).toContain("This published slide is unavailable.");
    window.dispatchEvent(new Event("focus"));
    expect(view.markup()).not.toContain("Audience training");
    expect(fetchSlide).toHaveBeenCalledTimes(2);
  });
});
