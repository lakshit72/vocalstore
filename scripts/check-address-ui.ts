// Optional browser integration check; Playwright is an external authoring tool.
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs npx tsx scripts/check-address-ui.ts
import assert from "node:assert/strict";
import { initialExperience, turn } from "../server/conversation.js";
import { initialState } from "../server/engine.js";
import { catalog } from "../server/catalog.js";
import { english } from "../shared/labels.js";
import { mergeCart } from "../server/swiggy.js";
import type { RecordData } from "../server/store.js";
import type { LiveProduct } from "../shared/types.js";

process.env.LLM_PROVIDER = "demo";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch();
const product: LiveProduct = { id: "curd", spinId: "curd-spin", name: "Plain Curd", pack: "380 g x 2", price: 74, available: true };
const addresses = ["Hotel", "Other", "House", "home", "Real Address", "work"]
  .map((label, i) => ({ id: `address-${i + 1}`, label, address: `Test address ${i + 1}` }));
try {
  for (const scenario of ["button", "dictation", "cancel", "basket-navigation"]) {
    const context = await browser.newContext();
    await context.addInitScript(() => localStorage.setItem("vocal-simple-preferences", JSON.stringify({
      version: 2, autoSend: true, muted: true, language: "auto",
    })));
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error: Error) => errors.push(error.message));
    let writes = 0;
    let requests = 0;
    const record: RecordData = { state: initialState(), requests: {}, experience: {
      ...initialExperience(), store: "swiggy", view: "addresses", query: "plain curd", addresses,
      address: addresses[0], pendingAddressAdd: { product, quantity: 1, replace: false },
    } };
    let cart = { items: [{ ...product, id: "bread", spinId: "bread-spin", name: "Bread", quantity: 1 }], total: "40", addressId: addresses[0].id };
    const commerce = {
      connected: async () => true, addresses: async () => addresses,
      liveSearch: async () => [product], liveCart: async () => cart,
      updateLiveCart: async (_sid: string, p: LiveProduct, quantity: number, address: string, replace?: boolean, confirmed?: boolean) => {
        const lines = mergeCart(cart, p, quantity, address, replace, confirmed);
        writes++;
        cart = { items: lines.map(l => ({ ...(l.skuId === p.id ? p : cart.items[0]), quantity: l.quantity })), total: "114", addressId: address };
        return cart;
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
        const result = await turn("browser-test", record, input.text, input.fromControl, input.language, commerce);
        return route.fulfill({ json: result });
      }
      return route.fulfill({ status: 500, json: { error: "Unexpected API call in browser check" } });
    });
    await page.goto("http://localhost:5173", { waitUntil: "networkidle" });
    await page.locator(".address-choice").nth(5).waitFor();
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(requests, 0, "Reload must not auto-search over a pending address choice");
    assert.equal(await page.locator(".address-choice").count(), 6);
    if (scenario === "cancel") {
      await page.locator(".detail-view .back").click();
      await page.locator(".address-choice").first().waitFor({ state: "hidden" });
      assert.equal(writes, 0);
      assert.equal(record.experience?.pendingAddressAdd, undefined);
    } else {
      if (scenario === "basket-navigation") {
        await page.locator("header button").first().click();
        await page.locator(".cart-lines").waitFor();
        assert.equal(writes, 0);
        await page.locator("#dictation").fill("change my address");
        await page.locator("#dictation").press("Enter");
        await page.locator(".address-choice").nth(5).waitFor();
      }
      if (scenario === "button") await page.locator(".address-choice").nth(4).click();
      else {
        await page.locator("#dictation").fill(scenario === "dictation" ? "पता नंबर 5 का प्रयोग करें।" : "please use Real Address for delivery");
        // No Enter: exercise the actual 1.8-second dictation auto-submit.
      }
      await page.locator(".cart-lines").filter({ hasText: "Plain Curd" }).waitFor({ timeout: 15000 });
      assert.equal(writes, 1);
      assert.equal(record.experience?.cart?.addressId, addresses[4].id);
      assert.equal(record.experience?.pendingAddressAdd, undefined);
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(writes, 1, "Reload must not repeat the add");
    }
    assert.deepEqual(errors, []);
    console.log(`${scenario}: passed; simulated writes=${writes}; browser errors=0`);
    await context.close();
  }
  for (const choice of [
    "Number 3 वाला पता, चुन लें।",
    "अदर नाम वाला पता, Vaishali Judge Colony वाला पता, select कर लें।",
  ]) {
    const saved = [
      { id: "other-1", label: "Other", address: "12 Park Road, Sector 9" },
      { id: "home-2", label: "home", address: "20 Garden Road" },
      { id: "other-3", label: "Other", address: "30 Vaishali, Judge Colony" },
    ];
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addInitScript(() => localStorage.setItem("vocal-simple-preferences", JSON.stringify({ version: 2, autoSend: true, muted: true, language: "auto" })));
    const page = await context.newPage();
    const searches: string[] = [];
    const record: RecordData = { state: initialState(), requests: {}, experience: {
      ...initialExperience(), store: "swiggy", view: "addresses", query: "plain curd", addresses: saved,
    } };
    const commerce = {
      connected: async () => true, addresses: async () => saved,
      liveSearch: async (_sid: string, query: string, id: string) => { assert.equal(query, "plain curd"); searches.push(id); return [product]; },
      liveCart: async () => { throw new Error("Unexpected basket read"); },
      updateLiveCart: async () => { throw new Error("Unexpected basket write"); },
    };
    let requests = 0;
    await page.route("**/api/**", async (route: any) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/state") return route.fulfill({ json: { state: record.state, catalog, experience: record.experience, labels: english, provider: "demo", configured: true, swiggyConnected: true } });
      if (pathname === "/api/speech/voices") return route.fulfill({ json: { voices: [] } });
      if (pathname === "/api/turn") {
        requests++;
        const input = route.request().postDataJSON();
        return route.fulfill({ json: await turn("browser-test", record, input.text, input.fromControl, input.language, commerce) });
      }
      return route.fulfill({ status: 500 });
    });
    const say = async (text: string) => {
      const response = page.waitForResponse((r: any) => new URL(r.url()).pathname === "/api/turn");
      await page.locator("#dictation").fill(text);
      return (await response).json();
    };
    await page.goto("http://localhost:5173", { waitUntil: "networkidle" });
    assert.equal((await say("क्या आप हिंदी में बात कर सकते हैं?")).effect, "language");
    await page.locator(".reply").filter({ hasText: "Vaishali" }).waitFor();
    assert.equal((await say("कृपया other पर नाम का पता चुन लें।")).experience.view, "addresses");
    assert.equal(searches.length, 0);
    assert.equal((await say(choice)).experience.address.id, "other-3");
    await page.locator(".product").first().waitFor();
    assert.equal((await say("change my address")).experience.view, "addresses");
    await page.locator(".address-choice").first().click();
    await page.locator(".product").first().waitFor();
    assert.equal(record.experience?.address?.id, "other-1");
    await page.locator("header button").nth(1).click();
    await page.getByRole("button", { name: "पता बदलें", exact: true }).click();
    await page.locator(".address-choice[aria-pressed=true]").waitFor();
    assert.deepEqual(searches, ["other-3", "other-1"]);
    const count = requests;
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(requests, count);
    assert.equal(await page.locator(".address-choice").count(), 3);
    console.log(`duplicate Other / ${choice}: language switch, clarification, selection, change-address command/button and reload passed.`);
    await context.close();
  }
} finally { await browser.close(); }
