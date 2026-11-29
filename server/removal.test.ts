import test from "node:test";
import assert from "node:assert/strict";
import { matchRemovals, removalOutcomes, removalSummary } from "./removal.js";
import { removeCartItems } from "./swiggy.js";
import { initialExperience, turn } from "./conversation.js";
import { initialState } from "./engine.js";
import type { LiveCart, LiveLine } from "../shared/types.js";
import type { RecordData } from "./store.js";

const line = (id: string, name: string, pack = "100 g"): LiveLine => ({
  id, spinId: `spin-${id}`, name, pack, quantity: 1, price: 20, available: true,
});
const cart: LiveCart = { addressId: "123", total: "326", items: [
  line("FREEBIE_spinach", "No Roots, Cleaned Spinach (Palak)", "1 Bunch"),
  line("FREEBIE_roses", "Button Roses"),
  line("spinach", "No Roots, Cleaned Spinach (Palak)", "1 Bunch"),
  line("bhujia", "Haldiram's DELHI Bhujia", "200 g"),
  line("makhana", "Let's Try Peri Peri Roasted Makhana", "2 Pieces"),
] };
const utterances = [
  "Please remove Button Roses and No Roots Cleaned Spinach from the card.",
  "Remove button rose and no roots clean spinach from my cart.",
];
test("both reported removal requests match every named line, including gift counterparts", () => {
  for (const text of utterances) {
    const ids = matchRemovals(text, cart.items)!;
    assert.deepEqual(new Set(ids), new Set(["FREEBIE_roses", "FREEBIE_spinach", "spinach"]));
    const remaining = removeCartItems(cart, ids, "123__opaque");
    assert.deepEqual(remaining, [
      { skuId: "bhujia", spinId: "spin-bhujia", quantity: 1 },
      { skuId: "makhana", spinId: "spin-makhana", quantity: 1 },
    ]);
  }
});
test("unclear or stale removals do not partially modify a basket", () => {
  assert.equal(matchRemovals("remove roses and unknown item", cart.items), null);
  assert.deepEqual(matchRemovals("don't remove roses", cart.items), []);
  assert.throws(() => removeCartItems(cart, ["missing"], "123"), /basket changed/);
  assert.throws(() => removeCartItems(cart, ["spinach"], "456"), /delivery address/);
});
test("both copies refers to paid and gift lines of the same item", () => {
  assert.deepEqual(new Set(matchRemovals("Remove the cleaned spinach, both of them.", cart.items)!), new Set(["FREEBIE_spinach", "spinach"]));
});
test("partial removal acknowledges success and separately identifies a retained gift", () => {
  const after: LiveCart = { ...cart, items: cart.items.filter(i => i.id !== "spinach" && i.id !== "FREEBIE_roses") };
  after.removal = removalOutcomes(cart, after, ["spinach", "FREEBIE_spinach", "FREEBIE_roses"]);
  assert.equal(after.removal.find(i => i.productId === "spinach")?.removedQuantity, 1);
  assert.equal(after.removal.find(i => i.productId === "FREEBIE_spinach")?.remainingQuantity, 1);
  const reply = removalSummary(after, "en");
  const removedSection = reply.split("Still in your basket:")[0];
  assert.match(removedSection, /^Removed:/);
  assert.match(removedSection, /Spinach/);
  assert.match(removedSection, /Button Roses/);
  assert.match(reply, /Still in your basket:.*Spinach.*gift/);
  assert.doesNotMatch(reply, /nothing.*removed|haven't changed/i);
  const hindi = removalSummary(after, "hi");
  assert.match(hindi, /हटा दिया/);
  assert.match(hindi, /अभी भी टोकरी में है/);
});
test("a repeated gift removal never reclaims the earlier paid-item success", () => {
  const current = { ...cart, items: cart.items.filter(i => i.id !== "spinach") };
  const after = { ...current, removal: removalOutcomes(current, current, ["FREEBIE_spinach"]) };
  assert.doesNotMatch(removalSummary(after, "en"), /^Removed:/);
  assert.match(removalSummary(after, "en"), /Still in your basket/);
});
test("quantity reductions are reported as partial removal", () => {
  const before = { ...cart, items: [{ ...cart.items[3], quantity: 2 }] };
  const after = { ...before, items: [{ ...cart.items[3], quantity: 1 }] };
  const result = removalOutcomes(before, after, ["bhujia"])[0];
  assert.equal(result.removedQuantity, 1);
  assert.equal(result.remainingQuantity, 1);
});
test("original removal cannot become addition even when normalization incorrectly says add", async () => {
  const fetch = globalThis.fetch;
  const env = { ...process.env };
  process.env.LLM_PROVIDER = "lmstudio"; process.env.LLM_MODEL = "test";
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ english: "add Button Roses", language: "en" }) } }] });
  try {
    for (const text of utterances) {
      const record: RecordData = { state: initialState(), requests: {}, experience: {
        ...initialExperience(), store: "swiggy", view: "cart", cart: structuredClone(cart),
        address: { id: "123__opaque", label: "Home", address: "Test address" },
      } };
      const operations: string[][] = [];
      const r = await turn("test-session", record, text, false, undefined, {
        connected: async () => true, addresses: async () => [],
        liveSearch: async () => { throw new Error("Removal must not search."); },
        liveCart: async () => structuredClone(cart),
        updateLiveCart: async () => { throw new Error("Removal must NEVER call the add/update path."); },
        removeLiveItems: async (_sid, ids, addressId) => {
          operations.push(ids);
          const remaining = removeCartItems(cart, ids, addressId);
          return { ...cart, items: cart.items.filter(p => remaining.some(i => i.skuId === p.id)) };
        },
      });
      assert.equal(operations.length, 1);
      assert.deepEqual(r.experience.cart?.items.map(p => p.id), ["bhujia", "makhana"]);
      assert.equal(r.warning, undefined);
    }
  } finally { globalThis.fetch = fetch; process.env = env; }
});
