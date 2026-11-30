import test from "node:test";
import assert from "node:assert/strict";
import { turn, initialExperience } from "./conversation.js";
import { initialState } from "./engine.js";
import { numberedSelection } from "./selection.js";
import { resolveLiveSelection } from "./language.js";
import type { RecordData } from "./store.js";
import type { LiveCart, LiveProduct } from "../shared/types.js";

const products: LiveProduct[] = [
  { id: "first", spinId: "first", name: "Amul Toned Milk", pack: "200 ml", price: 17, available: true },
  { id: "second", spinId: "second", name: "Mother Dairy Toned Milk", pack: "1 ltr x 2", price: 132, available: true },
  { id: "third", spinId: "third", name: "Amul Toned Milk", pack: "1 ltr x 12", price: 792, available: true },
];
const address = { id: "home", label: "Home", address: "Test address" };
function fixture() {
  const record: RecordData = { state: initialState(), requests: {}, experience: {
    ...initialExperience(), store: "swiggy", products: structuredClone(products), address, query: "milk",
  } };
  let cart: LiveCart = { items: [{ ...products[0], id: "existing", quantity: 2 }], total: "34", addressId: address.id };
  const writes: Array<{ id: string; quantity: number; addressId: string }> = [], searches: string[] = [];
  let clears = 0;
  const commerce = {
    connected: async () => true, addresses: async () => [address],
    liveCart: async () => structuredClone(cart),
    liveSearch: async (_sid: string, query: string) => { searches.push(query); return structuredClone(products); },
    updateLiveCart: async (_sid: string, p: LiveProduct, quantity: number, addressId: string) => {
      writes.push({ id: p.id, quantity, addressId });
      cart = { ...cart, items: [...cart.items, { ...p, quantity }], total: "826" };
      return structuredClone(cart);
    },
    clearLiveCart: async () => {
      clears++;
      const before = structuredClone(cart);
      cart = { items: [], total: "0", addressId: address.id };
      return { before, after: structuredClone(cart) };
    },
  };
  return { record, commerce, writes, searches, clears: () => clears,
    say: (text: string, control = false) => turn("journey", record, text, control, undefined, commerce) };
}
async function withoutModel(task: () => Promise<void>) {
  const env = { ...process.env }, fetch = globalThis.fetch;
  let calls = 0;
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test";
  globalThis.fetch = async () => { calls++; throw new Error("Unexpected model request"); };
  try { await task(); assert.equal(calls, 0); } finally { process.env = env; globalThis.fetch = fetch; }
}

