import test from "node:test";
import assert from "node:assert/strict";
import { unpack, productsFrom, cartFrom, mergeCart, sameAddress, clearCartWith, commerceFailure } from "./swiggy.js";
import type { LiveCart, LiveProduct } from "../shared/types.js";
import { initialExperience, turn } from "./conversation.js";
import { initialState } from "./engine.js";
import type { RecordData } from "./store.js";

const milk: LiveProduct = { id: "sku-milk", spinId: "spin-milk", name: "Milk", pack: "1 litre", price: 58, available: true, maxQuantity: 5 };
const cart: LiveCart = { items: [{ ...milk, quantity: 2 }], total: "₹116", addressId: "home" };
const rawCart = {
  items: [{ skuId: milk.id, spinId: milk.spinId, itemName: milk.name, itemVariant: milk.pack, quantity: 2, discountedFinalPrice: 116, isInStockAndAvailable: true }],
  selectedAddressDetails: { id: "home" }, billBreakdown: { toPay: { value: "₹116" } },
};
test("completion uses the documented clear_cart tool and its verified response, not an empty update_cart", async () => {
  const calls: string[] = [];
  const result = await clearCartWith(async (tool, args) => {
    calls.push(tool);
    assert.deepEqual(args, {});
    if (tool === "get_cart") return rawCart;
    assert.equal(tool, "clear_cart");
    return { verified: true };
  }, "home");
  assert.deepEqual(calls, ["get_cart", "clear_cart"]);
  assert.equal(result.before.items[0].quantity, 2);
  assert.equal(result.before.total, "₹116");
  assert.deepEqual(result.after.items, []);
});
test("acknowledged clears require readback and never repeat the clear mutation", async () => {
  for (const retained of [false, true]) {
    const calls: string[] = [];
    const result = await clearCartWith(async tool => {
      calls.push(tool);
      if (tool === "clear_cart") return { verified: null, acknowledged: true };
      return calls.length === 1 || retained ? rawCart : { items: [] };
    }, "home");
    assert.deepEqual(calls, ["get_cart", "clear_cart", "get_cart"]);
    assert.equal(result.after.items.length, retained ? 1 : 0);
  }
});
test("malformed or failed clear acknowledgments cannot masquerade as an empty basket", async () => {
  for (const result of [{}, { verified: false }, { message: "ok" }]) {
    await assert.rejects(clearCartWith(async tool => tool === "get_cart" ? rawCart : result, "home"), /didn't verify/);
  }
  let reads = 0, clears = 0;
  await assert.rejects(clearCartWith(async tool => {
    if (tool === "clear_cart") { clears++; return { verified: null, acknowledged: true }; }
    reads++;
    return reads === 1 ? rawCart : {};
  }, "home"), /couldn't be verified/);
  assert.equal(clears, 1);
});
test("empty baskets and address mismatches never issue clear_cart", async () => {
  const calls: string[] = [];
  await clearCartWith(async tool => { calls.push(tool); return { items: [] }; }, "home");
  assert.deepEqual(calls, ["get_cart"]);
  await assert.rejects(clearCartWith(async tool => {
    assert.equal(tool, "get_cart");
    return rawCart;
  }, "work"), /different address/);
});
test("rate limiting is surfaced distinctly before and after a mutation", () => {
  assert.match(commerceFailure({ code: 429 }, false).message, /rate limiting.*No cart change was sent/);
  const after = commerceFailure({ status: 429 }, true).message;
  assert.match(after, /wasn't verified/);
  assert.doesNotMatch(after, /No cart change was sent/);
  assert.match(commerceFailure({ message: "Swiggy: clear_cart rejected" }, true).message, /clear_cart rejected/);
});
test("Swiggy structured responses and JSON envelopes are handled", () => {
  assert.deepEqual(unpack({ structuredContent: { success: true, data: { products: [] } } }), { products: [] });
  assert.deepEqual(unpack({ content: [{ text: '{"success":true,"data":{"products":[]}}' }] }), { products: [] });
  assert.throws(() => unpack({ isError: true, content: [{ text: "Denied" }] }), /Swiggy/);
});
test("real product identifiers and variant prices are preserved", () => {
  const products = productsFrom({ products: [{ displayName: "Milk", variations: [{ skuId: "sku-milk", spinId: "spin-milk", quantityDescription: "1 litre", price: { offerPrice: 58 }, isInStockAndAvailable: true }] }] });
  assert.equal(products[0].id, "sku-milk");
  assert.equal(products[0].spinId, "spin-milk");
  assert.equal(products[0].price, 58);
  assert.equal(productsFrom({ products: [{ variations: [{ price: { offerPrice: 58 } }] }] }).length, 0);
});
test("adding a variant preserves every existing live cart line", () => {
  const bread = { ...milk, id: "sku-bread", spinId: "spin-bread", name: "Bread" };
  const merged = mergeCart(cart, bread, 1, "home");
  assert.deepEqual(merged, [{ skuId: "sku-milk", spinId: "spin-milk", quantity: 2 }, { skuId: "sku-bread", spinId: "spin-bread", quantity: 1 }]);
  assert.equal(mergeCart(cart, milk, 1, "home")[0].quantity, 3);
});
test("absolute quantity changes and removal don't double-add", () => {
  assert.equal(mergeCart(cart, milk, 1, "home", true)[0].quantity, 1);
  assert.deepEqual(mergeCart(cart, milk, 0, "home", true), []);
});
test("a second product can be added when cart and picker use different ID representations", () => {
  const current = { ...cart, addressId: "123456789" };
  const selectedAddressId = "123456789__opaqueSuffix_abc-123";
  const bread = { ...milk, id: "sku-bread", spinId: "spin-bread", name: "Bread" };
  assert.deepEqual(mergeCart(current, bread, 1, selectedAddressId), [
    { skuId: milk.id, spinId: milk.spinId, quantity: 2 },
    { skuId: bread.id, spinId: bread.spinId, quantity: 1 },
  ]);
  assert.equal(current.addressId, "123456789");
  assert.equal(selectedAddressId, "123456789__opaqueSuffix_abc-123");
});
test("address identity comparison still rejects different addresses and missing IDs", () => {
  assert.equal(sameAddress("123456789", "123456789__suffix"), true);
  assert.equal(sameAddress("abc123__suffix", "abc123"), true);
  assert.equal(sameAddress("123456789", "123456790__suffix"), false);
  assert.equal(sameAddress("123", "1234__suffix"), false);
  assert.equal(sameAddress("", ""), false);
  assert.throws(() => mergeCart({ ...cart, addressId: "123456789" }, milk, 1, "123456790__suffix"), /different address/);
});
test("mismatched addresses, missing addresses, stock and quantity violations are rejected", () => {
  assert.throws(() => mergeCart(cart, milk, 1, "work"), /different address/);
  assert.throws(() => mergeCart({ ...cart, addressId: undefined }, milk, 1, "home"), /different address/);
  assert.throws(() => mergeCart(cart, milk, 8, "home"), /whole number/);
  assert.throws(() => mergeCart(cart, milk, .5, "home"), /whole number/);
  assert.throws(() => mergeCart(cart, { ...milk, available: false }, 1, "home"), /out of stock/);
});
test("cart total is Swiggy's returned total, not an invented local calculation", () => {
  const result = cartFrom({
    items: [{ skuId: milk.id, spinId: milk.spinId, itemName: "Milk", quantity: 2, discountedFinalPrice: 116, isInStockAndAvailable: true }],
    selectedAddressDetails: { id: "home" },
    billBreakdown: { toPay: { value: "₹137.50" } },
  });
  assert.equal(result.total, "₹137.50");
  assert.equal(result.addressId, "home");
});
test("address selection refreshes and resumes the exact pending add once", async () => {
  const env = { ...process.env };
  process.env.LLM_PROVIDER = "demo";
  const home = { id: "123__suffix", label: "home", address: "Test home" };
  const work = { id: "456__suffix", label: "Lkh", address: "Test other address" };
  const fresh = { ...cart, addressId: "456" };
  const record: RecordData = { state: initialState(), requests: {}, experience: {
    ...initialExperience(), store: "swiggy", view: "catalog", address: home,
    products: [milk], query: "milk", cart: { ...cart, addressId: "123" },
  } };
  let attempts = 0;
  const searched: string[] = [];
  const commerce = {
    connected: async () => true,
    addresses: async () => [home, work],
    liveCart: async () => fresh,
    liveSearch: async (_sid: string, _query: string, address: string) => { searched.push(address); return [milk]; },
    updateLiveCart: async (_sid: string, product: LiveProduct, quantity: number, address: string, replace?: boolean, confirmed?: boolean) => {
      attempts++;
      mergeCart(fresh, product, quantity, address, replace, confirmed);
      return fresh;
    },
  };
  try {
    const conflict = await turn("test", record, "add option 1", true, undefined, commerce);
    assert.equal(conflict.experience.view, "addresses");
    assert.equal(conflict.experience.cart?.addressId, "456");
    assert.equal(conflict.experience.address?.id, home.id);
    assert.match(conflict.reply, /home.*Lkh/);
    assert.match(conflict.reply, /Nothing was added/);
    // "home" must select the named address, not trigger global home navigation.
    await turn("test", record, "home", true, undefined, commerce);
    assert.deepEqual(searched, [home.id]);
    assert.equal(attempts, 2, "resume once after explicit address selection");
    assert.equal(record.experience?.address?.id, home.id);
    assert.equal(record.experience?.pendingAddressAdd, undefined);
    await turn("test", record, "show my basket", true, undefined, commerce);
    assert.equal(attempts, 2);
  } finally { process.env = env; }
});
test("confirmed delivery selection permits a basket address change while preserving all lines", () => {
  const bread = { ...milk, id: "bread", spinId: "bread-spin" };
  for (const addressId of ["other", undefined]) {
    const current = { ...cart, addressId };
    assert.throws(() => mergeCart(current, bread, 1, "home"));
    assert.deepEqual(mergeCart(current, bread, 1, "home", false, true), [
      { skuId: milk.id, spinId: milk.spinId, quantity: 2 },
      { skuId: bread.id, spinId: bread.spinId, quantity: 1 },
    ]);
  }
});
test("pending address adds support cancellation, unavailable variants and uncertain write failures", async () => {
  const env = { ...process.env };
  process.env.LLM_PROVIDER = "demo";
  try {
    for (const mode of ["cancel", "unavailable", "timeout"]) {
      const address = { id: "home", label: "home", address: "Test" };
      const record: RecordData = { state: initialState(), requests: {}, experience: {
        ...initialExperience(), store: "swiggy", view: "addresses", addresses: [address],
        pendingAddressAdd: { product: milk, quantity: 2, replace: false },
      } };
      let writes = 0;
      const commerce = {
        connected: async () => true, addresses: async () => [address],
        liveCart: async () => cart,
        liveSearch: async () => mode === "unavailable" ? [] : [milk],
        updateLiveCart: async () => { writes++; throw new Error("Request timed out; read your basket before trying again."); },
      };
      const r = await turn("test", record, mode === "cancel" ? "cancel" : "1", true, undefined, commerce);
      assert.equal(writes, mode === "timeout" ? 1 : 0);
      assert.equal(r.experience.pendingAddressAdd, undefined);
      await turn("test", record, "show my basket", true, undefined, commerce);
      assert.equal(writes, mode === "timeout" ? 1 : 0);
    }
  } finally { process.env = env; }
});
