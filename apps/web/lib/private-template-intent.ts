export const privateTemplateIntentPrefixes = {
  "idea-board": "pollingpops:private-idea-board-template:v1:",
  round: "pollingpops:private-round-template:v1:",
  presentation: "pollingpops:private-presentation-template:v1:",
  survey: "pollingpops:private-survey-template:v1:",
};

export function privateTemplateIntentKey(
  kind: keyof typeof privateTemplateIntentPrefixes,
  action: "save" | "use",
  actorId: string,
  workspaceId: string,
  itemId: string,
) {
  return `${privateTemplateIntentPrefixes[kind]}${actorId}:${workspaceId}:${action}:${itemId}`;
}

export function readPrivateTemplateIntent<T>(key: string, schema: { parse(value: unknown): T }) {
  try {
    const stored = window.sessionStorage.getItem(key);
    return stored ? schema.parse(JSON.parse(stored)) : null;
  } catch {
    return null;
  }
}

export function readPrivateTemplateUseIntents<T>(
  kind: keyof typeof privateTemplateIntentPrefixes,
  actorId: string,
  workspaceId: string,
  schema: { parse(value: unknown): T },
) {
  const prefix = privateTemplateIntentKey(kind, "use", actorId, workspaceId, "");
  const intents = new Map<string, T>();
  try {
    const storage = window.sessionStorage;
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) continue;
      const intent = readPrivateTemplateIntent(key, schema);
      if (intent) intents.set(id, intent);
    }
  } catch {
    // A denied storage session leaves in-memory retry available until navigation.
  }
  return intents;
}

export function writePrivateTemplateIntent(key: string, intent: object) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(intent));
    return true;
  } catch {
    // The mounted editor or gallery can still retry its in-memory request.
    return false;
  }
}

export function clearPrivateTemplateIntent(key: string) {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // The server receipt still binds any replay to the same operation.
  }
}
