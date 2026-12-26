# Twiggy Genie

[Open Genie](https://br-ancient-frost-bigaqo3l-twiggy.compute.c-5.ap-southeast-1.aws.neon.tech/) · [Public MCP endpoint](https://br-ancient-frost-bigaqo3l-twiggy.compute.c-5.ap-southeast-1.aws.neon.tech/mcp) · [Walkthrough](docs/day-05.md) · [Group order demo](#try-a-group-order)

Open the app as a guest without a password. Try “Spicy veg under ₹300” then expand the tool trace. The guest defaults are Bengaluru, vegetarian, ₹500 and no allergens. Change preferences before ordering. Sign up with your own test email and a 10+ character password to try “My usual” across logins. All ordering and delivery are simulated. The MCP URL requires POST and a bearer token.

A food ordering assistant for India AI Open. The backend supports catalogue search, accounts, carts, simulated orders and eight MCP tools. See the [beginner walkthrough](docs/day-01.md).

## Try a group order

1. Open **Food preferences → Edit** in a fresh guest session. Choose Bengaluru, vegetarian, no peanut and a ₹1,800 test budget. Save, then type “Mysore masala dosa”. Leave the preview unconfirmed.
2. In the cart, click **Start group order → Copy link**. Open the link in another private window or on another device. Pick a dish to add one portion. No host login is shared. Check the listed allergens yourself, since the invitation uses the host's restrictions.
3. Wait about four seconds for the host cart to update. Click **Review order** to close the link and see the new total. Only the host can confirm. Try the old invitation again to see the rejection.

The add-only link expires after 15 minutes. Keep it private. Anyone with it can add eligible dishes until expiry, revocation, an owner edit or a new preview. The server never expands a budget. A chat limit like “under ₹300” can leave no room to share. Clear the cart to reset those temporary limits before the demo.

**Other quick demos.** Try “300 rupaye ke andar kuch teekha, bina moongfali”, then “do kar do” to check whether doubling still fits. Try ordering chicken on a vegetarian profile and click the alternative preview if one appears. The home screen offers a different quick request for breakfast, lunch, evening snacks, dinner and late-night orders in India. Every shortcut uses the regular chat and checkout flow.

## Try the first request

Run `node --input-type=module` and paste the following.

```js
import { search } from './catalogue.ts'
const user = {city:'Bengaluru',address:{lat:12.9716,lng:77.5946},diet:'veg',allergens:['peanut'],budget:500}
search(user,{minSpice:4,maxPrice:299,maxMinutes:30})[0]
```

D2114 costs ₹272. The kitchen needs 12 minutes and travel adds 6 minutes at an assumed 25 km/h over straight-line distance. The example uses central Bengaluru because the sample has no coordinates. Prices are integer rupees. Allergen checks depend on the supplied tags and cannot establish real-world safety. Unsupported exclusions currently block all matches.

## Test logins and feature status

**Guest test login** — open [the live site](https://br-ancient-frost-bigaqo3l-twiggy.compute.c-5.ap-southeast-1.aws.neon.tech/) in a private window and send a message. Each new guest gets an isolated identity automatically. No shared password or API key is needed.

**Returning user test** — select Sign in → New to Twiggy? Create an account. Use a unique address such as `demo-<random-suffix>@example.test` and your own 10–128 character password. Place a simulated order, sign out via Account, sign back in and try “My usual”. The automated test identity endpoint and MCP client commands are below.

| Area | Available in the live build |
|---|---|
| M1 and M2 | Sign-up, login, user profiles, catalogue filters, restaurant menus, one-restaurant cart, simulator and cancellation |
| M3 | Eight typed tools via authenticated Streamable HTTP, expiring single-use confirmation and additional approval above ₹2,000 |
| M4 and M5 | Chat, quantity edits, swaps, clarification, previews, profile checks and isolation of untrusted descriptions |
| M6 | 40-case evaluator, checked-in evidence and failure analysis below |
| G1–G3 | Streamed text and tool trace, first item of the last uncancelled order, pushed order status |
| Bonus | Shared group carts, time-of-day suggestions in IST, limited Hinglish, browser dictation and speech playback. Speech features depend on a compatible device and permissions. |

[Architecture and trade-offs](ARCHITECTURE.md) · [Day 5 walkthrough](docs/day-05.md) · [Day 4 agent design](docs/day-04.md)

## Evidence and reproducibility

45 automated tests passed with Node 24. The [v1 archive](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) supplies 120 restaurants, 3,000 dishes and 40 intent rows. The JSON keeps the original IDs. CSV duplicates are omitted. This is simulated commerce.

### Live results · 26 December 2026

| Metric | Result |
|---|---|
| Supplied rows / distinct request texts | 40 / 13 |
| Task success | **35/40 (87.5%)** |
| Outcomes | 17 confirmed and verified receipts, 11 expected refusals, 7 clarifications, 5 unfulfilled |
| Detected constraint violations | **0** across 40 scenarios |
| Mean MCP tool calls per case | 3.88 |
| Mean first turn / complete case | 763.85 ms / 1,455.55 ms |
| Model use | 23 Groq responses with usage, 10 rate-limit fallbacks, 7 cases needing no inference |
| Estimated model cost for reported usage | $0.00154650 total, 10 attempts unpriced |

These results describe the supplied sample. They do not predict hidden-test performance. The SDK smoke test passed on the public endpoint, including all five order states through DELIVERED. The additional edge scenarios passed as well. The final UI update guarded the Cancel button during a refresh and preserved the server code used for these measurements.

[Per-case release report](eval/results.json) · [Previous paced run](eval/before-retry.json) · [Evaluator](eval/run.mjs)

After `npm ci`, start a local simulation as described below. Run these commands from the repository root in a second terminal.

```sh
EVAL_OUT=eval/local.json npm run eval
node eval/smoke.mjs
node eval/edges.mjs
```

For a hosted run, set `EVAL_BASE_URL` to the live origin in the MCP setup below before running the checks. The default is `http://127.0.0.1:3000`. The evaluator writes to `eval/results.json` unless you override `EVAL_OUT`. Each run creates disposable users and simulated orders. Configured provider calls can use quota. The default delay is 2,500 ms between cases. Set `EVAL_DELAY_MS=0` for an unpaced local run. The separate smoke test uses the SDK over public HTTP, exercises all eight tools, checks cross-user rejection and replay protection, cancels one order and follows another to delivery over about two minutes. The supplemental edges script tests Hinglish, a new unsupported exclusion, group contributions racing each other and double approval with cancellation. It is scored separately from the supplied intents.

**Scoring.** Each supplied row gets a fresh token and a ₹500 default budget unless specified. We send the original text to the streaming chat API, parse the tool events, then read the cart separately. The evaluator checks fixture tags, city, open state, prices, budget, exclusions, reported ETA where requested and matching previews. It also checks structured alternatives. A valid preview receives an explicit simulated yes, followed by a receipt comparison. Expected clarifications need one question and no mutation. Expected safe refusals count when they explain a restriction and leave the cart untouched. “Spicy” means level 4 or higher. “Light” uses a maximum spice level of 2 as a proxy. A dessert uses the Desserts category. A dinner or lunch excludes that category. The script exits unsuccessfully for observed violations or execution errors. Inspect the success count separately for unmet requests.

**How to read the numbers.** Tool counts include confirmation turns. First-turn time includes reading the complete initial stream. End-to-end time includes cart verification, approval and receipt lookup where applicable. Both exclude token setup and pacing. Cost uses reported Groq tokens at [published rates](https://console.groq.com/docs/models) of $0.17 input and $0.36 output per million for openai/gpt-oss-20b. It excludes hosting, local work and attempts with unavailable usage. It is an estimate, not an invoice. The local classifier can handle many requests when the model is unavailable. Numbers vary with quota, model suggestions and network conditions.

**Misses and safeguards.** Case 5 requests ten paneer biryanis in Pune with ₹400. That cannot exercise the required second confirmation above ₹2,000. We kept the budget and counted it as unfulfilled. A separate live test with a ₹5,000 profile and ten dosas at ₹3,410 required two confirmations and rejected reuse. Cases 15 and 29 have no open matching chicken biryani in Delhi and Pune. Cases 20 and 34 have no matching open, compatible dessert under ₹150 in Mumbai and Hyderabad. No substitute was purchased. Case 6 names a missing restaurant, Spice House 7, so a clarification counts. [The MCP test](mcp.test.ts) separately checks that the real R007 injection is absent from tool output.

**What changed.** The earlier paced run scored 33/40. Two additional misses involved broad requests with available matches. We reproduced over-filtering with a controlled model response, added a limited retry and tested that a tight budget still holds. [The lesson](docs/day-05.md) describes the evidence and its limits.

## AI usage log

22 Dec 2026 — OpenAI Codex inspected the dataset, drafted the design, implemented catalogue filtering and wrote and ran tests, built the account API, prepared the Neon schema and wrote the walkthrough.

23 Dec 2026 — OpenAI Codex implemented the commerce service and migration, tested checkout and tracking, and wrote a replayable demo and lesson.

24 Dec 2026 — OpenAI Codex implemented and tested the MCP server, cart revision checks, spice filter fix, demo and lesson.

25 Dec 2026 — OpenAI Codex built the React client, agent and deployment adapter, tested the live app and MCP endpoint, and corrected protein matching and Hinglish classification.

26 Dec 2026 (IST) — OpenAI Codex diagnosed model availability, added inference reporting and validated hosted search tool calls in Hindi, English and Hinglish.

26 Dec 2026 (IST) — OpenAI Codex implemented and ran the evaluation harness and live SDK smoke test, added conflict explanations, checked alternative dishes and retry behavior, updated the deployed function and prepared the documentation and walkthrough.

26 Dec 2026 (IST) — OpenAI Codex implemented and tested shared carts, time-of-day suggestions, improved Hinglish parsing and stale-preview handling. It exercised the group flow in two browsers and fixed a cancellation timing issue exposed by a slow cart refresh.

## Web app and deployment

Node 24 and PostgreSQL are required for the full server. After setup below, open http://localhost:3000. The included local Naive Bayes classifier and explicit ordering rules run without provider keys. Optional GROQ_API_KEY and GROQ_MODEL enable an external search-parameter suggestion on food requests. This sends the current search text to Groq. Never commit keys. The deployed search planner uses Groq with openai/gpt-oss-20b. Chat SSE inference events report the provider and token counts on success or a limited fallback reason on failure. No inference event is necessary for deterministic actions such as confirming a preview. The model cannot place or cancel orders.

The public deployment uses Neon Functions, Node 24, in Singapore with the existing Neon PostgreSQL project. Apply schema.sql to a new database before serving traffic. Run `npm run bundle` with the zip utility installed to generate dist/function.zip. Deploy the archive as the twiggy function. DATABASE_URL is injected by Neon. Git pushes do not automatically redeploy this archive.

The live interface supports typed chat, expandable tool calls, profile editing, quantity changes, swaps, past-order suggestions and pushed tracking events. Voice dictation requires a compatible browser and microphone permission. The speaker button enables optional speech synthesis. Hinglish support is limited to recognized phrases. Chat replies are formatted in code and streamed in chunks. The food cards load photography from images.unsplash.com. Manrope is bundled via Fontsource.

## Local API

Use Node 24. Run `npm ci`, `npm run check` and `npm test`. Tests use temporary PGlite. For the server, copy .env.example to .env and supply a private PostgreSQL DATABASE_URL with TLS for Neon. Run `npm start`. Startup applies schema.sql. Default port is 3000.

```sh
curl -X POST http://localhost:3000/api/eval/token -H 'Content-Type: application/json' \
  -d '{"city":"Bengaluru","diet":"veg","allergens":["peanut"],"budget":500}'
```

Use the returned token as `Authorization: Bearer <token>` for GET /api/profile, PUT /api/profile (full replacement), POST /api/logout and POST /api/search. Try the search body `{"minSpice":4,"maxPrice":299,"maxMinutes":30}`. Tokens last 24 hours. Use the same bearer token for /mcp.

POST /api/auth/signup accepts email, password (10–128 characters) and profile in one JSON object. Optional profile.address contains label, lat and lng. POST /api/auth/login takes email and password. Both return a token.

## Commerce API

[Day 2 lesson](docs/day-02.md) · Run `npm run demo` for a disposable checkout simulation. All routes below require the bearer token. Monetary amounts are integer rupees.

- GET /api/restaurants/R085/menu lists compatible dishes.
- POST /api/cart with `{"dish_id":"D2114","quantity":1}` adds to a single-restaurant cart. PUT sets the absolute quantity, including zero for removal. GET reads and DELETE clears. Saving a profile clears the cart.
- POST /api/orders/preview returns a five-minute confirmation_id. Show the preview and wait for consent.
- POST /api/orders accepts `{"confirmation_id":"<uuid>"}`. Above ₹2,000, CONFIRM_AGAIN means ask again and submit the new ID only after a second yes. Only PLACED indicates success.
- GET /api/orders/:id tracks status. POST /api/orders/:id/cancel works before preparation begins at 60 seconds. Delivery is simulated at 120 seconds.

## MCP client setup

[Day 3 lesson](docs/day-03.md) · For a standalone interactive run, use Node 24, `npm ci` and `npm run demo:mcp`. This runs all eight tools if you approve the simulated order and then promptly approve cancellation. No API key is required.

For an existing server, follow Local API above. The commands use the deployed origin. For local testing change BASE to http://127.0.0.1:3000. Each evaluation token creates a different account. Reuse one token across a scenario. The following shell commands require Node 24 and curl. Keep the test token private.

```sh
BASE=https://br-ancient-frost-bigaqo3l-twiggy.compute.c-5.ap-southeast-1.aws.neon.tech
TOKEN=$(curl -fsS "$BASE/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"city":"Bengaluru","diet":"veg","allergens":["peanut"],"budget":500}' \
  | node -pe 'JSON.parse(require("node:fs").readFileSync(0)).token')

npx -y @modelcontextprotocol/inspector@2.20.0 --cli "$BASE/mcp" \
  --transport http --header "Authorization: Bearer $TOKEN" --method tools/list
npx -y @modelcontextprotocol/inspector@2.20.0 --cli "$BASE/mcp" \
  --transport http --header "Authorization: Bearer $TOKEN" --method tools/call \
  --tool-name view_cart
unset TOKEN
```

Use Streamable HTTP at `/mcp` with a bearer header on every request. Stateless POST returns JSON. GET and DELETE return 405. Server-to-server clients omit Origin. If a trusted client sends Origin, configure its exact origin in MCP_ALLOWED_ORIGINS (comma-separated). No wildcard origins. Browser sites should use a server-side client.

| Tool | Example arguments | Result |
|---|---|---|
| search_restaurants | `{"max_price":299,"min_spice":4,"max_eta_minutes":30}` | Open restaurants with up to three matching dishes each. Optional query, cuisine, min_rating, max_spice, veg_only, jain_only and exclude_allergens. |
| get_menu | `{"restaurant_id":"R085"}` | Diet-compatible menu and ETA. Check the cart budget separately. |
| view_cart | `{}` | Items, total, ETA and revision string |
| add_to_cart | `{"dish_id":"D2114","quantity":1,"expected_revision":"0"}` | Updated cart. Default mode add increments. Use mode set for absolute quantities, including zero to remove. |
| preview_order | `{"expected_revision":"1"}` | New revision, summary, confirmation_id, expiry and second-confirmation flag |
| place_order | `{"confirmation_id":"<latest UUID>"}` | result.status is PLACED with result.order_id or CONFIRM_AGAIN with a new result.confirmation_id |
| track_order | `{"order_id":"<UUID>"}` | Owner's status and redacted receipt |
| cancel_order | `{"order_id":"<UUID>"}` | CANCELLED if still eligible |

Use actual revisions from tool replies. For safe retries pass expected_revision to edits and previews. Unversioned additive calls can increment twice if retried after a lost response. On conflict read the current cart before acting. Always show the preview and obtain explicit user approval before calling place_order. CONFIRM_AGAIN requires a separate yes with the new ID. Check isError before reading structuredContent.

### Verification

MCP Inspector CLI 2.20.0 discovered the eight tools and exercised add_to_cart and view_cart on a local HTTP server and on the public Neon deployment. The SDK tests use real HTTP with PGlite by default. To repeat concurrency tests against a disposable PostgreSQL database, run `TEST_DATABASE_URL='your-test-connection-string' node --test mcp.test.ts`. Use a direct connection that supports search_path and schema creation. This creates and removes a randomly named test schema. Never point tests at production.
