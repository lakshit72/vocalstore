import test from "node:test";
import assert from "node:assert/strict";
import { dairySearch, filterProducts, searchTerms } from "./context.js";
import { normalize } from "./language.js";
import { initialExperience, turn } from "./conversation.js";
import { initialState } from "./engine.js";
import type { RecordData } from "./store.js";

const product = (name: string, id = name) => ({ id, spinId: id, name, pack: "400 g", price: 40, available: true });
const results = [
  product("Heritage Livo Strawberry Yogurt"), product("Epigamia Greek Yogurt - Raspberry"),
  product("Amul Masti Dahi"), product("Mother Dairy Classic Curd"),
  product("Epigamia Greek Yogurt Natural"), product("Epigamia Mishti Doi"),
];
test("reported dahi requests preserve plain curd meaning and polite search terms", async () => {
  for (const text of ["Can I get? मेरे को दही चाहिए।", "क्या दही without flavor वाला भी है?", "मुझे यह नहीं चाहिए। मुझे बिना किसी flavor वाला normal दही चाहिए।"]) {
    assert.equal((await normalize(text, "hi")).english, "search for plain curd");
  }
  assert.equal(searchTerms("Can I get some yogurt?"), "yogurt");
  assert.equal(dairySearch("plain yogurt"), "plain yogurt");
  assert.equal(dairySearch("without flavor", "yogurt"), "plain yogurt");
  assert.equal(dairySearch("add plain yogurt to my cart"), null);
  assert.equal(dairySearch("I don't want plain yogurt"), null);
  assert.equal(dairySearch("Amul curd 400 g"), null);
  assert.equal(dairySearch("Greek yogurt"), null);
});
test("plain dairy excludes flavored results and keeps curd distinct from specialty yogurt", () => {
  const e = { ...initialExperience(), searchFilters: { inStockOnly: false, priceAscending: false, plainDairy: "curd" as const } };
  assert.deepEqual(filterProducts(results, e).map(p => p.name), ["Amul Masti Dahi", "Mother Dairy Classic Curd"]);
  assert.equal(filterProducts(results, { ...e, searchFilters: { ...e.searchFilters, plainDairy: "yogurt" } }).length, 3);
});
test("plain-dahi correction searches again and retains constraints across pagination and stock requests", async () => {
  const env = { ...process.env }; process.env.LLM_PROVIDER = "demo";
  const record: RecordData = { state: initialState(), requests: {}, experience: {
    ...initialExperience(), store: "swiggy", language: "hi", query: "can i get yogurt",
    products: results.slice(0, 2), address: { id: "home", label: "home", address: "Test" },
  } };
  const queries: string[] = [];
  const commerce = {
    connected: async () => true, addresses: async () => [],
    liveCart: async () => ({ items: [], total: "0" }),
    liveSearch: async (_sid: string, query: string) => { queries.push(query); return results; },
    updateLiveCart: async () => { throw new Error("Search must not write"); },
  };
  try {
    const r = await turn("test", record, "क्या दही without flavor वाला भी है?", false, undefined, commerce);
    assert.deepEqual(queries, ["plain curd"]);
    assert.equal(r.experience.products.length, 2);
    assert.doesNotMatch(r.reply, /Strawberry|Raspberry/);
    await turn("test", record, "show in stock", true, undefined, commerce);
    const next = await turn("test", record, "next", true, undefined, commerce);
    assert.equal(next.experience.searchFilters?.plainDairy, "curd");
    assert.equal(next.experience.products.length, 2);
    const none = await turn("test", record, "search again", true, undefined, { ...commerce, liveSearch: async () => results.slice(0, 2) });
    assert.equal(none.experience.products.length, 0);
    assert.doesNotMatch(none.reply, /Strawberry|Raspberry/);
  } finally { process.env = env; }
});
