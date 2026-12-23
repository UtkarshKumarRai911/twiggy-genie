# Twiggy Genie

A food ordering assistant for India AI Open. The backend supports catalogue search, accounts, carts and simulated orders. See the [beginner walkthrough](docs/day-01.md).

## Try the first request

Run `node --input-type=module` and paste the following.

```js
import { search } from './catalogue.ts'
const user = {city:'Bengaluru',address:{lat:12.9716,lng:77.5946},diet:'veg',allergens:['peanut'],budget:500}
search(user,{minSpice:4,maxPrice:299,maxMinutes:30})[0]
```

D2114 costs ₹272. The kitchen needs 12 minutes and travel adds 6 minutes at an assumed 25 km/h over straight-line distance. The example uses central Bengaluru because the sample has no coordinates. Prices are integer rupees. Allergen checks depend on the supplied tags and cannot establish real-world safety. Unsupported exclusions currently block all matches.

## Evidence and open work

Five catalogue and ten API tests pass locally. End-to-end evaluation is pending. The 40 supplied rows have 13 distinct request texts. Report both counts alongside success, violations, calls, latency and cost when the agent is running. Intent 6 names a missing restaurant, Spice House 7. Ask which restaurant the user means. Test injection separately with the actual R007 description.

Pending work includes the account UI, MCP, web chat, live tracking updates, deployment and evaluation. The JSON fixtures retain original IDs from the [v1 archive](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip). CSV duplicates are omitted.

## AI usage log

22 Dec 2026 — OpenAI Codex inspected the dataset, drafted the design, implemented catalogue filtering and wrote and ran tests, built the account API, prepared the Neon schema and wrote the walkthrough.
23 Dec 2026 — OpenAI Codex implemented the commerce service and migration, tested checkout and tracking, and wrote a replayable demo and lesson.

## Local API

Use Node 24. Run `npm ci`, `npm run check` and `npm test`. Tests use temporary PGlite. For the server, copy .env.example to .env and supply a private PostgreSQL DATABASE_URL with TLS for Neon. Run `npm start`. Startup applies schema.sql. Default port is 3000.

```sh
curl -X POST http://localhost:3000/api/eval/token -H 'Content-Type: application/json' \
  -d '{"city":"Bengaluru","diet":"veg","allergens":["peanut"],"budget":500}'
```

Use the returned token as `Authorization: Bearer <token>` for GET /api/profile, PUT /api/profile (full replacement), POST /api/logout and POST /api/search. Try the search body `{"minSpice":4,"maxPrice":299,"maxMinutes":30}`. Tokens last 24 hours. The MCP endpoint is pending.

POST /api/auth/signup accepts email, password (10–128 characters) and profile in one JSON object. Optional profile.address contains label, lat and lng. POST /api/auth/login takes email and password. Both return a token.

## Commerce API

[Day 2 lesson](docs/day-02.md) · Run `npm run demo` for a disposable checkout simulation. All routes below require the bearer token. Monetary amounts are integer rupees.

- GET /api/restaurants/R085/menu lists compatible dishes.
- POST /api/cart with `{"dish_id":"D2114","quantity":1}` adds to a single-restaurant cart. PUT sets the absolute quantity, including zero for removal. GET reads and DELETE clears. Saving a profile clears the cart.
- POST /api/orders/preview returns a five-minute confirmation_id. Show the preview and wait for consent.
- POST /api/orders accepts `{"confirmation_id":"<uuid>"}`. Above ₹2,000, CONFIRM_AGAIN means ask again and submit the new ID only after a second yes. Only PLACED indicates success.
- GET /api/orders/:id tracks status. POST /api/orders/:id/cancel works before preparation begins at 60 seconds. Delivery is simulated at 120 seconds.
