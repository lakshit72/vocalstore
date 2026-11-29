export type Preferences = {
  version: 2; autoSend: boolean; muted: boolean; large: boolean;
  contrast: boolean; slow: boolean; language: string;
};
export const defaults: Preferences = {
  version: 2, autoSend: true, muted: false, large: false,
  contrast: false, slow: false, language: "auto",
};
export function restorePreferences(raw: string | null): Preferences {
  try {
    const saved = JSON.parse(raw || "{}");
    const result = { ...defaults };
    for (const key of ["muted", "large", "contrast", "slow"] as const) {
      if (typeof saved?.[key] === "boolean") result[key] = saved[key];
    }
    // Version 1 saved autoSend=false on transport errors. Repair that legacy
    // state once; an explicit choice in the new version is still respected.
    if (saved?.version === 2 && typeof saved.autoSend === "boolean") result.autoSend = saved.autoSend;
    if (typeof saved?.language === "string") result.language = saved.language;
    return result;
  } catch { return { ...defaults }; }
}
