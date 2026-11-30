import type { Experience } from "../shared/types.js";

// Operational facts are rendered from provider data, not rewritten by a model.
export function hindiBasket(e: Experience) {
  if (!e.cart?.items.length) return "आपकी Swiggy टोकरी खाली है।";
  return `आपकी टोकरी में: ${e.cart.items.map((p, i) => `${i + 1}: ${p.quantity} पैक ${p.name}, ${p.pack}`).join("। ")}। ${
    e.cart.total ? `कुल राशि ${e.cart.total} है।` : "Swiggy से कुल राशि अभी नहीं मिली है।"
  } ${e.cart.warning || ""} कोई ऑर्डर नहीं किया गया है।`;
}
export function hindiAddresses(e: Experience, clarify = false) {
  const p = e.pendingAddressAdd;
  return `${clarify ? "एक पता स्पष्ट नहीं हुआ। विकल्प का नंबर या उस पते की अलग पहचान बताएं। " : ""}${p ? `अभी सामान नहीं जोड़ा गया है। ${p.quantity} × ${p.product.name}, ${p.product.pack} जोड़ने के लिए पता चुनें। चुना हुआ पता मौजूदा टोकरी पर भी लागू होगा। उपलब्धता और कीमत बदल सकती है। रोकने के लिए “cancel” कहें। ` : ""}कौन सा डिलीवरी पता इस्तेमाल करें? ${
    e.addresses.map((a, i) => `${i + 1}: ${a.label}${e.addresses.filter(other => other.label.trim().toLowerCase() === a.label.trim().toLowerCase()).length > 1 ? `, ${a.address}` : ""}`).join("। ")
  }। पते का नाम या नंबर बोलें।`;
}
export function hindiCatalog(e: Experience) {
  const products = e.products.slice(e.page * 3, (e.page + 1) * 3);
  if (!products.length) return `इस पते पर ${e.query} के विकल्प नहीं मिले। दोबारा खोजने के लिए “फिर से खोजें” कहें या दूसरे सामान का नाम बताएं।`;
  return `${e.address?.label ?? ""} के लिए विकल्प: ${products.map((p, i) => `${i + 1}: ${p.name}, ${p.pack}, ${p.price} रुपये${p.available ? "" : ", स्टॉक में नहीं है"}`).join("। ")}। जोड़ने के लिए विकल्प का नंबर बोलें या और विकल्पों के लिए “अगला” कहें।`;
}
