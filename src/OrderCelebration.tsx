import { useEffect } from "react";
import { ArrowRight, Check, MapPin } from "lucide-react";
import type { CompletedOrder } from "../shared/types";

export default function OrderCelebration({ order, language, onDone }: {
  order: CompletedOrder; language: string; onDone: () => void;
}) {
  const hi = language.split("-")[0] === "hi";
  useEffect(() => {
    const timer = setTimeout(onDone, 6500);
    return () => clearTimeout(timer);
  }, [onDone]);
  return <section className="completion-screen" aria-label={hi ? "डेमो ऑर्डर पूरा हुआ" : "Simulated order complete"}>
    <div className="completion-card">
      <div className="completion-seal" aria-hidden="true"><span /><Check size={48} strokeWidth={2} /></div>
      <p className="completion-eyebrow">{hi ? "सिमुलेशन · असली डिलीवरी नहीं" : "Simulation · No real delivery"}</p>
      <h2>{hi ? "सब तैयार है।" : "All taken care of."}</h2>
      <p>{hi ? "आपका डेमो ऑर्डर सेव हो गया।" : "Your simulated order is saved."}</p>
      <div className="completion-address"><MapPin size={20} /><div><strong>{order.address.label}</strong><p>{order.address.address}</p></div></div>
      <div className="completion-meta"><span>{order.items.reduce((n, p) => n + p.quantity, 0)} {hi ? "पैक" : "packs"}</span><strong>{order.total || "—"}</strong></div>
      <p className="completion-note">{hi ? "टोकरी खाली है। अगली बार आपके पसंदीदा सामान याद रहेंगे। कोई भुगतान या असली ऑर्डर नहीं किया गया है।" : "Basket cleared. We'll remember your choices for next time. No payment or real order was placed."}</p>
      <button className="primary-button wide" onClick={onDone}>{hi ? "होम पर जाएं" : "Back to home"}<ArrowRight size={17} /></button>
      <span className="completion-progress" aria-hidden="true" />
    </div>
  </section>;
}
