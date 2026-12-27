import { runJob, type Request } from "./jobs";

/** Reply to a job: its result, or why it failed. */
export type Reply = { id: number } & ({ result: unknown } | { error: string });

self.onmessage = ({ data }: MessageEvent<{ id: number; request: Request }>) => {
  const { id, request } = data;
  try {
    self.postMessage({ id, result: runJob(request) } satisfies Reply);
  } catch (error) {
    self.postMessage({ id, error: (error as Error).message } satisfies Reply);
  }
};
