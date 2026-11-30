import test from "node:test";
import assert from "node:assert/strict";
import { addressChoice } from "./addresses.js";
import { initialExperience, turn } from "./conversation.js";
import { initialState } from "./engine.js";
import { mergeCart } from "./swiggy.js";
import type { RecordData } from "./store.js";
import type { LiveProduct } from "../shared/types.js";

const addresses = [
  { id: "a1", label: "Hotel", address: "10 Hotel Road" },
  { id: "a2", label: "Lkh", address: "20 Garden Road" },
  { id: "a3", label: "House", address: "30 Hill Road" },
  { id: "a4", label: "home", address: "703 Tower 9 Green Court" },
  { id: "a5", label: "Real Address", address: "703 Tower 9 Zen Spire Ramprastha Greens" },
  { id: "a6", label: "work", address: "703 Tower 9 Green Court" },
];
const milk: LiveProduct = { id: "milk", spinId: "milk-spin", name: "Milk", pack: "450 ml x 2", price: 66, available: true };
const choices = [
  "5", "५", "option 5", "address number five", "use the fifth address",
  "पता नंबर 5 का प्रयोग करें।", "पता नंबर ५ का प्रयोग करें।", "पता नंबर पांच का इस्तेमाल करें।",
  "Real Address", "use real address", "please use Real Address for delivery",
  "Delivery के लिए flat number 703, Tower 9, Zen Spire, Ramprastha Greens वाला real address पता का प्रयोग करें।",
  "use flat 703 tower 9 Zen Spire Ramprastha Greens",
];
function record(): RecordData {
  return { state: initialState(), requests: {}, experience: {
    ...initialExperience(), store: "swiggy", view: "addresses", language: "en",
    addresses, address: addresses[1], products: [milk], query: "milk",
    pendingAddressAdd: { product: milk, quantity: 2, replace: false },
  } };
}
function fixture() {
  let writes = 0;
  const searches: string[] = [];
  const cart = { items: [{ ...milk, id: "bread", spinId: "bread-spin", name: "Bread", quantity: 1 }], total: "40", addressId: "a2" };
  const commerce = {
    connected: async () => true, addresses: async () => addresses,
    liveCart: async () => cart,
    liveSearch: async (_sid: string, _query: string, id: string) => { searches.push(id); return [milk]; },
    updateLiveCart: async (_sid: string, product: LiveProduct, quantity: number, id: string, replace?: boolean, confirmed?: boolean) => {
      const lines = mergeCart(cart, product, quantity, id, replace, confirmed);
      writes++;
      return { items: lines.map(l => ({ ...(l.skuId === milk.id ? product : cart.items[0]), quantity: l.quantity })), total: "172", addressId: id };
    },
  };
  return { commerce, searches, writes: () => writes };
}
test("address resolver accepts Hindi, English, Devanagari digits, long labels and descriptive choices", () => {
  for (const choice of choices) assert.equal(addressChoice(choice, addresses)?.id, "a5", choice);
  assert.equal(addressChoice("sixth", addresses)?.id, "a6");
  assert.equal(addressChoice("home", addresses)?.id, "a4");
  for (const choice of ["flat number 703", "703 tower 9", "use home or work", "not Real Address", "Real Address नहीं", "address 0", "address 7", "option 5 home"]) {
    assert.equal(addressChoice(choice, addresses), undefined, choice);
  }
});
test("every reported address-choice form completes the pending add without relying on model normalization", async () => {
  const env = { ...process.env }; process.env.LLM_PROVIDER = "demo";
  try {
    for (const choice of choices) {
      const data = record(); const f = fixture();
      const result = await turn("test", data, choice, false, undefined, f.commerce);
      assert.equal(f.writes(), 1, choice);
      assert.deepEqual(f.searches, ["a5"]);
      assert.equal(result.experience.view, "cart");
      assert.equal(result.experience.cart?.items.find(p => p.id === milk.id)?.quantity, 2);
      assert.equal(result.experience.cart?.items.find(p => p.id === "bread")?.quantity, 1);
      assert.equal(result.experience.pendingAddressAdd, undefined);
    }
  } finally { process.env = env; }
});
test("navigation escapes the address picker; cancellation and new search cannot revive an old add", async () => {
  const env = { ...process.env }; process.env.LLM_PROVIDER = "demo";
  try {
    for (const [command, view] of [["show my basket", "cart"], ["open settings", "settings"], ["go back", "catalog"], ["switch to demo", "catalog"], ["cancel", "catalog"], ["search for bread", "catalog"]]) {
      const data = record(); const f = fixture();
      const result = await turn("test", data, command, true, undefined, f.commerce);
      assert.equal(result.experience.view, view, command);
      assert.equal(f.writes(), 0);
      if (!["show my basket", "open settings"].includes(command)) assert.equal(result.experience.pendingAddressAdd, undefined);
    }
    const data = record(); const f = fixture();
    await turn("test", data, "show my basket", true, undefined, f.commerce);
    await turn("test", data, "change address", true, undefined, f.commerce);
    await turn("test", data, "option 5", true, undefined, f.commerce);
    assert.equal(f.writes(), 1);
  } finally { process.env = env; }
});
test("read failures retain the pending choice; write failures consume it and never auto-retry", async () => {
  const env = { ...process.env }; process.env.LLM_PROVIDER = "demo";
  try {
    const data = record(); const f = fixture();
    await turn("test", data, "5", true, undefined, { ...f.commerce, liveSearch: async () => { throw new Error("offline"); } });
    assert.ok(data.experience?.pendingAddressAdd);
    assert.equal(data.experience?.view, "addresses");
    assert.equal(f.writes(), 0);
    await turn("test", data, "5", true, undefined, f.commerce);
    assert.equal(f.writes(), 1);
    const failed = record();
    let attempts = 0;
    const commerce = { ...f.commerce, updateLiveCart: async () => { attempts++; throw new Error("timeout"); } };
    await turn("test", failed, "5", true, undefined, commerce);
    assert.equal(failed.experience?.pendingAddressAdd, undefined);
    await turn("test", failed, "change address", true, undefined, commerce);
    await turn("test", failed, "5", true, undefined, commerce);
    assert.equal(attempts, 1);
  } finally { process.env = env; }
});
test("all six address buttons browse when no add is pending, and empty results cannot expose stale products", async () => {
  const env = { ...process.env }; process.env.LLM_PROVIDER = "demo";
  try {
    for (let i = 1; i <= addresses.length; i++) {
      const data = record(); const f = fixture();
      data.experience!.pendingAddressAdd = undefined;
      const r = await turn("test", data, String(i), true, undefined, f.commerce);
      assert.equal(r.experience.address?.id, addresses[i - 1].id);
      assert.equal(r.experience.view, "catalog");
      assert.equal(f.writes(), 0);
    }
    const data = record(); const f = fixture();
    const r = await turn("test", data, "5", true, undefined, { ...f.commerce, liveSearch: async () => [] });
    assert.equal(r.experience.pendingAddressAdd, undefined);
    assert.deepEqual(r.experience.products, []);
    assert.equal(f.writes(), 0);
    assert.match(r.reply, /isn't available/);
  } finally { process.env = env; }
});
test("disconnection, invalid choices and conflicting address details never execute an add", async () => {
  const env = { ...process.env }; process.env.LLM_PROVIDER = "demo";
  try {
    const data = record(); const f = fixture();
    for (const choice of ["option 99", "not Real Address", "home or work", "option 5 home", "flat number 703"]) {
      const r = await turn("test", data, choice, false, undefined, f.commerce);
      assert.equal(r.experience.view, "addresses");
      assert.ok(r.experience.pendingAddressAdd);
      assert.equal(f.writes(), 0);
    }
    const disconnected = await turn("test", data, "5", true, undefined, { ...f.commerce, connected: async () => false });
    assert.equal(disconnected.experience.view, "addresses");
    assert.ok(disconnected.experience.pendingAddressAdd);
    assert.equal(f.writes(), 0);
  } finally { process.env = env; }
});
