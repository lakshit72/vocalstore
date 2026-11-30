import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import type { State, Experience, TurnResult } from "../shared/types.js";
import { initialState } from "./engine.js";
import { hostedStorage, readHosted, writeHosted } from "./hosted-storage.js";

export type RecordData = { state: State; requests: Record<string, { state: State; reply: string }>; experience?: Experience; turns?: Record<string, TurnResult>; pendingRequests?: string[] };
const directory = process.env.DATA_DIR || "./data";
const locks = new Map<string, Promise<unknown>>();

export async function load(id: string): Promise<RecordData> {
  if (hostedStorage()) return await readHosted<RecordData>("sessions", id) ?? { state: initialState(), requests: {} };
  try {
    return JSON.parse(await readFile(path.join(directory, `${id}.json`), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { state: initialState(), requests: {} };
  }
}
export async function save(id: string, data: RecordData) {
  if (hostedStorage()) { await writeHosted("sessions", id, data); return; }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const dest = path.join(directory, `${id}.json`);
  await writeFile(`${dest}.tmp`, JSON.stringify(data), { mode: 0o600 });
  await rename(`${dest}.tmp`, dest);
}
export async function locked<T>(id: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(id) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  locks.set(id, next);
  try { return await next; } finally { if (locks.get(id) === next) locks.delete(id); }
}
