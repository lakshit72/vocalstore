import test from "node:test";
import assert from "node:assert/strict";
import { translateReply } from "./language.js";

test("invalid numeric translation is retried without leaking placeholder digits", async () => {
  const fetch = globalThis.fetch;
  const environment = { ...process.env };
  process.env.LLM_PROVIDER = "lmstudio";
  process.env.LLM_MODEL = "test-model";
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    const text = calls === 1 ? "कुल 999 रुपये।" : "कुल __N0__ रुपये।";
    return Response.json({ choices: [{ message: { content: JSON.stringify({ text }) } }] });
  };
  try {
    assert.equal(await translateReply("Total 136 rupees.", "hi"), "कुल 136 रुपये।");
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = fetch;
    process.env = environment;
  }
});
