import type { Address } from "../shared/types.js";

const numbers: Record<string, number> = {
  one: 1, first: 1, two: 2, second: 2, three: 3, third: 3, four: 4, fourth: 4,
  five: 5, fifth: 5, six: 6, sixth: 6, seven: 7, seventh: 7, eight: 8, eighth: 8,
  nine: 9, ninth: 9, ten: 10, tenth: 10,
  एक: 1, पहला: 1, पहले: 1, दो: 2, दूसरा: 2, दूसरे: 2, तीन: 3, तीसरा: 3, तीसरे: 3,
  चार: 4, चौथा: 4, चौथे: 4, पांच: 5, पाँच: 5, पांचवा: 5, पाँचवाँ: 5, पांचवें: 5,
  छह: 6, छः: 6, छठा: 6, सात: 7, आठ: 8, नौ: 9, दस: 10,
};
const clean = (s: string) => s.toLowerCase().normalize("NFC")
  .replace(/[०-९]/g, n => String(n.charCodeAt(0) - 0x966))
  .replace(/[.,!?।"'“”]/g, " ").replace(/\s+/g, " ").trim();
const contains = (text: string, part: string) => ` ${text} `.includes(` ${part} `);
const aliases: Record<string, string[]> = { other: ["अदर"], home: ["होम"], work: ["वर्क"] };
const labels = (address: Address) => [clean(address.label), ...(aliases[clean(address.label)] ?? [])];

export function addressChoice(text: string, addresses: Address[]): Address | undefined {
  const t = clean(text);
  if (/\b(?:not|don t|dont|never|cancel)\b|नहीं|मत|रद्द/.test(t)) return undefined;
  const number = "(\\d+|" + Object.keys(numbers).join("|") + ")";
  // Only address-choice grammar: flat/tower/postcode numbers aren't option numbers.
  const selection = t.match(new RegExp(`^(?:(?:please |use |the |select |choose |delivery |address |option |number |कृपया |पता |पते |नंबर |विकल्प )*)${number}(?:\\s+(?:please|address|option|one|वाला|वाले|पता|पते|का|को|प्रयोग|इस्तेमाल|चुनें|चुन|लें|लीजिए|दीजिए|करें|करो|कर|दो|कीजिए))*$`));
  const marked = [...t.matchAll(new RegExp(`(?:^|\\s)(?:option|address(?: number)?|पता(?: नंबर)?|पते(?: नंबर)?|विकल्प|number|नंबर)\\s+${number}(?=\\s|$)`, "g"))]
    .filter(m => !/\b(?:flat|tower|floor|house|plot|building|door)\s*$/.test(t.slice(0, m.index)));
  const indexes = [...new Set(marked.map(m => numbers[m[1]] ?? Number(m[1])))];
  if (indexes.length > 1) return undefined;
  const index = selection ? numbers[selection[1]] ?? Number(selection[1]) : indexes[0];
  const named = addresses.filter(a => labels(a).some(label => contains(t, label)));
  // Remove only choice grammar/labels, retaining all meaningful address details.
  // Duplicate labels can then be narrowed by locality, building and flat number.
  const ignored = new Set("please can could you use select choose deliver delivery to for the my address at flat number tower floor named name called labelled वाला वाले पता पते का के की को लिए प्रयोग इस्तेमाल करें कर करो दो मुझे पर कृपया नाम चुन चुनें लें लीजिए दीजिए जो है".split(" "));
  const labelWords = new Set(named.flatMap(a => labels(a).flatMap(label => label.split(/\s+/))));
  let detailsText = t;
  for (const match of [...marked].reverse()) detailsText = detailsText.slice(0, match.index) + " " + detailsText.slice(match.index! + match[0].length);
  const tokens = selection ? [] : detailsText.split(/[\s/()-]+/).filter(w => w && !ignored.has(w) && !labelWords.has(w));
  const matchesDetails = (a: Address) => {
    const haystack = clean(a.address).split(/[\s/()-]+/);
    return tokens.every(w => haystack.includes(w));
  };
  if (index !== undefined) {
    const candidate = addresses[index - 1];
    return candidate && (!named.length || named.some(a => a.id === candidate.id)) && matchesDetails(candidate) ? candidate : undefined;
  }
  if (named.length) {
    const matches = named.filter(matchesDetails);
    return matches.length === 1 ? matches[0] : undefined;
  }
  // Descriptive selections must identify one saved address unambiguously.
  // Ignore polite request words but retain every meaningful detail/number.
  if (tokens.length < 2) return undefined;
  const details = addresses.filter(matchesDetails);
  return details.length === 1 ? details[0] : undefined;
}

export function addressChangeRequest(text: string): boolean {
  const t = clean(text);
  return /^(?:(?:please|can you|could you|i want to|i would like to)\s+)*(?:change|switch|choose|select|use|show|list)(?:\s+me)?\s+(?:(?:to|my|the|a|another|different|other|saved|delivery|shipping|all)\s+)*address(?:es)?(?:\s+please)?$/.test(t) ||
    /^(?:कृपया )?(?:(?:मेरा|मेरे|अपना|अपने|डिलीवरी|delivery) )?(?:पता|पते|address)(?: को)? (?:बदलें|बदलो|बदल दीजिए|बदल दो|बदल दें|बदलना है|change करें|change कर दो)$/.test(t) ||
    /^(?:कृपया )?(?:मुझे )?(?:(?:मेरे|दूसरे|अन्य|सभी|saved) )*(?:पते|पता|addresses) (?:दिखाओ|दिखाएं|दिखाएँ|दिखा दो|दिखा दीजिए)$/.test(t);
}
export function addressNavigation(text: string) {
  return addressChangeRequest(text) || /^(?:stop|quiet|pause|repeat(?: that)?|say that again|read reply|cancel(?: that)?|never ?mind|help|what can i say|go back|back|show products|show catalog|close|close basket|close settings|(?:show|read|open|view) (?:my |the |entire )?(?:cart|basket)|cart|basket|total|how much|(?:open |show )?(?:settings|preferences)|(?:switch to|use|open) (?:demo(?: store)?|swiggy|instamart)|connect (?:swiggy|instamart)|change language|speak (?:hindi|english|slower)|larger text|smaller text|high contrast|normal contrast|normal speed|mute|unmute|enable auto send|disable auto send)$/.test(text) ||
    /^(?:search for|find|browse)\s+/.test(text);
}
export function addressInput(text: string) {
  const t = clean(text);
  if (addressChangeRequest(t)) return "change address";
  const commands: Record<string, string> = {
    "पता बदलें": "change address", "पते दिखाओ": "show addresses", "रद्द करें": "cancel",
    "रद्द करो": "cancel", "रद्द": "cancel", "वापस": "go back", "रुको": "stop",
    "मेरी टोकरी दिखाओ": "show my basket", "टोकरी दिखाओ": "show my basket",
    "सेटिंग खोलो": "open settings", "मदद": "help", "फिर से": "repeat",
  };
  return commands[t] ?? t;
}
