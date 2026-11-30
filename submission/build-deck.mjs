// Authoring tool only. The application has no dependency on Playwright.
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node submission/build-deck.mjs
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const directory = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
await mkdir(path.join(directory, "assets"), { recursive: true });
await mkdir(path.join(directory, "previews"), { recursive: true });
const fonts = [
  ["manrope.ttf", "manrope/Manrope%5Bwght%5D.ttf"],
  ["dm-sans.ttf", "dmsans/DMSans%5Bopsz,wght%5D.ttf"],
  ["devanagari.ttf", "notosansdevanagari/NotoSansDevanagari%5Bwdth,wght%5D.ttf"],
];
for (const [name, remote] of fonts) {
  try { await readFile(path.join(directory, "assets", name)); } catch {
    const r = await fetch(`https://raw.githubusercontent.com/google/fonts/main/ofl/${remote}`);
    if (!r.ok) throw new Error(`Font download failed: ${name} ${r.status}`);
    await writeFile(path.join(directory, "assets", name), Buffer.from(await r.arrayBuffer()));
  }
}
for (const [family, filename] of [["manrope", "Manrope-OFL.txt"], ["dmsans", "DM-Sans-OFL.txt"], ["notosansdevanagari", "Devanagari-OFL.txt"]]) {
  const r = await fetch(`https://raw.githubusercontent.com/google/fonts/main/ofl/${family}/OFL.txt`);
  if (r.ok) await writeFile(path.join(directory, "assets", filename), await r.text());
}
const browser = await chromium.launch({ headless: true });
try {
  if (process.env.CAPTURE_APP === "1") {
    // A new browser context has no signed-in account, addresses or personal history.
    const app = await browser.newPage({ viewport: { width: 1100, height: 1000 }, deviceScaleFactor: 1.5 });
    await app.goto("http://localhost:5173", { waitUntil: "networkidle" });
    await app.locator(".product").first().waitFor();
    await app.evaluate(() => document.fonts.ready);
    await app.screenshot({ path: path.join(directory, "assets", "product-demo.png") });
    await app.close();
  }
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(path.join(directory, "pitch-deck.html")).href, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  const audit = await page.evaluate(() => [...document.querySelectorAll(".slide")].map((slide, i) => {
    const box = slide.getBoundingClientRect();
    const overflow = [...slide.querySelectorAll("h1,h2,h3,p,li,td,.bubble,.card,.footer,.kicker")].filter(el => {
      const r = el.getBoundingClientRect();
      return r.right > box.right + 1 || r.bottom > box.bottom + 1 || r.left < box.left - 1 || r.top < box.top - 1;
    }).map(el => el.textContent.slice(0, 100));
    return { slide: i + 1, title: slide.querySelector("h1,h2")?.textContent, overflow };
  }));
  await writeFile(path.join(directory, "layout-audit.json"), JSON.stringify(audit, null, 2));
  if (audit.some(s => s.overflow.length)) throw new Error("Slide content overflow; see layout-audit.json.");
  const slides = page.locator(".slide");
  for (let i = 0; i < await slides.count(); i++) {
    await slides.nth(i).screenshot({ path: path.join(directory, "previews", `${String(i + 1).padStart(2, "0")}.png`) });
  }
  await page.pdf({
    path: path.join(directory, "Vocal-Store-Pitch-Deck.pdf"),
    printBackground: true, preferCSSPageSize: true, tagged: true,
  });
  console.log(`Exported ${audit.length} slides; layout audit passed.`);
} finally { await browser.close(); }
