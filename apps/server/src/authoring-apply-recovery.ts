import { AuthoringJobCanceledError } from "@openround/db";

export async function recoverCanceledAuthoringApply<Result>(
  recover: () => Promise<Result | null>,
): Promise<Result> {
  // Once cancellation is visible, a concurrent winning apply has committed its receipt.
  const accepted = await recover();
  if (!accepted) throw new AuthoringJobCanceledError();
  return accepted;
}
