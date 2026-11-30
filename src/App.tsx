import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUp, AudioLines, Check, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Loader2, MapPin, Minus, Plus, Settings2, ShoppingBag, Square, Volume2, X } from "lucide-react";
import type { CompletedOrder, Experience, LiveProduct, Product, State, TurnResult } from "../shared/types";
import { english } from "../shared/labels";
import ProductArt from "./ProductArt";
import OrderCelebration from "./OrderCelebration";
import { defaults, restorePreferences, type Preferences } from "../shared/preferences";
import { basicCommand } from "../shared/commands";
import { request } from "./api";

type Boot = {
  state: State; catalog: Product[]; experience: Experience; labels: Record<string, string>;
  provider: string; configured: boolean; swiggyConnected: boolean;
};
const choices = [["en", "English"], ["hi", "हिन्दी"], ["ta", "தமிழ்"], ["te", "తెలుగు"], ["bn", "বাংলা"], ["mr", "मराठी"], ["gu", "ગુજરાતી"], ["kn", "ಕನ್ನಡ"], ["ml", "മലയാളം"], ["pa", "ਪੰਜਾਬੀ"], ["ur", "اردو"]];
function storedPreferences(): Preferences {
  try { return restorePreferences(localStorage.getItem("vocal-simple-preferences")); } catch { return restorePreferences(null); }
}
export default function App() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [preferences, setPreferences] = useState(storedPreferences);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [failedDraft, setFailedDraft] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState("");
  const [voiceMissing, setVoiceMissing] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speechReady, setSpeechReady] = useState(false);
  const [replyLanguage, setReplyLanguage] = useState("en");
  const [completion, setCompletion] = useState<CompletedOrder | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const busyRef = useRef(false);
  const [composing, setComposing] = useState(false);
  const nativeLanguages = useRef<string[]>([]);
  const speechRequest = useRef<AbortController | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const audioURL = useRef<string | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const current = useRef(boot);
  const preferencesRef = useRef(preferences);
  current.current = boot; preferencesRef.current = preferences;
  const lastSpeech = useRef("");
  const speechId = useRef(0);
  const retry = useRef<{ text: string; id: string } | null>(null);
  const finishCelebration = useCallback(() => {
    setCompletion(null);
    input.current?.focus({ preventScroll: true });
  }, []);
  const initializedLive = useRef(false);
  const labels = boot?.labels ?? english;
  const label = (key: string) => labels[key] ?? english[key] ?? key;
  const experience = boot?.experience;
  const view = experience?.view ?? "catalog";
  const isLive = experience?.store === "swiggy";
  const language = experience?.language ?? "en";
  const setPreference = <K extends keyof Preferences>(key: K, value: Preferences[K]) => setPreferences(p => ({ ...p, [key]: value }));
  const stop = useCallback(() => {
    speechId.current++;
    speechRequest.current?.abort();
    speechRequest.current = null;
    if (audio.current) { audio.current.pause(); audio.current.removeAttribute("src"); audio.current.load(); }
    if (audioURL.current) { URL.revokeObjectURL(audioURL.current); audioURL.current = null; }
    window.speechSynthesis?.cancel();
    utteranceRef.current = null;
    setSpeaking(false);
  }, []);
  const speak = useCallback((text: string, lang = current.current?.experience.lastReplyLanguage || "en", slow?: boolean) => {
    stop(); lastSpeech.current = text; setAnnouncement(text); setVoiceMissing(false);
    if (preferencesRef.current.muted || !text) return;
    const code = lang.split("-")[0].toLowerCase();
    if (nativeLanguages.current.includes(code)) {
      const id = speechId.current;
      const controller = new AbortController();
      speechRequest.current = controller;
      void (async () => {
        try {
          const response = await fetch("/api/speech", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text, language: lang, slow: slow ?? preferencesRef.current.slow }),
            signal: controller.signal,
          });
          if (!response.ok) throw new Error("Native speech unavailable.");
          const blob = await response.blob();
          if (id !== speechId.current) return;
          audio.current ??= new Audio();
          const player = audio.current;
          audioURL.current = URL.createObjectURL(blob);
          player.src = audioURL.current;
          player.onplaying = () => { if (id === speechId.current) { setSpeaking(true); setSpeechReady(true); } };
          player.onended = () => {
            if (id !== speechId.current) return;
            setSpeaking(false);
            if (audioURL.current) { URL.revokeObjectURL(audioURL.current); audioURL.current = null; }
          };
          player.onerror = () => { if (id === speechId.current) { setSpeaking(false); setVoiceMissing(true); } };
          await player.play();
        } catch {
          if (id === speechId.current && !controller.signal.aborted) { setVoiceMissing(true); setSpeaking(false); setSpeechReady(false); }
        }
      })();
      return;
    }
    if (!window.speechSynthesis) { setVoiceMissing(true); return; }
    const available = window.speechSynthesis.getVoices();
    const matching = available.filter(v => v.lang.toLowerCase().split("-")[0] === code);
    const voice = matching.find(v => /premium|enhanced|natural|neural/i.test(v.name))
      ?? available.find(v => v.lang.toLowerCase() === lang.toLowerCase())
      ?? available.find(v => v.lang.toLowerCase() === `${code}-in`)
      ?? available.find(v => v.lang.toLowerCase().startsWith(code));
    if (!voice && code !== "en") { setVoiceMissing(true); return; }
    const utterance = new SpeechSynthesisUtterance(text);
    utteranceRef.current = utterance;
    utterance.lang = voice?.lang || lang;
    if (voice) utterance.voice = voice;
    utterance.rate = (slow ?? preferencesRef.current.slow) ? .8 : .9;
    const id = speechId.current;
    utterance.onstart = () => { if (id === speechId.current) { setSpeaking(true); setSpeechReady(true); } };
    utterance.onend = () => { if (id === speechId.current) setSpeaking(false); };
    utterance.onerror = e => {
      if (id !== speechId.current) return;
      setSpeaking(false);
      if (e.error !== "interrupted" && e.error !== "canceled") setVoiceMissing(true);
    };
    window.speechSynthesis.speak(utterance);
  }, [stop]);
  useEffect(() => {
    void request<{ voices: Array<{ language: string }> }>("/api/speech/voices")
      .then(data => { nativeLanguages.current = [...new Set(data.voices.map(v => v.language.split("-")[0]))]; })
      .catch(() => { nativeLanguages.current = []; });
    request<Boot>("/api/state").then(data => {
      setBoot(data); setReplyLanguage(data.experience.lastReplyLanguage);
      const params = new URLSearchParams(location.search);
      if (params.get("swiggy") === "failed") setError(params.get("reason") || "Swiggy sign-in was not completed. Please reconnect.");
      if (params.has("swiggy")) history.replaceState(null, "", location.pathname);
    }).catch(e => setError(e.message));
    const updateVoices = () => setVoices(window.speechSynthesis?.getVoices() || []);
    updateVoices();
    window.speechSynthesis?.addEventListener("voiceschanged", updateVoices);
    return () => { window.speechSynthesis?.removeEventListener("voiceschanged", updateVoices); stop(); };
  }, []);
  useEffect(() => {
    try { localStorage.setItem("vocal-simple-preferences", JSON.stringify(preferences)); } catch { /* Optional. */ }
  }, [preferences]);
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = ["ur", "ar", "he"].includes(language.split("-")[0]) ? "rtl" : "ltr";
  }, [language]);
  useEffect(() => {
    // Wispr inserts into the focused editable element, not the hovered element.
    // Restore the input after pointer interactions without stealing keyboard
    // focus from people navigating controls or editing a settings field.
    const focusInput = () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== input.current &&
        (active.matches("input, textarea, select") || active.isContentEditable)) return;
      input.current?.focus({ preventScroll: true });
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable=true]")) return;
      requestAnimationFrame(focusInput);
    };
    const onPaste = (event: ClipboardEvent) => {
      const active = document.activeElement;
      if (active instanceof HTMLElement &&
        (active.matches("input, textarea, select") || active.isContentEditable)) return;
      const text = event.clipboardData?.getData("text/plain");
      if (!text) return;
      event.preventDefault();
      stop();
      setDraft(previous => previous ? `${previous} ${text}` : text);
      input.current?.focus({ preventScroll: true });
    };
    window.addEventListener("focus", focusInput);
    document.addEventListener("pointerup", onPointer);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("focus", focusInput);
      document.removeEventListener("pointerup", onPointer);
      document.removeEventListener("paste", onPaste);
    };
  }, [stop]);
  const connect = useCallback(async () => {
    const data = await request<{ url: string }>("/api/swiggy/connect", {});
    window.location.assign(data.url);
  }, []);
  const send = useCallback(async (raw: string, fromControl = false, forcedLanguage?: string) => {
    const text = raw.trim();
    if (!text || composing || !current.current) return;
    const control = basicCommand(text);
    // Interruptions should never wait for the model.
    if (control === "stop" || /^(நிறுத்து|ఆపు)$/.test(text.trim())) { stop(); setDraft(""); setAnnouncement(current.current.labels.stop); input.current?.focus(); return; }
    if (busyRef.current) return;
    setCompletion(null);
    stop(); setDraft(""); setError(""); setFailedDraft(null);
    if (control === "repeat") { speak(lastSpeech.current || current.current.experience.lastReply, current.current.experience.lastReplyLanguage); input.current?.focus(); return; }
    const restoreFocus = !fromControl || document.activeElement === input.current || document.activeElement === document.body;
    busyRef.current = true; setBusy(true);
    try {
      const id = retry.current?.text === text ? retry.current.id : crypto.randomUUID();
      retry.current = { text, id };
      // Only the language selector explicitly forces this turn's language.
      // A remembered choice must not override the language of new dictation.
      const selectedLanguage = forcedLanguage;
      const result = await request<TurnResult>("/api/turn", { text, requestId: id, fromControl, language: selectedLanguage });
      setBoot(b => b ? { ...b, ...result } : b);
      setReplyLanguage(result.language);
      if (result.completion) setCompletion(result.completion);
      retry.current = null;
      if (result.effect === "reset") {
        const fresh = { ...defaults };
        preferencesRef.current = fresh; setPreferences(fresh);
        setFailedDraft(null); setDraft(""); setVoiceMissing(false);
        lastSpeech.current = ""; initializedLive.current = true;
      }
      if (result.warning) setError(result.warning);
      if (result.effect === "slower") setPreferences(p => ({ ...p, slow: true }));
      if (result.effect === "larger") setPreferences(p => ({ ...p, large: true }));
      if (result.effect === "contrast") setPreferences(p => ({ ...p, contrast: true }));
      if (result.effect === "smaller") setPreferences(p => ({ ...p, large: false }));
      if (result.effect === "normalContrast") setPreferences(p => ({ ...p, contrast: false }));
      if (result.effect === "normalSpeed") setPreferences(p => ({ ...p, slow: false }));
      if (result.effect === "autoSendOn" || result.effect === "autoSendOff") setPreferences(p => ({ ...p, autoSend: result.effect === "autoSendOn" }));
      if (result.effect === "mute" || result.effect === "unmute") {
        preferencesRef.current = { ...preferencesRef.current, muted: result.effect === "mute" };
        setPreferences(preferencesRef.current);
      }
      if (result.effect === "language" || !fromControl) {
        setPreferences(p => result.effect === "language" || p.language !== "auto"
          ? { ...p, language: result.language } : p);
      }
      if (result.effect !== "stop") speak(result.reply, result.language, result.effect === "slower" ? true : undefined);
      else setAnnouncement(result.reply);
      if (result.effect === "connect") await connect();
    } catch (e) {
      setError((e as Error).message); setAnnouncement((e as Error).message);
      setDraft(text); setFailedDraft(text);
    } finally {
      busyRef.current = false; setBusy(false);
      if (restoreFocus) input.current?.focus({ preventScroll: true });
    }
  }, [connect, speak, stop, composing]);
  useEffect(() => {
    if (!boot || initializedLive.current) return;
    initializedLive.current = true;
    if (boot.swiggyConnected && boot.experience.store === "swiggy" && boot.experience.view === "catalog" &&
      !boot.experience.homeAfterOrder && !boot.experience.pendingReorder &&
      !boot.experience.pendingAddressAdd && !boot.experience.query && !boot.experience.products.length) void send("browse daily essentials", true);
  }, [boot, send]);
  useEffect(() => {
    if (!draft.trim() || draft === failedDraft || !preferences.autoSend || busy || composing || !boot) return;
    const timer = setTimeout(() => void send(draft), 1800);
    return () => clearTimeout(timer);
  }, [draft, failedDraft, preferences.autoSend, busy, boot, send, composing]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { stop(); setDraft(""); }
      if (event.altKey && event.key.toLowerCase() === "v") { event.preventDefault(); input.current?.focus(); }
      if (event.altKey && event.key.toLowerCase() === "r") { event.preventDefault(); speak(lastSpeech.current || current.current?.experience.lastReply || "What would you like?"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [speak, stop]);

  const demoList = experience?.homeAfterOrder ? [] : boot?.state.options.length ? boot.state.options.map(id => boot.catalog.find(p => p.id === id)!).filter(Boolean) : boot?.catalog ?? [];
  const productList: Array<Product | LiveProduct> = isLive ? experience?.products ?? [] : demoList;
  const visible = productList.slice((experience?.page ?? 0) * 3, ((experience?.page ?? 0) + 1) * 3);
  const pages = Math.max(1, Math.ceil(productList.length / 3));
  const liveItems = experience?.cart?.items ?? [];
  const demoItems = (boot?.state.cart ?? []).map(line => ({ ...boot!.catalog.find(p => p.id === line.productId)!, quantity: line.quantity }));
  const items = isLive ? liveItems : demoItems;
  const count = items.reduce((n, p) => n + p.quantity, 0);
  const subtotal = demoItems.reduce((n, p) => n + p.price * p.quantity, 0);
  const delivery = subtotal && subtotal < 299 ? 20 : 0;
  const price = (n: number) => { try { return new Intl.NumberFormat(language, { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(n); } catch { return `₹${n}`; } };
  const reply = view === "catalog" && experience?.homeAfterOrder ? undefined : experience?.lastReply;
  const status = busy ? label("thinking") : speaking ? label("speaking") : draft.trim() && preferences.autoSend ? label("typing") : label("ready");
  const changeLanguage = (code: string) => {
    setPreference("language", code);
    if (code !== "auto") void send("change language", true, code);
    input.current?.focus({ preventScroll: true });
  };
  const start = () => {
    setSpeechReady(true);
    input.current?.focus({ preventScroll: true });
    speak(reply || `${label("greeting")} ${label("hint")}`, reply ? replyLanguage : language);
  };

  return <div className={`app ${preferences.large ? "large-text" : ""} ${preferences.contrast ? "high-contrast" : ""}`}>
    <a className="skip-link" href="#dictation">{label("hint")}</a>
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
    <header className="header">
      <a className="brand" href="/" aria-label="Vocal Store"><AudioLines size={23} strokeWidth={2.3} /><span>vocal<span>store</span><b>.</b></span></a>
      <div className="header-actions">
        <button className={`round-button ${view === "cart" ? "active" : ""}`} aria-label={`${label("cart")}, ${count}`} aria-pressed={view === "cart"} onClick={() => void send(view === "cart" ? "go back" : "show my basket", true)} disabled={busy}><ShoppingBag size={21} />{count > 0 && <span className="count">{count}</span>}</button>
        <button className={`round-button ${view === "settings" ? "active" : ""}`} aria-label={label("settings")} aria-pressed={view === "settings"} onClick={() => void send(view === "settings" ? "go back" : "open settings", true)} disabled={busy}><Settings2 size={20} /></button>
      </div>
    </header>
    <main>
      <section className={`companion ${view !== "catalog" ? "compact" : ""}`} aria-label={label("ready")}>
        <div className="source-switch" role="group" aria-label="Store">
          <button aria-pressed={!isLive} disabled={busy} onClick={() => void send("switch to demo", true)}><span className="source-dot demo-dot" />{label("demo")}</button>
          <button aria-pressed={isLive} disabled={busy} onClick={() => void send("switch to swiggy", true)}><span className={`source-dot ${boot?.swiggyConnected ? "live-dot" : ""}`} />{label("live")}</button>
        </div>
        <h1>{view === "catalog" ? label("greeting") : view === "cart" ? label("cart") : view === "settings" ? label("settings") : view === "addresses" ? label("addresses") : label("orders")}</h1>
        {view === "catalog" && <p className="subtitle">{label("subheading")}</p>}
        <div className={`orb-wrap ${speaking ? "speaking" : busy ? "processing" : draft ? "receiving" : ""}`}>
          <button className="orb" onClick={start} aria-label={label("start")} disabled={!boot}>
            <span className="orb-inner"><span className="orb-cloud one" /><span className="orb-cloud two" /><span className="orb-cloud three" /><AudioLines size={42} strokeWidth={1.1} /></span>
          </button><span className="orb-shadow" />
        </div>
        <div className="status-line"><span className={`status-light ${busy ? "pending" : ""}`} />{status}</div>
        <div className="reply" lang={reply ? replyLanguage : language}>
          {reply ? <p>{reply}</p> : <p>{label("hint")}</p>}
        </div>
        <div className="speech-controls">
          {!speechReady ? <button onClick={start} disabled={!boot}><Volume2 size={15} />{label("start")}</button> : <button onClick={() => speak(lastSpeech.current || reply || label("greeting"), replyLanguage)}><Volume2 size={15} />{label("repeat")}</button>}
          <span />
          <button onClick={stop}><Square size={12} />{label("stop")}</button>
          <span />
          <button onClick={() => void send("help", true)} disabled={busy}>{label("help")}</button>
        </div>
      </section>
      {error && <div className="notice error" role="alert"><p>{error}</p><button aria-label={label("close")} onClick={() => setError("")}><X size={18} /></button></div>}
      {voiceMissing && <div className="notice" role="status"><p>{label("voiceMissing")}</p></div>}
      {!boot && !error && <div className="loading"><Loader2 className="spin" />{label("thinking")}</div>}
      {experience?.pendingReorder && <section className="reorder-card" aria-label={language === "hi" ? "पिछली पसंद" : "Your previous choice"}>
        <p className="source-caption">{language === "hi" ? "आपके पिछले डेमो ऑर्डर से" : "From your last simulated order"}</p>
        <h2>{experience.pendingReorder.item.name}</h2>
        <p>{experience.pendingReorder.item.pack} · {experience.pendingReorder.item.quantity} {language === "hi" ? "पैक" : "packs"}</p>
        <div className="reorder-actions"><button className="primary-button" disabled={busy} onClick={() => void send("yes", true)}>{language === "hi" ? "हाँ, यही जोड़ें" : "Yes, add it"}</button><button className="text-button" disabled={busy} onClick={() => void send("no", true)}>{language === "hi" ? "दूसरे विकल्प दिखाएं" : "Show other options"}</button></div>
      </section>}

      {view === "catalog" && !experience?.pendingReorder && <section className="catalog" aria-label={label("catalog")}>
        <div className="section-top"><h2>{label("catalog")}</h2><span>{isLive ? label(boot?.swiggyConnected ? "connected" : "disconnected") : label("sample")}</span></div>
        {isLive && experience?.query && <p className="source-caption">{label("searchContext")}: {experience.query}{experience.searchFilters?.inStockOnly ? ` · ${label("inStockOnly")}` : ""}{experience.searchFilters?.priceAscending ? ` · ${label("priceAscending")}` : ""}</p>}
        {isLive && !boot?.swiggyConnected ? <div className="connect-card"><span className="instamart-icon"><ShoppingBag size={27} /></span><h3>{label("connect")}</h3><p>{label("disconnected")}</p><button className="primary-button" disabled={busy} onClick={() => void send("connect swiggy", true)}>{label("connect")}<ExternalLink size={16} /></button></div> :
          visible.length ? <>
            {isLive && experience?.address && <p className="address-line"><MapPin size={13} />{experience.address.label} · {experience.address.address}</p>}
            <div className="products">{visible.map((p, index) => <article className="product" key={p.id}>
              <div className="product-image" style={"color" in p ? { background: `${p.color}25` } : undefined}>
                <span className="option">{index + 1}</span>
                {"art" in p ? <ProductArt product={p} /> : p.image ? <img src={p.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <ShoppingBag size={42} strokeWidth={1} />}
              </div>
              <div className="product-information">{"brand" in p && <p className="brand-name">{p.brand}</p>}<h3>{p.name}</h3><p className="pack">{p.pack}</p><div className="product-bottom"><strong>{price(p.price)}</strong><button disabled={busy || ("available" in p && !p.available)} aria-label={`${label("add")}: ${p.name}, ${p.pack}, ${price(p.price)}`} onClick={() => void send(`option ${index + 1}`, true)}><Plus size={16} />{label("add")}</button></div>{"available" in p && !p.available && <p className="out-of-stock">{label("unavailable")}</p>}</div>
            </article>)}</div>
            <nav className="pagination" aria-label={label("catalog")}><button disabled={busy || !experience?.page} onClick={() => void send("previous", true)}><ChevronLeft size={17} />{label("previous")}</button><span>{(experience?.page ?? 0) + 1} / {pages}</span><button disabled={busy || (experience?.page ?? 0) >= pages - 1} onClick={() => void send("next", true)}>{label("next")}<ChevronRight size={17} /></button></nav>
          </> : <div className="empty"><ShoppingBag size={28} /><p>{experience?.homeAfterOrder ? (language === "hi" ? "जब तैयार हों, बताएं क्या चाहिए।" : "A fresh start. Tell me what you need whenever you're ready.") : label(isLive && experience?.searchFilters?.inStockOnly ? "noStockMatches" : "noResults")}</p>{experience?.homeAfterOrder && <button className="text-button" onClick={() => void send("my orders", true)} disabled={busy}>{label("orders")}</button>}</div>}
      </section>}

      {view === "cart" && <section className="detail-view" aria-label={label("cart")}>
        <button className="back" onClick={() => void send("go back", true)} disabled={busy}><ArrowLeft size={17} />{label("back")}</button>
        <p className="source-caption">{isLive ? label("connected") : label("sample")}</p>
        {!items.length ? <div className="empty"><ShoppingBag size={30} /><p>{label("empty")}</p></div> : <>
          <div className="cart-lines">{items.map((p, i) => <article className="cart-line" key={p.id}><span className="line-number">{i + 1}</span><div className="cart-description"><h3>{p.name}</h3><p>{p.pack}</p></div><div className="stepper"><button disabled={busy} aria-label={`${label("remove")}: ${p.name}`} onClick={() => void send(p.quantity === 1 ? `remove ${p.name}` : `change ${p.name} to ${p.quantity - 1}`, true)}><Minus size={15} /></button><span>{p.quantity}</span><button disabled={busy} aria-label={`${label("add")}: ${p.name}`} onClick={() => void send(`change ${p.name} to ${p.quantity + 1}`, true)}><Plus size={15} /></button></div>{!isLive && <strong>{price(p.price * p.quantity)}</strong>}</article>)}</div>
          {!isLive && <div className="bill-row"><span>{label("delivery")}</span><span>{price(delivery)}</span></div>}
          <div className="bill-total"><span>{label("total")}</span><strong>{isLive ? experience?.cart?.total || "—" : price(subtotal + delivery)}</strong></div>
          {experience?.cart?.warning && isLive && <p className="notice">{experience.cart.warning}</p>}
          {!isLive && <button className="primary-button wide" disabled={busy} onClick={() => void send(boot?.state.pending ? "yes confirm" : "checkout", true)}>{label(boot?.state.pending ? "confirm" : "review")}<ArrowRight size={17} /></button>}
          {isLive && <button className="primary-button wide" disabled={busy} onClick={() => void send("complete my order", true)}>{language === "hi" ? "डेमो ऑर्डर पूरा करें" : "Complete simulated order"}<ArrowRight size={17} /></button>}
        </>}
        <p className="fine-print">{isLive ? (language === "hi" ? "डेमो पूरा करने पर असली Swiggy टोकरी खाली होगी। कोई असली ऑर्डर या भुगतान नहीं होगा।" : "Completing the simulation empties your real Swiggy basket. No real order or payment is placed.") : label(boot?.state.pending ? "pending" : "sample")}</p>
      </section>}

      {view === "addresses" && <section className="detail-view"><button className="back" onClick={() => void send("cancel", true)} disabled={busy}><ArrowLeft size={17} />{label("back")}</button><p className="fine-print">{label("addressHint")}</p>{experience?.addresses.map((address, i) => <button className="address-choice" key={address.id} aria-pressed={address.id === experience.address?.id} disabled={busy} onClick={() => void send(String(i + 1), true)}><span className="line-number">{i + 1}</span><span><strong>{address.label}</strong><small>{address.address}</small></span><ChevronRight size={17} /></button>)}</section>}

      {view === "settings" && <section className="detail-view settings" aria-label={label("settings")}>
        <button className="back" onClick={() => void send("go back", true)} disabled={busy}><ArrowLeft size={17} />{label("back")}</button>
        <label className="setting-row"><span>{label("language")}</span><select value={preferences.language} onChange={e => changeLanguage(e.target.value)} disabled={busy}><option value="auto">{label("auto")}</option>{choices.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
        {(["autoSend", "audio", "slow", "largeText", "contrast"] as const).map(key => {
          const prefKey = ({ autoSend: "autoSend", audio: "muted", slow: "slow", largeText: "large", contrast: "contrast" } as const)[key];
          const checked = key === "audio" ? !preferences.muted : preferences[prefKey];
          return <label className="setting-row" key={key}><span>{label(key)}{key === "autoSend" && <small>{label("autoHint")}</small>}</span><input type="checkbox" checked={checked} onChange={e => { setPreference(prefKey, key === "audio" ? !e.target.checked : e.target.checked); if (key === "audio") stop(); }} /></label>;
        })}
        <div className="setting-row"><span>{label("live")}<small>{label(boot?.swiggyConnected ? "connected" : "disconnected")}</small></span><button className="text-button" disabled={busy} onClick={() => void send("connect swiggy", true)}>{label("connect")}<ExternalLink size={14} /></button></div>
        {isLive && boot?.swiggyConnected && <div className="setting-row"><span>{label("changeAddress")}<small>{experience?.address?.label}</small></span><button className="text-button" disabled={busy} onClick={() => void send("change my address", true)}>{label("changeAddress")}<MapPin size={14} /></button></div>}
        <div className="reset-settings">
          <button className="text-button" disabled={busy} aria-describedby="reset-hint" onClick={() => void send("reset app", true)}>{label("resetApp")}</button>
          <p id="reset-hint" className="fine-print">{label("resetHint")}</p>
        </div>
        <p className="fine-print">{label("keyboardHint")}</p>
        <p className="technical-info">{boot?.provider} · {boot?.configured ? "configured" : "key or model not set"} · {voices.filter(v => v.lang.split("-")[0] === language.split("-")[0]).length} system voices ({language})</p>
      </section>}

      {view === "orders" && <section className="detail-view"><button className="back" onClick={() => void send("go back", true)}><ArrowLeft size={17} />{label("back")}</button>{experience?.orderHistory?.map(order => <article className="saved-order" key={order.id}><div className="order"><Check size={20} /><span><strong>{order.id}</strong><small>{order.store} · {language === "hi" ? "सिमुलेशन" : "simulated"} · {new Date(order.createdAt).toLocaleDateString()}</small></span><strong>{order.total}</strong></div><p>{order.items.map(p => `${p.quantity} × ${p.name}, ${p.pack}`).join(" · ")}</p><p className="fine-print">{order.address.label} · {order.address.address}</p></article>)}{boot?.state.orders.filter(order => !experience?.orderHistory?.some(o => o.id === order.id)).map(order => <div className="order" key={order.id}><Check size={20} /><span><strong>{order.id}</strong><small>{label("demo")} · {order.status}</small></span><strong>{price(order.total)}</strong></div>)}</section>}
    </main>

    <div className="input-dock">
      <form className={`input-box ${draft && preferences.autoSend ? "has-text" : ""}`} onSubmit={event => { event.preventDefault(); void send(draft); }}>
        <AudioLines size={22} className="input-icon" />
        <label className="sr-only" htmlFor="dictation">{label("hint")}. {label(preferences.autoSend ? "autoSend" : "send")}.</label>
        <textarea id="dictation" ref={input} autoFocus rows={1} maxLength={2000} value={draft} placeholder={label("placeholder")} aria-describedby="input-help" aria-busy={busy} onChange={event => { stop(); setFailedDraft(null); setDraft(event.target.value); }} onCompositionStart={() => setComposing(true)} onCompositionEnd={event => { setComposing(false); setFailedDraft(null); setDraft(event.currentTarget.value); }} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(draft); } }} />
        <button className="send" type="submit" disabled={busy || !draft.trim() || !boot} aria-label={label("send")}>{busy ? <Loader2 size={19} className="spin" /> : <ArrowUp size={20} />}</button>
      </form>
      <p id="input-help"><span className="wispr-wordmark"><AudioLines size={11} />Wispr Flow</span><span>·</span>{label(preferences.autoSend ? "autoSend" : "send")}</p>
    </div>
    {completion && <OrderCelebration order={completion} language={language} onDone={finishCelebration} />}
  </div>;
}
