# Twiggy Genie

[Open Genie](https://br-ancient-frost-bigaqo3l-twiggy.compute.c-5.ap-southeast-1.aws.neon.tech/) · [Public MCP endpoint](https://br-ancient-frost-bigaqo3l-twiggy.compute.c-5.ap-southeast-1.aws.neon.tech/mcp) · [Day 4 walkthrough](docs/day-04.md)

Open the app as a guest without a password. Try “Spicy veg under ₹300” then expand the tool trace. The guest defaults are Bengaluru, vegetarian, ₹500 and no allergens. Change preferences before ordering. Sign up with your own test email and a 10+ character password to try “My usual” across logins. All ordering and delivery are simulated. The MCP URL requires POST and a bearer token.

A food ordering assistant for India AI Open. The backend supports catalogue search, accounts, carts, simulated orders and eight MCP tools. See the [beginner walkthrough](docs/day-01.md).

## Try the first request

Run `node --input-type=module` and paste the following.

```js
import { search } from './catalogue.ts'
const user = {city:'Bengaluru',address:{lat:12.9716,lng:77.5946},diet:'veg',allergens:['peanut'],budget:500}
search(user,{minSpice:4,maxPrice:299,maxMinutes:30})[0]
```

D2114 costs ₹272. The kitchen needs 12 minutes and travel adds 6 minutes at an assumed 25 km/h over straight-line distance. The example uses central Bengaluru because the sample has no coordinates. Prices are integer rupees. Allergen checks depend on the supplied tags and cannot establish real-world safety. Unsupported exclusions currently block all matches.

## Evidence and open work

33 tests pass locally (5 catalogue, 19 API, agent and service, 8 MCP, 1 Groq adapter). End-to-end evaluation is pending. The 40 supplied rows have 13 distinct request texts. Report both counts alongside success, violations, calls, latency and cost when the agent is running. Intent 6 names a missing restaurant, Spice House 7. Ask which restaurant the user means. Test injection separately with the actual R007 description.

The live Groq integration has been verified. The measured intent evaluation is pending. The JSON fixtures retain original IDs from the [v1 archive](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip). CSV duplicates are omitted.

## AI usage log

22 Dec 2026 — OpenAI Codex inspected the dataset, drafted the design, implemented catalogue filtering and wrote and ran tests, built the account API, prepared the Neon schema and wrote the walkthrough.

23 Dec 2026 — OpenAI Codex implemented the commerce service and migration, tested checkout and tracking, and wrote a replayable demo and lesson.

24 Dec 2026 — OpenAI Codex implemented and tested the MCP server, cart revision checks, spice filter fix, demo and lesson.

25 Dec 2026 — OpenAI Codex built the React client, agent and deployment adapter, tested the live app and MCP endpoint, and corrected protein matching and Hinglish classification.

26 Dec 2026 (IST) — OpenAI Codex diagnosed model availability, added inference reporting and validated hosted search tool calls in Hindi, English and Hinglish.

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

MCP Inspector CLI 2.20.0 discovered the eight tools and exercised add_to_cart and view_cart on a local HTTP server backed by PostgreSQL. The SDK tests use real HTTP with PGlite by default. To repeat concurrency tests against a disposable PostgreSQL database, run `TEST_DATABASE_URL='your-test-connection-string' node --test mcp.test.ts`. Use a direct connection that supports search_path and schema creation. This creates and removes a randomly named test schema. Never point tests at production.
