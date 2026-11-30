import { randomUUID } from "node:crypto";
import type { CompletedOrder, Experience, TurnResult, LiveProduct } from "../shared/types.js";
import { english } from "../shared/labels.js";
import { catalog, search } from "./catalog.js";
import { add, apply, localCommand, parse } from "./engine.js";
import { interpret, llmConfig } from "./llm.js";
import { labelsFor, normalize, requestedLanguage, inputScriptLanguage, resolveLiveSelection, resolveRemovals, translateReply, type SelectionResolution } from "./language.js";
import type { RecordData } from "./store.js";
import * as swiggy from "./swiggy.js";
import { filterProducts, liveQuantity, productMatches, recoverSearch, refinement, searchTerms, unresolvedReference, contextualProductSearch } from "./context.js";
import { removalRequest, negatedRemoval, removalOutcomes, removalSummary } from "./removal.js";
import { hindiAddresses, hindiBasket, hindiCatalog } from "./presentation.js";
import { addressChoice, addressChangeRequest, addressNavigation, addressInput } from "./addresses.js";
import { completeOrderRequest, completionReference, negatedCompletion, recentItem, repeatCategory, reorderNo, reorderPrompt, reorderYes, saveCompletedOrder } from "./shopping-memory.js";
import { basicCommand, commandText, hindiControlReply } from "../shared/commands.js";
import { orderQuestion, answerOrderQuestion } from "./order-history.js";
import { numberedSelection } from "./selection.js";
import { conversationIntent, conversationReply, productContext, infoFollowUp, describedProductForAdd } from "./dialogue.js";

type Commerce = Pick<typeof swiggy, "connected" | "addresses" | "liveSearch" | "liveCart" | "updateLiveCart"> & Partial<Pick<typeof swiggy, "removeLiveItems" | "clearLiveCart">>;

