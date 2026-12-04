import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { expect } from "vitest";

export const testPresentationAiModelVersion = "test-revision";
const jobContractMediaType = "application/vnd.pollingpops.presentation-ai-job+json";
const cancellationMediaType = "application/vnd.pollingpops.presentation-ai-job-v2+json";
const cancellationAccept = `${cancellationMediaType}, ${jobContractMediaType}, application/json`;

export function cancelPresentationAiJob(
  app: FastifyInstance,
  path: string,
  cookie: string,
  { requestId, presentationId }: { requestId: string; presentationId: string },
  accept = cancellationAccept,
) {
  return app.inject({
    method: "POST",
    url: `${path}/${requestId}/cancel?presentationId=${presentationId}`,
    headers: { cookie, accept },
  });
}

type PresentationAiJob = {
  canceledAt?: string;
  requestContract?: { operation: string };
  proposal: { modelVersion?: string } | null;
  proposalHash: string | null;
};

export async function expectPresentationAiJobResponses<Job extends PresentationAiJob>({
  app,
  path,
  cookie,
  payload,
  operation,
  runWorker,
  parseJob,
}: {
  app: FastifyInstance;
  path: string;
  cookie: string;
  payload: { presentationId: string; requestId: string };
  operation: string;
  runWorker: () => Promise<unknown>;
  parseJob: (value: unknown) => Job;
}) {
  const legacyHeaders = { cookie, accept: "application/json" };
  const contractHeaders = { cookie, accept: `${jobContractMediaType}, application/json` };
  const cancellationHeaders = { cookie, accept: cancellationAccept };
  const post = (headers: typeof legacyHeaders, input = payload) =>
    app.inject({ method: "POST", url: path, headers, payload: input });
  const detail = (headers: typeof legacyHeaders, requestId = payload.requestId) =>
    app.inject({
      method: "GET",
      url: `${path}/${requestId}?presentationId=${payload.presentationId}`,
      headers,
    });
  const list = (headers: typeof legacyHeaders) =>
    app.inject({
      method: "GET",
      url: `${path}?presentationId=${payload.presentationId}`,
      headers,
    });

  const pending = await post(legacyHeaders);
  expect(pending.statusCode, pending.body).toBe(202);
  expect(pending.json().job).not.toHaveProperty("requestContract");
  const upgradedPending = await post(contractHeaders);
  expect(upgradedPending.statusCode, upgradedPending.body).toBe(200);
  expect(upgradedPending.json().job).toEqual({
    ...pending.json().job,
    requestContract: expect.objectContaining({
      schemaVersion: 1,
      requestId: payload.requestId,
      presentationId: payload.presentationId,
      operation,
    }),
  });

  expect(await runWorker()).toBe("completed");
  const legacy = await detail(legacyHeaders);
  const upgraded = await detail(contractHeaders);
  for (const response of [legacy, upgraded]) {
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["content-type"]).toContain("application/json");
  }
  const legacyJob = legacy.json().job as unknown;
  const upgradedJob = parseJob(upgraded.json().job);
  const { requestContract, proposal, ...jobFields } = upgradedJob;
  expect(requestContract).toEqual(upgradedPending.json().job.requestContract);
  const { modelVersion, ...proposalFields } = proposal!;
  expect(modelVersion).toBe(testPresentationAiModelVersion);
  expect(legacyJob).toEqual({ ...jobFields, proposal: proposalFields });
  const parsedLegacyJob = parseJob(legacyJob);
  expect(parsedLegacyJob.proposalHash).toBe(
    createHash("sha256").update(JSON.stringify(parsedLegacyJob.proposal)).digest("hex"),
  );

  for (const [headers, job] of [
    [legacyHeaders, legacyJob],
    [contractHeaders, upgradedJob],
    [cancellationHeaders, upgradedJob],
  ] as const) {
    const listed = await list(headers);
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json().jobs).toEqual([job]);
    const retried = await post(headers);
    expect(retried.statusCode, retried.body).toBe(200);
    expect(retried.json().job).toEqual(job);
  }

  const canceledRequest = { ...payload, requestId: randomUUID() };
  const created = await post(cancellationHeaders, canceledRequest);
  expect(created.statusCode, created.body).toBe(202);
  expect(created.json().job).toMatchObject({ requestContract: { operation } });

  const canceled = await cancelPresentationAiJob(
    app,
    path,
    cookie,
    canceledRequest,
    cancellationMediaType,
  );
  expect(canceled.statusCode, canceled.body).toBe(200);
  expect(canceled.json().job).toMatchObject({
    status: "failed",
    proposal: null,
    canceledAt: expect.any(String),
    requestContract: created.json().job.requestContract,
  });
  const {
    canceledAt,
    requestContract: canceledContract,
    ...plainCanceledJob
  } = parseJob(canceled.json().job);
  for (const [headers, job] of [
    [legacyHeaders, plainCanceledJob],
    [contractHeaders, { ...plainCanceledJob, requestContract: canceledContract }],
    [cancellationHeaders, { ...plainCanceledJob, requestContract: canceledContract, canceledAt }],
  ] as const) {
    for (const response of [
      await post(headers, canceledRequest),
      await detail(headers, canceledRequest.requestId),
      await cancelPresentationAiJob(app, path, cookie, canceledRequest, headers.accept),
    ]) {
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().job).toEqual(job);
    }
    const listed = await list(headers);
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json().jobs).toContainEqual(job);
  }

  return parsedLegacyJob;
}
