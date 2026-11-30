import test from "node:test";
import assert from "node:assert/strict";
import { initialExperience, turn } from "./conversation.js";
import { initialState } from "./engine.js";
import { normalize, labelsFor, translateReply } from "./language.js";
import type { RecordData } from "./store.js";

const milk = { id: "milk", spinId: "milk-spin", name: "Amul Milk", pack: "1 litre", price: 60, available: true };
const address = { id: "home", label: "Home", address: "Test address" };
const groqError = () => Response.json({
  request_id: "req_01m8p6p2fmeqatas4axj16vkcj",
  error: { message: "'messages' must contain the word 'json' in some form, to use 'response_format' of type 'json_object'." },
}, { status: 400 });
function configuration() {
  const env = { ...process.env }, fetch = globalThis.fetch;
  process.env.LLM_PROVIDER = "groq";
  process.env.LLM_MODEL = "llama-3.3-70b-versatile";
  process.env.LLM_API_KEY = "test";
  return () => { process.env = env; globalThis.fetch = fetch; };
}
const record = (view: "cart" | "catalog"): RecordData => ({
  state: initialState(), requests: {}, experience: {
    ...initialExperience(), store: "swiggy", view, address, query: "bread",
    products: [{ ...milk, id: "bread", name: "Old Bread" }],
    cart: { items: [{ ...milk, quantity: 2 }], total: "₹120", addressId: "home" },
  },
});
function commerce() {
  const searches: string[] = [];
  return {
    searches, connected: async () => true, addresses: async () => [address],
    liveSearch: async (_sid: string, query: string) => { searches.push(query); return [milk]; },
    liveCart: async () => { throw new Error("Milk search must not open/read the cart"); },
    updateLiveCart: async () => { throw new Error("Milk search must not modify the cart"); },
  };
}
test("reported Hindi milk request browses exact products from cart or catalog without depending on Groq", async () => {
  const restore = configuration();
  let calls = 0;
  globalThis.fetch = async () => { calls++; return groqError(); };
  try {
    for (const view of ["cart", "catalog"] as const) {
      const data = record(view), services = commerce();
      const before = structuredClone(data.experience!.cart);
      const result = await turn("test", data, "मुझे दूध चाहिए", false, undefined, services);
      assert.deepEqual(services.searches, ["milk"]);
      assert.equal(result.experience.view, "catalog");
      assert.equal(result.experience.query, "milk");
      assert.equal(result.language, "hi");
      assert.match(result.reply, /Amul Milk, 1 litre, 60 रुपये/);
      assert.equal(result.warning, undefined);
      assert.deepEqual(result.experience.cart, before);
    }
    assert.equal(calls, 0);
  } finally { restore(); }
});

test("failed milk search stays on catalog, keeps milk for retry and never offers stale products", async () => {
  const restore = configuration();
  globalThis.fetch = async () => groqError();
  try {
    const data = record("cart"), services = commerce();
    const before = structuredClone(data.experience!.cart);
    const failed = await turn("test", data, "मुझे दूध चाहिए", false, undefined, {
      ...services, liveSearch: async () => { throw new Error("Swiggy search unavailable"); },
    });
    assert.equal(failed.experience.view, "catalog");
    assert.equal(failed.experience.query, "milk");
    assert.deepEqual(failed.experience.products, []);
    assert.match(failed.reply, /Swiggy search unavailable/);
    assert.match(failed.warning!, /JSON mode without a JSON instruction/);
    assert.deepEqual(failed.experience.cart, before);
    const retried = await turn("test", data, "फिर से खोजें", false, undefined, services);
    assert.deepEqual(services.searches, ["milk"]);
    assert.equal(retried.experience.view, "catalog");
    assert.match(retried.reply, /Amul Milk/);
  } finally { restore(); }
});

test("demo Hindi milk search survives failed reply translation without adding items or opening cart", async () => {
  const restore = configuration();
  globalThis.fetch = async () => groqError();
  try {
    const data: RecordData = { state: initialState(), requests: {}, experience: initialExperience() };
    const result = await turn("test", data, "मुझे दूध चाहिए", false, undefined, { ...commerce(), connected: async () => false });
    assert.equal(result.experience.view, "catalog");
    assert.equal(result.experience.demoQuery, "milk");
    assert.deepEqual(result.state.cart, []);
    assert.match(result.reply, /Milk/);
    assert.match(result.warning!, /req_01m8p6p2fmeqatas4axj16vkcj/);
  } finally { restore(); }
});

test("all primary JSON-mode language paths send the required instruction and retain Groq's diagnostic reference", async () => {
  const restore = configuration();
  let calls = 0;
  globalThis.fetch = async (_input, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.equal(body.response_format.type, "json_object");
    assert.ok(body.messages.some((m: { content: string }) => /json/i.test(m.content)));
    return groqError();
  };
  try {
    for (const action of [
      () => normalize("मुझे अमूल का एक लीटर दूध दिखाइए।", "hi"),
      () => translateReply("Your basket is saved.", "hi"),
      () => labelsFor("ta"),
    ]) await assert.rejects(action(), /Groq returned HTTP 400.*JSON mode without a JSON instruction.*req_01m8p6p2fmeqatas4axj16vkcj/);
    assert.equal(calls, 3);
  } finally { restore(); }
});
