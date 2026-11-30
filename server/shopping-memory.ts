import type { CompletedOrder, Experience, LiveLine } from "../shared/types.js";

const clean = (text: string) => text.toLowerCase().replace(/[.!?,।]/g, "").trim();
export const negatedCompletion = (text: string) => /\b(?:don['’]?t|do not|never|cancel|not|cannot|can['’]?t)\b|नहीं|मत|रद्द/.test(clean(text)) ||
  /^no\s+(?:please\s+)?(?:complete|finish|place|confirm)\b/i.test(text.trim());
export const completionReference = (text: string) => /\b(?:complete|finish|place|confirm)\b.*\b(?:order|purchase)\b|\bcheck\s?out\b|\border\b.*\b(?:cart|basket)\b|ऑर्डर.*पूरा/.test(clean(text));
export function completeOrderRequest(text: string) {
  if (negatedCompletion(text)) return false;
  // Keep the original message intact; acknowledgements are only ignored when
  // interpreting the requested action, not when displaying/saving dictation.
  const t = clean(text.replace(/^no\s*[,!.]\s*/i, "")).replace(/\s+/g, " ")
    .replace(/^(?:(?:ok(?:ay)?|thanks(?: a lot)?|thank you(?: very much)?|yes|actually|great|alright)\s+)+/, "")
    .replace(/^(?:(?:please|can you|could you|would you|will you|go ahead and|i want to|i would like to)\s+)+/, "")
    .replace(/\s+(?:(?:for me|now|please|thanks|thank you)\s*)+$/, "");
  const basketOrder = /^(?:order|purchase)\s+(?:everything|(?:all )?(?:the |my )?(?:current )?items)(?:\s+(?:currently )?listed)?\s+in\s+(?:my |the )?(?:cart|basket)$/;
  const order = t.match(/^(?:complete|finish|place|confirm)\s+(?:my |the |this )?(?:order|purchase)(?:\s+and\s+(.+))?$/);
  return (order !== null && (!order[1] || basketOrder.test(order[1]))) ||
    /^(?:checkout|check out)$/.test(t) || basketOrder.test(t) ||
    /(?:cart|basket|टोकरी|कार्ट).*(?:order करना|ऑर्डर कर|order कर)/.test(t) ||
    /(?:इसे|यह|ये|मेरा).*(?:order कर|ऑर्डर कर|ऑर्डर पूरा)/.test(t);
}
const categories: Record<string, RegExp> = {
  milk: /\bmilk\b|दूध/, bread: /\bbread\b|ब्रेड/, curd: /\b(?:curd|dahi)\b|दही/,
  yogurt: /\byog[hu]?urt\b/, eggs: /\beggs?\b|अंड/, rice: /\brice\b|चावल/,
  tea: /\btea\b|चाय/, coffee: /\bcoffee\b|कॉफी/, bananas: /\bbananas?\b|केल/,
  makhana: /\bmakhana\b|मखान/, bhujia: /\bbhujia\b|भुजिया/,
  sugar: /\bsugar\b|चीनी/, salt: /\bsalt\b|नमक/, flour: /\b(?:flour|atta)\b|आटा/,
  butter: /\bbutter\b|मक्खन/, paneer: /\bpaneer\b|पनीर/, cheese: /\bcheese\b|चीज़/,
  apples: /\bapples?\b|सेब/,
};
export function repeatCategory(text: string): string | undefined {
  const t = clean(text)
    .replace(/^(?:please\s+)?(?:i (?:need|want)|need|want|can i (?:get|have)|can you get me|(?:add|order|get)(?: me)?)\s+/, "")
    .replace(/^(?:some|my usual|usual|the same)\s+/, "")
    .replace(/^(?:मुझे|मेरे को)\s*/, "").replace(/\s*(?:चाहिए|please)$/, "");
  // Only a generic product request. Specific brands, quantities and variants
  // continue through normal search rather than overriding the user's wishes.
  return Object.keys(categories).find(k => categories[k].test(t) && (
    new RegExp(`^(?:${k}|${k === "eggs" ? "egg" : k === "bananas" ? "banana" : k === "apples" ? "apple" : k})$`).test(t) ||
    /^(?:दूध|ब्रेड|दही|अंडे|चावल|चाय|कॉफी|केले|मखाना|मखाने|भुजिया|चीनी|नमक|आटा|मक्खन|पनीर|चीज़|सेब)$/.test(t)
  ));
}
export function recentItem(e: Experience, category: string): LiveLine | undefined {
  for (const order of e.orderHistory ?? []) {
    if (order.store !== e.store) continue;
    const item = order.items.find(p => !p.id.startsWith("FREEBIE_") && categories[category]?.test(p.name.toLowerCase()));
    if (item) return structuredClone(item);
  }
}
export const reorderYes = (text: string) => /^(?:yes(?: please| confirm)?|yes (?:please )?add (?:it|that)(?: please)?|add it|same one|(?:हाँ|हां)(?: (?:वही )?(?:जोड़|डाल|कर) (?:दो|दीजिए))?)$/.test(clean(text));
export const reorderNo = (text: string) => /^(?:no(?: thanks)?|no something else|something else|different(?: one)?|show alternatives|cancel|नहीं|कुछ और|दूसरा दिखाओ)$/.test(clean(text));
export function reorderPrompt(item: LiveLine, hindi: boolean) {
  return hindi
    ? `पिछली बार आपने ${item.name}, ${item.pack}, ${item.quantity} पैक लिए थे। क्या वही जोड़ दूँ? “हाँ” कहें या दूसरे सामान का नाम बताएं। उपलब्धता और कीमत फिर जाँचूँगा।`
    : `Last time you chose ${item.name}, ${item.pack}, ${item.quantity} ${item.quantity === 1 ? "pack" : "packs"}. Should I add that again? Say “yes”, or tell me what you'd prefer. I'll recheck availability and price.`;
}
export function saveCompletedOrder(e: Experience, order: CompletedOrder) {
  e.orderHistory = [structuredClone(order), ...(e.orderHistory ?? [])].slice(0, 50);
  e.pendingReorder = undefined; e.pendingAddressAdd = undefined; e.pendingSelection = undefined;
  e.products = []; e.allProducts = []; e.searchFilters = undefined; e.query = ""; e.demoQuery = "";
  e.page = 0; e.view = "catalog"; e.homeAfterOrder = true;
}
