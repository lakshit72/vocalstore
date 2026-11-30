import { load, save, locked } from "./store.js";
import { turn } from "./conversation.js";
import { resetAppRequest } from "../shared/reset.js";
import { resetSession } from "./reset.js";
import type { TurnResult } from "../shared/types.js";

export type TurnInput = { text: string; requestId: string; fromControl?: boolean; language?: string };
export class InterruptedTurn extends Error {
  constructor() {
    super("The server restarted before this request was confirmed. It has not been replayed. Ask to see your basket before submitting another shopping action.");
  }
}

export async function runRecordedTurn(sid: string, input: TurnInput, action: typeof turn = turn) {
  return locked(sid, async () => {
    const record = await load(sid);
    if (record.turns?.[input.requestId]) return record.turns[input.requestId];
    if (record.pendingRequests?.includes(input.requestId)) throw new InterruptedTurn();
    // Journal before any provider mutation. If a free host restarts mid-request,
    // retrying the same request ID cannot unknowingly replay a cart write.
    record.pendingRequests = [...(record.pendingRequests ?? []), input.requestId];
    await save(sid, record);
    if (resetAppRequest(input.text)) {
      const result = await resetSession(sid, /[\u0900-\u097f]/.test(input.text) ? "hi" : input.language || record.experience?.language, input.requestId);
      forgetTurnJobs(sid, input.requestId);
      return result;
    }
    const result = await action(sid, record, input.text, input.fromControl, input.language);
    record.turns ??= {};
    record.turns[input.requestId] = structuredClone(result);
    record.pendingRequests = record.pendingRequests.filter(id => id !== input.requestId);
    for (const id of Object.keys(record.turns).slice(0, -15)) delete record.turns[id];
    await save(sid, record);
    return result;
  });
}

type Job = { status: "pending" } | { status: "done"; result: TurnResult } | { status: "failed"; error: string };
const jobs = new Map<string, Job>();
export function forgetTurnJobs(sid: string, exceptRequestId?: string) {
  for (const key of jobs.keys()) {
    if (key.startsWith(`${sid}:`) && key !== `${sid}:${exceptRequestId}`) jobs.delete(key);
  }
}
export function startTurnJob(sid: string, input: TurnInput, action: typeof turn = turn) {
  const key = `${sid}:${input.requestId}`;
  if (jobs.has(key)) return;
  const pending: Job = { status: "pending" };
  jobs.set(key, pending);
  let completed: Job | undefined;
  const finish = (job: Job) => {
    // A reset can remove queued/finished jobs. Old completions must not restore
    // a cleared response or overwrite a new request after an account reset.
    if (jobs.get(key) !== pending) return;
    completed = job;
    jobs.set(key, job);
  };
  void runRecordedTurn(sid, input, action).then(
    result => finish({ status: "done", result }),
    error => finish({ status: "failed", error: error instanceof Error ? error.message : "The request failed." }),
  ).finally(() => {
    // Completed results remain durable in session storage; this is just a cache.
    setTimeout(() => { if (completed && jobs.get(key) === completed) jobs.delete(key); }, 15 * 60 * 1000).unref();
  });
}
export async function getTurnJob(sid: string, requestId: string): Promise<Job | null> {
  const job = jobs.get(`${sid}:${requestId}`);
  if (job) return job;
  const record = await load(sid);
  if (record.turns?.[requestId]) return { status: "done", result: record.turns[requestId] };
  if (record.pendingRequests?.includes(requestId)) return { status: "failed", error: new InterruptedTurn().message };
  return null;
}