test("explicit numbered choices bind the visible SKU and never ask a model to choose it again", async () => {
  await withoutModel(async () => {
    for (const text of ["Please add product number 3 to the cart.", "Please add product number 3 to my cart.",
      "Great. Please add option product number 3 to my cart.",
      "Please add the item option number three to my basket.",
      "Could you please add the third product to my basket?", "add option three", "the third one", "3",
      "कृपया प्रोडक्ट नंबर ३ को मेरी कार्ट में जोड़ दीजिए।",
      "मेरी cart में option number 3 add कर दीजिए।"]) {
      for (const page of [0, 1]) {
        const f = fixture();
        const next = products.map(p => ({ ...p, id: `next-${p.id}` }));
        f.record.experience!.products.push(...next);
        f.record.experience!.allProducts = [...f.record.experience!.products];
        f.record.experience!.page = page;
        f.record.experience!.pendingSelection = { productIds: f.record.experience!.products.map(p => p.id), quantity: 2 };
        const result = await f.say(text);
        assert.equal(result.warning, undefined, text);
        assert.deepEqual(f.writes, [{ id: page === 0 ? "third" : "next-third", quantity: 2, addressId: "home" }], text);
        assert.equal(result.experience.cart?.items[0].id, "existing");
        assert.equal(result.experience.cart?.items.at(-1)?.pack, "1 ltr x 12");
        assert.equal(result.experience.view, "cart");
        assert.equal(result.experience.pendingSelection, undefined);
        assert.deepEqual(f.searches, []);
      }
    }
  });
});
test("out-of-range and unavailable choices do not search or write; explicit quantities override pending quantity", async () => {
  await withoutModel(async () => {
    for (const text of ["Please add product number 4 to my cart", "add option 0"]) {
      const f = fixture();
      const result = await f.say(text);
      assert.equal(result.warning, undefined);
      assert.match(result.reply, /isn't on the current page/);
      assert.deepEqual(f.writes, []); assert.deepEqual(f.searches, []);
    }
    const f = fixture();
    f.record.experience!.products[2].available = false;
    assert.match((await f.say("Please add product number 3 to my cart.")).reply, /out of stock/);
    assert.equal(f.writes.length, 0);
    f.record.experience!.products[2].available = true;
    f.record.experience!.pendingSelection = { productIds: products.map(p => p.id), quantity: 5 };
    await f.say("add two packs of product number 3 to my cart");
    assert.equal(f.writes[0].quantity, 2);
  });
});
test("number parsing does not discard conflicting names, pack sizes, questions, negations or mixed actions", () => {
  for (const text of ["don't add product number 3", "describe product number 3", "remove product number 3",
    "add product number 3 but the 500 ml pack", "add product number 3 Mother Dairy", "add product number 3 and number 2",
    "add 3 packs", "product number 3 मत जोड़ना", "how much is option 3"]) {
    assert.equal(numberedSelection(text), undefined, text);
  }
});
test("the selection resolver also respects page-local numbering without model calls", async () => {
  await withoutModel(async () => {
    const r = await resolveLiveSelection("Please add product number 3 to my cart.", products, ["second", "third", "first"], [], 2);
    assert.equal(r.action, "select");
    assert.equal(r.productId, "first");
    assert.equal(r.quantity, 2);
  });
});
test("description clarification stays informational, while Add buttons and explicit add requests still add", async () => {
  await withoutModel(async () => {
    for (const control of [false, true]) {
      const f = fixture();
      await f.say("describe the product");
      assert.equal(f.record.experience!.productInfo?.awaitingChoice, true);
      if (!control) {
        await f.say("option 3");
        assert.deepEqual(f.writes, []);
        await f.say("Please add product number 3 to my cart.");
      } else await f.say("option 3", true);
      assert.deepEqual(f.writes, [{ id: "third", quantity: 1, addressId: "home" }]);
    }
  });
});
test("the reported history → home → milk → toned options → add → basket → completion → history journey", async () => {
  await withoutModel(async () => {
    const f = fixture();
    f.record.experience!.view = "orders";
    await f.say("Okay, take me back to the home screen.");
    assert.equal(f.record.experience!.view, "catalog");
    assert.deepEqual(f.searches, [], "Home navigation is not a search");
    await f.say("Hi, can I get some milk?");
    assert.deepEqual(f.searches, ["milk"]);
    await f.say("Great. Are there any toned options?");
    assert.deepEqual(f.searches, ["milk", "toned milk"]);
    await f.say("Great. Do you have some options with toned milk?");
    assert.deepEqual(f.searches, ["milk", "toned milk", "toned milk"]);
    await f.say("Please add product number 3 to the cart.");
    assert.deepEqual(f.writes, [{ id: "third", quantity: 1, addressId: "home" }]);
    assert.equal(f.record.experience!.query, "toned milk");
    assert.equal(f.record.experience!.cart?.items.length, 2);
    await f.say("show my basket");
    assert.equal(f.record.experience!.cart?.items.at(-1)?.id, "third");
    const completed = await f.say("Okay, thank you. Can you complete my order?");
    assert.equal(completed.completion?.items.length, 2);
    assert.equal(f.clears(), 1);
    assert.deepEqual(f.record.experience!.cart?.items, []);
    const history = await f.say("Hi, can you tell me about my last order?");
    assert.match(history.reply, /Amul Toned Milk.*1 ltr x 12/);
    assert.equal(history.experience.view, "orders");
    assert.match((await f.say("How much was it?")).reply, /826/);
    assert.deepEqual(f.searches, ["milk", "toned milk", "toned milk"]);
    assert.equal(f.writes.length, 1);
    assert.equal(f.clears(), 1);
  });
});
