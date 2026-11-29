import { useEffect, useMemo, useState } from "react";
import type { BrandTheme } from "@openround/contracts";
import { apiFetch } from "./api";

export type RehearsalBrand = { theme: BrandTheme | null } | { status: "loading" | "unavailable" };

export function useRoundRehearsalBrand({
  workspaceBrandTheme,
  fundedWorkspaceId,
  roomFunding = "plan",
}: {
  workspaceBrandTheme: BrandTheme | null;
  fundedWorkspaceId?: string;
  roomFunding?: "plan" | "credit";
}): RehearsalBrand {
  const query = useMemo(
    () =>
      fundedWorkspaceId
        ? new URLSearchParams({ expectedWorkspaceId: fundedWorkspaceId, roomFunding })
        : null,
    [fundedWorkspaceId, roomFunding],
  );
  const [result, setResult] = useState<{ query: URLSearchParams; brand: RehearsalBrand } | null>(
    null,
  );

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    void apiFetch<{ theme: BrandTheme | null }>(`/v1/account/theme?${query}`, {
      signal: controller.signal,
    }).then(
      ({ theme }) => {
        if (!controller.signal.aborted) setResult({ query, brand: { theme } });
      },
      () => {
        if (!controller.signal.aborted) setResult({ query, brand: { status: "unavailable" } });
      },
    );
    return () => controller.abort();
  }, [query]);

  if (!query) return { theme: workspaceBrandTheme };
  // Each funding selection gets its own query so switching back waits for a fresh read.
  return result?.query === query ? result.brand : { status: "loading" };
}
