# Design and walkthrough

Catalogue search, account routes and sessions exist today. The planned request path is

    Genie (React + Node agent) ─┐
                               ├─ /mcp (official TypeScript SDK, Streamable HTTP)
    External MCP client ───────┘       ↓ bearer identity
                               Commerce service ← REST API
                                      ↓
                               PostgreSQL + catalogue

Both interfaces will call the same policy checks. POST /api/eval/token creates a fresh user. Derive ownership from the authenticated session. Never accept a caller-supplied owner. Keep raw restaurant descriptions outside model context.

## Why checkout needs code

Imagine approving one dosa for ₹272 and then changing the quantity to two. The old approval must fail even if the model accidentally sends it again. Store a short-lived, single-use preview tied to user, cart version, profile version and total. At checkout lock the cart, recheck availability, diet, allergens and total, consume the preview and create the order in one transaction. Test expiry, edits, concurrent retries and another user's token. Ask for a second explicit approval above ₹2,000. Never silently raise a budget. A bearer client holding a preview ID can call the tool, so Genie must separately gate the call on an affirmative user turn.

## When to ask

“Make it two” with an empty cart needs one question. With one unambiguous item, recompute the total, check the budget, update quantity and show a fresh preview. With several possible items, ask which one. Preserve stricter chat exclusions across edits.

## Build sequence

1. Catalogue and fixtures.
2. Users, sessions, carts, previews, orders and simulated status transitions.
3. Eight typed MCP tools and integration tests through a real client.
4. Streaming Genie, cart, tracking and multi-turn tests.
5. Deploy, run all 40 intents, investigate failures and document measured results. Add Hinglish if core checks pass.
