export type Product = {
  id: string;
  name: string;
  brand: string;
  category: string;
  pack: string;
  price: number;
  color: string;
  art: "milk" | "bread" | "fruit" | "bag" | "bottle" | "box";
  aliases: string[];
  stock: number;
};
export type CartLine = { productId: string; quantity: number };
export type Message = { id: string; role: "user" | "assistant"; text: string };
export type Order = { id: string; items: CartLine[]; total: number; createdAt: string; status: "placed" | "cancelled" };
export type State = {
  cart: CartLine[];
  messages: Message[];
  options: string[];
  pending: boolean;
  revision: number;
  pendingRevision: number | null;
  orders: Order[];
  lastAdded: string | null;
  queue: string[];
};
export type Intent = {
  action: "search" | "add" | "select" | "update" | "remove" | "cart" | "checkout" | "confirm" | "cancel" | "orders" | "help";
  query?: string;
  quantity?: number;
  index?: number;
};
export type LiveProduct = { id: string; spinId: string; name: string; pack: string; price: number; available: boolean; image?: string; maxQuantity?: number };
export type LiveLine = LiveProduct & { quantity: number };
export type RemovalOutcome = {
  productId: string; name: string; pack: string; requestedQuantity: number;
  removedQuantity: number; remainingQuantity: number; gift: boolean;
};
export type LiveCart = { items: LiveLine[]; total: string; addressId?: string; warning?: string; removal?: RemovalOutcome[] };
export type Address = { id: string; label: string; address: string };
export type CompletedOrder = {
  id: string; createdAt: string; store: "demo" | "swiggy"; simulated: true;
  items: LiveLine[]; total: string; address: Address;
};
export type Experience = {
  store: "demo" | "swiggy";
  view: "catalog" | "cart" | "settings" | "orders" | "addresses";
  language: string;
  page: number;
  products: LiveProduct[];
  allProducts?: LiveProduct[];
  searchFilters?: { inStockOnly: boolean; priceAscending: boolean; plainDairy?: "curd" | "yogurt" };
  demoQuery?: string;
  pendingSelection?: { productIds: string[]; quantity: number };
  pendingAddressAdd?: { product: LiveProduct; quantity: number; replace: boolean };
  pendingReorder?: { item: LiveLine; query: string };
  productInfo?: { context: string; ids: string[]; kind: "describe" | "price" | "pack" | "availability" | "details" | "compare"; awaitingChoice: boolean };
  orderHistory?: CompletedOrder[];
  selectedOrderId?: string;
  homeAfterOrder?: boolean;
  cart: LiveCart | null;
  addresses: Address[];
  address: Address | null;
  query: string;
  lastReply: string;
  lastReplyLanguage: string;
};
export type TurnResult = {
  state: State;
  experience: Experience;
  reply: string;
  language: string;
  effect?: "connect" | "reset" | "stop" | "slower" | "larger" | "contrast" | "mute" | "unmute" | "language" | "smaller" | "normalContrast" | "normalSpeed" | "autoSendOn" | "autoSendOff";
  labels: Record<string, string>;
  warning?: string;
  swiggyConnected: boolean;
  completion?: CompletedOrder;
};
