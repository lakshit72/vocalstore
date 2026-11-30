import test from "node:test";
import assert from "node:assert/strict";
import { initialExperience, turn } from "./conversation.js";
import { initialState } from "./engine.js";
import { requestedLanguage } from "./language.js";
import type { RecordData } from "./store.js";
import type { LiveProduct } from "../shared/types.js";

const products: LiveProduct[] = [
  { id: "caddy", spinId: "spin1", name: "Kimirica Bridgerton Lady In Silver Hand Caddy", pack: "600 ml", price: 1199, available: true },
  { id: "lip", spinId: "spin2", name: "indē wild Dewy Lip Treatment - Vegan Butter And Peptides", pack: "15 ml", price: 799, available: true },
  { id: "duo", spinId: "spin3", name: "Kimirica Bridgerton Midnight Masquerade Bath & Body Duo", pack: "200 ml", price: 594, available: false },
];
const address = { id: "home", label: "Home", address: "Test Home" };
function fixture() {
  const data: RecordData = { state: initialState(), requests: {}, experience: {
    ...initialExperience(), store: "swiggy", address, query: "daily essentials", products: structuredClone(products),
  } };
  const calls: string[] = [];
  const commerce = {
    connected: async () => true, addresses: async () => { calls.push("addresses"); return [address]; },
    liveSearch: async () => { calls.push("search"); return products; },
    liveCart: async () => { calls.push("cart"); return { items: [], total: "0" }; },
    updateLiveCart: async (_sid: string, p: LiveProduct, quantity: number) => {
      calls.push(`add:${p.id}:${quantity}`);
      return { items: [{ ...p, quantity }], total: String(p.price * quantity), addressId: address.id };
    },
  };
  return { data, calls, commerce, say: (text: string) => turn("review", data, text, false, undefined, commerce) };
}
async function withoutModel(task: () => Promise<void>) {
  const env = { ...process.env }, fetch = globalThis.fetch;
  let calls = 0;
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test";
  globalThis.fetch = async () => { calls++; throw new Error("Language model unavailable"); };
  try { await task(); return calls; }
  finally { process.env = env; globalThis.fetch = fetch; }
}

test("language requests accept conversational phrasing, English/Hindi names, and reject negations", () => {
  for (const text of ["change language to English", "please change my language to English", "can you please switch to English",
    "I can switch to English.", "I would like to speak English", "reply in English please", "set the language to English",
    "English mein bolo", "अंग्रेजी में बोलो", "क्या आप अंग्रेजी में बात कर सकते हैं?"]) assert.equal(requestedLanguage(text), "en", text);
  for (const text of ["switch language to Hindi", "please speak in Hindi", "हिंदी में बात करें"]) assert.equal(requestedLanguage(text), "hi", text);
  for (const text of ["don't switch to English", "do not change language to English", "अंग्रेजी में मत बोलो", "English breakfast tea"]) assert.equal(requestedLanguage(text), undefined, text);
});

