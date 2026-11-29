import { randomUUID } from "node:crypto";
import type { State, Intent } from "../shared/types.js";
import { byId, search } from "./catalog.js";

export const welcome = "Hello! I'm here to help with your everyday essentials. Use your Wispr shortcut and say “order milk”, or “help” to hear what you can do. You're shopping in Demo Store; no real purchases will be made.";
export const initialState = (): State => ({
  cart: [], messages: [{ id: randomUUID(), role: "assistant", text: welcome }],
  options: [], pending: false, revision: 0, pendingRevision: null, orders: [], lastAdded: null, queue: [],
});
export const totals = (s: State) => {
  const subtotal = s.cart.reduce((n, l) => n + (byId(l.productId)?.price ?? 0) * l.quantity, 0);
  const delivery = subtotal > 0 && subtotal < 299 ? 20 : 0;
  return { subtotal, delivery, total: subtotal + delivery };
};
const money = (n: number) => `${n} rupees`;
const basket = (s: State) => s.cart.length ? s.cart.map(l => `${l.quantity} × ${byId(l.productId)!.brand} ${byId(l.productId)!.name}, ${byId(l.productId)!.pack}`).join("; ") : "Your basket is empty";
function changed(s: State) { s.revision++; s.pending = false; s.pendingRevision = null; }
export function add(s: State, id: string, quantity = 1, replace = false): string {
  const p = byId(id);
  if (!p) return "That product isn't in our demo catalog. Try searching for milk, bread, or rice.";
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > p.stock) return `Please choose a quantity between 1 and ${p.stock}.`;
  const line = s.cart.find(l => l.productId === id);
  const next = replace ? quantity : (line?.quantity ?? 0) + quantity;
  if (next > p.stock) return `Only ${p.stock} packs are available. Your basket hasn't changed.`;
  if (line) line.quantity = next; else s.cart.push({ productId: id, quantity: next });
  s.lastAdded = id; s.options = []; changed(s);
  return `${replace ? "Updated" : "Added"} ${quantity} ${quantity === 1 ? "pack" : "packs"} of ${p.brand} ${p.name}, ${p.pack} per pack. Your total is ${money(totals(s).total)}, including delivery.`;
}
export function apply(s: State, intent: Intent): string {
  const q = intent.query ?? "";
  switch (intent.action) {
    case "help":
      return "Use your Wispr shortcut to dictate. Say “search for bread”, “the second one”, “order my usual milk”, “make the milk one litre”, “remove bread”, or “read my basket”. Say “checkout” to review, then “yes, confirm” to place a demo order. You can also say “repeat”, “speak slower”, “stop”, “my orders”, or “cancel”.";
    case "search": {
      const products = search(q).slice(0, 3);
      s.options = products.map(p => p.id);
      s.pending = false; s.pendingRevision = null;
      return products.length ? `I found ${products.length} ${products.length === 1 ? "option" : "options"}. ${products.map((p, i) => `${i + 1}: ${p.brand} ${p.name}, ${p.pack}, ${money(p.price)}.`).join(" ")} Say the name or option number to add it.` : `I couldn't find “${q}” in our demo catalog. Try milk, bread, fruit, rice, or household essentials.`;
    }
    case "add": {
      const products = search(q);
      if (!products.length) return `I couldn't find “${q}”. Could you say the product name again?`;
      if (/\bmilk\b|doodh|दूध/.test(q.toLowerCase()) && !/mother/i.test(q)) {
        if (intent.quantity === undefined && !/amul/i.test(q)) {
          const prior = s.orders.filter(o => o.status === "placed").flatMap(o => o.items).find(l => l.productId.startsWith("milk-"));
          if (prior) return `Using your most recent milk purchase. ${add(s, prior.productId, prior.quantity, true)}`;
        }
        const count = intent.quantity ?? 2;
        return `${intent.quantity === undefined ? "Using your demo purchase history: two litres of Amul Taaza. " : ""}${add(s, "milk-amul", count, intent.quantity === undefined)}`;
      }
      const explicit = products.find(p => q.toLowerCase().includes(`${p.brand} ${p.name}`.toLowerCase()))
        ?? products.find(p => q.toLowerCase().includes(p.name.toLowerCase()) && products.filter(x => x.name === p.name).length === 1);
      if (explicit) return add(s, explicit.id, intent.quantity ?? 1);
      if (products.length > 1) return apply(s, { action: "search", query: q });
      return add(s, products[0].id, intent.quantity ?? 1);
    }
    case "select": {
      let id: string | undefined;
      if (intent.index !== undefined) id = s.options[intent.index - 1];
      else if (/cheap|सस्ता/i.test(q)) id = [...s.options].sort((a, b) => byId(a)!.price - byId(b)!.price)[0];
      else id = search(q).find(p => s.options.includes(p.id))?.id;
      return id ? add(s, id, intent.quantity ?? 1) : "Please say an option number from the last search, or ask me to search again.";
    }
    case "update": {
      const id = q ? search(q).find(p => s.cart.some(l => l.productId === p.id))?.id : s.lastAdded;
      if (!id || !s.cart.some(l => l.productId === id)) return "Which item in your basket should I change?";
      if (intent.quantity === undefined) return "How many packs would you like? Please say the item and quantity together.";
      return add(s, id, intent.quantity, true);
    }
    case "remove": {
      const id = search(q).find(p => s.cart.some(l => l.productId === p.id))?.id;
      if (!id) return "I couldn't find that item in your basket. Say “read my basket” to hear what's there.";
      s.cart = s.cart.filter(l => l.productId !== id); changed(s);
      return `Removed ${byId(id)!.name}. ${s.cart.length ? `Your total is ${money(totals(s).total)}.` : "Your basket is now empty."}`;
    }
    case "cart":
      return `${basket(s)}.${s.cart.length ? ` Delivery is ${money(totals(s).delivery)}. Total ${money(totals(s).total)}. Say “checkout” when you're ready.` : " What would you like to add?"}`;
    case "checkout":
      if (!s.cart.length) return "Your basket is empty. What would you like to order?";
      s.pending = true; s.pendingRevision = s.revision;
      return `Please review your demo order: ${basket(s)}. Items ${money(totals(s).subtotal)}, delivery ${money(totals(s).delivery)}, total ${money(totals(s).total)}. Deliver to the demo address: Home, 12 Green Park, New Delhi. Cash on delivery. Simulated arrival: 20 to 30 minutes. Say “yes, confirm” to place this demo order, or tell me what to change.`;
    case "confirm":
      if (!s.pending || s.pendingRevision !== s.revision || !s.cart.length) return "There's no reviewed order waiting for confirmation. Say “checkout” to hear your current basket first.";
      {
        const order = { id: `VS-${randomUUID().slice(0, 6).toUpperCase()}`, items: structuredClone(s.cart), total: totals(s).total, createdAt: new Date().toISOString(), status: "placed" as const };
        s.orders.unshift(order); s.cart = []; s.options = []; s.queue = []; changed(s);
        return `Your demo order ${order.id} has been placed for ${money(order.total)}. No payment was taken and no real delivery will occur. The simulated delivery estimate is 20 to 30 minutes. Say “my orders” to hear it again.`;
      }
    case "cancel":
      s.pending = false; s.pendingRevision = null; s.queue = [];
      return "Cancelled the current checkout. Your basket is saved. You can keep shopping or say “clear basket”.";
    case "orders": {
      const o = s.orders[0];
      return o ? `Your latest demo order is ${o.id}, ${o.status}, total ${money(o.total)}. ${o.items.map(l => `${l.quantity} ${byId(l.productId)!.name}`).join(", ")}. ${o.status === "placed" ? "Delivery tracking is simulated: estimated 20 to 30 minutes, not a live delivery." : "No delivery will occur."}` : "You haven't placed a demo order yet. Your seeded preference is two litres of Amul Taaza toned milk.";
    }
  }
}

