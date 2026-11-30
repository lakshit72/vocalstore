// PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs npx tsx scripts/check-shopping-ui.ts
import assert from "node:assert/strict";
import { initialExperience, turn } from "../server/conversation.js";
import { initialState } from "../server/engine.js";
import { catalog } from "../server/catalog.js";
import { english } from "../shared/labels.js";
import { mergeCart } from "../server/swiggy.js";
import type { RecordData } from "../server/store.js";
import type { LiveCart, LiveProduct } from "../shared/types.js";

process.env.LLM_PROVIDER = "groq";
process.env.LLM_API_KEY = "test";
// Reproduce the observed language-service misclassification. All other steps
// in this recorded journey should resolve without language-model requests.
globalThis.fetch = async (_url, options) => {
  const body = JSON.parse(options!.body as string);
  assert.ok(["क्या आपके पास bread है?", "क्या आपके पास bread भी है?"].includes(body.messages.at(-1).content));
  return Response.json({ choices: [{ message: { content: JSON.stringify({ english: "search for bread", language: "en" }) } }] });
};
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch();
const products: LiveProduct[] = [
  { id: "first", spinId: "first", name: "Amul Toned Milk", pack: "200 ml", price: 17, available: true },
  { id: "second", spinId: "second", name: "Mother Dairy Toned Milk", pack: "1 ltr x 2", price: 132, available: true },
  { id: "third", spinId: "third", name: "Amul Toned Milk", pack: "1 ltr x 12", price: 792, available: true },
];
const address = { id: "home", label: "Home", address: "Test address" };
const breads = products.map((p, i) => ({ ...p, id: `bread-${i}`, spinId: `bread-${i}`, name: `Whole Wheat Bread ${i + 1}`, pack: "450 g" }));
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.addInitScript(() => {
      if (!localStorage.getItem("vocal-simple-preferences")) localStorage.setItem("vocal-simple-preferences",
        JSON.stringify({ version: 2, autoSend: true, muted: true, language: "en" }));
    });
    const page = await context.newPage();
    const errors: string[] = [], queries: string[] = [], writes: string[] = [];
    page.on("pageerror", (error: Error) => errors.push(error.message));
    let cart: LiveCart = { items: [{ ...products[0], quantity: 2 }], total: "34", addressId: "home" };
    let clears = 0;
    const record: RecordData = { state: initialState(), requests: {}, experience: {
      ...initialExperience(), store: "swiggy", view: "orders", address, products, query: "face cream",
    } };
    const commerce = {
      connected: async () => true, addresses: async () => [address],
      liveSearch: async (_sid: string, query: string) => { queries.push(query); return query === "bread" ? breads : products; },
      liveCart: async () => structuredClone(cart),
      updateLiveCart: async (_sid: string, product: LiveProduct, quantity: number, addressId: string) => {
        writes.push(`${product.id}:${quantity}`);
        const lines = mergeCart(cart, product, quantity, addressId);
        cart = { items: lines.map(line => ({ ...[...products, ...breads].find(p => p.id === line.skuId)!, quantity: line.quantity })), addressId, total: "1618" };
        return structuredClone(cart);
      },
      clearLiveCart: async () => {
        clears++;
        const before = structuredClone(cart);
        cart = { items: [], total: "0", addressId: "home" };
        return { before, after: structuredClone(cart) };
      },
    };
    await page.route("**/api/**", async (route: any) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/state") return route.fulfill({ json: { state: record.state, experience: record.experience,
        catalog, labels: english, provider: "demo", configured: true, swiggyConnected: true } });
      if (pathname === "/api/speech/voices") return route.fulfill({ json: { voices: [] } });
      if (pathname === "/api/turn") {
        const input = route.request().postDataJSON();
        if (!input.fromControl) assert.equal(input.language, undefined, "Remembered language must not override dictation");
        return route.fulfill({ json: await turn("shopping-ui", record, input.text, input.fromControl, input.language, commerce) });
      }
      return route.fulfill({ status: 500 });
    });
    const say = async (text: string, auto = false) => {
      const response = page.waitForResponse((r: any) => new URL(r.url()).pathname === "/api/turn");
      await page.locator("#dictation").fill(text);
      if (!auto) await page.locator("#dictation").press("Enter");
      const result = await (await response).json();
      if (!result.completion) await page.locator(".reply").filter({ hasText: result.reply }).waitFor();
      assert.equal(result.warning, undefined);
      return result;
    };
    await page.goto("http://localhost:5173", { waitUntil: "networkidle" });
    await say("Okay, take me back to the home screen.");
    assert.deepEqual(queries, []);
    await say("Hi, can I get some milk?");
    await say(width === 1280 ? "Great. Are there any toned options?" : "Great. Do you have some options with toned milk?");
    assert.deepEqual(queries, ["milk", "toned milk"]);
    const selected = width === 1280 ? products[2] : products[1];
    const text = width === 1280 ? "Please add product number 3 to the cart." : "Great. Please add option product number 2 to my cart.";
    await say(text, true);
    await page.locator(".cart-lines").filter({ hasText: selected.pack }).waitFor();
    assert.deepEqual(writes, [`${selected.id}:1`]);
    assert.equal(cart.items.find(p => p.id === "first")?.quantity, 2);
    assert.equal(cart.items.find(p => p.id === selected.id)?.quantity, 1);
    await page.reload({ waitUntil: "networkidle" });
    assert.deepEqual(writes, [`${selected.id}:1`]);
    await say("go back");
    await say("describe the product");
    assert.equal(record.experience!.productInfo?.awaitingChoice, true);
    await page.locator(".product").nth(2).getByRole("button").click();
    await page.locator(".cart-lines").waitFor();
    assert.deepEqual(writes, [`${selected.id}:1`, "third:1"]);
    assert.equal(cart.items.find(p => p.id === "third")?.quantity, selected.id === "third" ? 2 : 1);
    await say("Okay, thank you. Can you complete my order?");
    await page.locator(".completion-screen").waitFor();
    assert.equal(clears, 1);
    assert.deepEqual(cart.items, []);
    await page.getByRole("button", { name: "Back to home", exact: true }).click();
    const history = await say("Hi, can you tell me about my last order?");
    assert.ok(history.reply.includes(`${selected.id === "third" ? 2 : 1} × Amul Toned Milk, 1 ltr x 12`));
    assert.deepEqual(queries, ["milk", "toned milk"]);
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("vocal-simple-preferences"))).language, "en");
    const hindi = await say("क्या आपके पास bread भी है?");
    assert.equal(hindi.language, "hi");
    assert.equal(hindi.experience.lastReplyLanguage, "hi");
    assert.match(hindi.reply, /[\u0900-\u097f]/);
    assert.equal(await page.locator("html").getAttribute("lang"), "hi");
    assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("vocal-simple-preferences"))).language, "hi");
    await say("मेरी cart में option number 3 add कर दीजिए।", true);
    await page.locator(".cart-lines").filter({ hasText: "Whole Wheat Bread 3" }).waitFor();
    assert.equal(writes.at(-1), "bread-2:1");
    assert.deepEqual(queries, ["milk", "toned milk", "bread"]);
    assert.equal((await say("Change language to English")).language, "en");
    assert.equal((await say("Great. Please switch to Hindi.")).language, "hi");
    assert.equal(await page.locator("html").getAttribute("lang"), "hi");
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.locator("html").getAttribute("lang"), "hi");
    await say("open settings");
    const settingsReply = page.waitForResponse((r: any) => new URL(r.url()).pathname === "/api/turn");
    await page.locator(".setting-row select").selectOption("en");
    assert.equal((await (await settingsReply).json()).language, "en");
    await page.locator("html[lang=en]").waitFor();
    const switchedBack = await say("क्या आपके पास bread भी है?");
    assert.equal(switchedBack.language, "hi", "Hindi must work on the first message after choosing English in Settings");
    await page.locator("html[lang=hi]").waitFor();
    assert.deepEqual(errors, []);
    console.log(`${width}px: full shopping flow and first-turn Hindi from saved English, after reload and after changing Settings passed.`);
    await context.close();
  }
} finally { await browser.close(); }
