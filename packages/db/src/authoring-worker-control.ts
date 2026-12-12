import type { MemoryPlatformStore } from "./platform-memory.js";
import type { PlatformWorkerControl } from "./platform-types.js";

export const authoringPausedSql = `EXISTS (
  SELECT 1 FROM platform_records
  WHERE kind='worker_control' AND id IN ('authoring', 'authoring-ai')
    AND data @> '{"paused": true}'::jsonb
)`;

export function memoryAuthoringPaused(store: MemoryPlatformStore) {
  return (
    store.getSync<PlatformWorkerControl>("worker_control", "authoring")?.paused === true ||
    store.getSync<PlatformWorkerControl>("worker_control", "authoring-ai")?.paused === true
  );
}
