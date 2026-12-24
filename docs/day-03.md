# Day 3 · How an assistant calls Twiggy

## 1. What problem does MCP solve?

**Theory.** A language model can propose an action by generating a tool name and arguments. A program must actually perform that action. A protocol defines how programs exchange messages. The Model Context Protocol (MCP) lets a client ask a server which tools exist, learn what each accepts and call one. A server can work with more than one assistant because each client follows the same protocol.

**In Twiggy.** Yesterday's Express API handles HTTP routes like POST /api/cart. Today [mcp.ts](../mcp.ts) offers a second entry point at /mcp. Both call the same functions in [commerce.ts](../commerce.ts). The MCP server never needs a copy of the checkout rules. When we change a rule there, both entry points benefit.

    Human → demo client → POST /mcp → authenticated tool → commerce → database
                              ↑                                ↓
                              └──────── structured result ─────┘

Tomorrow Genie will decide what action to propose from a message such as “make it two.” Today's client follows a fixed sequence to verify the infrastructure independently of language understanding.

## 2. Make your first call

**Theory.** An SDK is a library for a protocol. Our client and server use the official TypeScript SDK. Streamable HTTP is the network transport. It allows ordinary JSON replies and event streams. The transport is separate from the gradual appearance of words in a chat.

**In Twiggy.** The client initializes a connection, requests tools/list, then sends tools/call. Our stateless server handles POST with JSON responses. Each request checks the token afresh. No dedicated GET event stream or sticky server session is needed. The database holds the long-lived user and cart state.

With Node 24 installed, open a terminal in the repository. Run these commands.

```sh
npm ci
npm run demo:mcp
```

The [demo](../mcp-demo.ts) creates a disposable database and opens an HTTP server on your machine. It gets a test token without printing it. There are two useful experiments.

1. Type **no** at the preview. The program stops before place_order.
2. Run it again. Type **yes** at the preview and **yes** to cancel within 60 seconds. Follow the printed tool names until CANCELLED. Nothing is purchased. The database is discarded on exit.

## 3. Read the conversation between programs

**Theory.** JSON-RPC is a message format. An id pairs a reply with a request. A method identifies the operation. Parameters supply its inputs. A schema is a machine-readable contract describing valid data. We declare input and output schemas with Zod. An input can be correctly shaped and still be unsafe.

**In Twiggy.** Here is the body of an example request after initialization. The HTTP Authorization header carries the bearer token separately.

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "tools/call",
  "params": {
    "name": "add_to_cart",
    "arguments": {"dish_id":"D2114","quantity":1,"expected_revision":"0"}
  }
}
```

A quantity of 1.5 fails the schema. A vegetarian requesting D0002 supplies a valid dish ID but fails the dietary check. A user with ₹500 can buy one ₹272 dosa. Quantity two passes the integer check but fails the budget check. This distinction explains why a schema alone cannot keep orders safe.

Read the successful result in structuredContent. The text version contains the same data for text-oriented clients. On an error inspect isError before acting. The agent must never claim an order succeeded just because the HTTP request finished.

## 4. Trace dinner through eight tools

| Tool | What to watch for in the demo |
|---|---|
| search_restaurants | The client sends a minimum spice of 4, maximum price of ₹299 and ETA of 30 minutes. The first restaurant is R085. |
| get_menu | The client checks that D2114 is on that restaurant's compatible menu. |
| view_cart | A fresh customer has no items and revision "0". |
| add_to_cart | The server calculates ₹272 using the official price. The revision changes. |
| preview_order | The preview shows items, total and ETA. It also produces a short-lived confirmation ID and a new revision. |
| place_order | The demo waits for yes. Only result.status equal to PLACED means the order exists. |
| track_order | The order ID retrieves the receipt and current stage for its owner. |
| cancel_order | A separate yes requests cancellation before preparation. |

Keep these identifiers distinct. The bearer token identifies the account. The cart revision identifies a version. The confirmation ID authorizes one checkout step. The order ID identifies a saved purchase. The JSON-RPC id above just connects a request to its response.

## 5. Why the retry test matters

**Theory.** A race occurs when the timing of operations changes the outcome. A retry can also be dangerous after the original operation finishes. Imagine a phone sends “add one,” the server commits, and the network loses the reply. Repeating “add one” may create two items.

**In Twiggy.** Suppose two devices both saw revision "7". A caller includes expected_revision "7" with its change. The first accepted edit advances the revision to "8". A later retry carrying "7" fails immediately. If several requests already read "7" simultaneously, the conditional SQL update still allows one winner. After a conflict, read the cart and reconcile the user's intent. Never blindly change the revision and repeat the addition.

The revision is optional to support simple clients. An unversioned add can still be repeated. Use the revision from the latest view, edit or preview. “Make it two” means mode set with quantity 2. “Add two more” means mode add.

**A harder race.** One device presses confirm while another edits using the preview revision. If the edit wins, it invalidates the confirmation. If checkout wins, it consumes the preview and advances the revision, so the stale edit cannot recreate a spent cart. The test accepts either winner and rejects any result where both writes succeed.

## 6. What the safety checks prove

- Each request resolves its own bearer token. A replay after logout fails. A second customer cannot read or cancel the first customer's order.
- The agent receives selected restaurant fields. R007's malicious description never reaches the search or menu result. A receipt shown to the model omits the delivery address.
- Exactly ₹2,000 goes through ordinary confirmation. At ₹2,100 the first approval returns CONFIRM_AGAIN. The second ID inherits the original expiry. Reusing the first ID fails.
- Holding a valid token and preview ID does not prove a human agreed. The client must show the proposal and wait. Genie needs a separate conversation check before it sends each approval.

## 7. One real issue worth remembering

The dataset guide described spice levels 1–5. We found 430 rows with level 0. Yesterday's default minimum of 1 silently excluded these dishes even when no spice preference was set. The default is now 0. The regression test searches for Fruit Custard with max_spice 0 and expects D1354. This is a catalogue bug found during integration work. The later AI evaluation will need its own measured failure analysis.

## 8. Practice explaining the tests

Read [mcp.test.ts](../mcp.test.ts), then try explaining the following without opening the code.

1. Eight requests share the same revision. Why does checking the revision only in JavaScript leave a race?
2. If six requests try to spend the same approval, how does PostgreSQL prevent six receipts?
3. What should Genie do if the first approval returns CONFIRM_AGAIN?
4. Why did we test both MCP Inspector and a scripted SDK client?

The first two depend on conditional writes at the database. The third requires a fresh yes. Inspector verifies interoperability with an independent client. Scripted tests make exact inputs, edge cases and concurrent calls repeatable.
