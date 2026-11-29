import test from "node:test";
import assert from "node:assert/strict";
import { requestedPack, matchesPack } from "./selection.js";
import { resolveLiveSelection } from "./language.js";
import { initialExperience, turn } from "./conversation.js";
import { initialState } from "./engine.js";
import type { LiveProduct } from "../shared/types.js";
import type { RecordData } from "./store.js";

const products: LiveProduct[] = [
  { id: "four", spinId: "spin-four", name: "NOICE Rajasthan Aloo Bhujia", pack: "50 g x 4", price: 84, available: true },
  { id: "two", spinId: "spin-two", name: "NOICE Rajasthan Aloo Bhujia", pack: "50 g x 2", price: 42, available: true },
  { id: "single", spinId: "spin-single", name: "NOICE Rajasthan Aloo Bhujia", pack: "50 g", price: 21, available: true },
];
test("pack composition is distinct from cart quantity in Hindi and English", () => {
  for (const text of ["50 g दो वाली", "५० ग्राम दो वाली", "the two-pack of 50g"]) {
    const p = requestedPack(text)!;
    assert.equal(p.count, 2);
    assert.equal(p.quantity, 1);
    assert.equal(matchesPack("50 g x 2", p), true);
    assert.equal(matchesPack("50 g", p), false);
    assert.equal(matchesPack("50 g x 4", p), false);
  }
  const singles = requestedPack("दो पैकेट 50 ग्राम वाले")!;
  assert.equal(singles.count, 1);
  assert.equal(singles.quantity, 2);
  assert.equal(matchesPack("50 g", singles), true);
});
test("count-only follow-ups select a multipack without requiring the weight again", () => {
  for (const text of [
    "Please add the one which has two packets.",
    "Can you add the Tri Perry roasted makhana 2-packet version in my cart?",
    "ये Peri Roasted मखाना, दो-pack वाला, मेरी cart में add कर दीजिए।",
    "Try Perry roasted मखाना, दो packet वाला, मेरी cart में add कर दीजिए।",
    "add the one with 2 packs",
  ]) {
    const p = requestedPack(text)!;
    assert.ok(p, text);
    assert.equal(p.count, 2);
    assert.equal(p.quantity, 1);
    assert.equal(matchesPack("57 g x 2", p), true);
    assert.equal(matchesPack("57 g", p), false);
    assert.equal(matchesPack("57 g x 4", p), false);
  }
  assert.equal(requestedPack("add two packets"), null);
});
test("an unspecified 'one of these' asks for a pack without calling a model", async () => {
  const r = await resolveLiveSelection("हाँ, इनमें से एक आप मेरी cart में add कर दीजिए।", products, products.map(p => p.id), []);
  assert.equal(r.action, "clarify");
  assert.equal(r.candidateIds.length, 3);
});
test("negation never becomes a cart addition", async () => {
  for (const text of ["don't add the 50g two-pack", "50 g दो वाली मत डालना"]) {
    const r = await resolveLiveSelection(text, products, products.map(p => p.id), []);
    assert.equal(r.action, "none");
  }
});
test("the latest English follow-up completes a pending pack choice instead of asking again", async () => {
  const fetch = globalThis.fetch;
  const env = { ...process.env };
  process.env.LLM_PROVIDER = "lmstudio"; process.env.LLM_MODEL = "test";
  const choices = products.slice(1).map(p => ({ ...p, name: "Let's Try Peri Roasted Makhana", pack: p.id === "two" ? "57 g x 2" : "57 g" }));
  const record: RecordData = { state: initialState(), requests: {}, experience: {
    ...initialExperience(), store: "swiggy", query: "makhana", products: choices,
    allProducts: [...choices, { ...choices[0], id: "unrelated", name: "Different product" }],
    pendingSelection: { productIds: choices.map(p => p.id), quantity: 1 },
    address: { id: "home", label: "Home", address: "Test address" },
  } };
  const updates: unknown[] = [];
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options!.body as string);
    let result: unknown;
    if (body.messages[0].content.startsWith("Resolve a grocery")) {
      const input = JSON.parse(body.messages[1].content);
      assert.deepEqual(input.products.map((p: LiveProduct) => p.id), ["two"]);
      result = { action: "select", productId: "two", candidateIds: ["two"], quantity: 2, searchQuery: null };
    } else result = { english: "add the one which has two packets", language: "en" };
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
  };
  try {
    const r = await turn("test-session", record, "Please add the one which has two packets.", false, undefined, {
      connected: async () => true, addresses: async () => [],
      liveSearch: async () => { throw new Error("Must not search again."); },
      liveCart: async () => ({ items: [], total: "0" }),
      updateLiveCart: async (_sid, product, quantity) => {
        updates.push({ id: product.id, quantity });
        return { items: [{ ...product, quantity }], total: "236", addressId: "home" };
      },
    });
    assert.deepEqual(updates, [{ id: "two", quantity: 1 }]);
    assert.equal(r.experience.view, "cart");
    assert.equal(r.experience.pendingSelection, undefined);
    assert.equal(r.warning, undefined);
  } finally { globalThis.fetch = fetch; process.env = env; }
});
test("original Hindi constraints survive lossy normalization through to the cart API", async () => {
  const originalFetch = globalThis.fetch;
  const env = { ...process.env };
  process.env.LLM_PROVIDER = "lmstudio";
  process.env.LLM_MODEL = "test";
  const raw = "NOICE राजस्थानी आलू भुजिया मेरी cart में add कर दीजिए, 50 g दो वाली।";
  let resolvedOriginal = "";
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options!.body as string);
    const system = body.messages[0].content as string;
    const input = body.messages[1].content as string;
    let result: unknown;
    if (system.startsWith("Translate the user's")) {
      // Reproduce the bug: normalization loses both pack and multipack count.
      result = { english: "add noice rajasthan aloo bhujia", language: "hi" };
    } else if (system.startsWith("Resolve a grocery")) {
      const data = JSON.parse(input);
      resolvedOriginal = data.original;
      assert.deepEqual(data.products.map((p: LiveProduct) => p.id), ["two"]);
      result = { action: "select", productId: "two", candidateIds: ["two"], quantity: 2, searchQuery: null };
    } else result = { text: `हिन्दी ${input}` };
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
  };
  const record: RecordData = { state: initialState(), requests: {}, experience: {
    ...initialExperience(), store: "swiggy", query: "aloo bhujia", products,
    address: { id: "home", label: "Home", address: "Test address" },
  } };
  const updates: unknown[] = [];
  const commerce = {
    connected: async () => true, addresses: async () => [],
    liveSearch: async () => { throw new Error("Selection must not start a new search."); },
    liveCart: async () => ({ items: [], total: "0" }),
    updateLiveCart: async (_sid: string, p: LiveProduct, quantity: number) => {
      updates.push({ id: p.id, quantity });
      return { items: [{ ...p, quantity }], total: "42", addressId: "home" };
    },
  };
  try {
    const clarification = await turn("test-session", record, "add noice rajasthan aloo bhujia", true, undefined, commerce);
    assert.match(clarification.reply, /which pack should i add/i);
    assert.equal(record.experience?.pendingSelection?.productIds.length, 3);
    const r = await turn("test-session", record, raw, false, undefined, commerce);
    assert.equal(resolvedOriginal, raw);
    assert.deepEqual(updates, [{ id: "two", quantity: 1 }]);
    assert.equal(r.experience.view, "cart");
    assert.equal(r.experience.query, "aloo bhujia");
    assert.equal(r.experience.cart?.items[0].pack, "50 g x 2");
    assert.equal(r.warning, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    process.env = env;
  }
});
