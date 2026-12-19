import { MemoryRepository } from "./memory.js";
import { getMemoryPlatformRepository, MemoryPlatformStore } from "./platform-memory.js";
import { PostgresPlatformStore } from "./platform-postgres.js";
import type { PlatformStore } from "./platform-service.js";
import { PostgresRepository } from "./postgres.js";
import type { Repository } from "./types.js";

export type AuthoringAiCloudPurpose = "round" | "presentation" | "survey" | "board";

interface AuthoringAiCloudConfig {
  qualificationRevision: number;
  provider: string;
  model: string;
  models: Partial<Record<AuthoringAiCloudPurpose, string>>;
  monthlyAttemptLimit: number | null;
  monthlyTokenLimit: number | null;
  monthlyUsdMicrosLimit: number | null;
}

export interface AuthoringAiCloudRevision extends AuthoringAiCloudConfig {
  revision: number;
  encryptedCredential: string;
}

export interface AuthoringAiCloudSettings {
  version: number;
  active: AuthoringAiCloudRevision | null;
  pending: AuthoringAiCloudRevision | null;
}

export interface AuthoringAiCloudSettingsRepository {
  get(): Promise<AuthoringAiCloudSettings>;
  update(expectedVersion: number, state: AuthoringAiCloudSettings): Promise<boolean>;
}

const kind = "authoring_ai_cloud_settings";
const key = "managed";
const emptySettings = (): AuthoringAiCloudSettings => ({ version: 0, active: null, pending: null });

export function memoryActiveAuthoringAiCloudRevision(store: MemoryPlatformStore) {
  return store.getSync<AuthoringAiCloudSettings>(kind, key)?.active?.revision ?? null;
}

interface SettingsRow {
  version: number;
  active_revision: number | null;
  active_settings: AuthoringAiCloudConfig | null;
  active_credential: string | null;
  pending_revision: number | null;
  pending_settings: AuthoringAiCloudConfig | null;
  pending_credential: string | null;
}

function toRevision(
  revision: number | null,
  config: AuthoringAiCloudConfig | null,
  encryptedCredential: string | null,
): AuthoringAiCloudRevision | null {
  return revision && config && encryptedCredential
    ? { ...config, revision, encryptedCredential }
    : null;
}

function revisionColumns(revision: AuthoringAiCloudRevision | null) {
  if (!revision) return [null, null, null] as const;
  const { revision: id, encryptedCredential, ...config } = revision;
  return [id, JSON.stringify(config), encryptedCredential] as const;
}

export function authoringAiCloudSettingsFromStore(
  store: PlatformStore,
): AuthoringAiCloudSettingsRepository {
  if (store instanceof MemoryPlatformStore)
    return {
      async get() {
        return (await store.get<AuthoringAiCloudSettings>(kind, key)) ?? emptySettings();
      },
      update(expectedVersion, state) {
        return store.transaction("operator", async (bound) => {
          const prior = await bound.get<AuthoringAiCloudSettings>(kind, key);
          if ((prior?.version ?? 0) !== expectedVersion) return false;
          await bound.put(kind, key, null, state);
          return true;
        });
      },
    };
  if (!(store instanceof PostgresPlatformStore))
    throw new Error("Cloud AI settings require the canonical platform store");
  if (!store.client)
    return {
      get: () =>
        store.transaction("read", (bound) => authoringAiCloudSettingsFromStore(bound).get()),
      update: (expectedVersion, state) =>
        store.transaction("operator", (bound) =>
          authoringAiCloudSettingsFromStore(bound).update(expectedVersion, state),
        ),
    };
  const { client } = store;
  return {
    async get() {
      const {
        rows: [row],
      } = await client.query<SettingsRow>(
        "SELECT * FROM authoring_ai_cloud_settings WHERE singleton",
      );
      if (!row) throw new Error("Cloud AI singleton settings are unavailable");
      return {
        version: row.version,
        active: toRevision(row.active_revision, row.active_settings, row.active_credential),
        pending: toRevision(row.pending_revision, row.pending_settings, row.pending_credential),
      };
    },
    async update(expectedVersion, { version, active, pending }) {
      const { rowCount } = await client.query(
        `UPDATE authoring_ai_cloud_settings
         SET version=$2, active_revision=$3, active_settings=$4, active_credential=$5,
                         pending_revision=$6, pending_settings=$7, pending_credential=$8
         WHERE singleton AND version=$1`,
        [expectedVersion, version, ...revisionColumns(active), ...revisionColumns(pending)],
      );
      return rowCount === 1;
    },
  };
}

export function createAuthoringAiCloudSettingsRepository(
  repository: Repository,
): AuthoringAiCloudSettingsRepository {
  if (repository instanceof MemoryRepository)
    return authoringAiCloudSettingsFromStore(getMemoryPlatformRepository(repository).memoryStore);
  if (repository instanceof PostgresRepository)
    return authoringAiCloudSettingsFromStore(new PostgresPlatformStore(repository.pool));
  throw new Error("Cloud AI settings require the canonical repository");
}
