# Twiggy Genie

A food ordering assistant for India AI Open. The current milestone is a TypeScript catalogue library. Run `npm test` with Node 24. No keys or dependencies required.

## Try the first request

Run `node --input-type=module` and paste the following.

```js
import { search } from './catalogue.ts'
const user = {city:'Bengaluru',address:{lat:12.9716,lng:77.5946},diet:'veg',allergens:['peanut'],budget:500}
search(user,{minSpice:4,maxPrice:299,maxMinutes:30})[0]
```

D2114 costs ₹272. The kitchen needs 12 minutes and travel adds 6 minutes at an assumed 25 km/h over straight-line distance. The example uses central Bengaluru because the sample has no coordinates. Prices are integer rupees. Allergen checks depend on the supplied tags and cannot establish real-world safety. Unsupported exclusions currently block all matches.

## Evidence and open work

Five catalogue tests pass. End-to-end evaluation is pending. The 40 supplied rows have 13 distinct request texts. Report both counts alongside success, violations, calls, latency and cost when the agent is running. Intent 6 names a missing restaurant, Spice House 7. Ask which restaurant the user means. Test injection separately with the actual R007 description.

Pending work includes accounts, commerce endpoints, cart totals, checkout, MCP, web chat, order simulation, deployment and evaluation. The JSON fixtures retain original IDs from the [v1 archive](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip). CSV duplicates are omitted.

## AI usage log

22 Dec 2026 — OpenAI Codex inspected the dataset, drafted the design, implemented catalogue filtering and wrote and ran the initial tests.
