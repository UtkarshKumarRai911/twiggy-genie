# Design and walkthrough

Catalogue search, accounts, carts and simulated orders are implemented. The planned request path is

    Genie (React + Node agent) ─┐
                               ├─ /mcp (official TypeScript SDK, Streamable HTTP)
    External MCP client ───────┘       ↓ bearer identity
                               Commerce service ← REST API
                                      ↓
                               PostgreSQL + catalogue

Both interfaces will call the same policy checks. POST /api/eval/token creates a fresh user. Derive ownership from the authenticated session. Never accept a caller-supplied owner. Keep raw restaurant descriptions outside model context.

## Why checkout needs code

Imagine approving one dosa for ₹272 and then changing the quantity to two. The old approval must fail even if the model accidentally sends it again. Store a short-lived, single-use preview tied to user, shared cart and profile revision and total. At checkout conditionally update the matching revision, recheck availability, diet, allergens and total, consume the preview and create the order in one transaction. Test expiry, edits, concurrent retries and another user's token. Ask for a second explicit approval above ₹2,000. Never silently raise a budget. A bearer client holding a preview ID can call the tool, so Genie must separately gate the call on an affirmative user turn.

## When to ask

“Make it two” with an empty cart needs one question. With one unambiguous item, recompute the total, check the budget, update quantity and show a fresh preview. With several possible items, ask which one. Preserve stricter chat exclusions across edits.

## Build sequence

1. Catalogue and fixtures.
2. Users, sessions, carts, previews, orders and simulated status transitions.
3. Eight typed MCP tools and integration tests through a real client.
4. Streaming Genie, cart, tracking and multi-turn tests.
5. Deploy, run all 40 intents, investigate failures and document measured results. Add Hinglish if core checks pass.

## Storage and concurrency

One users row owns a JSONB cart and one optional preview. Sessions and orders each reference users.id. Profile replacement resets both cart and preview. Every cart or preview write increments revision. A conditional UPDATE and INSERT in one PostgreSQL statement bind successful consumption to one receipt. Orders preserve their destination and prices. Tracking computes stages from placed_at in 30-second intervals unless cancelled_at is set. See the [worked example](docs/day-02.md).
