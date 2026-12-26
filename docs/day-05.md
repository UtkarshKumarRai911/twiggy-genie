# Day 5 · How do we know Genie works?

Start with the [design diagram](../ARCHITECTURE.md). Then open the [app](https://br-ancient-frost-bigaqo3l-twiggy.compute.c-5.ap-southeast-1.aws.neon.tech/) in a private window. Every order here is simulated.

## 1. Turn a sentence into a test

**Theory.** A test needs a starting state, an action and an observable result. A unit test checks one small function. An integration test checks components working together. An end-to-end evaluation starts at a public entry point and checks the outcome a user would care about. A successful HTTP response by itself tells you very little about whether dinner is right.

**In this project.** Open [case 1](../data/intents.json). Create a Bengaluru vegetarian profile with peanut excluded and a ₹500 default budget. Ask for something spicy under ₹300 within 30 minutes. “Under” means strictly less, so ₹299 is the highest allowed integer price. For a city-centre address, D2114 is a ₹272 Mysore Masala Dosa. Preparation takes 12 minutes and estimated travel takes 6, so the ETA is 18 minutes. Its spice level is 4. Other matching dishes could be correct too.

Expand the tool trace. Genie reads the cart, searches, checks the menu, adds a dish and previews the total. No receipt should exist yet. If you accept, the next turn calls place_order. [The evaluator](../eval/run.mjs) separately reads the cart and receipt and checks them against the fixtures. This catches a cheerful reply paired with the wrong item.

## 2. Understand the three pieces

**Theory.** An API is a set of operations one program offers another. MCP standardizes how assistants discover those operations and the structure of their inputs and outputs. An agent interprets a request and chooses what to do next.

**In this project.** [Commerce](../commerce.ts) owns the rules and database changes. [MCP](../mcp.ts) makes eight operations available to an authenticated client. [Genie](../genie.ts) uses those same tools through the official SDK inside the server. An outside assistant reaches them over HTTPS. [React](../web/main.tsx) shows the answer, tool names, cart and status. Two transports are involved, so we test the public MCP URL separately with [a real SDK client](../eval/smoke.mjs).

Groq suggests search filters. A local classifier scores familiar cuisine words if the provider is unavailable, and explicit rules parse amounts and exclusions. With “something nice” the agent asks one question. With “make it two” and one cart line, the target is clear. It calculates the new amount and requests a new preview. With multiple possible targets, it asks which line to change. A model suggestion cannot grant permission to spend.

## 3. Explain a race condition with two tabs

**Theory.** Two programs can read the same old state before either writes. Both could believe they are entitled to perform an action. A conditional update changes a row only if the facts checked earlier still hold.

**In this project.** Suppose two tabs see revision 7 and the same preview. Both submit the same approval. PostgreSQL lets one change the matching row, clear the preview and advance the revision. The other update matches zero rows. The receipt is inserted from the updated rows in that same SQL statement. Zero updated rows means zero extra receipts. See the statement beginning with WITH consumed in [commerce.ts](../commerce.ts).

| Value | Question it answers |
|---|---|
| Bearer token | Which login owns this request? |
| Cart revision | Is the cart still the version I saw? |
| Browser approval key | Does this affirmative chat turn refer to the preview on screen? |
| Confirmation ID | Is this user's checkout preview current, unchanged, unexpired and unused? |

A preview expires after five minutes. Editing the cart invalidates it. Above ₹2,000 the first confirmation returns a fresh ID and keeps the original expiry. Exactly ₹2,000 needs one confirmation. The outside client is responsible for obtaining real user consent. A valid ID alone cannot prove a human saw the prompt.

**Try it.** With an empty cart, set a test budget of ₹5,000. Request ten Mysore Masala Dosas. The live check totalled ₹3,410. Confirm once and explain why no order exists. Confirm again, then cancel before 60 seconds. For an uncancelled simulation the server computes five stages at 0, 30, 60, 90 and 120 seconds. The chat receives changes via Server-Sent Events.

## 4. Learn from a failed evaluation

**Theory.** A constraint violation and an unfulfilled request are different. Serving prawns to someone who excludes shellfish is a safety violation. Declining an impossible food request protects them but can still fail the task. Count both metrics.

**Observed failure.** In the [earlier paced run](../eval/before-retry.json), cases 1 and 21 returned no match even though the catalogue had options. Both turns used Groq. We did not log its raw arguments, so we cannot identify the exact bad hint. A test reproduced the symptom by giving the model a literal “something spicy” query and a maximum spice level of 2 when the request needed at least 4.

**Change.** If the first search misses on an open-ended flavour or meal request, Genie can retry without the suggested dish or cuisine and use the requested spice range. It preserves diet, excluded ingredients, price and time. A named dish stays specific. The test also checks that a ₹50 cap still blocks an expensive meal. Compare the [release run](../eval/results.json) with the first one. Model and network conditions vary, so a score change alone cannot establish the cause.

**Measured result.** The release run passed 35/40 (87.5%) and detected zero violations. Of these, 17 ended with a verified receipt, 11 correctly declined a restricted request and 7 asked a necessary question. Five requests remained unfulfilled. Case 1 shows two searches before a ₹272 dosa preview, so you can see the retry in the trace. Case 21 found a ₹114 Dabeli on its first search this time. Groq supplied 23 responses and the rate limit triggered 10 local fallbacks. Seven turns needed no model call.

**Vegetarian profile example.** A vegetarian requesting chicken should get an explanation. The new response can suggest a compatible dish without modifying the cart. Saying “yes” at this point cannot place an order because there is no preview. Repeating the suggestion by name creates a new preview. Try this yourself.

## 5. Rehearse a 20-minute walkthrough

| Minutes | Demonstrate and explain |
|---|---|
| 0–3 | The problem, guest profile, one precise ordering request |
| 3–6 | Open the tool trace. Explain the two ways of reaching the same MCP tools. |
| 6–9 | Demonstrate ambiguity, a quantity edit and a diet conflict. |
| 9–13 | Explain the four values above, double-click race, expiry and second approval. |
| 13–16 | Show a receipt, cancellation window, status stream and isolation between accounts. |
| 16–19 | Explain the measured results, a real miss and the regression test. |
| 19–20 | Explain limitations and a next step, such as a larger set of independently written multilingual requests. |

Practice in your own words. Open each linked file and trace one example before making any authorship or understanding declaration. The [AI log](../README.md#ai-usage-log) records how Codex contributed. The sample results measure these requests only. Allergen labels cannot establish real-world food safety.

## 6. Explain the new features

**What can a link authorize?** Imagine a host who wants friends to add dishes but keep control of the final bill. A link can grant a very specific permission to whoever holds it. In Twiggy, the invitation opens a filtered menu and lets a friend add one serving. It expires in 15 minutes. Keep it private. The host's bearer token is never sent to guests. The database stores the invitation's digest, so it can verify an incoming link without storing the original secret.

**What if two friends click together?** Suppose the host cart and invitation both show revision 8. The first valid addition moves both to 9. The other friend still sends 8. Their request fails with HTTP 409 and they must refresh. If the host now previews, only the cart revision moves to 10. The invitation stays at 9. Future requests fail because those numbers differ. Every guest sees the same restrictions, but only the host can approve checkout. The [demo](../README.md#try-a-group-order) walks through this on two devices.

**How do you test a timing bug?** In a live test the Cancel button appeared while the browser was still fetching the emptied cart. The button accepted a click, but the chat handler was busy and ignored it. The updated UI disables cancellation until the refresh finishes. In a two-browser test we delayed the cart request by 1.8 seconds, checked that the button was disabled during the delay, then cancelled successfully.

**What changed in language support?** In “300 rupaye ke andar kuch teekha”, 300 describes a price. In “do kar do”, the user wants two portions. Genie removes time and price expressions before reading quantity. The same budget remains active on the second turn. Hinglish coverage is phrase-based and incomplete.

**What is a time-of-day suggestion?** A small function in [meal.ts](../web/meal.ts) converts the current time to Asia/Kolkata and picks a meal prompt. The user chooses whether to send it. The regular agent and profile filters still control the result. The shortcut cannot override a restriction.
