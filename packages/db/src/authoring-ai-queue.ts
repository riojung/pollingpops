export interface AuthoringAiQueueSummary {
  queued: number;
  oldestQueuedAgeSeconds: number | null;
}

type QueueJob = {
  status: string;
  createdAt: Date | string;
  expiresAt: Date | string;
};

export function summarizeAuthoringAiQueue<Row>(
  rows: Iterable<Row>,
  now: Date,
  jobFrom: (row: Row) => QueueJob,
): AuthoringAiQueueSummary {
  let queued = 0;
  let oldestCreatedAt = Infinity;
  for (const row of rows) {
    const job = jobFrom(row);
    const createdAt = new Date(job.createdAt).getTime();
    if (job.status === "pending" && createdAt <= now.getTime() && new Date(job.expiresAt) > now) {
      queued += 1;
      oldestCreatedAt = Math.min(oldestCreatedAt, createdAt);
    }
  }
  return {
    queued,
    oldestQueuedAgeSeconds: queued ? Math.floor((now.getTime() - oldestCreatedAt) / 1_000) : null,
  };
}
