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
        await page.locator("#dictation").fill("change address");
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
} finally { await browser.close(); }
