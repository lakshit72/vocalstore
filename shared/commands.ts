export const commandText = (text: string) => text.toLowerCase().normalize("NFC")
  .replace(/[.!?,।]/g, "").replace(/\s+/g, " ").trim();
export const conversationalText = (text: string) => commandText(text.replace(
  /^(?:(?:hi|hello|hey|okay|ok|great|thanks|thank you)\s*[,!.।]\s*)+/i, "",
));

// Common conversational controls must work even when the model is unavailable,
// and must take priority over a pending product/address choice.
export function basicCommand(text: string): string | undefined {
  const t = conversationalText(text).replace(/^(?:(?:please|can you|could you|would you)\s+)+/, "").replace(/\s+please$/, "");
  const hindi: Record<string, string> = {
    "मदद": "help", "आप क्या कर सकते हैं": "help",
    "मेरी टोकरी दिखाओ": "show my basket", "मेरी टोकरी खोलो": "show my basket",
    "मेरी cart खोल दीजिए": "show my basket", "मेरी कार्ट खोल दीजिए": "show my basket",
    "मेरी कार्ट दिखाओ": "show my basket", "टोकरी दिखाओ": "show my basket",
    "पूरी टोकरी पढ़ो": "read entire basket",
    "सेटिंग खोलो": "open settings", "सेटिंग्स खोलो": "open settings",
    "मेरे ऑर्डर दिखाओ": "my orders", "वापस": "go back", "वापस जाओ": "go back",
    "अगला": "next", "अगले": "next", "पिछला": "previous",
    "रुको": "stop", "रुकें": "stop", "चुप": "stop",
    "फिर से सुनाओ": "repeat", "दोबारा बोलिए": "repeat", "फिर से": "repeat",
    "रद्द करें": "cancel", "रद्द करो": "cancel", "रद्द": "cancel",
    "धीरे बोलो": "speak slower", "धीरे बोलिए": "speak slower",
  };
  if (hindi[t]) return hindi[t];
  if (/^(?:help|help me|what can (?:i say|you do)|how (?:do i use this|does this work)|show (?:me )?(?:the )?commands)$/.test(t)) return "help";
  if (/^(?:stop|quiet|pause|stop speaking|stop talking|be quiet)$/.test(t)) return "stop";
  if (/^(?:repeat(?: that| the last reply)?|say (?:that|it) again|read (?:the )?(?:last )?reply)$/.test(t)) return "repeat";
  if (/^(?:cancel(?: that)?|never ?mind)$/.test(t)) return "cancel";
  if (/^(?:next(?: page| options?| products?)?|more options)$/.test(t)) return "next";
  if (/^(?:previous(?: page| options?| products?)?|go to (?:the )?previous page)$/.test(t)) return "previous";
  if (/^(?:total|how much|what(?:'s| is) (?:my |the )?(?:(?:basket|cart) )?total|how much is (?:my |the )?(?:(?:basket|cart) )?total)$/.test(t)) return "total";
  if (/^(?:(?:show|read|open|view)(?: me)? (?:my |the )?(?:entire |whole )?(?:cart|basket)|(?:take me|go) to (?:my |the )?(?:cart|basket)|what(?:'s| is) in (?:my |the )?(?:cart|basket)|cart|basket)$/.test(t)) {
    return /entire|whole/.test(t) ? "read entire basket" : "show my basket";
  }
  if (/^(?:(?:open|show)(?: me)? (?:the )?)?(?:settings|preferences)$/.test(t)) return "open settings";
  if (/^(?:my orders|(?:show|read)(?: me)? (?:my |the )?orders|(?:show )?(?:my )?order history|where is my order)$/.test(t)) return "my orders";
  if (/^(?:go back|back|home|go home|take me (?:home|back)|go back to (?:products|shopping)|show (?:me )?(?:the )?(?:products|catalog)|close(?: settings|basket|cart)?)$/.test(t)) return "go back";
  if (/^(?:(?:take me|go|navigate)(?: back)? to (?:the )?|show(?: me)? (?:the )?)(?:home(?: screen| page)?|homepage)$/.test(t)) return "go back";
  if (/^(?:speak slower|speak more slowly|slow down|slower)$/.test(t)) return "speak slower";
  if (/^(?:normal speed|speak faster)$/.test(t)) return "normal speed";
  if (/^(?:larger text|bigger text|increase text size)$/.test(t)) return "larger text";
  if (/^(?:smaller text|normal text|reduce text size)$/.test(t)) return "smaller text";
  if (/^(?:high contrast|increase contrast)$/.test(t)) return "high contrast";
  if (/^(?:normal contrast|turn off high contrast)$/.test(t)) return "normal contrast";
  if (/^(?:mute|mute voice|turn off spoken replies)$/.test(t)) return "mute";
  if (/^(?:unmute|turn on spoken replies)$/.test(t)) return "unmute";
  if (/^(?:enable auto send|turn on auto send)$/.test(t)) return "enable auto send";
  if (/^(?:disable auto send|turn off auto send)$/.test(t)) return "disable auto send";
  return undefined;
}

export function hindiControlReply(command: string): string | undefined {
  return ({
    stop: "रुक गया। जब तैयार हों, अगली बात कहें।",
    "open settings": "सेटिंग खुल गई हैं। भाषा, आवाज़, अक्षरों का आकार या पता बदल सकते हैं।",
    "speak slower": "अब मैं धीरे बोलूँगा।",
    "normal speed": "अब मैं सामान्य गति से बोलूँगा।",
    "larger text": "अक्षर बड़े कर दिए हैं।",
    "smaller text": "अक्षर सामान्य आकार में हैं।",
    "high contrast": "रंगों का अंतर बढ़ा दिया है।",
    "normal contrast": "सामान्य रंग वापस कर दिए हैं।",
    mute: "बोलकर जवाब बंद हैं। जवाब स्क्रीन पर पढ़ सकते हैं।",
    unmute: "बोलकर जवाब चालू हैं।",
    "enable auto send": "रुकने के बाद आपकी बात अपने आप भेजी जाएगी।",
    "disable auto send": "अपने आप भेजना बंद है। भेजने के लिए Enter या भेजें बटन दबाएँ।",
  } as Record<string, string>)[command];
}
