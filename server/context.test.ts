import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { initialExperience, turn } from "./conversation.js";
import { initialState } from "./engine.js";
import { liveQuantity, recoverSearch, refinement } from "./context.js";
import { normalize } from "./language.js";
import type { RecordData } from "./store.js";
import type { LiveProduct, TurnResult } from "../shared/types.js";

const product = (id: string, available: boolean, price = 30): LiveProduct => ({
  id, spinId: `spin-${id}`, name: `Paracetamol ${id}`, pack: "10 tablets", price, available,
});
function setup(products = [product("650mg", false), product("500mg", true)]) {
  const record: RecordData = {
    state: initialState(), requests: {},
    experience: { ...initialExperience(), store: "swiggy", query: "paracetamol", products,
      address: { id: "home", label: "Home", address: "Test address" } },
  };
  const searches: string[] = [];
  const updates: Array<{ id: string; quantity: number }> = [];
  const commerce = {
    connected: async () => true, addresses: async () => [record.experience!.address!],
    liveSearch: async (_sid: string, query: string) => { searches.push(query); return products; },
    liveCart: async () => ({ items: [], total: "0" }),
    updateLiveCart: async (_sid: string, p: LiveProduct, quantity: number) => {
      updates.push({ id: p.id, quantity });
      return { items: [{ ...p, quantity }], total: "30", addressId: "home" };
    },
  };
  const sid = randomUUID();
  return { record, searches, updates, commerce, run: (text: string) => turn(sid, record, text, true, undefined, commerce) };
}
test("stock follow-up filters the entire current result set, retaining query and address", async () => {
  const s = setup([product("one", false), product("two", false), product("three", false), product("four", true)]);
  const r = await s.run("none of these are in stock show something that is in stock");
  assert.equal(r.experience.query, "paracetamol");
  assert.deepEqual(r.experience.products.map(p => p.id), ["four"]);
  assert.equal(r.experience.address?.id, "home");
  assert.equal(r.experience.page, 0);
  assert.deepEqual(s.searches, []);
  await s.run("option 1");
  assert.deepEqual(s.updates, [{ id: "four", quantity: 1 }]);
});
test("all out of stock rechecks only the same query and does not substitute unrelated products", async () => {
  const s = setup([product("650mg", false)]);
  const r = await s.run("show in stock");
  assert.deepEqual(s.searches, ["paracetamol"]);
  assert.equal(r.experience.query, "paracetamol");
  assert.deepEqual(r.experience.products, []);
  assert.match(r.reply, /couldn't find any in-stock options for paracetamol/i);
  const again = await s.run("search again");
  assert.equal(again.experience.searchFilters?.inStockOnly, true);
  assert.deepEqual(s.searches, ["paracetamol", "paracetamol"]);
});
test("filters compose, survive basket navigation and serialization, and can be removed", async () => {
  const s = setup([product("a", true, 50), product("b", false, 10), product("c", true, 20)]);
  await s.run("show in stock");
  await s.run("show cheaper options");
  assert.deepEqual(s.record.experience!.products.map(p => p.id), ["c", "a"]);
  await s.run("show my basket");
  await s.run("go back");
  const restored = JSON.parse(JSON.stringify(s.record)) as RecordData;
  const r = await turn(randomUUID(), restored, "next", true, undefined, s.commerce);
  assert.equal(r.experience.query, "paracetamol");
  assert.equal(r.experience.searchFilters?.inStockOnly, true);
  await s.run("show all results");
  assert.deepEqual(s.record.experience!.products.map(p => p.id), ["a", "b", "c"]);
  assert.deepEqual(s.searches, []);
});
test("missing context and ambiguous references ask instead of searching random words", async () => {
  const s = setup();
  s.record.experience!.query = "";
  await s.run("show something in stock");
  assert.deepEqual(s.searches, []);
  await s.run("add that one");
  assert.deepEqual(s.searches, []);
  assert.deepEqual(s.updates, []);
});
test("partial named selections resolve displayed variants or ask when ambiguous", async () => {
  const s = setup([
    { ...product("a", true), name: "Pacimol Paracetamol 650mg" },
    { ...product("b", true), name: "Paracip Paracetamol 650mg" },
  ]);
  const r = await s.run("please add the paracetamol 650 to the cart");
  assert.match(r.reply, /which pack should i add/i);
  assert.deepEqual(s.searches, []);
  assert.deepEqual(s.updates, []);
  await s.run("add pacimol paracetamol 650");
  assert.deepEqual(s.updates, [{ id: "a", quantity: 1 }]);
});
test("dosage numbers are not pack counts", () => {
  assert.equal(liveQuantity("add paracetamol 650", false), 1);
  assert.equal(liveQuantity("add 2 packs of paracetamol 650", false), 2);
  assert.equal(liveQuantity("change paracetamol 650 to 2", true), 2);
});
test("a named unavailable item keeps the current search and never updates the cart", async () => {
  const s = setup([product("650mg", false)]);
  const r = await s.run("please add the paracetamol 650 to the cart");
  assert.match(r.reply, /out of stock/);
  assert.equal(r.experience.query, "paracetamol");
  assert.deepEqual(s.searches, []);
  assert.deepEqual(s.updates, []);
});
test("a genuinely new product search clears old constraints", async () => {
  assert.equal(refinement("show milk that is in stock"), null);
  const s = setup();
  await s.run("show in stock");
  await s.run("search for milk");
  assert.equal(s.record.experience!.query, "milk");
  assert.equal(s.record.experience!.searchFilters, undefined);
  assert.deepEqual(s.searches, ["milk"]);
  assert.deepEqual(s.updates, []);
});
test("the reported Hindi follow-up is normalized as a refinement", async () => {
  const r = await normalize("ये सब तो stock में नहीं हैं। कुछ ऐसा दिखाएं जो stock में हैं।", "hi");
  assert.deepEqual(r, { english: "show in stock", language: "hi" });
});
test("legacy corrupted search is recovered without reverting the basket or address", () => {
  const s = setup();
  const previous = structuredClone(s.record.experience!);
  previous.query = "do you have paracetamol";
  s.record.turns = { before: { experience: previous } as TurnResult };
  s.record.experience!.query = "none of these are in stock show something that is in stock";
  s.record.experience!.products = [{ ...product("toy", true), name: "Toy car" }];
  const cart = { items: [{ ...product("existing", true), quantity: 3 }], total: "90" };
  s.record.experience!.cart = cart;
  recoverSearch(s.record);
  assert.equal(s.record.experience!.query, "paracetamol");
  assert.ok(!s.record.experience!.products.some(p => p.id === "toy"));
  assert.equal(s.record.experience!.cart, cart);
});
