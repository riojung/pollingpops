export const roundTemplateIntentPrefix = "pollingpops:private-round-template:v1:";

export function roundTemplateIntentKey(
  action: "save" | "use",
  actorId: string,
  workspaceId: string,
  itemId: string,
) {
  return `${roundTemplateIntentPrefix}${actorId}:${workspaceId}:${action}:${itemId}`;
}

export function readRoundTemplateIntent<T>(key: string, schema: { parse(value: unknown): T }) {
  try {
    const stored = window.sessionStorage.getItem(key);
    return stored ? schema.parse(JSON.parse(stored)) : null;
  } catch {
    return null;
  }
}

export function writeRoundTemplateIntent(key: string, intent: object) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(intent));
    return true;
  } catch {
    // The mounted editor or gallery can still retry its in-memory request.
    return false;
  }
}

export function clearRoundTemplateIntent(key: string) {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // The server receipt still binds any replay to the same operation.
  }
}
