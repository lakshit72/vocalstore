// Reset is an explicit command, never inferred by the language model.
export function resetAppRequest(text: string): boolean {
  const value = text.toLowerCase().replace(/[.!?,।]/g, "").trim();
  return /^(?:please )?reset (?:the |my )?app(?:lication)?(?: please)?$/.test(value) ||
    /^(?:कृपया )?(?:ऐप|एप|app)(?: को)? (?:रीसेट|reset) (?:करें|कर दो|कर दीजिए)$/.test(value);
}
