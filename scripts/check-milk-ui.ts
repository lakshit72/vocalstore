// PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs npx tsx scripts/check-milk-ui.ts
// Simulates commerce and Groq failures; never changes a real basket.
import assert from "node:assert/strict";
import { initialExperience, turn } from "../server/conversation.js";
import { initialState } from "../server/engine.js";
import { catalog } from "../server/catalog.js";
import { english } from "../shared/labels.js";
import type { RecordData } from "../server/store.js";

process.env.LLM_PROVIDER = "groq";
process.env.LLM_MODEL = "llama-3.3-70b-versatile";
process.env.LLM_API_KEY = "test";
globalThis.fetch = async () => Response.json({ error: {
  message: "'messages' must contain the word 'json' to use response_format json_object.",
} }, { status: 400 });
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch();
const address = { id: "home", label: "Home", address: "Test address" };
const milk = { id: "milk", spinId: "spin", name: "Amul Milk", pack: "1 litre", price: 60, available: true };
try {
  for (const store of ["demo", "swiggy"] as const) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addInitScript(() => localStorage.setItem("vocal-simple-preferences", JSON.stringify({
      version: 2, muted: true, autoSend: true, language: "auto",
    })));
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error: Error) => errors.push(error.message));
    const record: RecordData = { state: initialState(), requests: {}, experience: {
      ...initialExperience(), store, view: "cart", address,
      cart: { items: [{ ...milk, quantity: 2 }], total: "₹120", addressId: "home" },
    } };
    let turns = 0;
    const commerce = {
      connected: async () => store === "swiggy", addresses: async () => [address],
      liveSearch: async (_sid: string, query: string) => { assert.equal(query, "milk"); return [milk]; },
      liveCart: async () => { throw new Error("Unexpected basket read"); },
      updateLiveCart: async () => { throw new Error("Unexpected basket write"); },
    };
    await page.route("**/api/**", async (route: any) => {
      const endpoint = new URL(route.request().url()).pathname;
      if (endpoint === "/api/state") return route.fulfill({ json: {
        state: record.state, experience: record.experience, catalog, labels: english,
        swiggyConnected: store === "swiggy", provider: "groq", configured: true,
      } });
      if (endpoint === "/api/speech/voices") return route.fulfill({ json: { voices: [] } });
      if (endpoint === "/api/turn") {
        turns++;
        const data = route.request().postDataJSON();
        return route.fulfill({ json: await turn("milk-ui", record, data.text, data.fromControl, data.language, commerce) });
      }
      return route.fulfill({ status: 500 });
    });
    await page.goto("http://localhost:5173", { waitUntil: "networkidle" });
    await page.locator("#dictation").fill("मुझे दूध चाहिए");
    await page.locator(".catalog .product").first().waitFor({ timeout: 15000 });
    assert.equal(turns, 1);
    assert.equal(record.experience?.view, "catalog");
    assert.equal(await page.locator(".cart-lines").count(), 0);
    assert.match(await page.locator(".catalog").innerText(), /Milk/);
    if (store === "demo") assert.match(await page.getByRole("alert").innerText(), /Groq returned HTTP 400/);
    else assert.equal(await page.getByRole("alert").count(), 0);
    assert.deepEqual(errors, []);
    console.log(`${store}: Hindi auto-submit stays on milk results; no cart read/write; Groq failure cannot redirect the UI.`);
    await context.close();
  }
} finally { await browser.close(); }
