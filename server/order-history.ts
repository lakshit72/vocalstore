import type { CompletedOrder, Experience } from "../shared/types.js";
import { commandText } from "../shared/commands.js";

type Field = "summary" | "items" | "count" | "total" | "address" | "status" | "date";
export type OrderQuestion = { scope: "latest" | "all" | "selected" | "id" | "number"; field: Field; id?: string; number?: number };

// Resolve the subject before product questions: “tell me about” does not by
// itself mean a product. Order questions read immutable completed snapshots.
export function orderQuestion(text: string, e: Experience): OrderQuestion | undefined {
  const t = commandText(text);
  const explicit = /\b(?:orders?|purchases?|bought|ordered)\b|ऑर्डर|आर्डर|खरीद/.test(t);
  const inHistory = e.view === "orders";
  const read = /\b(?:tell|show|read|view|see|describe|details|history|what|which|where|when|how|was|were|has|did|status|track|total|cost|spent|paid|address|items|last|latest|previous|recent)\b|बताइ|बताओ|दिखा|पिछल|आखिरी|इतिहास|क्या|कब|कहाँ|कहां|कितन|पता|सामान/.test(t);
  // Buying/editing and informational requests must not be conflated.
  if (/\b(?:reorder|re-order|buy|add|remove|cancel|change|replace|complete|finish|place|confirm)\b|फिर से.*(?:मंगा|खरीद)|जोड़|हटा|रद्द|बदल/.test(t)) {
    if (!/^(?:is|was|were|has|did)\b|\bstatus\b/.test(t)) return undefined;
  }
  const field: Field = /\bhow many\b|कितने (?:सामान|पैक)/.test(t) ? "count"
    : /\b(?:total|cost|spent|price|amount|how much|what did .*pay)\b|कितन|कुल|कीमत/.test(t) ? "total"
    : /\b(?:address|deliver(?:ed|y)? to|where.*(?:sent|deliver))\b|पता|पते/.test(t) ? "address"
    : (/\b(?:when|date|at what time)\b|कब|तारीख/.test(t) && !/\b(?:will|arrive|delivery)\b|पहुंच|पहुँच/.test(t)) ? "date"
    : /\b(?:status|track|arrive|arriving|delivery|delivered|placed|complete|completed|paid|pay|where is)\b|पहुंच|पहुँच|डिलीवरी|स्थिति/.test(t) ? "status"
    : /\b(?:items|contained|contain|inside|bought|ordered|what.*(?:in|buy|order))\b|सामान|क्या.*(?:था|खरीदा)/.test(t) ? "items"
    : "summary";
  const id = t.match(/\bvs-[a-z0-9]+\b/)?.[0];
  if (id && (explicit || read || inHistory)) return { scope: "id", id, field };
  if (!explicit) {
    // Only pronoun/short follow-ups in the order view inherit the last order.
    // An explicit basket/product request still goes to its own handler.
    if (!inHistory) return undefined;
    const followUp = t.replace(/^(?:(?:and|also|please|can you|could you)\s+)+/, "").replace(/\s+please$/, "");
    if (!/^(?:what (?:was|is|were|are) (?:(?:its|the) (?:total|cost|price|items|address|status|date)|in it)|how much (?:was it|did (?:it cost|i (?:pay|spend)))|how many (?:items|packs) (?:were in it|did i (?:buy|order))|did i pay for it|where was it (?:delivered|sent)|when (?:was it (?:completed|placed)|will it arrive)|(?:is|was) it (?:complete|completed|delivered|placed)|has it (?:arrived|been delivered|been completed)|(?:its |the )?(?:total|items|address|status|date)|describe it|tell me (?:more|about it))$/.test(followUp) &&
        !/^(?:उसमें क्या था|उसका कुल कितना था|उसकी कीमत क्या थी|उसका पता क्या था|कितने का था|कितना खर्च हुआ)$/.test(followUp)) return undefined;
    return { scope: "selected", field };
  }
  if (!read && !/^(?:my orders?|order history|मेरे ऑर्डर)$/.test(t)) return undefined;
  const number = t.match(/\b(?:order (?:number )?(\d+)|(first|second|third) order)\b/);
  if (number) return { scope: "number", number: Number(number[1]) || ({ first: 1, second: 2, third: 3 } as Record<string, number>)[number[2]], field };
  if (/\b(?:orders|history|purchases)\b|इतिहास|मेरे ऑर्डर/.test(t) && !/\b(?:last|latest|previous) order\b|पिछला ऑर्डर/.test(t)) return { scope: "all", field };
  return { scope: /\b(?:that|this|its)\b|उस/.test(t) && inHistory ? "selected" : "latest", field };
}

