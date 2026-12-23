# Day 2 · Why a second click should never buy a second dinner

Yesterday we identified a user and found a ₹272 dosa. Today we follow that dish from menu to receipt. Our user has a ₹500 budget. Before reading, predict what the cart should contain after a failed attempt to add another dosa.

## 1. CRUD and the cart

**Theory.** CRUD means create, read, update and delete. It describes what we do with stored information. HTTP gives clients ways to request those operations. A cart is temporary in purpose but worth saving so that closing a tab doesn't lose dinner.

**In Twiggy.** Open [commerce.ts](../commerce.ts) and find loadCart. The authenticated user's row holds a small dictionary such as `{"D2114":1}`. The key identifies the dish. The value tells us how many. Saving quantities together makes a small personal cart easy to update in one operation. A shared cart with many editors might benefit from separate rows per item.

| Intent | HTTP request | Effect |
|---|---|---|
| Add one | POST /api/cart | Increase the current quantity by one |
| Show me | GET /api/cart | Look up names, prices, total and ETA |
| Make it two | PUT /api/cart | Set quantity to exactly two |
| Remove this | PUT /api/cart with quantity 0 | Delete that entry |
| Start over | DELETE /api/cart | Empty this user's cart |

POST and PUT accept a dish_id and quantity. Saying “make it two” twice should leave two, assuming enough budget. Saying “add two” twice adds four. This distinction matters when we connect natural language.

## 2. Business rules and ownership

**Theory.** A business rule describes what must be true for an operation to succeed. A client can skip the menu and call the API directly, so the server must enforce rules on every path that changes the cart. Authorization determines which user's data an operation may affect.

**In Twiggy.** The session supplies the owner. The function price reads official prices from the catalogue, checks city, open status, diet, allergens and restaurant, then multiplies each price by quantity. Only one restaurant is allowed per cart. We assume dishes cook in parallel and use the longest prep time plus travel. A cart can contain up to 100 of a single dish.

For D2114, 2 × ₹272 = ₹544. That exceeds ₹500 by ₹44. The code checks a proposed copy before writing it. The failed request leaves one dosa. Even an AI suggesting the second dosa cannot change that rule. Updating the profile currently clears the entire cart and its preview because the address, diet or budget may have changed. A future interface should warn before saving.

## 3. Preview, confirmation and a receipt

**Theory.** A preview is a proposal. An order is a saved commitment. A confirmation ID connects a checkout request to one specific proposal. A session token identifies the customer. A confirmation ID identifies what they reviewed. Both are required.

**In Twiggy.** previewOrder creates a random ID, saves the calculated summary and gives it five minutes. Editing the cart, replacing the profile or creating a newer preview invalidates the old ID. place recomputes the summary and checks the stored proposal before committing. An empty cart cannot be previewed.

Try a second example with a ₹5,000 budget. Ten dosas cost ₹2,720. The first confirmation returns CONFIRM_AGAIN and a new ID. Only the second ID can finish checkout, within the original five minutes. The threshold is strictly above ₹2,000. The budget still applies first.

**Important boundary.** A token and preview ID alone cannot prove a human said yes. When we build Genie, it must show the total, wait for a new affirmative message, and repeat that interaction for CONFIRM_AGAIN. An external client must also respect that conversation rule.

## 4. Race conditions and atomicity

**Theory.** Two requests arriving together might both read “unused” before either writes “used.” This is a race condition. An atomic operation either succeeds completely or leaves no partial change.

**In Twiggy.** Suppose two requests both read revision 7. The first database update requires revision 7, clears the preview and cart, and advances to 8. The second update can no longer match 7. Search for WITH consumed in commerce.ts. Only a successful update supplies a user ID to the order insertion. These changes run in one SQL statement. If insertion fails, PostgreSQL rolls back the cart change too.

A saved receipt keeps quantities, names, prices and delivery destination. Looking up a historical purchase should give the agreed amount even if tomorrow's menu changes.

## 5. Simulating delivery

**Theory.** A state machine describes the allowed stages of a process. A simulator can derive the stage from elapsed time, which avoids keeping a timer running for each customer.

**In Twiggy.** Subtract the saved placement time from the database clock whenever someone checks the order. The simulated timeline is deliberately faster than the estimated delivery time.

| Seconds elapsed | Stage | Can cancel? |
|---|---|---|
| 0–29 | PLACED | Yes |
| 30–59 | ACCEPTED | Yes |
| 60–89 | PREPARING | No |
| 90–119 | OUT_FOR_DELIVERY | No |
| 120 onward | DELIVERED | No |

Cancellation records a timestamp. CANCELLED takes precedence forever. The server checks both ownership and time when writing the cancellation. Tracking currently works on request. Live chat updates are planned.

## 6. Run the experiment

With Node 24 installed, open a terminal in the repository. Run `npm ci` once to install dependencies. Run `npm run demo`. [demo.ts](../demo.ts) uses a temporary database and simulates an affirmative response. No credentials or real purchases are involved.

Look for ₹272, Cart exceeds budget, ₹272 again, PLACED, Invalid or expired confirmation and CANCELLED. Then run `npm test` and read the double-click test in [app.test.ts](../app.test.ts). It launches two requests together and expects one success and one conflict.

**Practice aloud.** Why can't an AI prompt alone prevent a double order? What happens if a customer approves one dosa and then edits the quantity? Why does a ₹2,720 order fail immediately with a ₹500 budget but need two confirmations with a ₹5,000 budget?

Tomorrow the MCP tools will expose these same operations to assistants. We can reuse the rules because they already run in the commerce service.
