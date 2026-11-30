import test from "node:test";
import assert from "node:assert/strict";
import { initialExperience, turn } from "./conversation.js";
import { initialState } from "./engine.js";
import type { RecordData } from "./store.js";
import type { LiveProduct } from "../shared/types.js";

const bread: LiveProduct[] = [
  { id: "whole", spinId: "whole", name: "Whole Wheat Bread", pack: "350 g", price: 65, available: true },
  { id: "small", spinId: "small", name: "Whole Wheat Bread", pack: "250 g", price: 55, available: true },
  { id: "atta", spinId: "atta", name: "Harvest Gold Atta Bread", pack: "450 g", price: 59, available: true },
];
const fixture = (): RecordData => ({ state: initialState(), requests: {}, experience: {
  ...initialExperience(), store: "swiggy", language: "en", view: "cart",
  address: { id: "home", label: "Home", address: "Test address" },
} });

test("the first Hindi bread question replies in Hindi even if the model mislabels it as English; the next selection adds once", async () => {
  const env = { ...process.env }, originalFetch = globalThis.fetch;
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test";
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls++;
    const body = JSON.parse(options!.body as string);
    assert.equal(body.messages.at(-1).content, "क्या आपके पास bread है?");
    return Response.json({ choices: [{ message: { content: JSON.stringify({ english: "search for bread", language: "en" }) } }] });
  };
  try {
    const record = fixture(), writes: string[] = [], searches: string[] = [];
    const commerce = {
      connected: async () => true, addresses: async () => [],
      liveSearch: async (_sid: string, query: string) => { searches.push(query); return bread; },
      liveCart: async () => ({ items: [], total: "0" }),
      updateLiveCart: async (_sid: string, product: LiveProduct, quantity: number) => {
        writes.push(`${product.id}:${quantity}`);
        return { items: [{ ...product, quantity }], total: "59", addressId: "home" };
      },
    };
    const first = await turn("language-test", record, "क्या आपके पास bread है?", false, undefined, commerce);
    assert.equal(first.warning, undefined);
    assert.equal(first.language, "hi");
    assert.equal(first.experience.lastReplyLanguage, "hi");
    assert.match(first.reply, /[\u0900-\u097f]/);
    assert.doesNotMatch(first.reply, /Here are some options/);
    assert.deepEqual(searches, ["bread"]);
    const second = await turn("language-test", record, "मेरी cart में option number 3 add कर दीजिए।", false, undefined, commerce);
    assert.equal(second.language, "hi");
    assert.equal(second.experience.view, "cart");
    assert.deepEqual(writes, ["atta:1"]);
    assert.equal(calls, 1, "Numbered selection must not ask the model again");
    const remembered = await turn("language-test", fixture(), "क्या आपके पास bread है?", false, "en", commerce);
    assert.equal(remembered.language, "hi", "Hindi dictation must override the remembered English preference sent by older clients");
    assert.match(remembered.reply, /[\u0900-\u097f]/);
  } finally { process.env = env; globalThis.fetch = originalFetch; }
});

test("voice and Settings switch to Hindi on the first request even from an English preference", async () => {
  const env = { ...process.env }, originalFetch = globalThis.fetch;
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test";
  globalThis.fetch = async () => { throw new Error("A language switch must not need model inference"); };
  const unexpected = async (): Promise<never> => { throw new Error("A language switch must not shop"); };
  const commerce = { connected: async () => true, addresses: unexpected, liveSearch: unexpected, liveCart: unexpected, updateLiveCart: unexpected };
  try {
    for (const [text, fromControl, preferred] of [
      ["change language", true, "hi"],
      ["Great. Please switch to Hindi.", false, "en"],
      ["Can you change language to Hindi?", false, "en"],
      ["क्या आप हिंदी में बात कर सकते हैं?", false, "en"],
    ] as const) {
      const record = fixture();
      const result = await turn("language-test", record, text, fromControl, preferred, commerce);
      assert.equal(result.warning, undefined, text);
      assert.equal(result.effect, "language", text);
      assert.equal(result.language, "hi", text);
      assert.match(result.reply, /हिंदी/, text);
      assert.equal(result.experience.view, "cart");
    }
  } finally { process.env = env; globalThis.fetch = originalFetch; }
});