test("reported screen questions and both item-one descriptions work without any shopping or LLM calls", async () => {
  const modelCalls = await withoutModel(async () => {
    const f = fixture(); f.data.experience!.language = "hi";
    const language = await f.say("I can switch to English.");
    assert.equal(language.language, "en"); assert.equal(language.effect, "language");
    assert.match(language.reply, /reply in English/);
    const listed = await f.say("What are these items on my screen?");
    for (const p of products) assert.ok(listed.reply.includes(p.name));
    for (const text of ["Item number one, can you describe it?", "Item number one: the Kimirica Bridgerton lady. Can you describe?"]) {
      const result = await f.say(text);
      assert.match(result.reply, /Lady In Silver Hand Caddy.*600 ml.*1199/);
      assert.match(result.reply, /weren't supplied/);
      assert.equal(result.experience.view, "catalog");
      assert.equal(result.experience.query, "daily essentials");
    }
    assert.match((await f.say("how much is it?")).reply, /1199/);
    assert.match((await f.say("what is its size?")).reply, /600 ml/);
    assert.match((await f.say("is it available?")).reply, /Available in the returned listing/);
    assert.deepEqual(f.calls, []);
  });
  assert.equal(modelCalls, 0);
});

test("describing an ambiguous product asks, then a numbered answer describes instead of adding", async () => {
  const modelCalls = await withoutModel(async () => {
    const f = fixture();
    const prompt = await f.say("describe the product");
    assert.match(prompt.reply, /Which product/);
    assert.equal(prompt.experience.productInfo?.awaitingChoice, true);
    const answer = await f.say("the second one");
    assert.match(answer.reply, /Dewy Lip Treatment.*15 ml.*799/);
    assert.equal(answer.experience.productInfo?.awaitingChoice, false);
    assert.deepEqual(f.calls, []);
    const reloaded = structuredClone(f.data);
    await turn("review", reloaded, "add it", false, undefined, f.commerce);
    assert.deepEqual(f.calls, ["add:lip:1"]);
  });
  assert.equal(modelCalls, 0);
});

test("product questions preserve a pending variant quantity and only an explicit add uses it", async () => {
  const modelCalls = await withoutModel(async () => {
    const f = fixture();
    f.data.experience!.pendingSelection = { productIds: products.map(p => p.id), quantity: 2 };
    await f.say("describe item one");
    await f.say("what's its price?");
    assert.deepEqual(f.calls, []);
    await f.say("add it");
    assert.deepEqual(f.calls, ["add:caddy:2"]);
  });
  assert.equal(modelCalls, 0);
});

test("descriptions use current-page numbering, reject conflicting names and cannot reuse stale references", async () => {
  await withoutModel(async () => {
    const f = fixture();
    f.data.experience!.products.push(...products.map(p => ({ ...p, id: `next-${p.id}`, name: `Next ${p.name}`, price: p.price + 10 })));
    await f.say("describe item one");
    f.data.experience!.page = 1;
    const stale = await f.say("tell me more");
    assert.match(stale.reply, /Which product/);
    const next = await f.say("option 1");
    assert.match(next.reply, /Next Kimirica.*1209/);
    const conflict = await f.say("describe option 1 Dewy Lip Treatment");
    assert.match(conflict.reply, /Which product/);
    assert.match((await f.say("describe option 1 Mango Juice")).reply, /Which product/);
    assert.match((await f.say("1")).reply, /Next Kimirica.*1209/);
    assert.deepEqual(f.calls, []);
  });
});

test("comparison, out-of-stock and unsupported-ingredient answers preserve listing facts without inventing claims", async () => {
  const modelCalls = await withoutModel(async () => {
    const f = fixture();
    const compare = await f.say("compare the first and second");
    assert.match(compare.reply, /600 ml.*1199.*15 ml.*799.*Lowest listed price/);
    const cheapest = await f.say("which is cheaper?");
    assert.match(cheapest.reply, /Lowest listed price.*594/);
    assert.match((await f.say("is the third one in stock?")).reply, /Out of stock/);
    await f.say("describe item one");
    const allergy = await f.say("does it contain peanuts?");
    assert.match(allergy.reply, /ingredients.*weren't supplied/);
    assert.doesNotMatch(allergy.reply, /peanut.free|contains peanuts/i);
    assert.deepEqual(f.calls, []);
  });
  assert.equal(modelCalls, 0);
});

test("language, help and conversation do not consume pending address additions or repeat-purchase confirmations", async () => {
  const modelCalls = await withoutModel(async () => {
    for (const view of ["catalog", "cart", "addresses", "settings", "orders"] as const) {
      const f = fixture();
      f.data.experience!.view = view;
      f.data.experience!.addresses = [address];
      f.data.experience!.pendingAddressAdd = { product: products[0], quantity: 2, replace: false };
      f.data.experience!.pendingReorder = { item: { ...products[0], quantity: 2 }, query: "hand caddy" };
      for (const phrase of ["change language to English", "hello", "thank you", "what can you do?", "describe the product"]) {
        const result = await f.say(phrase);
        assert.equal(result.experience.view, view, `${view}: ${phrase}`);
        assert.equal(result.experience.pendingReorder?.item.id, "caddy");
        assert.equal(result.experience.pendingAddressAdd?.quantity, 2);
      }
      assert.deepEqual(f.calls, []);
    }
  });
  assert.equal(modelCalls, 0);
});
test("a model-normalized language command is recognized before quantity edits", async () => {
  const env = { ...process.env }, fetch = globalThis.fetch;
  process.env.LLM_PROVIDER = "groq"; process.env.LLM_API_KEY = "test";
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({
    english: "change language to English", language: "en",
  }) } }] });
  try {
    const f = fixture(); f.data.experience!.language = "hi";
    const result = await f.say("जवाब अब अंग्रेज़ी भाषा में चाहिए");
    assert.equal(result.effect, "language");
    assert.equal(result.language, "en");
    assert.match(result.reply, /reply in English/);
    assert.deepEqual(f.calls, []);
  } finally { process.env = env; globalThis.fetch = fetch; }
});
test("common controls have priority over a pending description, and basket total remains a basket request", async () => {
  const calls = await withoutModel(async () => {
    const f = fixture();
    await f.say("describe the product");
    await f.say("can you open settings please");
    assert.equal(f.data.experience!.view, "settings");
    await f.say("go back to products");
    assert.equal(f.data.experience!.view, "catalog");
    await f.say("what is my total");
    assert.deepEqual(f.calls, ["cart"]);
    await f.say("change language to Hindi");
    const settings = await f.say("सेटिंग खोलो");
    assert.equal(settings.language, "hi"); assert.match(settings.reply, /सेटिंग खुल/);
    await f.say("धीरे बोलो");
    assert.equal(f.data.experience!.view, "settings");
  });
  assert.equal(calls, 0);
});

test("Hindi descriptions and navigation, cancellation and demo descriptions work without a model", async () => {
  const modelCalls = await withoutModel(async () => {
    const f = fixture();
    const result = await f.say("पहले सामान के बारे में बताइए");
    assert.equal(result.language, "hi");
    assert.match(result.reply, /पैक: 600 ml.*1199 रुपये/);
    await f.say("change language to English");
    await f.say("describe a product");
    await f.say("no");
    assert.equal(f.data.experience!.productInfo, undefined);
    assert.deepEqual(f.calls, []);
    await f.say("can you open my cart please");
    assert.equal(f.data.experience!.view, "cart"); assert.deepEqual(f.calls, ["cart"]);
    await f.say("take me back");
    assert.equal(f.data.experience!.view, "catalog");
    const demo = fixture(); demo.data.experience!.store = "demo";
    await demo.say("describe item one");
    await demo.say("what is its price");
    assert.deepEqual(demo.data.state.cart, []);
    await demo.say("add it");
    assert.deepEqual(demo.data.state.cart, [{ productId: "milk-amul", quantity: 1 }]);
    assert.deepEqual(demo.calls, []);
  });
  assert.equal(modelCalls, 0);
});
