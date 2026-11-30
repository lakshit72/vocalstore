# Shopping-flow review — 30 November 2026

## Issues found and fixed

- Address selection used the product selector's 1–3 grammar. It now supports all listed addresses, English number words, Hindi number words and Devanagari digits.
- Long address-selection sentences did not match short saved labels. Unique label mentions and unambiguous saved-address details now resolve directly.
- Address choices depended on model rewriting. They now resolve against the original wording, independently of the model.
- Flat/tower numbers could be confused with option numbers. Only explicit option/address-number grammar selects an index; conflicting or ambiguous descriptions ask again.
- The address screen intercepted basket/settings/back commands. Those commands now work; “home” still selects the saved Home address while choosing.
- Failed availability reads discarded the pending item. They now retain it for an explicit retry; uncertain cart writes consume it to prevent an automatic duplicate.
- Products from a previous location remained visible after a location change. Those results are cleared and refreshed, and plain-product constraints remain applied.
- A reload with an empty catalog could start a search over address selection. Startup now respects the current view, query and pending action.
- Leaving/cancelling or starting a new search could retain an old pending add. Those paths now clear it.
- Added a visible Back/cancel control to address selection.

## Verification

### Automated server checks

`npm test`: **73 tests passed**.

Coverage includes:

- All six address choices, with and without pending additions.
- Both reported user utterances, plus short names, natural English phrasing, Hindi choices and descriptive selections.
- Invalid indices, negative requests, duplicate/ambiguous details and conflicting name/number selections.
- Basket/settings navigation, cancellation, new search, disconnection, read failures and uncertain write failures.
- Original quantity and exact SKU preservation, existing basket-line preservation, unavailable variants and single execution after selection.
- Existing regressions for plain curd, multipacks, stock filtering, removals, translation, voice controls and demo checkout.

`npm run build`: **passed**.

### Browser integration

The actual React frontend and server `turn` function were connected using intercepted API requests and a simulated commerce provider. Playwright ran four scenarios:

1. Click address 5.
2. Dictate “पता नंबर 5 का प्रयोग करें।” and let the actual auto-submit timer send it.
3. Cancel using the address screen's Back button.
4. Open the basket from address selection, return to address selection and use a full label sentence.

All passed, with zero uncaught browser errors. Reload checks confirmed no startup search over pending selection and no duplicate add after completion.

Reproduction:

```bash
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs npx tsx scripts/check-address-ui.ts
```

Run the development UI on localhost:5173 first. Playwright is an optional external test tool, not an application dependency. The script intercepts API calls and uses synthetic account data.

### Real-service, read-only verification

- Replayed both latest saved address-selection requests against a copy of the session.
- Read live Instamart product availability for the selected address.
- Confirmed the pending selection stayed **Amul Masti Dahi, 380 g × 2, quantity 1**.
- Exercised the full sequence with configured Groq: cancel → plain-curd search → named two-pack add → Hindi address choice → basket review → named removal.
- All steps completed without warnings.

Cart additions and removals in these checks were simulated. No verification step changed the user's live basket or saved conversation. This validates local flow and read-side integration; it does not establish that Swiggy will accept every real cart update or keep availability unchanged.
