import type { APIRequestContext } from "@playwright/test";
import { expect, it, vi } from "vitest";
import { cleanupPm07Fixtures } from "../beta-e2e/pm07-facilitator-cleanup";
import { e01ApiUrl } from "../beta-e2e/presentation-e01-support";

it("bounds each cleanup request and continues after archive and delete failures", async () => {
  const calls: string[] = [];
  const post = vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    calls.push(`POST ${path}`);
    if (path.endsWith("/first/archive")) throw new Error("Synthetic transport failure");
    return { status: () => 503 };
  });
  const remove = vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    calls.push(`DELETE ${path}`);
    return { status: () => (path.endsWith("/first") ? 409 : 204) };
  });
  const request = { post, delete: remove } as unknown as APIRequestContext;

  await expect(
    cleanupPm07Fixtures(request, { presentationIds: ["first", "second"], folderId: "folder" }),
  ).resolves.toEqual([
    "Archive fixture Presentation first failed to complete",
    "Delete fixture Presentation first returned HTTP 409",
    "Archive fixture Presentation second returned HTTP 503",
  ]);
  expect(calls).toEqual([
    "POST /v1/presentations/first/archive",
    "DELETE /v1/presentations/first",
    "POST /v1/presentations/second/archive",
    "DELETE /v1/presentations/second",
    "DELETE /v1/folders/folder",
  ]);
  expect(post).toHaveBeenCalledWith(`${e01ApiUrl}/v1/presentations/first/archive`, {
    data: { archived: true },
    failOnStatusCode: false,
    timeout: 2_000,
  });
  expect(remove).toHaveBeenCalledWith(`${e01ApiUrl}/v1/folders/folder`, {
    failOnStatusCode: false,
    timeout: 2_000,
  });
});
