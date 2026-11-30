// PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs npx tsx scripts/check-dialogue-ui.ts
import assert from "node:assert/strict";
import { initialExperience, turn } from "../server/conversation.js";
import { initialState } from "../server/engine.js";
import { catalog } from "../server/catalog.js";
import { english } from "../shared/labels.js";
import type { RecordData } from "../server/store.js";
import type { LiveProduct } from "../shared/types.js";

process.env.LLM_PROVIDER = "demo";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch();
const products: LiveProduct[] = [
  { id: "curd", spinId: "curd", name: "Plain Curd", pack: "380 g x 2", price: 74, available: true },
  { id: "milk", spinId: "milk", name: "Amul Milk", pack: "500 ml", price: 30, available: true },
  { id: "bread", spinId: "bread", name: "Whole Wheat Bread", pack: "400 g", price: 45, available: true },
];
const address = { id: "home", label: "Home", address: "Test address" };
try {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(() => { if (!localStorage.getItem("vocal-simple-preferences")) localStorage.setItem("vocal-simple-preferences", JSON.stringify({
      version: 2, autoSend: true, muted: true, language: "hi",
    })); });
    const page = await context.newPage();
    const errors: string[] = [], writes: string[] = [];
    page.on("pageerror", (error: Error) => errors.push(error.message));
    let requests = 0, clears = 0, searches = 0;
    const record: RecordData = { state: initialState(), requests: {}, experience: {
      ...initialExperience(), store: "swiggy", language: "hi", address, addresses: [address],
      query: "groceries", products,
    } };
    const commerce = {
      connected: async () => true, addresses: async () => [address], liveSearch: async () => { searches++; return products; },
      liveCart: async () => record.experience!.cart || { items: [], total: "0" },
      clearLiveCart: async () => {
        clears++;
        return { before: structuredClone(record.experience!.cart!), after: { items: [], total: "0", addressId: address.id } };
      },
      updateLiveCart: async (_sid: string, product: LiveProduct, quantity: number) => {
        writes.push(`${product.id}:${quantity}`);
        return { items: [{ ...product, quantity }], total: String(product.price * quantity), addressId: address.id };
      },
    };
    await page.route("**/api/**", async (route: any) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/state") return route.fulfill({ json: {
        state: record.state, catalog, experience: record.experience, labels: english,
        provider: "demo", configured: true, swiggyConnected: true,
      } });
      if (pathname === "/api/speech/voices") return route.fulfill({ json: { voices: [] } });
      if (pathname === "/api/turn") {
        requests++;
        const input = route.request().postDataJSON();
        return route.fulfill({ json: await turn("dialogue-browser", record, input.text, input.fromControl, input.language, commerce) });
      }
      return route.fulfill({ status: 500 });
    });
    const say = async (text: string) => {
      const response = page.waitForResponse((r: any) => new URL(r.url()).pathname === "/api/turn");
      await page.locator("#dictation").fill(text);
      const result = await (await response).json();
      await page.locator(".reply").filter({ hasText: result.reply }).waitFor();
      return result;
    };
    await page.goto(process.env.APP_URL || "http://localhost:5173", { waitUntil: "networkidle" });
    assert.equal((await say("change language to English")).effect, "language");
    assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("vocal-simple-preferences"))).language, "en");
    const listed = await say("What are these items on my screen?");
    for (const product of products) assert.ok(listed.reply.includes(product.name));
    assert.match((await say("Item number one, can you describe it?")).reply, /Plain Curd.*380 g x 2.*74/);
    assert.match((await say("how much is it?")).reply, /74/);
    assert.match((await say("describe the Amul Milk")).reply, /Amul Milk.*500 ml.*30/);
    assert.deepEqual(writes, []);
    await page.reload({ waitUntil: "networkidle" });
    assert.equal((await say("what is its size?")).language, "en");
    await say("add it");
    await page.locator(".cart-lines").filter({ hasText: "Amul Milk" }).waitFor();
    assert.deepEqual(writes, ["milk:1"]);
    await say("change my address");
    await page.locator(".address-choice").waitFor();
    assert.equal((await say("can you please speak Hindi")).language, "hi");
    assert.equal((await say("what can you do?")).experience.view, "addresses");
    assert.equal((await say("change language to English")).language, "en");
    await say("Home");
    await page.locator(".product").first().waitFor();
    const before = requests;
    await page.locator("#dictation").fill("say that again");
    await page.locator("#dictation").press("Enter");
    await page.locator("#dictation").fill("stop speaking");
    await page.locator("#dictation").press("Enter");
    assert.equal(requests, before, "Repeat and stop should be handled locally");
    assert.deepEqual(writes, ["milk:1"]);
    const completionText = viewport.width === 1280
      ? "Okay, thank you. Can you complete my order?"
      : "No, please place the order and order the current items listed in my cart.";
    const beforeSearches = searches;
    const completed = page.waitForResponse((r: any) => new URL(r.url()).pathname === "/api/turn");
    await page.locator("#dictation").fill(completionText);
    assert.equal(await page.locator("#dictation").inputValue(), completionText);
    const completedResult = await (await completed).json();
    assert.equal(completedResult.completion?.items[0].id, "milk");
    await page.locator(".completion-screen").waitFor();
    assert.equal(clears, 1);
    assert.equal(searches, beforeSearches);
    assert.equal(record.state.messages.at(-2)?.text, completionText);
    assert.equal(record.experience!.homeAfterOrder, true);
    assert.deepEqual(record.experience!.cart?.items, []);
    await page.getByRole("button", { name: "Back to home", exact: true }).click();
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.locator(".product").count(), 0);
    assert.equal(clears, 1);
    assert.equal(searches, beforeSearches);
    const lastOrder = await say("Hi, can you tell me about my last order?");
    assert.equal(lastOrder.experience.view, "orders");
    assert.match(lastOrder.reply, /Amul Milk.*500 ml.*30/);
    await page.locator(".saved-order").filter({ hasText: "Amul Milk" }).waitFor();
    await page.reload({ waitUntil: "networkidle" });
    assert.match((await say("How much was it?")).reply, /Total: 30/);
    assert.match((await say("What was the address?")).reply, /Test address/);
    assert.match((await say("Has it been delivered?")).reply, /No real order, payment or delivery/);
    assert.equal(clears, 1);
    assert.equal(searches, beforeSearches);
    assert.deepEqual(writes, ["milk:1"]);
    assert.deepEqual(errors, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "No horizontal overflow");
    console.log(`${viewport.width}px: conversation, completion, saved last order and history follow-ups after reload passed; simulated clears=1; no completion/history search.`);
    await context.close();
  }
} finally { await browser.close(); }
