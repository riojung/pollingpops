import { describe, expect, it } from "vitest";
import {
  AuthoringAiCredentialMapEnvSchema,
  AuthoringAiProviderProfileSchema,
  fingerprintAuthoringAiProvider,
  resolveAuthoringAiCredential,
} from "../src/authoring-ai-provider-profile.js";
import { isLocalControlDevelopment, loadControlConfig } from "../src/config.js";

const enabled = {
  CONTROL_ENABLED: "true",
  CONTROL_PUBLIC_ORIGIN: "https://control.example.org",
  CONTROL_DATABASE_URL: "postgresql://runtime@db/control",
  OPERATOR_OIDC_ISSUER: "https://identity.example.org",
  OPERATOR_OIDC_CLIENT_ID: "operator",
  OPERATOR_OIDC_CLIENT_SECRET: "secret",
  OPERATOR_OIDC_MFA_POLICY_ENFORCED: "true",
  OPERATOR_OIDC_REQUIRED_AMR: "mfa",
};

const primaryProvider = AuthoringAiProviderProfileSchema.parse({
  schemaVersion: 1,
  id: "east-provider",
  revision: 1,
  adapter: "openai_compatible",
  endpoint: "https://api.example.test/v1/chat/completions",
  provider: "Approved provider",
  model: "approved-model",
  modelVersion: "2026-11",
  processingRegion: "ca-central-1",
  storageRegion: "ca-central-1",
  credentialRef: "AUTHORING_AI_API_KEY",
  dataClass: "creator_source",
  structuredOutput: true,
  operations: ["round_source", "presentation_outline"],
  status: "active",
});
const standbyProvider = AuthoringAiProviderProfileSchema.parse({
  ...primaryProvider,
  revision: 2,
  credentialRef: "east-standby",
  credentialVersion: "rotation-2",
});
const roundSummaryProvider = {
  ...standbyProvider,
  id: "round-summary",
  dataClass: "approved_report_aggregates",
  operations: ["round_summary"],
};
const providerEnv = {
  AUTHORING_AI_PROVIDER_PROFILE: JSON.stringify(primaryProvider),
  AUTHORING_AI_FALLBACK_PROVIDER_PROFILE: JSON.stringify(standbyProvider),
  AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: "true",
};