function summary(order: CompletedOrder, hi: boolean, field: Field) {
  const items = order.items.map(p => `${p.quantity} × ${p.name}, ${p.pack}`).join("; ");
  const total = order.total || (hi ? "कुल राशि सेव नहीं है" : "total not recorded");
  const address = `${order.address.label}, ${order.address.address}`;
  const date = new Date(order.createdAt).toLocaleString(hi ? "hi-IN" : "en-IN", { timeZone: "Asia/Kolkata" });
  const status = hi ? "यह पूरा हुआ डेमो ऑर्डर है। कोई असली ऑर्डर, भुगतान या डिलीवरी नहीं हुई।"
    : "This was a completed simulated order. No real order, payment or delivery was made.";
  const heading = hi ? `सेव किया हुआ ऑर्डर ${order.id}। ` : `Saved order ${order.id}. `;
  if (field === "items") return heading + items + ".";
  if (field === "count") {
    const packs = order.items.reduce((sum, item) => sum + item.quantity, 0);
    return heading + (hi ? `${order.items.length} अलग सामान, कुल ${packs} पैक।` : `${order.items.length} distinct items, ${packs} packs in total.`);
  }
  if (field === "total") return heading + (hi ? `कुल राशि: ${total}।` : `Total: ${total}.`);
  if (field === "address") return heading + (hi ? `डेमो में चुना गया पता: ${address}।` : `Address selected for the simulation: ${address}.`);
  if (field === "date") return heading + (hi ? `समय: ${date} (भारतीय समय)।` : `Completed: ${date} (India time).`);
  if (field === "status") return heading + status;
  return heading + `${items}. ${hi ? "कुल राशि" : "Total"}: ${total}. ${hi ? "पता" : "Address"}: ${address}. ` + status;
}

export function answerOrderQuestion(e: Experience, question: OrderQuestion): string {
  const hi = e.language.split("-")[0] === "hi";
  const history = e.orderHistory ?? [];
  e.view = "orders";
  if (!history.length) {
    e.selectedOrderId = undefined;
    return hi ? "इस ऐप में अभी कोई पूरा हुआ ऑर्डर सेव नहीं है।" : "There are no completed orders saved in this app yet.";
  }
  if (question.scope === "all") {
    e.selectedOrderId = history.length === 1 ? history[0].id : undefined;
    return (hi ? "आपके सेव किए हुए डेमो ऑर्डर, सबसे नया पहले: " : "Your saved simulated orders, newest first: ") +
      history.map((order, i) => `${i + 1}: ${summary(order, hi, "summary")}`).join(" ");
  }
  const order = question.scope === "latest" ? history[0]
    : question.scope === "number" ? history[question.number! - 1]
    : question.scope === "id" ? history.find(o => o.id.toLowerCase() === question.id)
    : history.find(o => o.id === e.selectedOrderId);
  if (!order) return hi ? "कौन सा सेव किया हुआ ऑर्डर? उसका नंबर या “पिछला ऑर्डर” कहें।"
    : "Which saved order do you mean? Say its order number or “my last order”.";
  e.selectedOrderId = order.id;
  return summary(order, hi, question.field);
}
