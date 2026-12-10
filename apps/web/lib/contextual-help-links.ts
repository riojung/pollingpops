import type { ContextualHelpTopic } from "./contextual-help";

export function contextualHelpHref(topic: ContextualHelpTopic) {
  return `/help?topic=${topic}#contextual-help`;
}

const workspaceTopics = new Map<string, ContextualHelpTopic>([
  ["create", "setup"],
  ["library", "library"],
  ["sessions", "sessions"],
  ["results", "results"],
  ["account", "workspace"],
]);

export function workspaceHelpHref(pathname: string) {
  // Only a fixed topic travels to Help. The rest of the pathname can contain private IDs.
  const section = pathname.split("/", 2)[1];
  const topic = section && workspaceTopics.get(section);
  return topic ? contextualHelpHref(topic) : "/help";
}
