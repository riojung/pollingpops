import {
  cloudAiModelPreset,
  cloudAiProviderPreset,
  type CloudAiProviderId,
} from "./cloud-ai-provider-presets.js";
import {
  hasAuthoringAiProxyConfiguration,
  isRoundSummaryHttpsEndpoint,
  openAiCompatibleChatRequest,
} from "./round-summary-provider-protocol.js";

type JsonSchema = Record<string, unknown>;
type CloudChatRequest = {
  model: string;
  messages: { role: "system" | "user"; content: string }[];
  maxOutputTokens: number;
  responseSchema: { name: string; schema: JsonSchema };
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function supportsCloudAiProviderTransport(
  providerId: CloudAiProviderId,
  endpoint: string,
  model: string,
  apiKey: string | undefined,
): apiKey is string {
  return (
    !!apiKey &&
    /^[!-~]+$/u.test(apiKey) &&
    cloudAiProviderPreset(providerId)?.endpoint === endpoint &&
    cloudAiModelPreset(providerId, model) !== undefined &&
    isRoundSummaryHttpsEndpoint(endpoint) &&
    !hasAuthoringAiProxyConfiguration()
  );
}

const claudeUnsupportedConstraints = [
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "maxItems",
] as const;

function normalizeClaudeConstraints(schema: JsonSchema) {
  const ignoredConstraints = claudeUnsupportedConstraints.filter((keyword) => keyword in schema);
  const constraints: string[] = ignoredConstraints.map((keyword) => {
    const limit = schema[keyword];
    delete schema[keyword];
    return `${keyword}: ${String(limit)}`;
  });
  if (typeof schema.minItems === "number" && schema.minItems > 1) {
    constraints.push(`minItems: ${schema.minItems}`);
    schema.minItems = 1;
  }
  if (constraints.length) {
    const description = typeof schema.description === "string" ? `${schema.description} ` : "";
    schema.description = `${description}Observe these limits: ${constraints.join(", ")}.`;
  }
}

function schemaChoices(schema: JsonSchema): JsonSchema[] {
  const choices = schema.anyOf ?? schema.oneOf;
  return Array.isArray(choices) ? choices.filter(isObject) : [];
}

function isNullableSchema(schema: JsonSchema): boolean {
  return (
    schema.type === "null" ||
    schema.const === null ||
    (Array.isArray(schema.type) && schema.type.includes("null")) ||
    (Array.isArray(schema.enum) && schema.enum.includes(null)) ||
    schemaChoices(schema).some(isNullableSchema)
  );
}

function cloudSchema(schema: JsonSchema, providerId: CloudAiProviderId): JsonSchema {
  const normalized = { ...schema };
  delete normalized.$schema;
  const choices = schemaChoices(schema);
  if (choices.length) {
    delete normalized.oneOf;
    normalized.anyOf = choices.map((choice) => cloudSchema(choice, providerId));
  }
  if (isObject(schema.items)) normalized.items = cloudSchema(schema.items, providerId);
  if (Array.isArray(schema.prefixItems) && schema.prefixItems.every(isObject)) {
    const items = schema.prefixItems.map((item) => cloudSchema(item, providerId));
    if (providerId === "gemini") {
      normalized.prefixItems = items;
    } else if (items.length) {
      // Custom Round templates prompt for the exact choice counts by position. Use a
      // list schema on providers without tuple support and validate positions locally.
      delete normalized.prefixItems;
      normalized.items = items.length === 1 ? items[0] : { anyOf: items };
      normalized.minItems ??= items.length;
      normalized.maxItems ??= items.length;
    }
  }
  for (const key of ["$defs", "definitions"] as const) {
    if (isObject(schema[key])) {
      normalized[key] = Object.fromEntries(
        Object.entries(schema[key]).map(([name, value]) => [
          name,
          isObject(value) ? cloudSchema(value, providerId) : value,
        ]),
      );
    }
  }
  if (isObject(schema.properties)) {
    const required: unknown[] = Array.isArray(schema.required) ? schema.required : [];
    normalized.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([key, value]) => {
        if (!isObject(value)) return [key, value];
        const field = cloudSchema(value, providerId);
        const makeNullable =
          providerId === "openai" && !required.includes(key) && !isNullableSchema(value);
        return [key, makeNullable ? { anyOf: [field, { type: "null" }] } : field];
      }),
    );
    if (providerId === "openai") normalized.required = Object.keys(schema.properties);
  }
  if (providerId !== "gemini" && normalized.type === "object") {
    normalized.additionalProperties = false;
  }
  if (providerId === "openai") delete normalized.default;
  if (providerId === "claude") normalizeClaudeConstraints(normalized);
  return normalized;
}