export const PAGE_SIZE = 3;
export const initialExperience = (): Experience => ({
  store: "demo", view: "catalog", language: "en", page: 0, products: [], cart: null,
  addresses: [], address: null, query: "", lastReply: "", lastReplyLanguage: "en",
});
export function demoProducts(record: RecordData) {
  if (record.experience?.homeAfterOrder) return [];
  return record.state.options.length ? record.state.options.map(id => catalog.find(p => p.id === id)!).filter(Boolean) : catalog;
}
const optionNumber = (text: string) => {
  const match = text.match(/^(?:(?:add|choose|select|remove)\s+)?(?:(?:option|number|item|the)\s+)?(first|second|third|1|2|3)(?:\s+one)?(?:\s+(?:please|to (?:my )?(?:cart|basket)))?$/i);
  if (!match) return undefined;
  return ({ first: 1, second: 2, third: 3 } as Record<string, number>)[match[1].toLowerCase()] || Number(match[1]);
};
function listing(record: RecordData, e: Experience) {
  const products = (e.store === "demo" ? demoProducts(record) : e.products).slice(e.page * PAGE_SIZE, (e.page + 1) * PAGE_SIZE);
  if (!products.length) return e.store === "swiggy" && e.query
    ? `I couldn't find ${e.searchFilters?.inStockOnly ? "any in-stock options" : "any options"} for ${e.query} in Swiggy's returned results at this address. I'm keeping this search. Say “search again” to recheck, or name a different product.`
    : "No products found. What would you like to search for?";
  return products.map((p, i) => `${i + 1}: ${"brand" in p ? p.brand + " " : ""}${p.name}, ${p.pack}, ${p.price} rupees${"available" in p && !p.available ? ", out of stock" : ""}.`).join(" ") + " Say the option number to add it, or “next” for more.";
}
async function ensureAddress(sid: string, e: Experience, commerce: Commerce): Promise<string | null> {
  if (e.address) return null;
  e.addresses = await commerce.addresses(sid);
  if (!e.addresses.length) return "No saved Swiggy addresses were returned. Add an address in Swiggy, then reconnect.";
  if (e.addresses.length === 1) { e.address = e.addresses[0]; return null; }
  e.view = "addresses";
  return addressList(e);
}
function addressList(e: Experience) {
  if (!e.addresses.length) return "No saved Swiggy addresses were returned. Add an address in Swiggy, then say “change my address” to load the choices again.";
  const pending = e.pendingAddressAdd;
  return `${pending ? `I'll continue with ${pending.quantity} × ${pending.product.name}, ${pending.product.pack}, after you choose. Your choice will also set the delivery address for the existing basket; availability and prices may change. Say “cancel” to stop. ` : ""}Which delivery address should I use? ${e.addresses.map((a, i) => `${i + 1}: ${a.label}, ${a.address}.`).join(" ")} Say the address name or number.`;
}
async function selectAddress(sid: string, e: Experience, record: RecordData, text: string, commerce: Commerce) {
  const selected = addressChoice(text, e.addresses);
  if (!selected) return `I couldn't identify one saved address. Please say its option number or unique address details. ${addressList(e)}`;
  e.address = selected;
  // Products from another location must not remain selectable after changing it.
  e.products = []; e.allProducts = []; e.page = 0;
  const pending = e.pendingAddressAdd;
  if (!pending) return searchLive(sid, e, record, e.query || "daily essentials", commerce, true);
  // Refresh at the chosen address; never silently substitute a different SKU.
  let products: LiveProduct[];
  try {
    products = await commerce.liveSearch(sid, pending.product.name, e.address.id);
  } catch {
    e.view = "addresses";
    return `I couldn't check availability for ${e.address.label}. Nothing was added. Please choose the address again to retry. ${addressList(e)}`;
  }
  e.allProducts = products; e.products = filterProducts(products, e); e.page = 0;
  const product = products.find(p => p.id === pending.product.id);
  if (!product?.available) {
    e.pendingAddressAdd = undefined; e.pendingSelection = undefined; e.view = "catalog";
    return `${pending.product.name}, ${pending.product.pack}, isn't available in the returned results for ${e.address.label}. Nothing was added. ${listing(record, e)}`;
  }
  // Consume before the write: a timeout must not leave an automatic retry armed.
  e.pendingAddressAdd = undefined;
  e.view = "cart";
  e.cart = await commerce.updateLiveCart(sid, product, pending.quantity, e.address.id, pending.replace, true);
  e.pendingSelection = undefined;
  return `Swiggy returned your updated basket for ${e.address.label}, after the request for ${product.name}, ${product.pack}. ${liveSummary(e)}`;
}
async function searchLive(sid: string, e: Experience, record: RecordData, query: string, commerce: Commerce, preserveFilters = false) {
  // Starting a new browsing task cannot leave an earlier addition armed.
  e.pendingAddressAdd = undefined;
  e.pendingReorder = undefined; e.homeAfterOrder = false;
  const nextQuery = searchTerms(query) || "daily essentials";
  // A new search belongs on the catalog even if the provider fails. Retain
  // its query for "search again", without showing selectable old products.
  if (nextQuery !== e.query) { e.products = []; e.allProducts = []; }
  e.query = nextQuery; e.view = "catalog"; e.page = 0;
  e.pendingSelection = undefined;
  if (!preserveFilters) e.searchFilters = undefined;
  const clarification = await ensureAddress(sid, e, commerce);
  if (clarification) {
    e.query = nextQuery;
    e.products = []; e.allProducts = [];
    if (!preserveFilters) e.searchFilters = undefined;
    return clarification;
  }
  const products = await commerce.liveSearch(sid, nextQuery, e.address!.id);
  e.query = nextQuery;
  e.pendingSelection = undefined;
  if (!preserveFilters) e.searchFilters = undefined;
  if (/\bplain (?:curd|yogurt)\b/.test(nextQuery)) {
    e.searchFilters = { inStockOnly: false, priceAscending: false, ...e.searchFilters,
      plainDairy: /\bcurd\b/.test(nextQuery) ? "curd" : "yogurt" };
  }
  e.allProducts = products;
  e.products = filterProducts(products, e);
  e.page = 0; e.view = "catalog";
  return `${e.products.length ? `Here are some options for your ${e.address!.label} address. ` : ""}${listing(record, e)}`;
}
function liveSummary(e: Experience, all = false) {
  if (!e.cart?.items.length) return "Your Swiggy basket is empty.";
  return `Here's your basket. ${(all ? e.cart.items : e.cart.items.slice(0, 3)).map((p, i) => `${i + 1}: ${p.quantity} packs of ${p.name}, ${p.pack}`).join(". ")}. ${!all && e.cart.items.length > 3 ? `There are ${e.cart.items.length - 3} more items. Say “read entire basket” to hear them all. ` : ""}${e.cart.total ? `The total is ${e.cart.total}.` : "I'm still waiting for Swiggy's total."} ${e.cart.warning || ""} No order has been placed.`;
}
export async function turn(sid: string, record: RecordData, text: string, fromControl = false, preferredLanguage?: string, commerce: Commerce = swiggy): Promise<TurnResult> {
  const e = record.experience ??= initialExperience();
  recoverSearch(record);
  let reply = "";
  let effect: TurnResult["effect"];
  let warning: string | undefined;
  let responseLanguage = e.language;
  let localizedReply = false;
  let completion: CompletedOrder | undefined;
  const previousDemoOrder = record.state.orders[0]?.id;
  try {
    const demoCheckout = e.store === "demo" && /^(?:checkout|check out)$/i.test(text.trim());
    let completeRequested = completeOrderRequest(text) && !demoCheckout;
    const directLanguage = requestedLanguage(text);
    const changeAddress = addressChangeRequest(text);
    const directOrderQuestion = orderQuestion(text, e);
    const contextualQuery = contextualProductSearch(text, e.store === "swiggy" ? e.query : e.demoQuery || "");
    const directAddress = e.store === "swiggy" && e.view === "addresses" && !directLanguage && !changeAddress ? addressChoice(text, e.addresses) : undefined;
    const context = productContext(record, e);
    const directControl = !e.pendingReorder && /^(?:no(?: thanks)?|नहीं)$/.test(commandText(text))
      ? "cancel" : directAddress && commandText(text) === "home" ? undefined : basicCommand(text);
    const directDescribedAdd = describedProductForAdd(text, e, context);
    const directNumberedSelection = (e.view === "catalog" || e.view === "cart") ? numberedSelection(text) : undefined;
    const directConversation = !contextualQuery && (conversationIntent(text) ??
      (!fromControl && !directLanguage && !changeAddress && !directControl ? infoFollowUp(text, e, context) : undefined));
    const directCategory = repeatCategory(text);
    const directMemory = (e.pendingReorder && (reorderYes(text) || reorderNo(text))) ||
      (directCategory && recentItem(e, directCategory));
    const normalized = directLanguage
      ? { english: "change language", language: directLanguage }
      : changeAddress
      ? { english: "change address", language: /[\u0900-\u097f]/.test(text) ? "hi" : preferredLanguage || e.language }
      : directOrderQuestion
      ? { english: text, language: /[\u0900-\u097f]/.test(text) ? "hi" : preferredLanguage || e.language }
      : directControl || directConversation
      ? { english: directControl || text, language: /[\u0900-\u097f]/.test(text) ? "hi" : preferredLanguage || e.language }
      : directNumberedSelection
      ? { english: `add option ${directNumberedSelection.index}`, language: /[\u0900-\u097f]/.test(text) ? "hi" : preferredLanguage || e.language }
      : completeRequested || directMemory || directDescribedAdd
      ? { english: text, language: /[\u0900-\u097f]/.test(text) ? "hi" : preferredLanguage || e.language }
      : e.store === "swiggy" && e.view === "addresses"
      ? { english: addressInput(text), language: /[\u0900-\u097f]/.test(text) ? "hi" : preferredLanguage || e.language }
      : await normalize(text, preferredLanguage || e.language, fromControl, JSON.stringify({
      view: e.view, store: e.store,
      searchQuery: e.store === "swiggy" ? e.query : e.demoQuery,
      filters: e.searchFilters, page: e.page + 1,
       pendingSelection: e.pendingSelection,
       pendingReorder: e.pendingReorder,
       selectedOrderId: e.selectedOrderId,
       savedOrders: e.orderHistory?.map(o => ({ id: o.id, createdAt: o.createdAt })),
       addresses: e.view === "addresses" ? e.addresses.map((a, i) => ({ option: i + 1, label: a.label })) : undefined,
      displayedProducts: (e.store === "swiggy" ? e.products : demoProducts(record)).slice(e.page * PAGE_SIZE, (e.page + 1) * PAGE_SIZE).map((p, i) => ({
        option: i + 1, name: p.name, pack: p.pack, price: p.price, available: "available" in p ? p.available : p.stock > 0,
      })),
      recentConversation: record.state.messages.slice(-8).map(m => ({ role: m.role, text: m.text.slice(0, 1200) })),
      cart: e.store === "demo" ? record.state.cart.map(l => ({ name: catalog.find(p => p.id === l.productId)?.name, quantity: l.quantity })) : e.cart?.items.map(p => ({ name: p.name, quantity: p.quantity })),
    }));
    const normalizedLanguage = requestedLanguage(normalized.english);
    // Natural-language interpretation can identify completion too. Never let a
    // translation discard an original negation or an unresolved mixed request.
    completeRequested ||= !demoCheckout && !negatedCompletion(text) &&
      !/\b(?:add|remove|delete|change|replace|update|before|after|if|how|why|when)\b|जोड़|हटा|बदल/.test(text.toLowerCase()) &&
      completeOrderRequest(normalized.english);
    e.language = normalizedLanguage || (normalized.english === "change language" ? normalized.language
      : (!fromControl && inputScriptLanguage(text, e.language)) || preferredLanguage || normalized.language);
    const control = directControl || (!directAddress ? basicCommand(normalized.english) : undefined);
    const t = normalizedLanguage ? "change language" : addressChangeRequest(normalized.english) ? "change address" : control || normalized.english.toLowerCase().replace(/[.!?,]/g, "").trim();
    const conversational = !completeRequested && (directConversation || conversationIntent(normalized.english));
    const historyQuestion = !completeRequested && (directOrderQuestion || orderQuestion(normalized.english, e));
    const rawAdd = /\b(?:add|put|choose|select)\b|डाल|जोड़|daal|jod/i.test(text);
    const isConnected = await commerce.connected(sid);
    const followUp = refinement(t);
    const category = repeatCategory(text) ?? repeatCategory(t);
    const previousItem = category ? recentItem(e, category) : undefined;

    if (t === "change language") {
      const hi = e.language.split("-")[0] === "hi";
      reply = e.store === "swiggy" && e.view === "addresses" ? (hi ? hindiAddresses(e) : addressList(e))
        : hi ? "अब मैं हिंदी में जवाब दूँगा। बताइए, आगे क्या करना है?" : e.language === "en" ? "I'll reply in English. What would you like to do next?" : "I'll reply in your chosen language. What would you like to do next?";
      localizedReply = ["en", "hi"].includes(e.language.split("-")[0]);
      e.homeAfterOrder = false;
      effect = "language";
    } else if (historyQuestion && !changeAddress) {
      reply = answerOrderQuestion(e, historyQuestion);
      localizedReply = ["en", "hi"].includes(e.language.split("-")[0]);
    } else if (conversational && !control && !changeAddress) {
      reply = conversationReply(conversational, directConversation ? text : normalized.english, e, context);
      localizedReply = ["en", "hi"].includes(e.language.split("-")[0]);
      e.homeAfterOrder = false;
    } else if (t === "cancel") {
      e.pendingAddressAdd = undefined; e.pendingReorder = undefined; e.pendingSelection = undefined; e.productInfo = undefined;
      if (e.view === "addresses") e.view = "catalog";
      if (e.store === "demo") apply(record.state, { action: "cancel" });
      reply = e.language.split("-")[0] === "hi" ? "अभी का अनुरोध रद्द कर दिया। आपकी टोकरी सेव है।" : "Cancelled the current request. Your basket is saved.";
      localizedReply = ["en", "hi"].includes(e.language.split("-")[0]);
    } else if (completeRequested) {
      e.pendingReorder = undefined;
      e.pendingAddressAdd = undefined; e.pendingSelection = undefined;
      if (e.store === "demo") {
        if (!record.state.cart.length) reply = "Your basket is empty. What would you like to add?";
        else { apply(record.state, { action: "checkout" }); reply = apply(record.state, { action: "confirm" }); }
      } else if (!isConnected) reply = "Connect Swiggy to complete this simulation and empty your basket.";
      else {
        e.cart = await commerce.liveCart(sid); e.view = "cart";
        if (!e.cart.items.length) reply = "Your Swiggy basket is empty. What would you like to add?";
        else {
          // Reuse the selected address only when the freshly-read basket agrees;
          // avoid another MCP session just to rediscover the same saved address.
          const address = e.address && swiggy.sameAddress(e.address.id, e.cart.addressId ?? "")
            ? e.address
            : (await commerce.addresses(sid)).find(a => swiggy.sameAddress(a.id, e.cart!.addressId ?? ""));
          if (!address) reply = "I couldn't identify your basket's saved delivery address. Say “change address” to select it, then ask to complete your order again.";
          else {
            if (!commerce.clearLiveCart) throw new Error("Simulated completion is unavailable. Your basket hasn't been cleared.");
            const result = await commerce.clearLiveCart(sid, address.id);
            e.cart = result.after; e.address = address;
            if (result.after.items.length) {
              reply = `Swiggy still returned items after the clear request. I haven't marked the simulation complete. ${liveSummary(e)}`;
              warning = reply;
            } else if (!result.before.items.length) reply = "Your basket was already empty. No new simulated order was saved.";
            else {
              completion = { id: `VS-${randomUUID().slice(0, 8).toUpperCase()}`, createdAt: new Date().toISOString(),
                store: "swiggy", simulated: true, address: structuredClone(address),
                items: structuredClone(result.before.items), total: result.before.total };
              saveCompletedOrder(e, completion);
            }
          }
        }
      }
    } else if (!demoCheckout && (completionReference(text) || completionReference(normalized.english))) {
      reply = e.language.split("-")[0] === "hi"
        ? "ऑर्डर पूरा नहीं किया है। क्या आप टोकरी के मौजूदा सामान का डेमो ऑर्डर पूरा करना चाहते हैं, या पहले कुछ बदलना है?"
        : "I haven't completed the order. Would you like to complete the simulated order with the items currently in your basket, or change something first?";
      localizedReply = ["en", "hi"].includes(e.language.split("-")[0]);
    } else if (t === "change address") {
      if (e.store !== "swiggy") reply = "Demo Store uses a sample address. Switch to Instamart to choose from your saved Swiggy addresses.";
      else if (!isConnected) reply = "Connect Swiggy to choose from your saved delivery addresses.";
      else { e.addresses = await commerce.addresses(sid); e.view = "addresses"; reply = addressList(e); }
    } else if (/^(?:my orders|show (?:my )?orders|order history|show order history)$/.test(t)) {
      reply = answerOrderQuestion(e, { scope: "all", field: "summary" });
      localizedReply = ["en", "hi"].includes(e.language.split("-")[0]);
    } else if (e.pendingReorder && (reorderYes(text) || reorderYes(t))) {
      const pending = e.pendingReorder;
      e.pendingReorder = undefined;
      if (e.store === "demo") {
        reply = add(record.state, pending.item.id, pending.item.quantity);
        e.view = "cart"; e.homeAfterOrder = false;
      } else if (!isConnected) reply = "Reconnect Swiggy, then ask for the item again.";
      else {
        e.pendingAddressAdd = { product: pending.item, quantity: pending.item.quantity, replace: false };
        const clarification = await ensureAddress(sid, e, commerce);
        if (clarification) reply = clarification;
        else {
          const products = await commerce.liveSearch(sid, pending.item.name, e.address!.id);
          const product = products.find(p => p.id === pending.item.id);
          e.products = products; e.allProducts = products; e.page = 0; e.query = pending.query; e.homeAfterOrder = false;
          if (!product?.available) {
            e.pendingAddressAdd = undefined; e.view = "catalog";
            reply = `Your previous ${pending.item.name}, ${pending.item.pack}, isn't available in these results. Nothing was added. ${listing(record, e)}`;
          } else {
            e.cart = await commerce.updateLiveCart(sid, product, pending.item.quantity, e.address!.id);
            e.pendingAddressAdd = undefined; e.view = "cart";
            reply = `Swiggy returned your updated basket for ${product.name}, ${product.pack}. ${liveSummary(e)}`;
          }
        }
      }
    } else if (e.pendingReorder && !control && (reorderNo(text) || reorderNo(t) || !addressNavigation(t))) {
      const query = reorderNo(text) || reorderNo(t) ? e.pendingReorder.query : searchTerms(t.replace(/^no\s+/, ""));
      e.pendingReorder = undefined; e.homeAfterOrder = false;
      if (e.store === "swiggy") reply = isConnected ? await searchLive(sid, e, record, query, commerce) : "Connect Swiggy to search for alternatives.";
      else { reply = apply(record.state, { action: "search", query }); e.view = "catalog"; }
    } else if (previousItem && !e.pendingReorder && !e.pendingAddressAdd && e.view !== "addresses") {
      e.pendingReorder = { item: previousItem, query: category! };
      e.view = "catalog"; e.products = []; e.allProducts = [];
      e.searchFilters = undefined; e.query = category!; e.homeAfterOrder = false;
      reply = reorderPrompt(previousItem, e.language.split("-")[0] === "hi");
      localizedReply = ["en", "hi"].includes(e.language.split("-")[0]);
    } else if ((e.pendingAddressAdd || e.view === "addresses") && /^(cancel|cancel that|never mind|nevermind)$/.test(t)) {
      e.pendingAddressAdd = undefined; e.view = "catalog";
      reply = "Cancelled. Nothing was added.";
    } else if (e.store === "swiggy" && e.view === "addresses" && !control && (directAddress || !addressNavigation(t))) {
      reply = isConnected ? await selectAddress(sid, e, record, directAddress ? text : t, commerce) : "Reconnect Swiggy, then choose your delivery address to continue.";
    } else if (e.store === "swiggy" && (removalRequest(text) || removalRequest(t))) {
      e.pendingAddressAdd = undefined;
      // Operation is determined from the original utterance before any product
      // selection path. A translated "add" can never override original "remove".
      if (!isConnected) reply = "Connect Swiggy to read and change your basket.";
      else if (negatedRemoval(text)) reply = "I haven't changed your basket.";
      else {
        e.cart = await commerce.liveCart(sid); e.view = "cart";
        const ids = await resolveRemovals(text, e.cart.items);
        if (!ids?.length) reply = "Which basket items should I remove? Please name each item and its pack size. I haven't changed your basket.";
        else {
          const clarification = await ensureAddress(sid, e, commerce);
          if (clarification) reply = clarification;
          else {
            if (!commerce.removeLiveItems) throw new Error("Basket removal is unavailable. Your basket has not been changed.");
            const before = e.cart;
            e.cart = await commerce.removeLiveItems(sid, ids, e.address!.id);
            e.cart.removal ??= removalOutcomes(before, e.cart, ids);
            e.pendingSelection = undefined;
            reply = removalSummary(e.cart, e.language);
            // Removal facts and partial-success status are not paraphrased by
            // the model in English/Hindi. Provider product names stay exact.
            localizedReply = ["en", "hi"].includes(e.language.split("-")[0]);
          }
        }
      }
    } else if (/^(stop|quiet|pause)$/.test(t)) {
      reply = "Stopped. Ready for your next request."; effect = "stop";
    } else if (/^(repeat|repeat that|say that again|read reply)$/.test(t)) {
      // Reuse exact localized text; don't translate an already translated reply.
      return { state: record.state, experience: e, reply: e.lastReply || "What would you like?", language: e.lastReplyLanguage, labels: await labelsFor(e.language).catch(() => english), swiggyConnected: isConnected };
    } else if (/^(speak slower|slow down|slower)$/.test(t)) {
      reply = "I'll speak more slowly."; effect = "slower";
    } else if (/^(smaller text|normal text|reduce text size)$/.test(t)) {
      reply = "Text is back to its usual size."; effect = "smaller";
    } else if (/^(normal contrast|turn off high contrast)$/.test(t)) {
      reply = "The usual colors are back."; effect = "normalContrast";
    } else if (/^(normal speed|speak faster)$/.test(t)) {
      reply = "I'll return to my usual pace."; effect = "normalSpeed";
    } else if (/^(enable auto send|turn on auto send)$/.test(t)) {
      reply = "I'll send your words automatically after you pause."; effect = "autoSendOn";
    } else if (/^(disable auto send|turn off auto send)$/.test(t)) {
      reply = "Automatic sending is off. Press Enter or use Send when you're ready."; effect = "autoSendOff";
    } else if (/^(larger text|large text|bigger text|increase text size)$/.test(t)) {
      reply = "Larger text is on."; effect = "larger";
    } else if (/^(high contrast|more contrast|increase contrast)$/.test(t)) {
      reply = "High contrast is on."; effect = "contrast";
    } else if (/^(mute|mute voice|turn off spoken replies)$/.test(t)) {
      reply = "Spoken replies are off. Text and screen-reader announcements are still available."; effect = "mute";
    } else if (/^(unmute|turn on spoken replies)$/.test(t)) {
      reply = "Spoken replies are on."; effect = "unmute";
    } else if (/^(?:open |show )?(?:settings|preferences)$/.test(t)) {
      e.view = "settings"; reply = "Settings are open. You can say “speak Hindi”, “speak English”, “speak slower”, or “go back”.";
    } else if (/^(?:help|what can i say)$/.test(t)) {
      reply = e.language.split("-")[0] === "hi"
        ? "सामान का नाम बोलकर खोजें। “पहले सामान के बारे में बताइए”, “इसकी कीमत क्या है”, “मेरी टोकरी दिखाओ”, “पता बदलें” या “अंग्रेजी में बोलो” कहें। जोड़ने के लिए “पहला वाला जोड़ो” कहें।"
        : 'Ask for groceries, “describe item one”, “how much is it?”, “compare the first and second”, “show my basket”, “change my address”, or “change language to English”. To add a product, say “add option one”.';
      localizedReply = ["en", "hi"].includes(e.language.split("-")[0]);
    } else if (/^(?:connect (?:swiggy|instamart))$/.test(t)) {
      e.pendingReorder = undefined;
      e.store = "swiggy"; e.view = "catalog";
      if (!isConnected) { reply = "Opening Swiggy sign-in. Complete the phone and OTP step, then I'll show your live products."; effect = "connect"; }
      else reply = await searchLive(sid, e, record, e.query || "daily essentials", commerce, true);
    } else if (/^(?:(?:switch to|use|open) )?(swiggy|instamart)$/.test(t)) {
      e.pendingReorder = undefined;
      e.store = "swiggy"; e.view = "catalog"; e.page = 0;
      reply = isConnected ? (e.products.length || e.allProducts?.length ? listing(record, e) : await searchLive(sid, e, record, e.query || "daily essentials", commerce, true)) : "Instamart is selected. Say “connect Swiggy” to sign in and see live products. Demo products are not shown here.";
    } else if (/^(?:(?:switch to|use|open) )?demo(?: store)?$/.test(t)) {
      e.pendingReorder = undefined;
      e.pendingAddressAdd = undefined;
      e.store = "demo"; e.view = "catalog"; e.page = 0;
      reply = `Demo Store selected. These are sample products. ${listing(record, e)}`;
    } else if (/^(?:go back|back|home|show products|show catalog|browse|start search|start shopping|close|close basket|close settings)$/.test(t)) {
      e.pendingReorder = undefined;
      e.pendingAddressAdd = undefined;
      e.view = "catalog";
      reply = e.store === "swiggy" && !isConnected ? "Say “connect Swiggy” to browse live products." : listing(record, e);
    } else if (followUp && e.store === "swiggy" && e.view !== "addresses") {
      if (!e.query) {
        reply = "Which product should I look for? I need a product name before I can refine the results.";
      } else if (!isConnected) {
        reply = `We're looking for ${e.query}. Reconnect Swiggy to check its availability.`;
      } else {
        e.searchFilters ??= { inStockOnly: false, priceAscending: false };
        e.pendingSelection = undefined;
        e.allProducts ??= [...e.products];
        if (followUp === "stock") e.searchFilters.inStockOnly = true;
        if (followUp === "cheaper") e.searchFilters.priceAscending = true;
        if (followUp === "all") e.searchFilters = { ...e.searchFilters, inStockOnly: false, priceAscending: false };
        e.products = filterProducts(e.allProducts, e);
        e.page = 0; e.view = "catalog";
        if (followUp === "refresh" || followUp === "alternatives" || (followUp === "stock" && !e.products.length)) {
          reply = await searchLive(sid, e, record, e.query, commerce, true);
        } else {
          reply = `${followUp === "stock" ? "Showing in-stock" : followUp === "cheaper" ? "Showing the lowest-priced" : "Showing all"} options for ${e.query}. ${listing(record, e)}`;
        }
      }
    } else if (t === "clarify reference" && !(e.store === "swiggy" && (rawAdd || e.pendingSelection))) {
      reply = "Which product do you mean? Say its option number or name. I'll keep the current search.";
    } else if (/^(?:next|more|next page|more products|previous|previous page)$/.test(t)) {
      const total = e.store === "demo" ? demoProducts(record).length : e.products.length;
      e.page = Math.min(Math.max(0, Math.ceil(total / PAGE_SIZE) - 1), Math.max(0, e.page + (t.startsWith("previous") ? -1 : 1)));
      e.view = "catalog"; reply = listing(record, e);
    } else if (e.store === "swiggy") {
      if (!isConnected) {
        reply = "Connect Swiggy first to browse and add real Instamart products. Say “connect Swiggy”, or “switch to demo”.";
      } else if (/checkout|confirm|place.*order|pay/.test(t)) {
        e.view = "cart"; reply = "You can browse and update your real Instamart basket here. Checkout and payment aren't enabled. Open Swiggy when you're ready to order.";
      } else if (/^(?:(?:show|read|open|view) (?:me |my |the |entire )?)?(?:cart|basket)$/.test(t) || /^(total|how much)$/.test(t)) {
        e.cart = await commerce.liveCart(sid); e.view = "cart"; reply = liveSummary(e, t.includes("entire"));
      } else if (/^(?:search for|find|browse)\s+/.test(t)) {
        e.pendingAddressAdd = undefined;
        reply = await searchLive(sid, e, record, searchTerms(t), commerce);
      } else {
        const index = directNumberedSelection?.index ?? optionNumber(t);
        const products = e.view === "cart" ? e.cart?.items ?? [] : e.products.slice(e.page * PAGE_SIZE, (e.page + 1) * PAGE_SIZE);
        const referringToChoices = e.pendingSelection && /\b(?:the one|one which|one that|one with)\b/i.test(text);
        const selectionProducts = filterProducts(e.allProducts ?? e.products, e)
          .filter(p => !referringToChoices || e.pendingSelection!.productIds.includes(p.id));
        let resolution: SelectionResolution | undefined;
        const described = describedProductForAdd(text, e, productContext(record, e));
        const config = llmConfig();
        if (!directNumberedSelection && !described && !fromControl && config.configured && config.provider !== "demo" &&
          (rawAdd || e.pendingSelection) && !/^(?:remove|delete|change|update|make)\b/.test(t)) {
          resolution = await resolveLiveSelection(text, selectionProducts, products.map(p => p.id), record.state.messages, e.pendingSelection?.quantity);
        }
        let product: LiveProduct | undefined = described || (index !== undefined ? products[index - 1] : undefined);
        if (!product) {
          const exactMatches = products.filter(p => t === p.name.toLowerCase() ||
            (/^(?:please )?(?:add|choose|select|get|remove|delete|change|update|make)\b/.test(t) && t.includes(p.name.toLowerCase())));
          if (exactMatches.length === 1) product = exactMatches[0];
        }
        const partialMatches = /^(?:please )?(?:add|choose|select|get)\b/.test(t) ? productMatches(t, products) : [];
        if (!product && partialMatches.length === 1) product = partialMatches[0];
        if (!product && /^(remove|change|update|make)/.test(t)) {
          const words = t.replace(/\b(remove|change|update|make|to|the|my|one|two|three|\d+|packs?)\b/g, "").trim().split(/\s+/).filter(Boolean);
          const matching = (e.cart?.items ?? []).filter(p => words.length && words.every(w => p.name.toLowerCase().includes(w)));
          if (matching.length === 1) product = matching[0];
        }
        if (resolution) product = resolution.action === "select" ? selectionProducts.find(p => p.id === resolution.productId) : undefined;
        if (resolution?.action === "new_search" && resolution.searchQuery) {
          reply = await searchLive(sid, e, record, resolution.searchQuery, commerce);
        } else if (resolution?.action === "none") {
          reply = "I haven't changed your basket. To add a product, say its option number and pack size.";
        } else if (resolution?.action === "clarify" || (!resolution && !product && partialMatches.length > 1)) {
          const candidates = resolution ? selectionProducts.filter(p => resolution.candidateIds.includes(p.id)) : partialMatches;
          if (candidates.length) {
            e.allProducts ??= [...e.products];
            e.products = candidates; e.page = 0; e.view = "catalog";
            e.pendingSelection = { productIds: candidates.map(p => p.id), quantity: resolution?.quantity ?? liveQuantity(t, false) };
            reply = `Which pack should I add? ${listing(record, e)}`;
          } else {
            reply = `I couldn't match that exact product and pack in the current results. I haven't changed your search or basket. ${listing(record, e)}`;
          }
        } else if (index !== undefined && !product) {
          reply = "That option isn't on the current page. Please choose a displayed option number.";
        } else if (product && !product.available && !/^(?:remove|delete)\b/.test(t)) {
          reply = `${product.name}, ${product.pack}, is out of stock. I haven't changed your basket. We're still looking at ${e.query}. Say “show in stock” to check available options.`;
        } else if (product) {
          const remove = /^remove|^delete/.test(t);
          const replace = remove || /^(change|update|make)/.test(t);
          const qty = remove ? 0 : directNumberedSelection?.quantity ?? resolution?.quantity ??
            (described && e.pendingSelection?.productIds.includes(described.id) ? e.pendingSelection.quantity
              : index ? e.pendingSelection?.quantity ?? 1 : liveQuantity(t, replace));
          e.pendingAddressAdd = { product, quantity: qty, replace };
          const clarification = await ensureAddress(sid, e, commerce);
          if (clarification) reply = clarification;
          else {
            e.cart = await commerce.updateLiveCart(sid, product, qty, e.address!.id, replace);
            e.pendingAddressAdd = undefined;
            e.pendingSelection = undefined;
            e.view = "cart";
            reply = `Swiggy returned your updated basket for ${product.name}, ${product.pack}. ${liveSummary(e)}`;
          }
        } else if (/^(remove|change|update|make)/.test(t)) {
          reply = "Say “show my basket” first, then name the item and quantity you want to change.";
        } else if (rawAdd || e.pendingSelection || unresolvedReference(t)) {
          reply = "Which of the current products do you mean? Say its option number or name. I'm keeping your search.";
        } else {
          reply = await searchLive(sid, e, record, searchTerms(t), commerce);
        }
      }
    } else {
      const index = directNumberedSelection?.index ?? optionNumber(t);
      const described = describedProductForAdd(text, e, productContext(record, e));
      if ((index !== undefined && e.view === "catalog") || described) {
        const product = described ? catalog.find(p => p.id === described.id) : demoProducts(record)[e.page * PAGE_SIZE + index! - 1];
        if (!product) reply = "Please choose one of the products on this page.";
        else {
          record.state.options = [product.id];
          reply = apply(record.state, { action: "select", index: 1, quantity: directNumberedSelection?.quantity });
          e.page = 0;
          if (!record.state.options.length && record.state.queue.length) {
            const queued = record.state.queue.splice(0);
            for (const [index, item] of queued.entries()) {
              reply += ` ${apply(record.state, JSON.parse(item))}`;
              if (record.state.options.length) {
                record.state.queue = queued.slice(index + 1);
                break;
              }
            }
          }
        }
      } else {
        e.homeAfterOrder = false;
        reply = localCommand(record.state, normalized.english) || "";
        if (!reply) {
          const intent = parse(normalized.english, record.state);
          const parts = normalized.english.split(/\s+and\s+/i);
          let intents = parts.length > 1 ? parts.map(p => parse(p, record.state)).filter(p => p !== null) : intent ? [intent] : [];
          if (!intents.length && llmConfig().provider !== "demo" && llmConfig().configured) intents = await interpret(normalized.english, record.state);
          if (!intents.length) reply = "Please say a product name, “show my basket”, “next”, or “help”.";
          else {
            const replies: string[] = [];
            record.state.queue = [];
            for (const [index, i] of intents.entries()) {
              replies.push(apply(record.state, i));
              if (i.action === "cart" || i.action === "checkout" || i.action === "confirm") e.view = "cart";
              else if (i.action === "orders") e.view = "orders";
              else e.view = "catalog";
              if (i.action === "search") {
                e.demoQuery = i.query || "";
                record.state.options = search(i.query || "").map(p => p.id);
                e.page = 0;
              }
              if (record.state.options.length && index < intents.length - 1) {
                record.state.queue = intents.slice(index + 1).map(intent => JSON.stringify(intent));
                replies.push("Choose this product first, then we'll continue your list.");
                break;
              }
            }
            reply = replies.join(" ");
          }
        }
      }
    }
    const newDemoOrder = record.state.orders[0];
    if (e.store === "demo" && newDemoOrder && newDemoOrder.id !== previousDemoOrder) {
      completion = {
        id: newDemoOrder.id, createdAt: newDemoOrder.createdAt, store: "demo", simulated: true,
        address: { id: "demo-home", label: "Demo Home", address: "12 Green Park, New Delhi (demo address)" },
        total: `₹${newDemoOrder.total}`,
        items: newDemoOrder.items.map(l => { const p = catalog.find(p => p.id === l.productId)!;
          return { id: p.id, spinId: p.id, name: `${p.brand} ${p.name}`, pack: p.pack, price: p.price, available: p.stock > 0, quantity: l.quantity }; }),
      };
      saveCompletedOrder(e, completion);
    }
    if (completion) {
      const hindi = e.language.split("-")[0] === "hi";
      reply = hindi
        ? `डेमो ऑर्डर पूरा हुआ। पता: ${completion.address.label}, ${completion.address.address}। सामान आपकी हिस्ट्री में सेव है और टोकरी खाली है। कोई असली ऑर्डर, भुगतान या डिलीवरी नहीं हुई है।`
        : `Simulated order complete. Address: ${completion.address.label}, ${completion.address.address}. Your items are saved in history and the basket is empty. No real order, payment or delivery was placed.`;
      localizedReply = ["en", "hi"].includes(e.language.split("-")[0]);
    }
  } catch (error) {
    reply = (error as Error).message || "I couldn't complete that request. Please try again.";
    if (error instanceof swiggy.CartAddressConflict) {
      // Keep the fresh provider basket, rather than the stale cached address.
      e.cart = error.cart;
      e.pendingSelection = undefined;
      try {
        e.addresses = await commerce.addresses(sid);
        e.view = "addresses";
        const basketAddress = e.addresses.find(a => swiggy.sameAddress(a.id, error.cart.addressId ?? ""));
        reply = `You're browsing for “${e.address?.label ?? "your selected address"}”, but ${basketAddress ? `your existing Swiggy basket is for “${basketAddress.label}”` : "I couldn't confirm the basket's delivery address"}. Nothing was added yet. ${addressList(e)}`;
      } catch {
        e.view = "addresses";
        reply = "I couldn't load your delivery addresses. Nothing was added. I've kept your item; say “change address” to load the choices again.";
      }
    } else {
      e.pendingAddressAdd = undefined;
    }
    warning = reply;
  }
  let labels = english;
  responseLanguage = e.language;
  const localControlReply = !warning && e.language.split("-")[0] === "hi" ? hindiControlReply(basicCommand(text) || "") : undefined;
  if (localControlReply) { reply = localControlReply; localizedReply = true; }
  if (e.store === "swiggy" && e.language.split("-")[0] === "hi" && !localizedReply) {
    // Render known operational responses locally. Keep errors/clarifications
    // separate so a successful listing cannot conceal a failed operation.
    if (e.view === "addresses" && e.addresses.length && reply.includes("Which delivery address should I use?")) {
      reply = hindiAddresses(e, reply.startsWith("I couldn't identify one saved address.")); localizedReply = true;
      warning = undefined;
    } else if (!warning && e.view === "cart" && reply.includes(liveSummary(e))) {
      reply = hindiBasket(e); localizedReply = true;
    } else if (!warning && e.view === "catalog" &&
      (reply.startsWith("Here are some options for your ") || reply === listing(record, e))) {
      reply = hindiCatalog(e); localizedReply = true;
    }
  }
  try {
    labels = await labelsFor(e.language);
  } catch {
    // UI labels must not prevent the shopping result from being delivered.
    labels = english;
  }
  try {
    if (effect !== "stop" && !localizedReply) reply = await translateReply(reply, e.language);
  } catch (error) {
    // Keep the original factual reply (including address choices and partial
    // success). Never replace it with an apology or repeat the commerce action.
    responseLanguage = "en";
    warning = [...new Set([warning, `Translation is unavailable. ${(error as Error).message} This reply is in English; your shopping progress is saved.`].filter(Boolean))].join(" ");
  }
  e.lastReply = reply; e.lastReplyLanguage = responseLanguage;
  record.state.messages.push({ id: randomUUID(), role: "user", text }, { id: randomUUID(), role: "assistant", text: reply });
  record.state.messages = record.state.messages.slice(-60);
  return { state: record.state, experience: e, reply, language: responseLanguage, effect, labels, warning, completion, swiggyConnected: await commerce.connected(sid) };
}
