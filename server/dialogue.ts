import type { Experience, LiveProduct } from "../shared/types.js";
import type { RecordData } from "./store.js";
import { catalog } from "./catalog.js";
import { commandText } from "../shared/commands.js";
import { refinement } from "./context.js";

type InfoKind = NonNullable<Experience["productInfo"]>["kind"];
export type ConversationIntent = InfoKind | "list" | "greeting" | "thanks" | "question";
type FactProduct = LiveProduct & { quantity?: number };
export type ProductContext = { key: string; products: FactProduct[]; source: "catalog" | "cart" | "previous" | "pending" };
const ordinals: Record<string, number> = {
  one: 1, first: 1, two: 2, second: 2, three: 3, third: 3,
  पहला: 1, पहले: 1, एक: 1, दूसरा: 2, दूसरे: 2, दो: 2, तीसरा: 3, तीसरे: 3, तीन: 3,
};
const clean = (text: string) => commandText(text).replace(/[०-९]/g, n => String(n.charCodeAt(0) - 0x966));
export function conversationIntent(text: string): ConversationIntent | undefined {
  const t = clean(text);
  if (refinement(text)) return undefined;
  if (/^(?:hi|hello|hey|good morning|good evening|namaste|नमस्ते|नमस्कार)(?: there| how are you)?$/.test(t) || /^how are you(?: doing)?$/.test(t)) return "greeting";
  if (/^(?:thanks|thank you|thank you so much|thanks a lot|धन्यवाद|शुक्रिया)(?: for (?:your )?help(?:ing)?)?$/.test(t)) return "thanks";
  if (/^(?:what (?:are (?:these|those)(?: items| products)?(?: on (?:my |the )?screen)?|am i (?:looking at|seeing)|(?:items|products|options) are (?:on (?:my |the )?screen|shown|these))|(?:read|describe|list|explain) (?:these|the displayed|the visible) (?:items|products|options))$/.test(t) ||
    /^(?:ये|यह) (?:कौन से (?:सामान|प्रोडक्ट|products)|क्या) हैं$|स्क्रीन पर (?:क्या|कौन से).*(?:हैं|है)$/.test(t)) return "list";
  if (/\bcompare\b|\bdifference between\b|\bwhich (?:one )?(?:is (?:cheaper|cheapest|less expensive)|costs less)\b|तुलना|फर्क|कौन सा सस्ता/.test(t)) return "compare";
  if (/\bingredients?\b|\bnutrition(?:al)?\b|\ballerg(?:y|ies|ens?)\b|\b(?:safe|suitable|healthy|benefits|vegan|vegetarian|sugar.free)\b/.test(t) &&
      !/^(?:search|find|show|i want|i need|add|order)\b/.test(t)) return "details";
  if (/^does .*\bcontain\b|^what (?:does .* do|is .* used for)$/.test(t)) return "details";
  if (/सामग्री|पोषण|एलर्जी|फायदे/.test(t)) return "details";
  if (/\b(?:price|cost)\b/.test(t) && !/^(?:sort|find|search|add|order)\b/.test(t) ||
      /^how much (?:is|does|for)\b/.test(t) || /कीमत|कितने (?:का|की|के)/.test(t)) return "price";
  if (/\b(?:pack size|what size|what is (?:its|the) (?:size|weight)|how big|how many (?:packs|packets|pieces).*(?:in|inside)|weight of)\b|पैक में कितने|कितने ग्राम|कितने मिलीलीटर/.test(t)) return "pack";
  if (/^(?:is|are)\b.*\b(?:available|in stock|out of stock)\b/.test(t) || /(?:क्या|यह|ये).*(?:उपलब्ध|स्टॉक).*(?:है|हैं)/.test(t)) return "availability";
  if (/\b(?:describe|description|tell me (?:more )?about|details (?:of|about)|explain)\b/.test(t) ||
      /^(?:what(?:'s| is) |what does .* mean)|^(?:tell me more|more details)$/.test(t) ||
      /के बारे में|इसका विवरण|इसे समझा|यह क्या है/.test(t)) return "describe";
  // Unrecognized questions must never fall through to SKU selection/addition.
  // Inventory discovery remains a shopping search.
  if (/^(?:what|why|how|which|is|are|does|do|क्या)\b/.test(t) &&
      !/^(?:do you have|what .*do you have)\b|क्या आपके पास/.test(t)) return "question";
  return undefined;
}

export function productContext(record: RecordData, e: Experience): ProductContext {
  const demo = (id: string, quantity?: number): FactProduct | undefined => {
    const p = catalog.find(p => p.id === id);
    return p ? { id: p.id, spinId: p.id, name: `${p.brand} ${p.name}`, pack: p.pack, price: p.price, available: p.stock > 0, quantity } : undefined;
  };
  let source: ProductContext["source"] = "catalog", products: FactProduct[] = [];
  if (e.pendingReorder) { source = "previous"; products = [e.pendingReorder.item]; }
  else if (e.view === "addresses" && e.pendingAddressAdd) { source = "pending"; products = [e.pendingAddressAdd.product]; }
  else if (e.view === "cart") {
    source = "cart";
    products = e.store === "swiggy" ? e.cart?.items ?? [] : record.state.cart.map(l => demo(l.productId, l.quantity)).filter((p): p is FactProduct => !!p);
  } else if (e.view === "catalog" && !e.homeAfterOrder) {
    const all = e.store === "swiggy" ? e.products : (record.state.options.length ? record.state.options : catalog.map(p => p.id)).map(id => demo(id)!).filter(Boolean);
    products = all.slice(e.page * 3, e.page * 3 + 3);
  }
  const key = JSON.stringify([e.store, e.view, source, e.page, e.query, e.demoQuery, e.address?.id, products.map(p => [p.id, p.pack])]);
  return { key, source, products };
}

function indexes(text: string) {
  const t = clean(text);
  const number = "(one|two|three|first|second|third|पहला|पहले|दूसरा|दूसरे|तीसरा|तीसरे|एक|दो|तीन|\\d+)";
  const marked = [...t.matchAll(new RegExp(`(?:\\b(?:item|product|option)(?: number)?|\\bnumber|नंबर|विकल्प)\\s+${number}(?=\\s|$|:)`, "g"))].map(m => ordinals[m[1]] ?? Number(m[1]));
  for (const [word, value] of Object.entries(ordinals).filter(([word]) => !["one", "two", "three", "एक", "दो", "तीन"].includes(word))) {
    if (` ${t} `.includes(` ${word} `)) marked.push(value);
  }
  if (/^(?:[1-9]\d*|one|two|three|एक|दो|तीन)$/.test(t)) marked.push(ordinals[t] ?? Number(t));
  return [...new Set(marked)];
}
const ignored = new Set(`please can could would you describe description explain tell me more about details of on my the a an this that it its these those item items product products option number first second third one two three what which is are does do cost price how much many packets pieces size pack weight in inside contains contain available stock out compare cheaper cheapest less expensive costs and with difference between to as for ingredients nutrition nutritional allergens allergy allergies benefits safe suitable healthy vegan vegetarian sugar free show i want know वाला वाले पहले पहला दूसरे दूसरा तीसरे तीसरा एक दो तीन नंबर विकल्प मुझे इस इसके इसका इसकी इसे यह ये है हैं क्या के की का बारे में बताओ बताइए बताएं विवरण समझाओ सामान प्रोडक्ट कीमत कितने ग्राम मिलीलीटर सामग्री पोषण एलर्जी फायदे तुलना फर्क`.split(/\s+/));
function namedProducts(text: string, products: FactProduct[]) {
  if (/^\d+$/.test(clean(text))) return undefined;
  const t = clean(text).replace(/\bwhat['’]s\b/g, "what is").replace(/\b(?:item|product|option|number)(?: number)?\s+(?:\d+|one|two|three|first|second|third)\b/g, "")
    .replace(/(?:नंबर|विकल्प)\s+\d+(?=\s|$)/g, "");
  const words = (t.match(/[\p{L}\p{M}\d]+/gu) ?? []).filter(w => !ignored.has(w));
  if (!words.length) return undefined;
  return products.filter(p => {
    const tokens: string[] = clean(`${p.name} ${p.pack}`).match(/[\p{L}\p{M}\d]+/gu) ?? [];
    return words.every(w => tokens.includes(w));
  });
}
export function infoFollowUp(text: string, e: Experience, context: ProductContext): InfoKind | undefined {
  const info = e.productInfo;
  if (!info?.awaitingChoice || info.context !== context.key || /\b(?:add|put|remove|change|search|find|order|buy)\b|जोड़|डाल|हटा/.test(clean(text))) return undefined;
  if (indexes(text).length || namedProducts(text, context.products)?.length) return info.kind;
  return undefined;
}
export function describedProductForAdd(text: string, e: Experience, context: ProductContext) {
  const info = e.productInfo;
  if (!/^(?:please )?(?:add|put) (?:it|that|this)(?: (?:to|in) (?:my |the )?(?:cart|basket))?(?: please)?$|^(?:इसे|वही) (?:जोड़|डाल) (?:दो|दीजिए)$/.test(clean(text))) return undefined;
  if (!info || info.awaitingChoice || info.context !== context.key || info.ids.length !== 1) return undefined;
  return context.products.find(p => p.id === info.ids[0]);
}
function facts(p: FactProduct, hindi: boolean, source: ProductContext["source"]) {
  const stock = source === "previous" ? (hindi ? "पिछली खरीद की जानकारी; अभी की उपलब्धता फिर जाँची जाएगी" : "Previous purchase; current availability will be rechecked")
    : p.available ? (hindi ? "मिली हुई जानकारी में उपलब्ध" : "Available in the returned listing") : (hindi ? "मिली हुई जानकारी में स्टॉक में नहीं" : "Out of stock in the returned listing");
  return hindi
    ? `${p.name}। पैक: ${p.pack || "साइज़ नहीं मिला"}। ${source === "cart" ? "टोकरी में दी गई राशि" : "दी गई कीमत"}: ${p.price} रुपये। ${p.quantity !== undefined ? `पैक की संख्या: ${p.quantity}। ` : ""}${stock}।`
    : `${p.name}. Pack: ${p.pack || "size not supplied"}. ${source === "cart" ? "Basket-listed amount" : "Listed price"}: ₹${p.price}. ${p.quantity !== undefined ? `Quantity: ${p.quantity} packs. ` : ""}${stock}.`;
}
export function conversationReply(intent: ConversationIntent, text: string, e: Experience, context: ProductContext): string {
  const hi = e.language.split("-")[0] === "hi";
  if (intent === "greeting") return hi ? "नमस्ते! बताइए क्या चाहिए। आप सामने के सामान के बारे में भी पूछ सकते हैं।" : "Hello! What would you like? You can also ask about the products on screen.";
  if (intent === "thanks") return hi ? "आपका स्वागत है! जब तैयार हों, अगली बात बताइए।" : "You're welcome! Tell me what you'd like next.";
  if (intent === "question") return hi
    ? "मैं सामान खोजने, सामने के विकल्प समझाने, कीमत और पैक बताने में मदद कर सकता हूँ। किस सामान या काम के बारे में पूछ रहे हैं?"
    : "I can help you find groceries, explain the shown options, compare prices and packs, or change settings. Which product or task do you mean?";
  const { products } = context;
  if (!products.length) return hi ? "यहाँ अभी कोई सामान दिख नहीं रहा। पहले सामान खोजें या टोकरी खोलें।" : "There aren't any products shown here yet. Search for an item or open your basket first.";
  if (intent === "list") return (hi ? "सामने ये सामान हैं: " : "These are the shown items: ") +
    products.map((p, i) => `${i + 1}: ${facts(p, hi, context.source)}`).join(" ") +
    (hi ? " किसी का विवरण सुनने के लिए उसका नंबर और “इसके बारे में बताइए” कहें।" : ' Say “describe item one”, or name the item you want to hear about.');
  const selectedIndexes = indexes(text);
  const propertyOfPronoun = intent === "details" && /^(?:does|is|are) (?:it|this|that|this product)\b/.test(clean(text));
  const named = propertyOfPronoun ? undefined : namedProducts(text, products);
  let targets: FactProduct[] = [];
  if (selectedIndexes.length) {
    targets = selectedIndexes.map(i => products[i - 1]).filter(Boolean);
    if (targets.length !== selectedIndexes.length || (named && targets.some(p => !named.some(n => n.id === p.id)))) targets = [];
  } else if (named) targets = named;
  else if (intent === "compare") targets = products;
  else if (e.productInfo?.context === context.key && !e.productInfo.awaitingChoice && e.productInfo.ids.length === 1) {
    targets = products.filter(p => e.productInfo!.ids.includes(p.id));
  } else if (products.length === 1) targets = products;
  if (!targets.length || (intent !== "compare" && targets.length !== 1) || (intent === "compare" && targets.length < 2)) {
    e.productInfo = { context: context.key, ids: products.map(p => p.id), kind: intent, awaitingChoice: true };
    return (hi ? "किस सामान के बारे में बताऊँ? " : "Which product should I explain? ") +
      products.map((p, i) => `${i + 1}: ${p.name}, ${p.pack}`).join("; ") +
      (hi ? "। नंबर या पूरा नाम बोलें।" : ". Say its number or full name.");
  }
  e.productInfo = { context: context.key, ids: targets.map(p => p.id), kind: intent, awaitingChoice: false };
  let reply = targets.map(p => facts(p, hi, context.source)).join(" ");
  if (intent === "compare" && context.source === "catalog") {
    const lowest = Math.min(...targets.map(p => p.price));
    const names = targets.filter(p => p.price === lowest).map(p => `${p.name}, ${p.pack}`).join("; ");
    reply += hi ? ` इन विकल्पों में सबसे कम दी गई कीमत: ${names}, ${lowest} रुपये।` : `Lowest listed price among these: ${names}, ₹${lowest}.`;
  }
  if (intent === "describe" || intent === "details") reply += hi
    ? " विस्तृत विवरण, सामग्री और इस्तेमाल के निर्देश इस जानकारी में नहीं मिले हैं। उन्हें पैक के लेबल पर जाँचें।"
    : "A fuller description, ingredients and usage instructions weren't supplied in this listing. Check the package label for those details.";
  return reply;
}