function schemaChoiceForOutput(output: Record<string, unknown>, schema: JsonSchema) {
  // The generated unions of object types use literal discriminants. Match them before
  // removing OpenAI's null placeholders so a required null in a different branch survives.
  return schemaChoices(schema).find(({ properties }) => {
    if (!isObject(properties)) return false;
    return Object.entries(output).every(([key, value]) => {
      const field = properties[key];
      return (
        Object.hasOwn(properties, key) &&
        isObject(field) &&
        (!("const" in field) || field.const === value)
      );
    });
  });
}

export function restoreCloudAiOptionalOutput(output: unknown, schema: JsonSchema): unknown {
  if (Array.isArray(output)) {
    const { items, prefixItems } = schema;
    return output.map((value, position) => {
      const item = Array.isArray(prefixItems) ? (prefixItems.at(position) ?? items) : items;
      return isObject(item) ? restoreCloudAiOptionalOutput(value, item) : value;
    });
  }
  if (!isObject(output)) return output;
  const resolved = schemaChoiceForOutput(output, schema) ?? schema;
  const { properties } = resolved;
  if (!isObject(properties)) return output;
  const required: unknown[] = Array.isArray(resolved.required) ? resolved.required : [];
  return Object.fromEntries(
    Object.entries(output).flatMap(([key, value]) => {
      const field = properties[key];
      if (!Object.hasOwn(properties, key) || !isObject(field)) return [[key, value]];
      if (value === null && !required.includes(key) && !isNullableSchema(field)) return [];
      return [[key, restoreCloudAiOptionalOutput(value, field)]];
    }),
  );
}

export function cloudAiChatRequest(providerId: CloudAiProviderId, input: CloudChatRequest) {
  const { model, messages, maxOutputTokens, responseSchema } = input;
  const schema = cloudSchema(responseSchema.schema, providerId);
  if (providerId === "claude") {
    return {
      model,
      max_tokens: maxOutputTokens,
      stream: false,
      system: messages
        .filter(({ role }) => role === "system")
        .map(({ content }) => content)
        .join("\n\n"),
      messages: messages.filter(({ role }) => role === "user"),
      output_config: { format: { type: "json_schema", schema } },
    };
  }
  const structured = {
    type: "json_schema",
    json_schema: { name: responseSchema.name, schema, strict: true },
  };
  if (providerId === "openai") {
    return {
      model,
      messages,
      max_completion_tokens: maxOutputTokens,
      stream: false,
      store: false,
      service_tier: "default",
      reasoning_effort: "none",
      response_format: structured,
    };
  }
  return {
    ...openAiCompatibleChatRequest({
      model,
      messages,
      maxOutputTokens,
      responseSchema: { name: responseSchema.name, schema },
      stream: false,
    }),
    reasoning_effort: "low",
  };
}

export function cloudAiProviderHeaders(providerId: CloudAiProviderId, apiKey: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (providerId === "claude") {
    headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2023-06-01";
  } else {
    headers.authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

export function readCloudAiCompletionContent(
  providerId: CloudAiProviderId,
  envelope: unknown,
): string | null {
  if (!isObject(envelope)) return null;
  if (providerId === "claude") {
    if (envelope.stop_reason !== "end_turn" || !Array.isArray(envelope.content)) return null;
    const [block, ...rest] = envelope.content;
    return isObject(block) &&
      block.type === "text" &&
      typeof block.text === "string" &&
      !rest.length
      ? block.text
      : null;
  }
  const choice = Array.isArray(envelope.choices) ? envelope.choices[0] : null;
  if (!isObject(choice) || choice.finish_reason !== "stop" || !isObject(choice.message)) {
    return null;
  }
  const { content, refusal } = choice.message;
  return typeof content === "string" && !refusal ? content : null;
}
