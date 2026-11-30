import type { Experience, LiveProduct } from "../shared/types.js";
import type { RecordData } from "./store.js";
import { conversationalText } from "../shared/commands.js";

export type Refinement = "stock" | "cheaper" | "all" | "refresh" | "alternatives";
export function refinement(text: string): Refinement | null {
  const t = text.toLowerCase().replace(/[.!?,।]/g, "").trim();
  if (/^(?:show |show me )?(?:all (?:results|options)|include out of stock|remove filters)$/.test(t)) return "all";
  if (/^(?:show |show me |find |any )?(?:cheaper(?: ones| options| alternatives)?|less expensive(?: ones| options)?|cheapest(?: first)?|sort by price)$/.test(t)) return "cheaper";
  if (/^(?:search again|refresh(?: results)?|try again|check again)$/.test(t)) return "refresh";
  if (/^(?:show |show me |any )?(?:alternatives|other options|something else|another option)$/.test(t)) return "alternatives";
  if (/^(?:show |show me |only )?(?:in stock|available)(?: (?:ones|options|products|items|alternatives))?(?: only)?$/.test(t)) return "stock";
  const genericWords = new Set("none no not all of these those they are is in out stock show me something anything that available ones options items products alternatives only please can could you find give want need have any but now then so the a one which".split(" "));
  if (/(?:in stock|available)/.test(t) &&
    /(?:something|anything|these|those|ones|that is|that are)/.test(t) &&
    /(?:show|find|give|want|need|have|any)/.test(t) &&
    t.split(/\s+/).every(word => genericWords.has(word))) return "stock";
  if (/(?:स्टॉक|stock|उपलब्ध)/.test(t) && /(?:दिखा|dikha)/.test(t) &&
    (/(?:कुछ|ये|इन|वही|kuch)/.test(t) || /^जो (?:स्टॉक|stock|उपलब्ध)/.test(t))) return "stock";
  return null;
}
export function filterProducts(products: LiveProduct[], e: Experience) {
  const result = products.filter(p => (!e.searchFilters?.inStockOnly || p.available) &&
    (!e.searchFilters?.plainDairy || matchesPlainDairy(p.name, e.searchFilters.plainDairy)));
  return e.searchFilters?.priceAscending ? result.sort((a, b) => a.price - b.price) : result;
}
export function matchesPlainDairy(name: string, kind: "curd" | "yogurt") {
  const n = name.toLowerCase();
  if (/\b(?:strawberry|raspberry|blueberry|berries|berry|mango|fruit|vanilla|chocolate|honey|mishti|sweetened|flavou?red)\b/.test(n) &&
    !/\b(?:unflavou?red|unsweetened)\b/.test(n)) return false;
  if (/\b(?:strawberry|raspberry|blueberry|berries|mango|fruit|vanilla|chocolate|honey|mishti)\b/.test(n)) return false;
  if (/\b(?:curd|dahi)\b/.test(n)) return !/\b(?:dip|raita|kadhi|lassi|buttermilk|snack)\b/.test(n);
  return kind === "yogurt" && /\byog[hu]?urt\b/.test(n) && /\b(?:plain|natural|unflavou?red|unsweetened)\b/.test(n);
}
// Preserve the local product meaning: ordinary दही is curd, not fruit yogurt.
// Only recognize search requests here; never reinterpret a cart mutation.
export function dairySearch(text: string, currentQuery = ""): string | null {
  const t = text.toLowerCase();
  if (/\b(?:add|put|remove|delete|cart|basket)\b|जोड़|डाल|हटा|निकाल/.test(t)) return null;
  // Leave branded, sized and specialty requests to structured normalization
  // instead of silently dropping their details.
  const allowed = new Set("can could i you get have some please show me want need is there also any the a this these not don't do without with no flavor flavour plain plane unflavored unflavoured normal regular yogurt yoghurt curd dahi for search".split(" "));
  if (/\d/.test(t) || (t.match(/[a-z']+/g) ?? []).some(w => !allowed.has(w))) return null;
  const dairy = /दही|\b(?:dahi|curd|yog[hu]?urt)\b/.test(t);
  const plain = /\b(?:plain|unflavou?red|without (?:any )?flavou?r|no flavou?r)\b|बिना.*(?:flavou?r|स्वाद)|सादा/.test(t);
  if (/\b(?:don't|do not|not|no)\s+(?:want\s+)?(?:plain|unflavou?red|curd|yog[hu]?urt)\b|सादा.*नहीं/.test(t)) return null;
  if (!dairy && !(plain && /दही|\b(?:curd|dahi|yog[hu]?urt)\b/i.test(currentQuery))) return null;
  if (/\b(?:strawberry|raspberry|blueberry|mango|fruit|vanilla|mishti)\b|मीठा/.test(t)) return null;
  const curd = /दही|\b(?:dahi|curd)\b/.test(dairy ? t : currentQuery);
  if (!plain && !curd) return null;
  return curd ? "plain curd" : "plain yogurt";
}
export function searchTerms(text: string) {
  return text.toLowerCase().replace(/[?!.,]/g, "").trim()
    .replace(/^please\s+/, "")
    .replace(/^(?:do you have|can i (?:get|have)|can you (?:show|find|give)(?: me)?|i (?:want|need)|search(?: for)?|find|show(?: me)?|browse|order|add|get(?: me)?)\s+/, "")
    .replace(/^(?:the|some)\s+/, "")
    .replace(/\s+(?:please|to (?:my |the )?(?:cart|basket))$/, "").trim();
}
export function contextualProductSearch(text: string, currentQuery: string): string | null {
  const t = conversationalText(text);
  if (refinement(t)) return null;
  const named = t.match(/^(?:do you have|are there|(?:can you )?show(?: me)?)(?: some| any)?\s+options\s+(?:with|for|of)\s+(.+?)(?: please)?$/);
  if (named && !/\b(?:add|remove|order|cart|basket)\b/.test(named[1])) return named[1];
  if (!currentQuery) return null;
  const match = t.match(/^(?:are there(?: any)?|do you have(?: any)?|(?:can you )?show(?: me)?(?: some| any)?|any)\s+([a-z][a-z -]*?)\s+(?:options|ones|versions|alternatives)(?: please)?$/);
  if (!match || /\b(?:not|no|without|add|remove|order|cart|basket)\b/.test(match[1])) return null;
  const modifier = match[1].trim();
  return currentQuery.toLowerCase().includes(modifier) ? currentQuery : `${modifier} ${currentQuery}`;
}
export function productMatches(text: string, products: LiveProduct[]) {
  const words = searchTerms(text).replace(/^(?:\d+|one|two|three|four|five)\s+(?:(?:packs?|pieces?|units?)\s+(?:of\s+)?)?/, "")
    .replace(/\b(?:remove|delete|change|update|make|to|my|the|please)\b/g, "")
    .match(/[a-z]+|\d+/g) ?? [];
  return products.filter(p => {
    const tokens: string[] = `${p.name} ${p.pack}`.toLowerCase().match(/[a-z]+|\d+/g) ?? [];
    return words.length > 0 && words.every(w => tokens.includes(w));
  });
}
export function liveQuantity(text: string, replace: boolean) {
  const match = replace
    ? text.match(/\bto\s+(\d+|one|two|three|four|five)(?:\s+packs?)?$/)
    : text.match(/^(?:please )?(?:add|get)\s+(\d+|one|two|three|four|five)\s+(?!mg\b|ml\b|g\b)/);
  if (!match) return 1;
  return ({ one: 1, two: 2, three: 3, four: 4, five: 5 } as Record<string, number>)[match[1]] ?? Number(match[1]);
}
export function unresolvedReference(text: string) {
  return /\b(?:it|that|this|these|those|same|ones?)\b/.test(text) &&
    !/\b(?:milk|bread|rice|tea|coffee)\b/.test(text);
}
// Repair legacy sessions where a follow-up was incorrectly stored as a query.
// Restore only search state, never roll back the user's basket or address.
export function recoverSearch(record: RecordData) {
  const e = record.experience;
  if (!e || e.store !== "swiggy" || !refinement(e.query)) return;
  const previous = Object.values(record.turns ?? {}).reverse().find(t =>
    t.experience.store === "swiggy" && t.experience.query &&
    !refinement(t.experience.query) && !/^(?:please )?add\b/.test(t.experience.query));
  if (!previous) {
    e.query = ""; e.products = []; e.allProducts = []; e.searchFilters = undefined; e.page = 0;
    e.lastReply = e.language === "hi" ? "किस सामान की उपलब्धता जाँचनी है? कृपया उसका नाम बताइए।" : "Which product should I check for availability? Please tell me its name.";
    e.lastReplyLanguage = e.language === "hi" ? "hi" : "en";
    return;
  }
  e.query = searchTerms(previous.experience.query);
  e.allProducts = structuredClone(previous.experience.allProducts ?? previous.experience.products);
  e.products = [...e.allProducts];
  e.page = 0;
  e.searchFilters = undefined;
  e.lastReply = e.language === "hi"
    ? `आपकी पिछली खोज “${e.query}” वापस ला दी है। उपलब्ध सामान देखने के लिए कहें “जो स्टॉक में है वह दिखाओ”।`
    : `Your search for ${e.query} has been restored. Say “show in stock” to check available options.`;
  e.lastReplyLanguage = e.language === "hi" ? "hi" : "en";
}
