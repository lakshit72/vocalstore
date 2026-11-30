import test from "node:test";
import assert from "node:assert/strict";
import { turn, initialExperience } from "./conversation.js";
import { initialState } from "./engine.js";
import { orderQuestion } from "./order-history.js";
import type { RecordData } from "./store.js";
import type { CompletedOrder, Experience } from "../shared/types.js";

const latest: CompletedOrder = {
  id: "VS-LATEST", createdAt: "2026-11-30T16:58:05Z", store: "swiggy", simulated: true,
  items: [
    { id: "leaves", spinId: "leaves", name: "Coriander Leaves", pack: "1 Bunch", quantity: 1, price: 3, available: true },
    { id: "cream", spinId: "cream", name: "MIRABELLE KOREA Snail Miin Real Revolution Eye Cream", pack: "30 g", quantity: 1, price: 1899, available: true },
  ],
  total: "₹1902", address: { id: "saved", label: "Other", address: "Saved order address" },
};
const older: CompletedOrder = { ...structuredClone(latest), id: "VS-OLDER", createdAt: "2026-11-29T10:00:00Z", total: "₹77", items: [latest.items[0]] };
function fixture(view: Experience["view"] = "catalog") {
  const record: RecordData = { state: initialState(), requests: {}, experience: {
    ...initialExperience(), store: "swiggy", view, orderHistory: structuredClone([latest, older]),
    query: "face cream", products: [latest.items[1]],
    cart: { items: [{ ...latest.items[0], quantity: 9 }], total: "₹27" },
    address: { id: "current", label: "Home", address: "Current shopping address" },
  } };
  const unexpected = async (): Promise<never> => { throw new Error("History must not call shopping APIs"); };
  const commerce = { connected: async () => true, liveSearch: unexpected, liveCart: unexpected, addresses: unexpected, updateLiveCart: unexpected, clearLiveCart: unexpected };
  return { record, commerce, say: (text: string) => turn("history-test", record, text, false, undefined, commerce) };
}
async function offline(task: () => Promise<void>) {
  const env = { ...process.env }, fetch = globalThis.fetch;
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test";
  globalThis.fetch = async () => { throw new Error("History must not require a model"); };
  try { await task(); } finally { process.env = env; globalThis.fetch = fetch; }
}

test("the exact reported last-order question reads the saved snapshot from every view", async () => {
  await offline(async () => {
    for (const view of ["catalog", "cart", "addresses", "settings", "orders"] as const) {
      const f = fixture(view);
      const e = f.record.experience!;
      e.pendingReorder = { item: { ...latest.items[0], quantity: 3 }, query: "coriander" };
      e.pendingAddressAdd = { product: latest.items[1], quantity: 2, replace: false };
      const before = structuredClone(e);
      const result = await f.say("Hi, can you tell me about my last order?");
      assert.equal(result.warning, undefined);
      assert.equal(result.experience.view, "orders");
      assert.equal(result.experience.selectedOrderId, latest.id);
      assert.ok(result.reply.includes(latest.items[0].name));
      assert.ok(result.reply.includes(latest.items[1].name));
      assert.match(result.reply, /30 g.*₹1902.*Saved order address/);
      assert.match(result.reply, /simulated order/);
      assert.doesNotMatch(result.reply, /VS-OLDER|₹27|Current shopping address|Search for an item/);
      for (const key of ["cart", "products", "query", "address", "orderHistory", "pendingReorder", "pendingAddressAdd"] as const) {
        assert.deepEqual(e[key], before[key], key);
      }
      assert.equal(result.completion, undefined);
    }
  });
});
test("history follow-ups answer items, total, selected address, date and status after reload", async () => {
  await offline(async () => {
    const f = fixture();
    await f.say("Tell me about my previous purchase");
    const reloaded = JSON.parse(JSON.stringify(f.record)) as RecordData;
    for (const [text, expected] of [
      ["How much was it?", /Total: ₹1902/],
      ["What was in it?", /Coriander Leaves.*Eye Cream/],
      ["What was the address?", /Saved order address/],
      ["When was it completed?", /30\/11\/2026.*India time/],
      ["Has it been delivered?", /No real order, payment or delivery/],
      ["When will it arrive?", /No real order, payment or delivery/],
      ["Did I pay for it?", /No real order, payment or delivery/],
      ["How many items were in it?", /2 distinct items, 2 packs/],
      ["Describe it", /Coriander Leaves.*₹1902/],
    ] as const) {
      const result = await turn("history-test", reloaded, text, false, undefined, f.commerce);
      assert.equal(result.warning, undefined, text);
      assert.match(result.reply, expected, text);
      assert.equal(result.experience.view, "orders", text);
    }
    await f.say("go back");
    assert.equal(orderQuestion("how much was it?", f.record.experience!), undefined);
  });
});
test("natural English/Hindi history requests and explicit order numbers select the right saved order", async () => {
  await offline(async () => {
    for (const text of ["Show me my last order", "What did I order last time?", "What was the total of my previous order?",
      "Is my last order complete?", "मेरा पिछला ऑर्डर बताओ", "मेरे पिछले ऑर्डर में क्या था?"]) {
      const f = fixture();
      const result = await f.say(text);
      assert.equal(result.warning, undefined, text);
      assert.equal(result.experience.selectedOrderId, latest.id, text);
      assert.equal(result.experience.view, "orders", text);
    }
    const f = fixture();
    assert.match((await f.say("Show my order history")).reply, /VS-LATEST.*VS-OLDER/);
    assert.match((await f.say("What was the total?")).reply, /Which saved order/);
    assert.match((await f.say("Tell me about the second order")).reply, /VS-OLDER.*₹77/);
    assert.match((await f.say("How much was it?")).reply, /₹77/);
    assert.match((await f.say("Describe order VS-LATEST")).reply, /VS-LATEST.*₹1902/);
    assert.match((await f.say("What did I pay for my last order?")).reply, /Total: ₹1902/);
    assert.match((await f.say("Show order VS-MISSING")).reply, /Which saved order/);
  });
});
test("empty history is explicit, and a history question never searches or completes an order", async () => {
  await offline(async () => {
    const f = fixture(); f.record.experience!.orderHistory = [];
    const result = await f.say("Hi, can you tell me about my last order?");
    assert.equal(result.warning, undefined);
    assert.match(result.reply, /no completed orders saved in this app/i);
    assert.equal(result.completion, undefined);
    assert.deepEqual(result.experience.cart?.items, f.record.experience!.cart?.items);
  });
});
test("order routing does not intercept shopping, completion, product questions or explicit basket totals", () => {
  const e = fixture("orders").record.experience!;
  for (const text of ["order milk", "Can you order me a face cream?", "complete my order",
    "Okay, thank you. Can you complete my order?", "Add the items from my last order",
    "reorder my last order", "change my address", "describe item one", "What is the milk price?",
    "What is my basket total?", "show my basket", "what is the price of this product"]) {
    assert.equal(orderQuestion(text, e), undefined, text);
  }
});
test("translated order questions use saved history rather than product descriptions", async () => {
  const env = { ...process.env }, fetch = globalThis.fetch;
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test";
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({
    english: "tell me about my last order", language: "en",
  }) } }] });
  try {
    const f = fixture();
    const result = await f.say("Could you pull up what I got the other day?");
    assert.equal(result.warning, undefined);
    assert.match(result.reply, /Coriander Leaves.*₹1902/);
    assert.equal(result.experience.view, "orders");
  } finally { process.env = env; globalThis.fetch = fetch; }
});
