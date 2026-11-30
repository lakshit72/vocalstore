// Optional browser integration check; all commerce writes are simulated.
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs npx tsx scripts/check-order-ui.ts
import assert from "node:assert/strict";
import { initialExperience, turn } from "../server/conversation.js";
import { initialState } from "../server/engine.js";
import { catalog } from "../server/catalog.js";
import { english } from "../shared/labels.js";
import type { RecordData } from "../server/store.js";
import type { LiveCart, LiveProduct } from "../shared/types.js";

process.env.LLM_PROVIDER = "demo";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch();
const milk: LiveProduct = { id: "milk", spinId: "milk-spin", name: "Amul Toned Milk", pack: "450 ml x 2", price: 66, available: true };
const address = { id: "home", label: "Home", address: "Flat 12, Garden Court (test address)" };
try {
  for (const mobile of [false, true]) {
    const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
    await context.addInitScript(() => localStorage.setItem("vocal-simple-preferences", JSON.stringify({ version: 2, muted: true, autoSend: true, language: "auto" })));
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error: Error) => errors.push(error.message));
    let clears = 0, adds = 0;
    let cart: LiveCart = { items: [{ ...milk, quantity: 2 }], total: "₹132", addressId: address.id };
    const record: RecordData = { state: initialState(), requests: {}, experience: { ...initialExperience(), store: "swiggy", view: "cart", address, cart } };
    const commerce = {
      connected: async () => true, addresses: async () => [address],
      liveCart: async () => structuredClone(cart), liveSearch: async () => [milk],
      clearLiveCart: async () => {
        clears++; const before = structuredClone(cart);
        cart = { items: [], total: "0", addressId: address.id }; return { before, after: cart };
      },
      updateLiveCart: async (_sid: string, p: LiveProduct, quantity: number) => {
        adds++; cart = { items: [{ ...p, quantity }], total: "₹132", addressId: address.id }; return cart;
      },
    };
    await page.route("**/api/**", async (route: any) => {
      const endpoint = new URL(route.request().url()).pathname;
      if (endpoint === "/api/state") return route.fulfill({ json: { state: record.state, experience: record.experience, catalog, labels: english, swiggyConnected: true, provider: "demo", configured: true } });
      if (endpoint === "/api/speech/voices") return route.fulfill({ json: { voices: [] } });
      if (endpoint === "/api/turn") {
        const data = route.request().postDataJSON();
        return route.fulfill({ json: await turn("test-browser", record, data.text, data.fromControl, data.language, commerce) });
      }
      return route.fulfill({ status: 500, json: { error: "Unexpected endpoint" } });
    });
    await page.goto("http://localhost:5173", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Complete simulated order" }).click();
    await page.locator(".completion-screen").waitFor();
    assert.match(await page.locator(".completion-screen").innerText(), /No real delivery/i);
    assert.match(await page.locator(".completion-address").innerText(), /Garden Court/);
    assert.equal(clears, 1);
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/order-${mobile ? "mobile" : "desktop"}.png`, animations: "disabled" });
    await page.locator(".completion-screen").waitFor({ state: "hidden", timeout: 10000 });
    assert.match(await page.locator(".catalog").innerText(), /fresh start/i);
    assert.equal(record.experience?.orderHistory?.length, 1);
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(clears, 1);
    await page.locator("#dictation").fill("I need milk");
    await page.locator(".reorder-card").waitFor({ timeout: 15000 });
    assert.equal(adds, 0);
    assert.match(await page.locator(".reorder-card").innerText(), /450 ml x 2.*2 packs/s);
    await page.getByRole("button", { name: mobile ? "Show other options" : "Yes, add it", exact: true }).click();
    if (mobile) {
      await page.locator(".product").first().waitFor();
      assert.equal(adds, 0);
    } else {
      await page.locator(".cart-lines").waitFor();
      assert.equal(adds, 1);
      assert.equal(cart.items[0].quantity, 2);
    }
    await page.locator("#dictation").fill("my orders");
    await page.locator("#dictation").press("Enter");
    await page.locator(".saved-order").waitFor();
    assert.match(await page.locator(".saved-order").innerText(), /Amul Toned Milk/);
    assert.match(await page.locator(".saved-order").innerText(), /Garden Court/);
    assert.deepEqual(errors, []);
    console.log(`${mobile ? "mobile / decline" : "desktop / accept"}: animation, auto-home, reload, memory, history passed; clear=${clears}; adds=${adds}`);
    await context.close();
  }
} finally { await browser.close(); }