describe("authoring AI route configuration", () => {
  it("loads the local Gemini profile from the development preset with only its probe credential", () => {
    const config = loadControlConfig({
      OPENROUND_DEPLOYMENT_ENVIRONMENT: "development",
      AUTHORING_AI_MODE: "local_gemini_default",
      LOCAL_GEMINI_ENABLED: "true",
      LOCAL_GEMINI_PROFILE_REVISION: "3",
      AUTHORING_AI_CREDENTIALS: "generation credentials do not belong to Control",
      AUTHORING_AI_PROBE_CREDENTIALS:
        '{"gemini-local":{"version":"3","apiKey":"synthetic-probe-key"}}',
    });
    expect(config).toMatchObject({
      LOCAL_GEMINI_ENABLED: true,
      AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: true,
      AUTHORING_AI_PROVIDER_PROFILE: {
        id: "google-gemini-local",
        revision: 3,
        credentialRef: "gemini-local",
        credentialVersion: "3",
        operations: ["round_brief"],
      },
      AUTHORING_AI_PROBE_CREDENTIALS: {
        "gemini-local": { version: "3", apiKey: "synthetic-probe-key" },
      },
    });
    expect(config).not.toHaveProperty("AUTHORING_AI_CREDENTIALS");
  });

  it("loads both revisions and only the scoped probe credentials into Control", () => {
    const probeCredentials = {
      "east-standby": { version: "rotation-2", apiKey: "synthetic-probe-key" },
    };
    const config = loadControlConfig({
      ...providerEnv,
      AUTHORING_AI_PROBE_CREDENTIALS: JSON.stringify(probeCredentials),
      AUTHORING_AI_CREDENTIALS: "invalid generation credential input",
      AUTHORING_AI_API_KEY: "generation-key",
    });
    expect(config).toMatchObject({
      AUTHORING_AI_PROVIDER_PROFILE: primaryProvider,
      AUTHORING_AI_FALLBACK_PROVIDER_PROFILE: standbyProvider,
      AUTHORING_AI_PROBE_CREDENTIALS: probeCredentials,
    });
    expect(config).not.toHaveProperty("AUTHORING_AI_CREDENTIALS");
    expect(config).not.toHaveProperty("AUTHORING_AI_API_KEY");
    expect(loadControlConfig({}).AUTHORING_AI_PROBE_CREDENTIALS).toEqual({});
  });

  it("accepts an unauthenticated HTTPS fallback in the same regions", () => {
    const unauthenticated = {
      ...standbyProvider,
      credentialRef: undefined,
      credentialVersion: undefined,
    };
    expect(
      loadControlConfig({
        ...providerEnv,
        AUTHORING_AI_FALLBACK_PROVIDER_PROFILE: JSON.stringify(unauthenticated),
      }).AUTHORING_AI_FALLBACK_PROVIDER_PROFILE,
    ).toEqual(unauthenticated);
  });

  it("requires approval enforcement for a fallback or a versioned primary", () => {
    expect(() =>
      loadControlConfig({ ...providerEnv, AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: "false" }),
    ).toThrow(/Registry approval is required/);
    expect(() =>
      loadControlConfig({ AUTHORING_AI_PROVIDER_PROFILE: JSON.stringify(standbyProvider) }),
    ).toThrow(/Registry approval is required/);
  });

  it("treats approved report aggregates as a separate provider approval scope", () => {
    const qualified = AuthoringAiProviderProfileSchema.parse(roundSummaryProvider);
    expect(qualified).toEqual(roundSummaryProvider);
    expect(fingerprintAuthoringAiProvider(qualified)).not.toBe(
      fingerprintAuthoringAiProvider(primaryProvider),
    );
    for (const invalid of [
      { ...roundSummaryProvider, operations: ["round_brief"] },
      { ...roundSummaryProvider, operations: ["round_summary", "round_source"] },
      { ...roundSummaryProvider, operations: ["round_summary", "round_summary"] },
      { ...roundSummaryProvider, dataClass: "creator_source" },
    ]) {
      expect(AuthoringAiProviderProfileSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("configures round summaries independently of the creator-source approval flag", () => {
    expect(
      loadControlConfig({
        AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE: JSON.stringify(roundSummaryProvider),
      }),
    ).toMatchObject({
      AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE: roundSummaryProvider,
      AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: false,
    });
  });

  it.each([
    ["AUTHORING_AI_PROVIDER_PROFILE", roundSummaryProvider, /creator_source/],
    ["AUTHORING_AI_FALLBACK_PROVIDER_PROFILE", roundSummaryProvider, /creator_source/],
    ["AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE", standbyProvider, /approved_report_aggregates/],
    [
      "AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE",
      { ...roundSummaryProvider, id: standbyProvider.id },
      /different profile ID or revision/,
    ],
    [
      "AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE",
      {
        ...roundSummaryProvider,
        credentialRef: "AUTHORING_AI_API_KEY",
        credentialVersion: undefined,
      },
      /named slot/,
    ],
  ])("rejects a profile outside the %s slot policy", (field, profile, message) => {
    expect(() => loadControlConfig({ ...providerEnv, [field]: JSON.stringify(profile) })).toThrow(
      message,
    );
  });

  it("requires a primary profile when a fallback is configured", () => {
    expect(() => loadControlConfig({ ...providerEnv, AUTHORING_AI_PROVIDER_PROFILE: "" })).toThrow(
      /A fallback requires a primary profile/,
    );
  });

  it.each([
    [{ ...standbyProvider, revision: 1 }, /different profile ID or revision/],
    [{ ...standbyProvider, processingRegion: "us-east-1" }, /same processing and storage/],
    [{ ...standbyProvider, storageRegion: "us-east-1" }, /same processing and storage/],
    [{ ...primaryProvider, revision: 2 }, /must use a named slot/],
    [
      { ...primaryProvider, revision: 2, credentialRef: undefined, endpoint: "http://localhost" },
      /fallback requires an HTTPS endpoint/,
    ],
  ])("rejects fallback profiles outside the supported route policy", (fallback, message) => {
    expect(() =>
      loadControlConfig({
        ...providerEnv,
        AUTHORING_AI_FALLBACK_PROVIDER_PROFILE: JSON.stringify(fallback),
      }),
    ).toThrow(message);
  });

  it.each([
    [{ ...standbyProvider, credentialVersion: undefined }, /Required for a named credential slot/],
    [{ ...standbyProvider, credentialRef: "AUTHORING_AI_API_KEY" }, /Only named credential slots/],
    [{ ...standbyProvider, credentialRef: undefined }, /Only named credential slots/],
    [{ ...standbyProvider, endpoint: "http://localhost" }, /named credential slots require/i],
  ])("validates the profile's credential reference and version", (profile, message) => {
    expect(() => AuthoringAiProviderProfileSchema.parse(profile)).toThrow(message);
  });

  it("preserves the legacy fingerprint and qualifies each named credential version separately", () => {
    expect(fingerprintAuthoringAiProvider(primaryProvider)).toBe(
      "83a73faca6d36e326a725edcccd276ab232ee8171e087e79d9268e5c4927c171",
    );
    const fingerprint = fingerprintAuthoringAiProvider(standbyProvider);
    expect(fingerprintAuthoringAiProvider({ ...standbyProvider, status: "paused" })).toBe(
      fingerprint,
    );
    expect(
      fingerprintAuthoringAiProvider({ ...standbyProvider, credentialVersion: "rotation-3" }),
    ).not.toBe(fingerprint);
    expect(
      fingerprintAuthoringAiProvider({ ...standbyProvider, credentialRef: "east-active" }),
    ).not.toBe(fingerprint);
  });

  it("resolves only a matching named slot and version and retains legacy behavior", () => {
    const credentials = {
      "east-standby": { version: "rotation-2", apiKey: "synthetic-standby-key" },
      "east-active": { version: "rotation-3", apiKey: "synthetic-active-key" },
    };
    expect(resolveAuthoringAiCredential(standbyProvider, credentials, "legacy-key")).toEqual({
      apiKey: "synthetic-standby-key",
    });
    expect(resolveAuthoringAiCredential(standbyProvider, {}, "legacy-key")).toBeNull();
    expect(
      resolveAuthoringAiCredential(
        { ...standbyProvider, credentialVersion: "rotation-3" },
        credentials,
        "legacy-key",
      ),
    ).toBeNull();
    expect(resolveAuthoringAiCredential(primaryProvider, credentials, "legacy-key")).toEqual({
      apiKey: "legacy-key",
    });
    expect(resolveAuthoringAiCredential(primaryProvider, credentials)).toBeNull();
    expect(
      resolveAuthoringAiCredential(
        { ...primaryProvider, credentialRef: undefined },
        credentials,
        "legacy-key",
      ),
    ).toEqual({});
  });

  it.each([
    ["invalid JSON", '{"secret-sentinel"'],
    ["an array", '["secret-sentinel"]'],
    ["an uppercase slot", '{"Slot":{"version":"v1","apiKey":"secret-sentinel"}}'],
    ["a prototype property", '{"__proto__":{"version":"v1","apiKey":"secret-sentinel"}}'],
    ["an extra field", '{"slot":{"version":"v1","apiKey":"secret-sentinel","other":true}}'],
    ["a missing version", '{"slot":{"apiKey":"secret-sentinel"}}'],
    ["a newline in a key", '{"slot":{"version":"v1","apiKey":"secret-sentinel\\n"}}'],
    [
      "more than 16 slots",
      JSON.stringify(
        Object.fromEntries(
          Array.from({ length: 17 }, (_, index) => [
            `slot-${index}`,
            { version: "v1", apiKey: "secret-sentinel" },
          ]),
        ),
      ),
    ],
    ["JSON over 64 KiB", `${" ".repeat(65_536)}{}`],
  ])("rejects %s without including any input in the validation error", (_label, value) => {
    const result = AuthoringAiCredentialMapEnvSchema.safeParse(value);
    expect(result.success).toBe(false);
    expect(result.error?.message).toContain("Expected a JSON object");
    expect(result.error?.message).not.toContain("secret-sentinel");
  });
});

describe("trusted product navigation origin", () => {
  it("is optional and treats blank configuration as absent", () => {
    expect(loadControlConfig({}).CONTROL_PRODUCT_ORIGIN).toBeUndefined();
    expect(
      loadControlConfig({ CONTROL_PRODUCT_ORIGIN: "  " }).CONTROL_PRODUCT_ORIGIN,
    ).toBeUndefined();
    expect(
      loadControlConfig({ ...enabled, CONTROL_PRODUCT_ORIGIN: "https://pollingpops.example/" })
        .CONTROL_PRODUCT_ORIGIN,
    ).toBe("https://pollingpops.example");
  });
  it("allows enabled production control without optional discovery for an HTTP local product", () => {
    const environment = {
      ...enabled,
      NODE_ENV: "production",
      OPENROUND_PUBLIC_URL: "http://localhost:8080",
      CONTROL_PRODUCT_ORIGIN: "",
    };
    const config = loadControlConfig(environment);
    expect(config.CONTROL_ENABLED).toBe(true);
    expect(config.CONTROL_PUBLIC_ORIGIN).toBe(enabled.CONTROL_PUBLIC_ORIGIN);
    expect(config.CONTROL_PRODUCT_ORIGIN).toBeUndefined();
    expect(() =>
      loadControlConfig({
        ...environment,
        CONTROL_PRODUCT_ORIGIN: environment.OPENROUND_PUBLIC_URL,
      }),
    ).toThrow();
    expect(
      loadControlConfig({
        ...environment,
        CONTROL_PRODUCT_ORIGIN: "https://product.example.test",
      }).CONTROL_PRODUCT_ORIGIN,
    ).toBe("https://product.example.test");
  });
  it.each([
    "https://pollingpops.example/account",
    "https://user:secret@pollingpops.example",
    "https://pollingpops.example?key=secret",
    "https://pollingpops.example#fragment",
    "http://pollingpops.example",
    "*.pollingpops.example",
    "null",
  ])("rejects non-origin or insecure configuration %s when enabled", (origin) => {
    expect(() => loadControlConfig({ ...enabled, CONTROL_PRODUCT_ORIGIN: origin })).toThrow();
  });
  it("permits only explicitly enabled nonproduction loopback HTTP", () => {
    const environment = {
      ...enabled,
      CONTROL_PRODUCT_ORIGIN: "http://127.0.0.1:3000",
      CONTROL_ALLOW_LOCAL_HTTP: "true",
    };
    expect(loadControlConfig(environment).CONTROL_PRODUCT_ORIGIN).toBe(
      environment.CONTROL_PRODUCT_ORIGIN,
    );
    expect(() =>
      loadControlConfig({ ...environment, CONTROL_ALLOW_LOCAL_HTTP: "false" }),
    ).toThrow();
    expect(() => loadControlConfig({ ...environment, NODE_ENV: "production" })).toThrow();
    expect(() =>
      loadControlConfig({ ...environment, CONTROL_PRODUCT_ORIGIN: "http://192.168.1.2:3000" }),
    ).toThrow();
  });
  it("preserves disabled production startup with an unused local or invalid product origin", () => {
    for (const origin of ["http://localhost:8080", "not-an-origin"]) {
      const config = loadControlConfig({
        NODE_ENV: "production",
        CONTROL_ENABLED: "false",
        CONTROL_PRODUCT_ORIGIN: origin,
      });
      expect(config.CONTROL_ENABLED).toBe(false);
      expect(config.CONTROL_PRODUCT_ORIGIN).toBe(origin);
    }
  });
});

describe("explicit local operator development profile", () => {
  const local = {
    NODE_ENV: "production",
    CONTROL_ENABLED: "true",
    CONTROL_AUTH_MODE: "local",
    CONTROL_LOCAL_DEVELOPMENT: "true",
    OPENROUND_DEPLOYMENT_ENVIRONMENT: "development",
    CONTROL_PUBLIC_ORIGIN: "http://localhost:3002",
    CONTROL_PRODUCT_ORIGIN: "http://localhost:8080",
    CONTROL_DATABASE_URL: "postgresql://openround_app@postgres/openround",
  };
  it("defaults to managed authentication and accepts explicit local production-built applications without OIDC", () => {
    expect(loadControlConfig({}).CONTROL_AUTH_MODE).toBe("oidc");
    expect(loadControlConfig({}).CONTROL_LOCAL_DEVELOPMENT).toBe(false);
    const config = loadControlConfig({
      ...local,
      OPERATOR_OIDC_ISSUER: "",
      OPERATOR_OIDC_CLIENT_ID: "",
      OPERATOR_OIDC_CLIENT_SECRET: "",
      INTEGRATION_SECRET_KEY: "",
    });
    expect(isLocalControlDevelopment(config)).toBe(true);
    expect(config.OPERATOR_OIDC_MFA_POLICY_ENFORCED).toBe(false);
    expect(config.OPERATOR_OIDC_ISSUER).toBeUndefined();
  });
  it.each([undefined, "", "  "])("preserves optional product discovery with %j", (origin) => {
    const config = loadControlConfig({ ...local, CONTROL_PRODUCT_ORIGIN: origin });
    expect(config.CONTROL_PRODUCT_ORIGIN).toBeUndefined();
    expect(isLocalControlDevelopment(config)).toBe(true);
  });
  it.each(["staging", "production"])(
    "rejects the local profile in a %s deployment",
    (deployment) => {
      expect(() =>
        loadControlConfig({ ...local, OPENROUND_DEPLOYMENT_ENVIRONMENT: deployment }),
      ).toThrow();
      const config = loadControlConfig(local);
      expect(
        isLocalControlDevelopment({
          ...config,
          OPENROUND_DEPLOYMENT_ENVIRONMENT: deployment as "staging",
        }),
      ).toBe(false);
    },
  );
  it("requires opt-in, console origin and runtime database independently of NODE_ENV", () => {
    expect(() => loadControlConfig({ ...local, CONTROL_LOCAL_DEVELOPMENT: "false" })).toThrow();
    expect(() => loadControlConfig({ ...local, CONTROL_LOCAL_DEVELOPMENT: undefined })).toThrow();
    expect(() => loadControlConfig({ ...local, CONTROL_PUBLIC_ORIGIN: "" })).toThrow();
    expect(() => loadControlConfig({ ...local, CONTROL_DATABASE_URL: "" })).toThrow();
    expect(isLocalControlDevelopment({ ...loadControlConfig(local), CONTROL_ENABLED: false })).toBe(
      false,
    );
  });
  it.each([
    "https://localhost:3002",
    "https://control.example.test",
    "http://192.168.1.2:3002",
    "http://control.example.test",
    "http://user:secret@localhost:3002",
    "http://localhost:3002/account",
    "http://localhost:3002?token=value",
    "http://localhost:3002#fragment",
  ])("rejects nonlocal or non-origin URL %s for console and discovery", (origin) => {
    expect(() => loadControlConfig({ ...local, CONTROL_PUBLIC_ORIGIN: origin })).toThrow();
    expect(() => loadControlConfig({ ...local, CONTROL_PRODUCT_ORIGIN: origin })).toThrow();
  });
  const loopbackHosts = ["localhost", "127.0.0.1", "[::1]"];
  it.each(loopbackHosts)(
    "accepts separate origins on matching %s hosts and normalizes trailing slashes",
    (hostname) => {
      const environment = {
        ...local,
        CONTROL_PUBLIC_ORIGIN: `http://${hostname}:3002/`,
        CONTROL_PRODUCT_ORIGIN: `http://${hostname}:8080/`,
      };
      const config = loadControlConfig(environment);
      expect(config.CONTROL_PUBLIC_ORIGIN).toBe(`http://${hostname}:3002`);
      expect(config.CONTROL_PRODUCT_ORIGIN).toBe(`http://${hostname}:8080`);
      expect(isLocalControlDevelopment(config)).toBe(true);
      expect(
        isLocalControlDevelopment({
          ...config,
          CONTROL_PUBLIC_ORIGIN: environment.CONTROL_PUBLIC_ORIGIN,
          CONTROL_PRODUCT_ORIGIN: environment.CONTROL_PRODUCT_ORIGIN,
        }),
      ).toBe(true);
    },
  );
  it.each(
    loopbackHosts.flatMap((consoleHost) =>
      loopbackHosts
        .filter((productHost) => productHost !== consoleHost)
        .map((productHost) => [consoleHost, productHost]),
    ),
  )("rejects different console %s and product %s cookie sites", (consoleHost, productHost) => {
    const origins = {
      CONTROL_PUBLIC_ORIGIN: `http://${consoleHost}:3002`,
      CONTROL_PRODUCT_ORIGIN: `http://${productHost}:8080`,
    };
    expect(() => loadControlConfig({ ...local, ...origins })).toThrow(
      "Local product and console must share a loopback hostname on separate origins",
    );
    expect(isLocalControlDevelopment({ ...loadControlConfig(local), ...origins })).toBe(false);
  });
  it.each(loopbackHosts)("rejects an identical product and console origin on %s", (hostname) => {
    const origins = {
      CONTROL_PUBLIC_ORIGIN: `http://${hostname}:3002/`,
      CONTROL_PRODUCT_ORIGIN: `http://${hostname}:3002`,
    };
    expect(() => loadControlConfig({ ...local, ...origins })).toThrow(
      "Local product and console must share a loopback hostname on separate origins",
    );
    expect(isLocalControlDevelopment({ ...loadControlConfig(local), ...origins })).toBe(false);
  });
  it("requires an explicit development marker for local origins", () => {
    expect(() => loadControlConfig({ ...local, OPENROUND_DEPLOYMENT_ENVIRONMENT: "" })).toThrow();
    expect(() =>
      loadControlConfig({ ...local, OPENROUND_DEPLOYMENT_ENVIRONMENT: undefined }),
    ).toThrow();
  });
  it("never lets the local flag waive managed production MFA or HTTPS", () => {
    expect(() =>
      loadControlConfig({
        ...enabled,
        NODE_ENV: "production",
        CONTROL_LOCAL_DEVELOPMENT: "true",
        OPERATOR_OIDC_MFA_POLICY_ENFORCED: "false",
      }),
    ).toThrow();
    expect(() =>
      loadControlConfig({
        ...enabled,
        NODE_ENV: "production",
        CONTROL_LOCAL_DEVELOPMENT: "true",
        CONTROL_PUBLIC_ORIGIN: local.CONTROL_PUBLIC_ORIGIN,
        CONTROL_ALLOW_LOCAL_HTTP: "true",
      }),
    ).toThrow();
    expect(
      isLocalControlDevelopment(
        loadControlConfig({
          ...enabled,
          NODE_ENV: "production",
          OPENROUND_DEPLOYMENT_ENVIRONMENT: "production",
        }),
      ),
    ).toBe(false);
  });
});

describe("standalone password and authenticator operator profile", () => {
  const password = {
    CONTROL_ENABLED: "true",
    CONTROL_AUTH_MODE: "password",
    CONTROL_PUBLIC_ORIGIN: "https://admin.example.test",
    CONTROL_DATABASE_URL: "postgresql://runtime@db/control",
    OPERATOR_CREDENTIAL_KEY: Buffer.alloc(32, 7).toString("base64"),
  };
  it("requires no product origin, product identity or OIDC provider", () => {
    const config = loadControlConfig(password);
    expect(config.CONTROL_AUTH_MODE).toBe("password");
    expect(config.CONTROL_PRODUCT_ORIGIN).toBeUndefined();
    expect(config.OPERATOR_OIDC_ISSUER).toBeUndefined();
  });
  it("requires a canonical base64 32-byte key for enabled password authentication", () => {
    for (const key of [
      undefined,
      "",
      "not-a-key",
      Buffer.alloc(16).toString("base64"),
      Buffer.alloc(32).toString("base64url"),
      `${password.OPERATOR_CREDENTIAL_KEY}extra`,
    ])
      expect(() => loadControlConfig({ ...password, OPERATOR_CREDENTIAL_KEY: key })).toThrow();
  });
  it("accepts loopback HTTP only with explicit development flags regardless of NODE_ENV", () => {
    const local = {
      ...password,
      NODE_ENV: "production",
      CONTROL_PUBLIC_ORIGIN: "http://localhost:3002",
      CONTROL_LOCAL_DEVELOPMENT: "true",
      OPENROUND_DEPLOYMENT_ENVIRONMENT: "development",
    };
    expect(loadControlConfig(local).CONTROL_PUBLIC_ORIGIN).toBe("http://localhost:3002");
    for (const override of [
      { CONTROL_LOCAL_DEVELOPMENT: "false" },
      { OPENROUND_DEPLOYMENT_ENVIRONMENT: "staging" },
      { OPENROUND_DEPLOYMENT_ENVIRONMENT: undefined },
      { CONTROL_PUBLIC_ORIGIN: "http://192.168.1.2:3002" },
    ])
      expect(() => loadControlConfig({ ...local, ...override })).toThrow();
    expect(() =>
      loadControlConfig({
        ...password,
        CONTROL_PUBLIC_ORIGIN: local.CONTROL_PUBLIC_ORIGIN,
        CONTROL_ALLOW_LOCAL_HTTP: "true",
      }),
    ).toThrow();
  });
  it.each([
    "http://admin.example.test",
    "https://admin.example.test/path",
    "https://user:secret@admin.example.test",
    "https://admin.example.test?secret=value",
    "https://admin.example.test#fragment",
  ])("rejects insecure or non-origin console configuration %s", (origin) => {
    expect(() => loadControlConfig({ ...password, CONTROL_PUBLIC_ORIGIN: origin })).toThrow();
  });
  it("leaves an unused disabled password profile without a required credential key", () => {
    expect(
      loadControlConfig({ CONTROL_AUTH_MODE: "password", CONTROL_ENABLED: "false" })
        .OPERATOR_CREDENTIAL_KEY,
    ).toBeUndefined();
  });
});
