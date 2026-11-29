import type { LiveLine, LiveCart, RemovalOutcome } from "../shared/types.js";

export function removalRequest(text: string) {
  return /\b(?:remove|delete)\b|हटा|निकाल|hata|nikaal/i.test(text);
}
export function negatedRemoval(text: string) {
  return /\b(?:don't|do not|never)\s+(?:remove|delete)\b|मत\s*(?:हटा|निकाल)|(?:हटाना|निकालना)\s*मत/i.test(text);
}
const words = (text: string) => (text.toLowerCase().match(/[a-z]+|\d+/g) ?? [])
  .map(word => word === "cleaned" ? "clean" : word.endsWith("s") ? word.slice(0, -1) : word);
export function matchRemovals(text: string, items: LiveLine[]): string[] | null {
  if (negatedRemoval(text)) return [];
  if (!/^[\x00-\x7f]+$/.test(text)) return null;
  const target = text.toLowerCase()
    .replace(/^(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:remove|delete)\s+/, "")
    .replace(/\s+from\s+(?:(?:my|the)\s+)?(?:cart|card|basket)[.!?]*$/, "")
    .replace(/,?\s*(?:both of them|all of them|both copies|both packs)[,.]?/g, "")
    .replace(/[.!?]$/, "");
  if (target === text.toLowerCase()) return null;
  const groups = target.split(/\s+and\s+/);
  const ids: string[] = [];
  for (const group of groups) {
    const tokens = words(group).filter(w => !["the", "please"].includes(w));
    if (!tokens.length) return null;
    const matching = items.filter(p => {
      const available = words(`${p.name} ${p.pack}`);
      return tokens.every(w => available.includes(w));
    });
    if (!matching.length) return null;
    // A paid line and its gift counterpart can share the same name and pack.
    // Different pack sizes need clarification rather than silently removing all.
    if (new Set(matching.map(p => p.pack.toLowerCase())).size > 1) return null;
    ids.push(...matching.map(p => p.id));
  }
  return [...new Set(ids)];
}
export function removalOutcomes(before: LiveCart, after: LiveCart, ids: string[]): RemovalOutcome[] {
  return before.items.filter(p => ids.includes(p.id)).map(p => {
    const remaining = after.items.filter(i => i.id === p.id).reduce((sum, i) => sum + i.quantity, 0);
    return {
      productId: p.id, name: p.name, pack: p.pack, requestedQuantity: p.quantity,
      removedQuantity: Math.max(0, p.quantity - remaining), remainingQuantity: remaining,
      gift: p.id.startsWith("FREEBIE_"),
    };
  });
}
export function removalSummary(cart: LiveCart, language: string) {
  const hindi = language.split("-")[0] === "hi";
  const outcomes = cart.removal ?? [];
  const removed = outcomes.filter(i => i.removedQuantity > 0);
  const retained = outcomes.filter(i => i.remainingQuantity > 0);
  const describe = (i: RemovalOutcome, quantity: number) =>
    `${quantity} × ${i.name}, ${i.pack}${i.gift ? hindi ? " (उपहार)" : " (gift)" : ""}`;
  const parts: string[] = [];
  if (removed.length) parts.push(`${hindi ? "हटा दिया" : "Removed"}: ${removed.map(i => describe(i, i.removedQuantity)).join("; ")}.`);
  if (retained.length) {
    parts.push(`${hindi ? "अभी भी टोकरी में है" : "Still in your basket"}: ${retained.map(i => describe(i, i.remainingQuantity)).join("; ")}.`);
    parts.push(retained.some(i => i.gift)
      ? hindi ? "Swiggy ने यह उपहार फिर लौटा दिया है। उपलब्ध API में उपहार को अलग से हटाने का विकल्प नहीं है। इसे Swiggy ऐप में जाँचें।"
        : "Swiggy returned the gift again. Its available API has no separate gift-removal option. Please check it in the Swiggy app."
      : hindi ? "Swiggy ने इन्हें हटाने की पुष्टि नहीं की।" : "Swiggy did not confirm removing these items.");
  }
  if (cart.total) parts.push(`${hindi ? "अब कुल राशि" : "Current total"}: ${cart.total}.`);
  return parts.join(" ");
}
