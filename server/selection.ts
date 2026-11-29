const counts: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5 };
const count = (s: string) => counts[s] ?? Number(s);
const units = "(g|gm|grams?|ग्राम|ml|मिलीलीटर|kg|किलो)";
const amount = "(\\d+|one|two|three|four|five|एक|दो|तीन|चार|पांच|पाँच)";
const unit = (s: string) => /^(?:g|gm|gram|grams|ग्राम)$/.test(s) ? "g" : /^(?:ml|मिलीलीटर)$/.test(s) ? "ml" : "kg";
export type PackRequest = { size?: number; unit?: string; count: number; quantity: number; quantityExplicit: boolean };
export function requestedPack(text: string): PackRequest | null {
  const t = text.toLowerCase().replace(/[०-९]/g, n => String(n.charCodeAt(0) - 0x966)).replace(/[–—‑]/g, "-");
  // “50 g दो वाली” specifies the two-pack SKU, not two units in the cart.
  const multi = t.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${units}\\s*(?:[x×]\\s*)?${amount}\\s*(?:वाली|वाला|वाले|pack|multipack)`));
  if (multi) return { size: Number(multi[1]), unit: unit(multi[2]), count: count(multi[3]), quantity: 1, quantityExplicit: false };
  const englishMulti = t.match(new RegExp(`${amount}[- ]pack\\s+of\\s+(\\d+(?:\\.\\d+)?)\\s*${units}`));
  if (englishMulti) return { size: Number(englishMulti[2]), unit: unit(englishMulti[3]), count: count(englishMulti[1]), quantity: 1, quantityExplicit: false };
  const singles = t.match(new RegExp(`${amount}\\s*(?:पैकेट|packs?)\\s*(?:of\\s*)?(?:the\\s+single\\s+)?(\\d+(?:\\.\\d+)?)\\s*${units}`));
  if (singles) return { size: Number(singles[2]), unit: unit(singles[3]), count: 1, quantity: count(singles[1]), quantityExplicit: true };
  // These describe what's INSIDE a variant; plain "add two packets" does not.
  const countOnly = t.match(new RegExp(`${amount}\\s*-\\s*(?:packets?|packs?)(?:\\s+version)?\\b`))
    ?? t.match(new RegExp(`${amount}\\s+(?:packets?|packs?|पैकेट)\\s*(?:वाला|वाली|वाले|version)`))
    ?? t.match(new RegExp(`(?:one\\s+(?:which|that)\\s+(?:has|contains)|one\\s+with|version\\s+with|pack\\s+of)\\s+${amount}\\s*(?:packets?|packs?|पैकेट)?`));
  if (countOnly) return { count: count(countOnly[1]), quantity: 1, quantityExplicit: false };
  return null;
}
export function matchesPack(pack: string, request: PackRequest) {
  const parsed = pack.toLowerCase().trim().match(/^(\d+(?:\.\d+)?)\s*(g|gm|grams?|ml|kg)(?:\s*[x×]\s*(\d+))?$/);
  return !!parsed && (request.size === undefined || Number(parsed[1]) === request.size) &&
    (request.unit === undefined || unit(parsed[2]) === request.unit) && Number(parsed[3] || 1) === request.count;
}
