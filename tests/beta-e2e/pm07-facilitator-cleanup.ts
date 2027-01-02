import type { APIRequestContext, APIResponse } from "@playwright/test";
import { e01ApiUrl } from "./presentation-e01-support";

export async function cleanupPm07Fixtures(
  request: APIRequestContext,
  { presentationIds, folderId }: { presentationIds: readonly string[]; folderId?: string },
): Promise<string[]> {
  const failures: string[] = [];
  const options = { failOnStatusCode: false, timeout: 2_000 };
  const attempt = async (
    label: string,
    expectedStatus: number,
    send: () => Promise<APIResponse>,
  ) => {
    try {
      const status = (await send()).status();
      if (status !== expectedStatus) failures.push(`${label} returned HTTP ${status}`);
    } catch {
      // Playwright request errors can include authentication headers in their call logs.
      failures.push(`${label} failed to complete`);
    }
  };

  for (const id of presentationIds) {
    const url = `${e01ApiUrl}/v1/presentations/${id}`;
    await attempt(`Archive fixture Presentation ${id}`, 200, () =>
      request.post(`${url}/archive`, { ...options, data: { archived: true } }),
    );
    await attempt(`Delete fixture Presentation ${id}`, 204, () => request.delete(url, options));
  }
  if (folderId) {
    await attempt(`Delete fixture folder ${folderId}`, 204, () =>
      request.delete(`${e01ApiUrl}/v1/folders/${folderId}`, options),
    );
  }
  return failures;
}
