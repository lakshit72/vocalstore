import { randomUUID } from "node:crypto";
import type { Experience, TurnResult, LiveProduct } from "../shared/types.js";
import { english } from "../shared/labels.js";
import { catalog, search } from "./catalog.js";
import { apply, localCommand, parse } from "./engine.js";
import { interpret, llmConfig } from "./llm.js";
import { labelsFor, normalize, resolveLiveSelection, resolveRemovals, translateReply, type SelectionResolution } from "./language.js";
import type { RecordData } from "./store.js";
import * as swiggy from "./swiggy.js";
import { filterProducts, liveQuantity, productMatches, recoverSearch, refinement, searchTerms, unresolvedReference } from "./context.js";
import { removalRequest, negatedRemoval, removalOutcomes, removalSummary } from "./removal.js";

type Commerce = Pick<typeof swiggy, "connected" | "addresses" | "liveSearch" | "liveCart" | "updateLiveCart"> & Partial<Pick<typeof swiggy, "removeLiveItems">>;

export const PAGE_SIZE = 3;
export const initialExperience = (): Experience => ({
  store: "demo", view: "catalog", language: "en", page: 0, products: [], cart: null,
  addresses: [], address: null, query: "", lastReply: "", lastReplyLanguage: "en",
});
export function demoProducts(record: RecordData) {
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
  return `Which delivery address should I use? ${e.addresses.map((a, i) => `${i + 1}: ${a.label}, ${a.address}.`).join(" ")} Say the address name or number.`;
}
async function searchLive(sid: string, e: Experience, record: RecordData, query: string, commerce: Commerce, preserveFilters = false) {
  const nextQuery = searchTerms(query) || "daily essentials";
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
  try {
    const normalized = await normalize(text, preferredLanguage || e.language, fromControl, JSON.stringify({
      view: e.view, store: e.store,
      searchQuery: e.store === "swiggy" ? e.query : e.demoQuery,
      filters: e.searchFilters, page: e.page + 1,
      pendingSelection: e.pendingSelection,
      displayedProducts: (e.store === "swiggy" ? e.products : demoProducts(record)).slice(e.page * PAGE_SIZE, (e.page + 1) * PAGE_SIZE).map((p, i) => ({
        option: i + 1, name: p.name, pack: p.pack, price: p.price, available: "available" in p ? p.available : p.stock > 0,
      })),
      recentConversation: record.state.messages.slice(-8).map(m => ({ role: m.role, text: m.text.slice(0, 1200) })),
      cart: e.store === "demo" ? record.state.cart.map(l => ({ name: catalog.find(p => p.id === l.productId)?.name, quantity: l.quantity })) : e.cart?.items.map(p => ({ name: p.name, quantity: p.quantity })),
    }));
    e.language = normalized.english === "change language" || /^speak (hindi|english)$/i.test(normalized.english) ? normalized.language : preferredLanguage || normalized.language;
    const t = normalized.english.toLowerCase().replace(/[.!?,]/g, "").trim();
    const rawAdd = /\b(?:add|put|choose|select)\b|डाल|जोड़|daal|jod/i.test(text);
    const isConnected = await commerce.connected(sid);
    const followUp = refinement(t);

    if (e.store === "swiggy" && (removalRequest(text) || removalRequest(t))) {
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
    } else if (t === "change language" || /^speak (hindi|english)$/.test(t)) {
      reply = `I'll reply in your language.${e.store === "swiggy" && e.query ? ` We're still looking at ${e.query}.` : " Your current products and basket are unchanged."}`; effect = "language";
    } else if (/^(stop|quiet|pause)$/.test(t)) {
      reply = "Stopped. Ready for your next request."; effect = "stop";
    } else if (/^(repeat|repeat that|say that again|read reply)$/.test(t)) {
      // Reuse exact localized text; don't translate an already translated reply.
      return { state: record.state, experience: e, reply: e.lastReply || "What would you like?", language: e.lastReplyLanguage, labels: await labelsFor(e.language), swiggyConnected: isConnected };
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
      reply = "Use your Wispr shortcut to speak. Say what you need, choose “the first one”, ask for “next” or “previous”, and say “show my basket” or “go back”. Say “connect Swiggy” for live products. You can also say “repeat”, “stop”, or ask me to speak your language.";
    } else if (/^(?:connect (?:swiggy|instamart))$/.test(t)) {
      e.store = "swiggy"; e.view = "catalog";
      if (!isConnected) { reply = "Opening Swiggy sign-in. Complete the phone and OTP step, then I'll show your live products."; effect = "connect"; }
      else reply = await searchLive(sid, e, record, e.query || "daily essentials", commerce, true);
    } else if (/^(?:(?:switch to|use|open) )?(swiggy|instamart)$/.test(t)) {
      e.store = "swiggy"; e.view = "catalog"; e.page = 0;
      reply = isConnected ? (e.products.length || e.allProducts?.length ? listing(record, e) : await searchLive(sid, e, record, e.query || "daily essentials", commerce, true)) : "Instamart is selected. Say “connect Swiggy” to sign in and see live products. Demo products are not shown here.";
    } else if (/^(?:(?:switch to|use|open) )?demo(?: store)?$/.test(t)) {
      e.store = "demo"; e.view = "catalog"; e.page = 0;
      reply = `Demo Store selected. These are sample products. ${listing(record, e)}`;
    } else if (/^(?:go back|back|home|show products|show catalog|browse|start search|start shopping|close|close basket|close settings)$/.test(t)) {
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
        if (followUp === "all") e.searchFilters = { inStockOnly: false, priceAscending: false };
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
      } else if (/^(change address|show addresses|choose address)$/.test(t)) {
        e.addresses = await commerce.addresses(sid); e.view = "addresses"; reply = addressList(e);
      } else if (e.view === "addresses") {
        const index = optionNumber(t) ?? (/^\d+$/.test(t) ? Number(t) : undefined);
        const matching = index ? e.addresses[index - 1] : e.addresses.find(a => t.includes(a.label.toLowerCase()));
        if (!matching) reply = addressList(e);
        else { e.address = matching; reply = await searchLive(sid, e, record, e.query || "daily essentials", commerce, true); }
      } else if (/^(?:(?:show|read|open|view) (?:me |my |the |entire )?)?(?:cart|basket)$/.test(t) || /^(total|how much)$/.test(t)) {
        e.cart = await commerce.liveCart(sid); e.view = "cart"; reply = liveSummary(e, t.includes("entire"));
      } else {
        const index = optionNumber(t);
        const products = e.view === "cart" ? e.cart?.items ?? [] : e.products.slice(e.page * PAGE_SIZE, (e.page + 1) * PAGE_SIZE);
        const referringToChoices = e.pendingSelection && /\b(?:the one|one which|one that|one with)\b/i.test(text);
        const selectionProducts = filterProducts(e.allProducts ?? e.products, e)
          .filter(p => !referringToChoices || e.pendingSelection!.productIds.includes(p.id));
        let resolution: SelectionResolution | undefined;
        const config = llmConfig();
        if (!fromControl && config.configured && config.provider !== "demo" &&
          (rawAdd || e.pendingSelection) && !/^(?:remove|delete|change|update|make)\b/.test(t)) {
          resolution = await resolveLiveSelection(text, selectionProducts, products.map(p => p.id), record.state.messages, e.pendingSelection?.quantity);
        }
        let product: LiveProduct | undefined = index ? products[index - 1] : undefined;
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
        } else if (index && !product) {
          reply = "That option isn't on the current page. Please choose a displayed option number.";
        } else if (product && !product.available && !/^(?:remove|delete)\b/.test(t)) {
          reply = `${product.name}, ${product.pack}, is out of stock. I haven't changed your basket. We're still looking at ${e.query}. Say “show in stock” to check available options.`;
        } else if (product) {
          const remove = /^remove|^delete/.test(t);
          const replace = remove || /^(change|update|make)/.test(t);
          const qty = remove ? 0 : resolution?.quantity ?? (index ? e.pendingSelection?.quantity ?? 1 : liveQuantity(t, replace));
          const clarification = await ensureAddress(sid, e, commerce);
          if (clarification) reply = clarification;
          else {
            e.cart = await commerce.updateLiveCart(sid, product, qty, e.address!.id, replace);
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
      const index = optionNumber(t);
      if (index && e.view === "catalog") {
        const product = demoProducts(record)[e.page * PAGE_SIZE + index - 1];
        if (!product) reply = "Please choose one of the products on this page.";
        else {
          record.state.options = [product.id];
          reply = apply(record.state, { action: "select", index: 1 });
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
  } catch (error) {
    reply = (error as Error).message || "I couldn't complete that request. Please try again.";
    warning = reply;
  }
  let labels = english;
  responseLanguage = e.language;
  try {
    labels = await labelsFor(e.language);
    if (effect !== "stop" && !localizedReply) reply = await translateReply(reply, e.language);
  } catch {
    if (e.language.split("-")[0] === "hi") {
      reply = "माफ़ कीजिए, अभी जवाब का सही अनुवाद नहीं हो पाया। आपकी पिछली कार्रवाई दोबारा नहीं करूँगा। टोकरी देखने के लिए कहें “मेरी टोकरी दिखाओ”।";
      warning = reply;
    } else {
      responseLanguage = "en";
      warning = "Translation is temporarily unavailable. This reply is in English; your shopping progress is saved.";
    }
  }
  e.lastReply = reply; e.lastReplyLanguage = responseLanguage;
  record.state.messages.push({ id: randomUUID(), role: "user", text }, { id: randomUUID(), role: "assistant", text: reply });
  record.state.messages = record.state.messages.slice(-60);
  return { state: record.state, experience: e, reply, language: responseLanguage, effect, labels, warning, swiggyConnected: await commerce.connected(sid) };
}
