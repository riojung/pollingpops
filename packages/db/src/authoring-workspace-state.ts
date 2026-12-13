import type { PoolClient } from "pg";
import type { MemoryRepository } from "./memory.js";
import { getMemoryPlatformRepository } from "./platform-memory.js";
import type {
  OrganizationRecord,
  OrganizationStatus,
  OrganizationWorkspaceRecord,
} from "./platform-types.js";

type AuthoringWorkspaceState = "active" | "suspended" | "unavailable";

function authoringWorkspaceState(
  workspaceStatus: OrganizationWorkspaceRecord["status"] | undefined,
  organizationStatus: OrganizationStatus | undefined,
): AuthoringWorkspaceState {
  if (!workspaceStatus || !organizationStatus || organizationStatus === "closed")
    return "unavailable";
  return workspaceStatus === "suspended" || organizationStatus === "suspended"
    ? "suspended"
    : "active";
}

export function getMemoryAuthoringWorkspaceState(
  repository: MemoryRepository,
  workspaceId: string,
): AuthoringWorkspaceState {
  if (repository.workspaceMediaDeletionClaims.has(workspaceId)) return "unavailable";
  const { memoryStore } = getMemoryPlatformRepository(repository);
  const workspace = memoryStore.getSync<OrganizationWorkspaceRecord>("workspace", workspaceId);
  const organization =
    workspace && memoryStore.getSync<OrganizationRecord>("organization", workspace.organizationId);
  return authoringWorkspaceState(workspace?.status, organization?.status);
}

export function isMemoryAuthoringWorkspaceActive(
  repository: MemoryRepository,
  workspaceId: string,
) {
  return getMemoryAuthoringWorkspaceState(repository, workspaceId) === "active";
}

export async function lockPostgresAuthoringWorkspaceState(
  client: PoolClient,
  workspaceId: string,
  exclusive = false,
): Promise<AuthoringWorkspaceState> {
  const workspace = (
    await client.query<{
      organization_id: string;
      platform_status: OrganizationWorkspaceRecord["status"];
    }>(
      `SELECT organization_id,platform_status FROM workspaces WHERE id=$1
        AND deletion_started_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM workspace_media_deletion_jobs deletion WHERE deletion.workspace_id=workspaces.id)
        ${exclusive ? "FOR UPDATE" : "FOR SHARE"}`,
      [workspaceId],
    )
  ).rows[0];
  if (!workspace?.organization_id) return "unavailable";
  const organizationStatus = await lockAuthoringOrganizationStatus(
    client,
    workspace.organization_id,
  );
  return authoringWorkspaceState(workspace.platform_status, organizationStatus);
}

export async function lockActivePostgresAuthoringWorkspace(
  client: PoolClient,
  workspaceId: string,
  exclusive = false,
) {
  return (await lockPostgresAuthoringWorkspaceState(client, workspaceId, exclusive)) === "active";
}

export async function lockActiveAuthoringOrganization(client: PoolClient, organizationId: string) {
  return (await lockAuthoringOrganizationStatus(client, organizationId)) === "active";
}

async function lockAuthoringOrganizationStatus(client: PoolClient, organizationId: string) {
  // Keep the organization status stable through a private source read or write.
  const { previous } = (
    await client.query<{ previous: string | null }>(
      "SELECT current_setting('app.organization_id',true) AS previous",
    )
  ).rows[0]!;
  await client.query("SELECT set_config('app.organization_id',$1,true)", [organizationId]);
  const organization = await client.query<{ status: OrganizationStatus }>(
    "SELECT status FROM organizations WHERE id=$1 FOR SHARE",
    [organizationId],
  );
  await client.query("SELECT set_config('app.organization_id',$1,true)", [previous ?? ""]);
  return organization.rows[0]?.status;
}
