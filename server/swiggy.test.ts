import test from "node:test";
import assert from "node:assert/strict";
import { unpack, productsFrom, cartFrom, mergeCart, sameAddress } from "./swiggy.js";
import type { LiveCart, LiveProduct } from "../shared/types.js";

const milk: LiveProduct = { id: "sku-milk", spinId: "spin-milk", name: "Milk", pack: "1 litre", price: 58, available: true, maxQuantity: 5 };
const cart: LiveCart = { items: [{ ...milk, quantity: 2 }], total: "₹116", addressId: "home" };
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
  assert.throws(() => mergeCart({ ...cart, addressId: undefined }, milk, 1, "home"), /identified/);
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
