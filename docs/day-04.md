# Day 4 · How Genie turns a sentence into a safe order

[Open the live app](https://br-ancient-frost-bigaqo3l-twiggy.compute.c-5.ap-southeast-1.aws.neon.tech/) · [Review the agent code](../genie.ts) · [See the interface](../web/main.tsx)

Start in a fresh browser tab. The guest profile is vegetarian, in Bengaluru, with ₹500 and no saved allergies. Set your preferences first if those defaults differ from yours. All orders here are simulated.

## 1. Who decides what to do?

**Theory.** A chat interface displays a conversation. An agent uses that conversation to choose actions. A tool is an operation the agent can ask another program to perform. An important design question is which decisions can tolerate an imperfect prediction.

**In Twiggy.** Try “Kuch teekha 300 ke andar, bina peanut”. The browser sends POST /api/chat. The server reads the authenticated profile and calls view_cart to find the current total and revision. It extracts a spice preference, a rupee limit and a peanut exclusion. search_restaurants finds candidates. get_menu checks the selected restaurant. add_to_cart changes the cart. preview_order creates a five-minute proposal. Expand the tool trace to see those calls.

In the live test the result was a ₹272 Mysore Masala Dosa with an estimated 18-minute ETA. Stop here. Five operations have happened, yet there is no order. What operation is missing?

## 2. What part is AI?

**Theory.** A classifier maps an input to a category. Multinomial Naive Bayes estimates how likely each word is under each category. We add one to word counts to avoid giving an unseen word a probability of zero. We add logarithms of probabilities to compare categories without multiplying many tiny numbers.

**In Twiggy.** Read [intent.ts](../intent.ts). The local classifier learns word frequencies from a small handwritten set of cuisine examples. “Sweet treat” provides evidence for Desserts. “Wok” provides evidence for Chinese. When the top two categories are too close, it declines to choose. A separate parser recognizes dish names, quantities, dietary terms, rupee amounts and minutes. The controller uses explicit rules to select tools and format replies.

The initial Day 4 release was tested in local-classifier mode. No hosted language model was used in those checks. A server-side Groq adapter can propose additional search fields if a key is configured. It sends the current search message to Groq and only accepts a search tool call. Update on 26 Dec (IST) — the hosted adapter is now verified with openai/gpt-oss-20b. “मसाला डोसा चाहिए” produced a search tool call and a dosa preview. Earlier Llama requests returned model_not_found, but normal responses still appeared because of local fallback. The inference event now distinguishes those paths. The local classifier has limited vocabulary and cannot be relied on to understand every paraphrase. Chat exclusions depend on recognizing words. Set allergies in the profile and remember that menu labels cannot certify kitchen safety.

## 3. Why ask instead of acting?

**Theory.** Missing information and forbidden actions need different responses. If the user leaves out a necessary detail, ask for it. If a proposed action violates a rule, refuse it and leave the existing state intact.

**In Twiggy.** In an empty cart, “make it two” has no target. Genie asks which dish. With a single dosa, the same sentence sets the quantity to two. Two ₹272 dosas cost ₹544. Even the default ₹500 budget blocks that change. To practice successful edits, save a ₹1,000 budget and start a new request without a smaller chat limit.

Try “spicy vegetarian food”, then “make it two”, then “swap it for something less spicy”. The replacement must have a lower spice level. The server checks the proposed replacement before saving it. One database write removes the old item and adds the new one. A failed replacement leaves the old cart available.

## 4. How can a double click become a second yes?

**Theory.** If a web page sends two identical approvals, the second request may arrive after the first finishes. A simple “currently processing” flag cannot prevent every delayed retry.

**In Twiggy.** The checkout confirmation ID stays on the server. A separate random approval key identifies the exact preview shown to this browser. The agent checks both a standalone affirmative message and the matching key. For a high-value order the first approval returns CONFIRM_AGAIN, creates a new approval key, and keeps the original expiry. A delayed duplicate of the first approval cannot approve the second step. If the approval is stale, review the cart again.

Three protections work together.

1. A session lease prevents simultaneous chat turns for the same login. A turn ID stops an old response from overwriting a newer turn's saved context.
2. The cart revision protects edits across tabs and MCP clients.
3. The single-use preview and conditional database update protect order creation. Even an external MCP client has to present the current confirmation. External clients are responsible for actually asking their users.

To reproduce the expensive order, set the budget to ₹5,000 and request “Order 10 Mysore Masala Dosa”. Our live run totalled ₹3,410. Confirm once and observe the second prompt. Confirm again, then cancel within 60 seconds. Do not increase a real user's budget without their explicit request.

## 5. Where does the chat stream come from?

**Theory.** An ordinary HTTP response often arrives as a single result. Server-Sent Events (SSE) lets a server send a sequence of events on one response. The browser can update as each arrives.

**In Twiggy.** The chat endpoint emits tool names during execution, then sends a formatted response in chunks and a final structured event. This is application streaming. We do not claim the chunks are live language-model tokens. A separate authenticated stream at /api/live/:id reads the order state approximately every three seconds and sends changes into chat. Refreshing the page can restore the current cart and last tracked order in the tab. The full chat transcript is held in React state and is lost on refresh.

## 6. Why share MCP tools?

External clients connect to /mcp over Streamable HTTP. Genie uses the official SDK's in-memory client and server pair inside one process. Both register the same tools in [mcp.ts](../mcp.ts). This avoids a network trip back to our own server. It also means a successful browser test alone cannot verify remote MCP. We separately used MCP Inspector against the public endpoint to discover tools, add D2114 and read the resulting cart.

## 7. Two failures to explain in your own words

**Wrong protein.** The first sample run mapped “chicken biryani for two” to “biryani” and chose mutton. The phrase “chicken biryani” now takes precedence over the generic word. A regression test checks the protein and quantity together.

**Hinglish.** One early classifier example used “kuch” only in dessert examples. The model interpreted it as evidence for dessert even in “kuch teekha”. The spicy-dessert combination returned no match. We removed generic words such as “kuch” and “dinner” from cuisine examples and reran tests. This illustrates how even a small model can learn an accidental association.

These are development findings. Day 5 needs a separate reproducible end-to-end evaluation with measured results.

## 8. Practice for the interview

Explain the difference between the bearer token, cart revision, browser approval key and MCP confirmation ID. Then answer why a model may suggest a dish but cannot itself supply user consent. Finally demonstrate a failed edit while the original cart stays unchanged.
