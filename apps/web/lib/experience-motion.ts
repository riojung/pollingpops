import { useSyncExternalStore } from "react";

export const EXPERIENCE_PREFERENCES_KEY = "openround:experience-preferences";

const motionQuery = "(prefers-reduced-motion: reduce)";
const serverFalse = () => false;
const noopSubscribe = () => () => {};

function savedPreference(key: "reducedMotion" | "highContrast") {
  try {
    const preferences = JSON.parse(
      window.localStorage.getItem(EXPERIENCE_PREFERENCES_KEY) ?? "null",
    );
    return preferences?.[key] === true;
  } catch {
    return false;
  }
}

export function getExperienceMotionReduced() {
  if (typeof window === "undefined") return false;
  if (
    window.matchMedia?.(motionQuery).matches ||
    (typeof document !== "undefined" &&
      document.documentElement.dataset.openroundMotion === "reduced")
  )
    return true;
  return savedPreference("reducedMotion");
}

function subscribePreference(listener: () => void, attribute: string) {
  function onStorage(event: StorageEvent) {
    if (event.key === null || event.key === EXPERIENCE_PREFERENCES_KEY) listener();
  }
  window.addEventListener("storage", onStorage);
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [attribute],
  });
  return () => {
    window.removeEventListener("storage", onStorage);
    observer.disconnect();
  };
}

function subscribeReduced(listener: () => void) {
  const query = window.matchMedia?.(motionQuery);
  const unsubscribe = subscribePreference(listener, "data-openround-motion");
  query?.addEventListener("change", listener);
  return () => {
    query?.removeEventListener("change", listener);
    unsubscribe();
  };
}

export function useExperienceMotionReduced(enabled = true) {
  return useSyncExternalStore(
    enabled ? subscribeReduced : noopSubscribe,
    enabled ? getExperienceMotionReduced : serverFalse,
    serverFalse,
  );
}

function getHighContrast() {
  return (
    document.documentElement.dataset.openroundContrast === "high" || savedPreference("highContrast")
  );
}

function subscribeHighContrast(listener: () => void) {
  return subscribePreference(listener, "data-openround-contrast");
}

export function useExperienceHighContrast(enabled: boolean) {
  return useSyncExternalStore(
    enabled ? subscribeHighContrast : noopSubscribe,
    enabled ? getHighContrast : serverFalse,
    serverFalse,
  );
}
