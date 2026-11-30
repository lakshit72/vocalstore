import test from "node:test";
import assert from "node:assert/strict";
import { translateReply } from "./language.js";
import { initialExperience, turn } from "./conversation.js";
import { initialState } from "./engine.js";
import type { RecordData } from "./store.js";
import { llmConfig } from "./llm.js";

test("placeholder local models and missing deployment keys fail configuration validation without network calls", async () => {
  const fetch = globalThis.fetch, env = { ...process.env };
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("Unexpected network request"); };
  try {
    process.env.LLM_PROVIDER = "lmstudio";
    process.env.LLM_MODEL = "your-loaded-model-id";
    process.env.LLM_BASE_URL = "http://127.0.0.1:1235/v1";
    assert.equal(llmConfig().configured, false);
    await assert.rejects(translateReply("Your basket is saved.", "hi"), /actual LM Studio model identifier/);
    process.env.LLM_PROVIDER = "groq";
    process.env.LLM_MODEL = "openai/gpt-oss-120b";
    process.env.LLM_API_KEY = "";
    assert.equal(llmConfig().configured, false);
    await assert.rejects(translateReply("Your basket is saved.", "hi"), /Groq key/);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = fetch; process.env = env; }
});

test("local and deployed translation use their selected endpoint, model and JSON contract", async () => {
  const fetch = globalThis.fetch, env = { ...process.env };
  try {
    for (const provider of ["lmstudio", "groq"]) {
      process.env.LLM_PROVIDER = provider;
      process.env.LLM_BASE_URL = provider === "lmstudio" ? "http://127.0.0.1:1235/v1" : "https://api.groq.com/openai/v1";
      process.env.LLM_MODEL = provider === "lmstudio" ? "qwen/qwen3.5-9b" : "openai/gpt-oss-120b";
      process.env.LLM_API_KEY = provider === "groq" ? "test-deployment-key" : "";
      globalThis.fetch = async (url, init) => {
        assert.equal(url, `${process.env.LLM_BASE_URL}/chat/completions`);
        const body = JSON.parse(String(init?.body));
        assert.equal(body.model, process.env.LLM_MODEL);
        assert.equal(body.response_format.type, "json_schema");
        assert.equal(new Headers(init?.headers).get("authorization"), provider === "groq" ? "Bearer test-deployment-key" : null);
        return Response.json({ choices: [{ message: { content: JSON.stringify({ text: "आपकी टोकरी सेव है।" }) } }] });
      };
      assert.equal(llmConfig().configured, true);
      assert.equal(await translateReply("Your basket is saved.", "hi"), "आपकी टोकरी सेव है।");
    }
  } finally { globalThis.fetch = fetch; process.env = env; }
});

test("connection errors identify LM Studio and its port settings instead of exposing fetch failed", async () => {
  const fetch = globalThis.fetch, env = { ...process.env };
  process.env.LLM_PROVIDER = "lmstudio"; process.env.LLM_MODEL = "test-model";
  process.env.LLM_BASE_URL = "http://127.0.0.1:1235/v1";
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  try {
    await assert.rejects(translateReply("Basket saved.", "hi"), /LM Studio couldn't be reached.*displayed port/);
    globalThis.fetch = async () => { throw new DOMException("timed out", "TimeoutError"); };
    await assert.rejects(translateReply("Basket saved.", "hi"), /LM Studio didn't respond.*selected model is loaded/);
  } finally { globalThis.fetch = fetch; process.env = env; }
});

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
test("Groq JSON-mode translation always explicitly requests JSON", async () => {
  const fetch = globalThis.fetch;
  const env = { ...process.env };
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test";
  process.env.LLM_MODEL = "llama-3.3-70b-versatile";
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options!.body as string);
    assert.equal(body.response_format.type, "json_object");
    assert.match(body.messages[0].content, /\bJSON\b/);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ text: "आपकी टोकरी खाली है।" }) } }] });
  };
  try { assert.equal(await translateReply("Your basket is empty.", "hi"), "आपकी टोकरी खाली है।"); }
  finally { globalThis.fetch = fetch; process.env = env; }
});
test("failed reply translation preserves the actual basket and address choices without retrying writes", async () => {
  const fetch = globalThis.fetch;
  const env = { ...process.env };
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test";
  globalThis.fetch = async () => Response.json({ error: "unavailable" }, { status: 503 });
  const milk = { id: "milk", spinId: "milk-spin", name: "Amul Milk", pack: "450 ml x 2", price: 66, available: true };
  let writes = 0;
  const commerce = {
    connected: async () => true,
    addresses: async () => [{ id: "home", label: "home", address: "Test home" }, { id: "work", label: "work", address: "Test work" }],
    liveCart: async () => ({ items: [{ ...milk, quantity: 1 }], total: "₹66", addressId: "home" }),
    liveSearch: async () => [milk],
    updateLiveCart: async () => { writes++; return { items: [{ ...milk, quantity: 1 }], total: "₹66", addressId: "home" }; },
  };
  try {
    const record: RecordData = { state: initialState(), requests: {}, experience: {
      ...initialExperience(), store: "swiggy", language: "ta", products: [milk],
    } };
    const basket = await turn("test", record, "show my basket", true, undefined, commerce);
    assert.match(basket.reply, /Amul Milk.*450 ml x 2/);
    assert.equal(basket.language, "en");
    assert.match(basket.warning!, /Groq returned HTTP 503/);
    const choices = await turn("test", record, "change address", true, undefined, commerce);
    assert.match(choices.reply, /1: home.*2: work/);
    assert.equal(choices.experience.view, "addresses");
    assert.equal(writes, 0);
    await turn("test", record, "home", true, undefined, commerce);
    const added = await turn("test", record, "option 1", true, undefined, commerce);
    assert.equal(writes, 1);
    assert.match(added.reply, /updated basket.*Amul Milk/);
  } finally { globalThis.fetch = fetch; process.env = env; }
});
test("Groq GPT-OSS requests strict schema output instead of unconstrained JSON", async () => {
  const fetch = globalThis.fetch;
  const env = { ...process.env };
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test"; process.env.LLM_MODEL = "openai/gpt-oss-120b";
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options!.body as string);
    assert.equal(body.response_format.type, "json_schema");
    assert.equal(body.response_format.json_schema.strict, true);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ text: "टोकरी खाली है।" }) } }] });
  };
  try { await translateReply("Basket empty.", "hi"); }
  finally { globalThis.fetch = fetch; process.env = env; }
});
test("Hindi basket facts remain available without a model or invented checkout prompt", async () => {
  const fetch = globalThis.fetch;
  const env = { ...process.env };
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test";
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("Model unavailable"); };
  const record: RecordData = { state: initialState(), requests: {}, experience: {
    ...initialExperience(), store: "swiggy", language: "hi",
  } };
  try {
    const result = await turn("test", record, "show my basket", false, undefined, {
      connected: async () => true, addresses: async () => [], liveSearch: async () => [],
      liveCart: async () => ({ items: [{ id: "milk", spinId: "spin", name: "Amul Milk", pack: "450 ml x 2", quantity: 1, price: 66, available: true }], total: "₹66" }),
      updateLiveCart: async () => { throw new Error("Unexpected write"); },
    });
    assert.equal(calls, 0);
    assert.match(result.reply, /1 पैक Amul Milk, 450 ml x 2/);
    assert.match(result.reply, /कोई ऑर्डर नहीं किया गया/);
    assert.equal(result.language, "hi");
    assert.equal(result.warning, undefined);
  } finally { globalThis.fetch = fetch; process.env = env; }
});
