# Vocal Store — pitch review and presenter notes

## Files

- `Vocal-Store-Pitch-Deck.pdf`: submission deck, 12 slides, 16:9.
- `pitch-deck.html` and `deck.css`: editable source. Open the HTML in a browser; keep `assets/` alongside it.
- `previews/`: slide images for review or video editing.
- `build-deck.mjs`: PDF export and slide-boundary audit. Requires Playwright with Chromium as an authoring tool, separately from the app.

To regenerate with an available Playwright installation:

```bash
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node submission/build-deck.mjs
```

Set `CAPTURE_APP=1` to refresh the screenshot from localhost:5173 in a fresh browser session. The existing screenshot contains only Demo Store content.

## Review of the idea

**Strongest positioning:** a conversational grocery interface that preserves product details and makes corrections understandable. Lead with an everyday task and show the basket changing. The combination of multilingual input, explicit product selection and provider-result verification is the most defensible demonstration.

**Why it can be competitive:** the prototype connects an understandable accessibility problem to a working external commerce integration. Pack-count ambiguity and partial removal are specific, credible engineering challenges. The interface is visually coherent and small enough for a short demonstration.

**Novelty to explain carefully:** voice shopping is an established category. The current contribution is the task-specific orchestration: retaining search context, distinguishing multipack contents from quantity, handling clarification, separating removal from addition, and reporting the actual result. These are useful engineering choices; they are not yet a demonstrated commercial moat.

**Biggest evidence gap:** accessibility benefits remain a hypothesis until people from the intended user group try the system. Automated tests establish behavior under tested conditions, not independent usability. An observed pilot should measure task completion, assistance needed, mistakes and recovery.

**Adoption friction:** installing Wispr, using its shortcut, configuring a language model and signing into Swiggy all add setup work. Assisted onboarding is a plausible starting point, but must be validated. Mobile usage and deployment need more testing.

**Commercial hypothesis:** merchant integration/licensing is plausible if pilots show improved completion or reduced assistance. There is no validated pricing, revenue or distribution partnership yet. Avoid invented market sizes or competitor comparisons.

**Highest-value submission improvements:** verify Docker startup; rehearse the actual model/account setup; record a clear correction flow; add your confirmed team details and video link when available. The deck uses Vocal Store branding because team details and the official judging rubric were not supplied.

## Suggested narration for the main 10 slides

Use slides 11–12 for judge reference. A video under three minutes should include the actual app, rather than reading all 12 slides.

1. **Opening:** “Vocal Store lets you build a grocery basket in your own words. We are exploring a simpler route for people who find conventional shopping interfaces difficult.”
2. **Problem:** “Finding products is only part of the task. Reading variants, targeting controls and correcting a mistake can each add friction.”
3. **Product:** “The main screen keeps an orb, a reply and three numbered options. Wispr provides dictation; Vocal Store submits the text and manages the shopping task.”
4. **Concrete example:** “Two packets can mean two single packs or one two-pack. Here the shopper means the variant containing two packets, so the app selects that SKU and adds one unit.”
5. **Engineering:** “We preserve the current search, validate product details and compare cart results. If a provider retains an item after removal, the reply acknowledges partial success.”
6. **Architecture:** “React handles the interface. The server combines model interpretation with explicit state and validation. Swiggy MCP supplies live products and cart operations.”
7. **Evidence:** “The prototype has 57 passing automated tests and a passing production build. We have checked live account flows and local-model conversations; user trials are next.”
8. **Adoption:** “Our proposed first step is a small accessibility pilot with assisted onboarding. Longer term, we would test whether merchants want this interface embedded.”
9. **Validation:** “We will measure independent task completion and recovery from mistakes. These are more meaningful than simply counting API calls.”
10. **Close:** “Try a search, choose a pack, correct it and review the basket. Our goal is to make everyday shopping a little more independent.”

## Suggested sub-three-minute video structure

| Time | Content |
| --- | --- |
| 0:00–0:20 | Problem and product introduction |
| 0:20–1:35 | Actual Wispr input, Hindi search, variant choice, correction, basket review |
| 1:35–2:10 | Architecture and the pack/quantity distinction |
| 2:10–2:35 | Evidence, current scope and next validation step |
| 2:35–2:50 | Repository and closing |

Rehearse to check actual latency. Clearly identify recorded or edited segments and distinguish live cart operations from demo checkout.

## Likely judge questions

**What does Wispr do here?**  
Wispr Flow transcribes speech into the focused composer through its desktop shortcut. The app does not use a Wispr transcription API or control its microphone.

**Why not use dictation in an existing search box?**  
This prototype also manages follow-up choices, basket operations and corrections across turns. The demonstration should make that added behavior visible.

**Does it work without paid model credentials?**  
The bounded Demo Assistant works without a model key. Rich multilingual behavior requires a configured model; LM Studio can run locally. Wispr has its own installation and account requirements.

**Can it order groceries?**  
It browses live Instamart products and changes the real cart. Live checkout and payment are excluded. Demo checkout is simulated.

**Is the speech fully offline?**  
Reply speech uses native macOS speech in the local setup, with browser voices as fallback. Wispr, hosted models and Swiggy have their own service/network requirements. Do not describe the whole system as offline.

**Have target users validated it?**  
Not yet. The next proposed step is a 10–15-person pilot; that number is a plan, not completed research.

**What if a gift remains after removal?**  
The app reports the actual remaining line. The inspected Swiggy API exposed no separate gift-removal control.
