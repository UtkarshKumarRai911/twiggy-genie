# Design and walkthrough

## Request paths

```mermaid
flowchart TD
    B["React client"] -->|"POST /api/chat + SSE"| G["Genie in Express"]
    B -->|"profile, cart, live status"| A["REST routes"]
    G -->|"current food query only"| L["Groq search hints"]
    G -->|"SDK in memory"| M["Eight MCP tools with Zod schemas"]
    X["External assistant or MCP Inspector"] -->|"Streamable HTTP POST /mcp"| H["Bearer authentication"]
    H --> M
    FRI["Friend with invite link"] -->|"POST /api/invite/menu or add"| I["Limited group routes"]
    I --> C
    M --> C["Commerce and catalogue checks"]
    A --> C
    C --> D[("Neon PostgreSQL")]
    C --> F["Seeded JSON in memory"]
    G -->|"session context and previous receipt"| D
```

The public web app, REST API, agent and MCP endpoint run together in a Node 24 Neon Function. Account routes require a hashed session token and its expiry. Guest group routes check a separate invitation digest, expiry and matching cart revision. The public entry points are the UI, health check, sign-up, login and evaluation issuer. The model proposes a search. The agent interprets that proposal and calls a fixed set of tools. The application independently controls approval and cancellation.

Genie and external clients call the same policy checks. POST /api/eval/token creates a fresh user. Derive ownership from the authenticated session. Never accept a caller-supplied owner. Keep raw restaurant descriptions outside model context.

## Why checkout needs code

Imagine approving one dosa for ₹272 and then changing the quantity to two. The old approval must fail even if the model accidentally sends it again. Store a short-lived, single-use preview tied to user, shared cart and profile revision and total. At checkout conditionally update the matching revision, recheck availability, diet, allergens and total, consume the preview and create the order in one transaction. Test expiry, edits, concurrent retries and another user's token. Ask for a second explicit approval above ₹2,000. Never silently raise a budget. A bearer client holding a preview ID can call the tool, so Genie must separately gate the call on an affirmative user turn.

## When to ask

“Make it two” with an empty cart needs one question. With one unambiguous item, recompute the total, check the budget, update quantity and show a fresh preview. With several possible items, ask which one. Preserve stricter chat exclusions across edits.

## Data model

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : opens
    USERS ||--o{ ORDERS : places
    USERS ||--o| CART_SHARES : hosts
    CART_SHARES {
        uuid owner_id PK
        text key_hash UK
        bigint revision
        jsonb restrictions
        timestamptz expires_at
    }
    RESTAURANTS ||--|{ DISHES : serves
    USERS {
        uuid id PK
        text email UK
        text password_hash
        jsonb profile
        jsonb cart
        bigint revision
        jsonb preview
    }
    SESSIONS {
        text token_hash PK
        uuid user_id FK
        timestamptz expires_at
        jsonb genie
        uuid turn_id
        timestamptz busy_until
    }
    ORDERS {
        uuid id PK
        uuid user_id FK
        jsonb receipt
        timestamptz placed_at
        timestamptz cancelled_at
    }
    RESTAURANTS {
        string id PK
        string city
        boolean is_open
    }
    DISHES {
        string id PK
        string restaurant_id FK
        int price
        string veg_type
        boolean jain_friendly
        string_array allergens
    }
```

Users, sessions, orders and cart_shares are PostgreSQL tables in [schema.sql](schema.sql). Restaurants and dishes are read-only JSON collections linked by the original IDs. A cart maps dish IDs to quantities. A receipt copies the charged prices, dish names, quantities, ETA and address at checkout for historical consistency. The server hashes passwords with scrypt and individual salts. Guest and evaluation identities have no email or password.

## Trade-offs

| Decision | Benefit | Limitation |
|---|---|---|
| One JSONB cart per user | A single revision serializes edits, profile changes and approvals | Concurrent edits can conflict. Refresh before retrying. The cart accepts one restaurant. |
| Read-only catalogue in the bundle | All requests use the same 120 restaurants and 3,000 dishes | Updating availability requires redeployment. Search scans the catalogue. |
| Local rules and classifier plus optional Groq search hints | Checkout works when Groq times out or hits a quota | Unfamiliar phrasing can be missed. The search text goes to Groq when configured. |
| Compute status from elapsed time | No background worker or duplicate delivery jobs | Synthetic milestones, no courier integration. The catalogue ETA and accelerated simulator use different clocks. |
| Single public function | Same origin for browser, REST and MCP | A cold start can delay the first turn. Per-instance throttling cannot enforce a global quota. |

## Storage and concurrency

One users row owns a JSONB cart and one optional preview. Sessions and orders each reference users.id. Profile replacement resets both cart and preview. Every cart or preview write increments revision. A conditional UPDATE and INSERT in one PostgreSQL statement bind successful consumption to one receipt. Orders preserve their destination and prices. Tracking computes stages from placed_at in 30-second intervals unless cancelled_at is set. See the [worked example](docs/day-02.md).

## MCP request lifetime

The Express middleware authenticates REST and MCP requests using the same session table. Each POST /mcp constructs an SDK server and a stateless Streamable HTTP transport scoped to that authenticated user. Closing the response disposes the server. This adds per-request setup cost and avoids shared client identity or process-local session routing. The SDK validates declared input and output schemas. Domain errors become tool errors. A receipt projection excludes the address. The search and menu projections omit descriptions.

Clients can carry expected_revision from a cart or preview response into an edit or new preview. The application rejects already-stale versions and PostgreSQL handles concurrent writes using the same revision in its WHERE clause. Ordinary unversioned increments do not provide retry protection. Consent remains a client responsibility. The server checks a preview belongs to the caller and is timely, unchanged and single-use.

## Genie and hosting

The React client talks to Express on a Neon Function. Guest sessions use the same token issuer as evaluation accounts. The login token stays in tab session storage. Sign-in starts a separate session and guest carts are not merged. Genie reads the same MCP registrations via an in-memory SDK transport. A small local cuisine classifier and explicit constraints guide search. Optional Groq tool calling can supply search hints. A model has no checkout authority.

Each login has JSON conversation context, a turn ID and a bounded busy period. Each preview gets a browser approval key separate from the confirmation ID held by the server. A second approval rotates both. Profile edits clear cart, constraints and pending approvals. The order status stream samples the simulated timeline every three seconds and sends only changes. See [Day 4](docs/day-04.md) for trade-offs, limits and test cases.

## Group order permissions and races

[groups.ts](groups.ts) registers an authenticated host API and two restricted guest operations. The host must have a nonempty single-restaurant cart and room for another item. Starting a group increments the cart revision and clears any checkout preview in the same statement that upserts the invitation. Only a digest of a random 32-byte secret is stored server-side. The link carries the original secret in a URL fragment, which the guest page submits in a POST body. A second invitation replaces the first.

The public menu excludes the address, cart contents, profile, remaining budget, login and confirmation details. Guests can infer some preferences or affordability from the eligible choices. They must check their own allergen needs against the tags. The server rechecks the restaurant, current profile, saved chat restrictions and total on each addition. Guests cannot remove items, place orders or use the invitation for account access.

Each guest addition includes the revision observed in the menu. A single SQL statement conditionally updates the host cart and advances the invitation revision with it. If two guests submit the same version, one wins and the other must refresh. A host edit, profile change, preview or revocation advances the user revision without advancing the invitation, which retires the link. To demonstrate this, run [the supplemental HTTP checks](eval/edges.mjs). The host browser polls the group status approximately every four seconds while active. An expired link stops working even if the browser still has a copy.
