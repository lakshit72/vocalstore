import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { turn, initialExperience } from "./conversation.js";
import { initialState } from "./engine.js";
import { completeOrderRequest, repeatCategory } from "./shopping-memory.js";
import { load, save, type RecordData } from "./store.js";
import { clearCartWith, mergeCart } from "./swiggy.js";
import type { LiveCart, LiveProduct } from "../shared/types.js";

const address = { id: "123__opaque", label: "Home", address: "Test delivery address" };
const milk: LiveProduct = { id: "milk-123", spinId: "milk-spin", name: "Amul Toned Milk", pack: "450 ml x 2", price: 66, available: true, maxQuantity: 10 };
const record = (): RecordData => ({ state: initialState(), requests: {}, experience: { ...initialExperience(), store: "swiggy", address } });
function fixture() {
  let cart: LiveCart = { items: [{ ...milk, quantity: 2 }], total: "₹132", addressId: "123" };
  let clears = 0, adds = 0;
  const searches: string[] = [];
  const commerce = {
    connected: async () => true, addresses: async () => [address], liveCart: async () => structuredClone(cart),
    liveSearch: async (_sid: string, query: string) => { searches.push(query); return [milk]; },
    clearLiveCart: async (_sid: string, addressId: string) => clearCartWith(async tool => {
      if (tool === "get_cart") return {
        items: cart.items.map(p => ({ skuId: p.id, spinId: p.spinId, itemName: p.name, itemVariant: p.pack, quantity: p.quantity, discountedFinalPrice: p.price, isInStockAndAvailable: p.available })),
        selectedAddressDetails: { id: cart.addressId }, billBreakdown: { toPay: { value: cart.total } },
      };
      assert.equal(tool, "clear_cart");
      clears++; cart = { items: [], total: "0", addressId: "123" };
      return { verified: true };
    }, addressId),
    updateLiveCart: async (_sid: string, p: LiveProduct, q: number, a: string) => {
      mergeCart(cart, p, q, a); adds++; cart = { items: [{ ...p, quantity: q }], total: "₹132", addressId: "123" }; return structuredClone(cart);
    },
  };
  return { commerce, searches, clears: () => clears, adds: () => adds };
}
test("completion understands the reported Hindi requests and rejects negations or product orders", () => {
  for (const text of ["complete my order", "please complete my order",
    "Okay, thank you. Can you complete my order?",
    "No, please place the order and order the current items listed in my cart.",
    "Thanks! Could you please finish my order for me?",
    "Please go ahead and complete my order now.",
    "धन्यवाद। क्या आप हमें इसे order कर सकते हैं?", "मुझे यह cart में जो भी है, उसे order करना है।"]) assert.equal(completeOrderRequest(text), true, text);
  for (const text of ["don't complete my order", "Okay, thanks, don't complete my order",
    "no complete my order",
    "Do not place the order", "Please complete my order and add milk",
    "Add milk then complete my order", "How do I complete my order?", "Can you complete my order if I add milk?",
    "order milk", "add milk to my cart", "इसे order मत करना"]) assert.equal(completeOrderRequest(text), false, text);
  assert.equal(repeatCategory("I need milk"), "milk");
  assert.equal(repeatCategory("मुझे दूध चाहिए।"), "milk");
  assert.equal(repeatCategory("I need Mother Dairy milk"), undefined);
  assert.equal(repeatCategory("I need lactose free milk"), undefined);
});
test("the exact history completion requests finish the current basket without searching or model calls", async () => {
  const env = { ...process.env }, fetch = globalThis.fetch;
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test";
  globalThis.fetch = async () => { throw new Error("Unexpected model call"); };
  try {
    for (const text of [
      "Okay, thank you. Can you complete my order?",
      "No, please place the order and order the current items listed in my cart.",
    ]) {
      for (const view of ["cart", "catalog"] as const) {
        const data = record(), f = fixture();
        data.experience!.view = view;
        data.experience!.query = "eye cream";
        const result = await turn("test", data, text, false, undefined, f.commerce);
        assert.equal(result.warning, undefined);
        assert.equal(result.completion?.items[0].id, milk.id);
        assert.equal(result.completion?.items[0].quantity, 2);
        assert.equal(result.experience.homeAfterOrder, true);
        assert.deepEqual(result.experience.products, []);
        assert.deepEqual(f.searches, []);
        assert.equal(f.clears(), 1);
        assert.equal(data.state.messages.at(-2)?.text, text, "Keep the full original sentence");
        await turn("test", data, text, false, undefined, f.commerce);
        assert.equal(f.clears(), 1);
        assert.equal(data.experience!.orderHistory?.length, 1);
      }
    }
  } finally { process.env = env; globalThis.fetch = fetch; }
});
test("natural-language completion is routed after interpretation; mixed or negated requests never clear or search", async () => {
  const env = { ...process.env }, fetch = globalThis.fetch;
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test";
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({
    english: "complete my order", language: "en",
  }) } }] });
  try {
    const data = record(), f = fixture();
    const result = await turn("test", data, "Would you mind finishing up my order for me?", false, undefined, f.commerce);
    assert.equal(result.completion?.simulated, true);
    assert.equal(f.clears(), 1);
    assert.deepEqual(f.searches, []);
    for (const text of ["Please add milk then complete my order", "Please don't finish up my order"]) {
      const data = record(), f = fixture();
      data.experience!.view = "cart";
      const result = await turn("test", data, text, false, undefined, f.commerce);
      assert.equal(result.completion, undefined);
      assert.equal(result.experience.view, "cart");
      assert.deepEqual(f.searches, []);
      assert.equal(f.clears(), 0);
    }
  } finally { process.env = env; globalThis.fetch = fetch; }
});
test("simulated completion clears the live cart once, saves immutable snapshots and returns home", async () => {
  const data = record(); const f = fixture();
  const r = await turn("test", data, "complete my order", true, undefined, f.commerce);
  assert.equal(f.clears(), 1);
  assert.equal(r.completion?.simulated, true);
  assert.equal(r.completion?.address.id, address.id);
  assert.equal(r.completion?.items[0].quantity, 2);
  assert.equal(r.experience.orderHistory?.length, 1);
  assert.equal(r.experience.view, "catalog");
  assert.equal(r.experience.homeAfterOrder, true);
  assert.deepEqual(r.experience.cart?.items, []);
  assert.match(r.reply, /No real order/);
  const duplicate = await turn("test", data, "complete my order", true, undefined, f.commerce);
  assert.equal(f.clears(), 1);
  assert.equal(duplicate.completion, undefined);
  assert.equal(data.experience?.orderHistory?.length, 1);
});
test("saved orders survive disk reload and milk is offered before adding at current availability", async () => {
  const id = `test-order-${randomUUID()}`;
  const data = record(); const f = fixture();
  const env = { ...process.env }; process.env.LLM_PROVIDER = "demo";
  try {
    await turn(id, data, "complete my order", true, undefined, f.commerce);
    await save(id, data);
    const reloaded = await load(id);
    const suggestion = await turn(id, reloaded, "I need milk", false, undefined, f.commerce);
    assert.match(suggestion.reply, /Last time.*Amul Toned Milk.*450 ml x 2.*2 packs/);
    assert.equal(f.adds(), 0);
    assert.equal(f.searches.length, 0);
    const yes = await turn(id, reloaded, "yes", false, undefined, f.commerce);
    assert.equal(f.adds(), 1);
    assert.deepEqual(f.searches, [milk.name]);
    assert.equal(yes.experience.cart?.items[0].quantity, 2);
    assert.equal(yes.experience.pendingReorder, undefined);
    assert.equal(yes.experience.orderHistory?.[0].items[0].quantity, 2);
  } finally { process.env = env; await rm(path.join(process.env.DATA_DIR || "./data", `${id}.json`), { force: true }); }
});
test("declining or naming another product searches instead; unavailable previous items aren't substituted", async () => {
  const env = { ...process.env }; process.env.LLM_PROVIDER = "demo";
  try {
    for (const answer of ["no", "I want Mother Dairy milk", "I need bread"]) {
      const data = record(); const f = fixture();
      await turn("test", data, "complete my order", true, undefined, f.commerce);
      await turn("test", data, "I need milk", false, undefined, f.commerce);
      await turn("test", data, answer, false, undefined, f.commerce);
      assert.equal(f.adds(), 0);
      assert.equal(f.searches[0], answer === "no" ? "milk" : answer === "I need bread" ? "bread" : "mother dairy milk");
      assert.equal(data.experience?.pendingReorder, undefined);
    }
    const data = record(); const f = fixture();
    await turn("test", data, "complete my order", true, undefined, f.commerce);
    const prompt = await turn("test", data, "मुझे दूध चाहिए।", false, undefined, f.commerce);
    assert.match(prompt.reply, /पिछली बार/);
    const result = await turn("test", data, "हाँ", false, undefined, { ...f.commerce, liveSearch: async () => [{ ...milk, id: "different-milk" }] });
    assert.equal(f.adds(), 0);
    assert.equal(result.experience.pendingReorder, undefined);
  } finally { process.env = env; }
});
test("failed or partial clears never create a completed order or show the animation", async () => {
  for (const mode of ["throw", "partial", "unknown-address"]) {
    const data = record(); const f = fixture();
    if (mode === "unknown-address") data.experience!.address = null;
    const r = await turn("test", data, "complete my order", true, undefined, {
      ...f.commerce,
      addresses: async () => mode === "unknown-address" ? [] : [address],
      clearLiveCart: async () => {
        if (mode === "throw") throw new Error("Swiggy didn't confirm the cart update.");
        const cart = await f.commerce.liveCart();
        return { before: cart, after: cart };
      },
    });
    assert.equal(r.completion, undefined);
    assert.equal(r.experience.orderHistory?.length ?? 0, 0);
  }
});
test("demo completion and repeat confirmation work without touching live commerce", async () => {
  const env = { ...process.env }; process.env.LLM_PROVIDER = "demo";
  try {
    const data: RecordData = { state: initialState(), requests: {}, experience: initialExperience() };
    data.state.cart = [{ productId: "milk-amul", quantity: 1 }];
    const f = fixture();
    const completed = await turn("test", data, "complete my order", true, undefined, f.commerce);
    assert.equal(completed.completion?.store, "demo");
    assert.equal(f.clears(), 0);
    const suggestion = await turn("test", data, "I need milk", false, undefined, f.commerce);
    assert.ok(suggestion.experience.pendingReorder);
    assert.deepEqual(data.state.cart, []);
    await turn("test", data, "yes", false, undefined, f.commerce);
    assert.deepEqual(data.state.cart, [{ productId: "milk-amul", quantity: 1 }]);
    assert.equal(f.adds(), 0);
  } finally { process.env = env; }
});
