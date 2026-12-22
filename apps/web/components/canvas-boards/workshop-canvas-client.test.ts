import { afterEach, describe, expect, it, vi } from "vitest";
import { boardFixture, boardId } from "../../test-utils/idea-board";
import {
  listWorkshopCanvasLayouts,
  readGuestWorkshopCanvas,
  readWorkshopCanvasLayout,
  watchGuestWorkshopCanvas,
} from "./workshop-canvas-client";

afterEach(() => vi.unstubAllGlobals());

function guestCanvas() {
  return {
    schemaVersion: 1,
    id: "00000000-0000-4000-8000-000000000008",
    sourceBoardId: boardId,
    canvasSeq: 2,
    status: "active",
    objects: [],
    sourceBoard: boardFixture,
  };
}

describe("guided canvas browser boundaries", () => {
  it("uses the scoped workshop catalog and only accepts catalog fields", async () => {
    const canvasId = "00000000-0000-4000-8000-000000000008";
    const scope = {
      userId: "00000000-0000-4000-8000-000000000009",
      workspaceId: "00000000-0000-4000-8000-000000000010",
      targetBoardId: boardId,
    };
    const firstPage = {
      canvases: [{ id: canvasId, title: "Owned workshop" }],
      nextCursor: canvasId,
    };
    const lastPage = { canvases: [], nextCursor: null };
    const fetch = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json(firstPage))
      .mockResolvedValueOnce(Response.json(lastPage))
      .mockResolvedValueOnce(
        Response.json({ ...lastPage, canvases: [{ ...firstPage.canvases[0], objects: [] }] }),
      );
    vi.stubGlobal("fetch", fetch);
    const { signal } = new AbortController();

    await expect(listWorkshopCanvasLayouts(scope, signal)).resolves.toEqual(firstPage);
    await expect(listWorkshopCanvasLayouts(scope, signal, firstPage.nextCursor)).resolves.toEqual(
      lastPage,
    );
    expect(fetch.mock.calls).toHaveLength(2);
    for (const [page, [url, init]] of fetch.mock.calls.entries()) {
      const parsed = new URL(url, "http://localhost");
      expect(parsed.pathname).toBe("/v1/canvas-boards/workshop-layouts");
      expect(Object.fromEntries(parsed.searchParams)).toEqual({
        expectedActorId: scope.userId,
        expectedWorkspaceId: scope.workspaceId,
        targetBoardId: scope.targetBoardId,
        ...(page ? { cursor: firstPage.nextCursor } : {}),
      });
      expect(init).toMatchObject({ cache: "no-store", signal });
    }
    await expect(listWorkshopCanvasLayouts(scope, signal)).rejects.toThrow();
  });

  it("accepts only the requested scoped layout and rejects source wording in the projection", async () => {
    const canvasId = "00000000-0000-4000-8000-000000000008";
    const scope = {
      userId: "00000000-0000-4000-8000-000000000009",
      workspaceId: "00000000-0000-4000-8000-000000000010",
    };
    const layout = {
      ref: { canvasId, canvasSeq: 2 },
      objects: [{ type: "frame", x: 0, y: 0, width: 120, height: 100, color: "blue" }],
    };
    const fetch = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ layout }))
      .mockResolvedValueOnce(
        Response.json({ layout: { ...layout, ref: { ...layout.ref, canvasId: scope.userId } } }),
      )
      .mockResolvedValueOnce(
        Response.json({
          layout: { ...layout, objects: [{ ...layout.objects[0], text: "Private wording" }] },
        }),
      );
    vi.stubGlobal("fetch", fetch);

    const { signal } = new AbortController();
    await expect(readWorkshopCanvasLayout(canvasId, scope, signal)).resolves.toEqual(layout);
    const [url, init] = fetch.mock.calls[0]!;
    const parsed = new URL(url, "http://localhost");
    expect(parsed.pathname).toBe(`/v1/canvas-boards/${canvasId}/workshop-layout`);
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      expectedActorId: scope.userId,
      expectedWorkspaceId: scope.workspaceId,
      format: "structured",
    });
    expect(init).toMatchObject({ cache: "no-store", signal });
    await expect(readWorkshopCanvasLayout(canvasId, scope)).rejects.toThrow("Mismatched");
    await expect(readWorkshopCanvasLayout(canvasId, scope)).rejects.toThrow();
  });

  it("accepts nested layout objects and local connector endpoints without source labels", async () => {
    const canvasId = "00000000-0000-4000-8000-000000000008";
    const scope = {
      userId: "00000000-0000-4000-8000-000000000009",
      workspaceId: "00000000-0000-4000-8000-000000000010",
    };
    const objects = [
      { type: "frame", x: 0, y: 0, width: 400, height: 300, color: "mint" },
      { type: "sticky", x: 40, y: 50, width: 120, height: 100, color: "mint", parentIndex: 0 },
    ];
    const connector = {
      type: "connector",
      parentIndex: 0,
      from: { objectIndex: 0, anchor: "right" },
      to: { objectIndex: 1, anchor: "left" },
      routing: "straight",
      lineColor: "neutral",
      lineStyle: "solid",
      strokeWidth: 2,
      opacity: 1,
      startMarker: "none",
      endMarker: "arrow",
    };
    const ref = { canvasId, canvasSeq: 3, format: "structured" };
    const layout = { ref, objects: [...objects, connector] };
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ layout }))
        .mockResolvedValueOnce(
          Response.json({
            layout: { ref, objects: [...objects, { ...connector, text: "Original label" }] },
          }),
        ),
    );

    await expect(readWorkshopCanvasLayout(canvasId, scope)).resolves.toEqual(layout);
    await expect(readWorkshopCanvasLayout(canvasId, scope)).rejects.toThrow();
  });

  it("keeps board credentials out of URLs and omits creator cookies on snapshots and live streams", async () => {
    const token = "ab".repeat(32);
    const change = vi.fn();
    const encoder = new TextEncoder();
    const fetch = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ board: guestCanvas() }))
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  JSON.stringify({ type: "canvas.ready", sourceBoardId: boardId }) + "\n",
                ),
              );
              controller.close();
            },
          }),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    await readGuestWorkshopCanvas(boardId, token);
    await expect(
      watchGuestWorkshopCanvas(boardId, token, new AbortController().signal, change, vi.fn()),
    ).rejects.toThrow("interrupted");
    expect(change).toHaveBeenCalledOnce();
    for (const [url, init] of fetch.mock.calls) {
      expect(url).not.toContain(token);
      expect(url).not.toContain("?");
      expect(init).toMatchObject({
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        headers: { authorization: `Bearer ${token}` },
      });
    }
  });

  it("rejects mismatched sources and unexpected private projection fields", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          board: { ...guestCanvas(), sourceBoardId: "00000000-0000-4000-8000-000000000009" },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          board: {
            ...guestCanvas(),
            sourceBoard: { ...boardFixture, guests: [{ tokenHash: "private" }] },
          },
        }),
      );
    vi.stubGlobal("fetch", fetch);
    await expect(readGuestWorkshopCanvas(boardId, "ab".repeat(32))).rejects.toThrow("Mismatched");
    await expect(readGuestWorkshopCanvas(boardId, "ab".repeat(32))).rejects.toThrow();
  });

  it("clears the guest canvas on a revoked-access event without applying a stale change", async () => {
    const encoder = new TextEncoder();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  encoder.encode('{"type":"access.revoked"}\n{"type":"canvas.changed"}\n'),
                );
                controller.close();
              },
            }),
          ),
      ),
    );
    const changed = vi.fn();
    const revoked = vi.fn();
    await watchGuestWorkshopCanvas(
      boardId,
      "ab".repeat(32),
      new AbortController().signal,
      changed,
      revoked,
    );
    expect(revoked).toHaveBeenCalledOnce();
    expect(changed).not.toHaveBeenCalled();
  });
});