const numbers: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, ek: 1, do: 2, teen: 3, एक: 1, दो: 2, तीन: 3, चार: 4, "१": 1, "२": 2, "३": 3 };
export function quantity(text: string) {
  if (/\bhalf\b|आधा/.test(text)) return .5;
  const numeric = text.match(/(?:^|\s)(\d+(?:\.\d+)?)\b/);
  if (numeric) return Number(numeric[1]);
  return text.split(/\s+/).map(w => numbers[w]).find(n => n !== undefined);
}
export function parse(text: string, s: State): Intent | null {
  const t = text.toLowerCase().replace(/[!?,।]/g, "").replace(/\.(?=\s|$)/g, "").trim();
  if (/^(yes|yes confirm|yes please confirm|confirm|confirm order|yes please|haan|han|हाँ|हां|हाँ पुष्टि करें)$/.test(t)) return { action: "confirm" };
  if (/^(cancel|cancel checkout|never mind|no|नहीं|रद्द करो)$/.test(t)) return { action: "cancel" };
  if (/^(don't|do not|dont|no)\s+(add|order|buy|milk|bread)/.test(t)) return { action: "remove", query: t.replace(/^(don't|do not|dont|no)\s+(add|order|buy)?\s*/, "") };
  if (/\b(help|commands|what can i say)\b|मदद/.test(t)) return { action: "help" };
  if (/\b(my orders|track|where is my order|what did i order|order history)\b/.test(t)) return { action: "orders" };
  if (/\b(checkout|check out|place (the |my )?order|that'?s (everything|all)|ready to order)\b/.test(t)) return { action: "checkout" };
  if (/\b(basket|cart|total|how much)\b|टोकरी/.test(t)) return { action: "cart" };
  if (/^(remove|delete|take out)\b|हटाओ/.test(t)) return { action: "remove", query: t.replace(/^(remove|delete|take out)\s*/, "") };
  if (/^(make|change|update|actually|instead)\b/.test(t)) {
    const matches = search(t).filter(p => s.cart.some(l => l.productId === p.id));
    return { action: "update", query: matches[0]?.name, quantity: quantity(t) };
  }
  const option = t.match(/(?:option |number |the )?(first|second|third|1|2|3)(?: one)?$/);
  if (s.options.length && option) return { action: "select", index: ({ first: 1, second: 2, third: 3 } as Record<string, number>)[option[1]] ?? Number(option[1]) };
  if (s.options.length && /cheap|सस्ता/.test(t)) return { action: "select", query: "cheapest" };
  if (/\b(search|find|show|browse|look for)\b|खोज/.test(t)) return { action: "search", query: t.replace(/\b(search|find|show|me|for|browse|look|some|please)\b/g, "").trim() };
  if (s.options.length && search(t).some(p => s.options.includes(p.id))) return { action: "select", query: t, quantity: quantity(t) };
  if (search(t).length) return { action: "add", query: t, quantity: quantity(t) };
  return null;
}

export function localCommand(s: State, text: string): string | null {
  const t = text.toLowerCase().replace(/[.!?,]/g, "").trim();
  if (/^(clear|empty) (my |the )?(basket|cart)$/.test(t)) {
    s.cart = []; s.queue = []; changed(s);
    return "Your basket is empty. What would you like to find?";
  }
  if (/^cancel (my |the )?(last |latest )?order$/.test(t)) {
    if (!s.orders[0]) return "There is no demo order to cancel.";
    s.orders[0].status = "cancelled";
    return `Demo order ${s.orders[0].id} is cancelled.`;
  }
  return null;
}
