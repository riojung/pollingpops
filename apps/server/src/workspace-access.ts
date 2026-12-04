import { createPlatformRepository, type OrganizationRecord, type Repository } from "@openround/db";

/** Call only after authenticating membership in the workspace. */
export async function workspaceOrganizationRestricted(
  repository: Repository,
  workspaceId: string,
  knownOrganization?: OrganizationRecord | null,
) {
  const platform = createPlatformRepository(repository);
  const organization =
    knownOrganization === undefined
      ? await platform.getOrganizationForWorkspace(workspaceId)
      : knownOrganization;
  if (organization?.status !== "active") return true;
  const workspace = await platform.getWorkspaceForOperator(workspaceId);
  return workspace?.organizationId !== organization.id || workspace.status !== "active";
}
