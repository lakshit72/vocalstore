import { initialState } from "./engine.js";
import { initialExperience } from "./conversation.js";
import { disconnect } from "./swiggy.js";
import { load, save, type RecordData } from "./store.js";
import { english, hindi } from "../shared/labels.js";
import type { TurnResult } from "../shared/types.js";

// Caller holds the session lock so in-flight turns/OAuth cannot restore old data.
export async function resetSession(sid: string, language = "en", requestId?: string): Promise<TurnResult> {
  if (requestId) {
    const previous = (await load(sid)).turns?.[requestId];
    if (previous?.effect === "reset") return previous;
  }
  await disconnect(sid);
  const code = language.split("-")[0] === "hi" ? "hi" : "en";
  const labels = code === "hi" ? hindi : english;
  const experience = { ...initialExperience(), language: code, lastReplyLanguage: code, lastReply: labels.resetDone };
  const record: RecordData = { state: initialState(), experience, requests: {} };
  const result: TurnResult = {
    state: record.state, experience, reply: labels.resetDone, language: code,
    labels, swiggyConnected: false, effect: "reset",
  };
  if (requestId) record.turns = { [requestId]: structuredClone(result) };
  await save(sid, record);
  return result;
}
