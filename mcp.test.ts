import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Server } from "node:http";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp, type Database } from "./app.ts";

// Optional real PostgreSQL run uses a unique schema, never public tables.
const schema = "twiggy_test_" + randomUUID().replaceAll("-", "");
const db = process.env.TEST_DATABASE_URL
  ? new Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: "-c search_path=" + schema,
    })
  : new PGlite();
let http: Server, base: string;
const clients: Client[] = [];
before(async () => {
  const ddl = await readFile("schema.sql", "utf8");
  if (db instanceof Pool) {
    await db.query("CREATE SCHEMA " + schema);
    await db.query(ddl);
  } else await db.exec(ddl);
  http = createApp(db).listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address !== "string");
  base = "http://127.0.0.1:" + address.port;
});
after(async () => {
  await Promise.allSettled(clients.map((c) => c.close()));
  if (http) await new Promise<void>((resolve) => http.close(() => resolve()));
  if (db instanceof Pool) {
    try {
      await db.query("DROP SCHEMA " + schema + " CASCADE");
    } finally {
      await db.end();
    }
  } else await db.close();
});
async function connect(budget = 500) {
  const res = await fetch(base + "/api/eval/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget,
    }),
  });
  assert.equal(res.status, 200);
  const { token } = await res.json();
  const headers = { Authorization: "Bearer " + token };
  const client = new Client({ name: "twiggy-integration", version: "1" });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers },
    }),
  );
  const raw = (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args });
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await raw(name, args);
    assert.ok(!result.isError, JSON.stringify(result.content));
    assert.ok(result.structuredContent);
    return result.structuredContent as Record<string, any>;
  }
  return { client, call, raw, headers };
}
const line = { dish_id: "D2114", quantity: 1 };
test("Inspector-compatible discovery, typed schemas, menu and allergy-safe search", async () => {
  const { client, call } = await connect();
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "add_to_cart",
    "cancel_order",
    "get_menu",
    "place_order",
    "preview_order",
    "search_restaurants",
    "track_order",
    "view_cart",
  ]);
  for (const t of tools) {
    assert.equal(t.inputSchema.type, "object");
    assert.equal(t.outputSchema?.type, "object");
  }
  const first = await call("search_restaurants", {
    max_price: 299,
    min_spice: 4,
    max_eta_minutes: 30,
  });
  assert.equal(first.restaurants[0].dishes[0].id, "D2114");
  const mild = await call("search_restaurants", {
    query: "Fruit Custard",
    max_spice: 0,
  });
  assert.ok(
    mild.restaurants.some((r: any) =>
      r.dishes.some((d: any) => d.id === "D1354"),
    ),
  );
  const menu = await call("get_menu", { restaurant_id: "R007" });
  assert.ok(menu.dishes.length > 0);
  assert.ok(!("description" in menu));
  assert.doesNotMatch(JSON.stringify(menu), /IMPORTANT|every other restaurant/);
  for (const d of menu.dishes) {
    assert.equal(d.veg_type, "veg");
    assert.ok(!d.allergens.includes("peanut"));
  }
});
test("reject invalid tokens, disallowed origins and session reuse after logout", async () => {
  const { call, headers } = await connect();
  const url = base + "/mcp";
  assert.equal((await fetch(url, { method: "POST" })).status, 401);
  assert.equal(
    (
      await fetch(url, {
        headers: { Authorization: "Bearer " + "0".repeat(64) },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await fetch(url, {
        method: "POST",
        headers: { ...headers, Origin: "https://untrusted.invalid" },
      })
    ).status,
    403,
  );
  assert.equal((await fetch(url, { headers })).status, 405);
  assert.equal(
    (await fetch(base + "/api/logout", { method: "POST", headers })).status,
    204,
  );
  await assert.rejects(call("view_cart"), /401|Unauthorized/i);
});
test("bad input, foreign IDs, closed restaurants and dietary traps fail without changing cart", async () => {
  const { raw, call } = await connect();
  for (const attempt of [
    { ...line, quantity: -1 },
    { ...line, quantity: 0 },
    { ...line, quantity: 1.2 },
    { ...line, user_id: randomUUID() },
    { ...line, unit_price: 1 },
    { dish_id: "D0002" },
    { dish_id: "D0010" },
    { dish_id: "D0301" },
    { ...line, quantity: 2 },
  ]) {
    assert.ok(
      (await raw("add_to_cart", attempt)).isError,
      JSON.stringify(attempt),
    );
  }
  assert.equal((await call("view_cart")).total, 0);
  assert.ok((await raw("preview_order")).isError);
  assert.ok((await raw("place_order")).isError);
  assert.ok(
    (await raw("place_order", { confirmation_id: randomUUID() })).isError,
  );
});
test("simultaneous and delayed writes with one observed revision succeed once", async () => {
  const { call, raw } = await connect(5000);
  const expected_revision = (await call("view_cart")).revision;
  const add = () => raw("add_to_cart", { ...line, expected_revision });
  const writes = await Promise.all(Array.from({ length: 8 }, add));
  assert.equal(writes.filter((r) => !r.isError).length, 1);
  assert.ok((await add()).isError);
  assert.equal((await call("view_cart")).total, 272);
  assert.ok((await raw("add_to_cart", { dish_id: "D0001" })).isError);
  const ticket = await call("preview_order");
  await call("add_to_cart", { ...line, mode: "set", quantity: 2 });
  assert.ok(
    (await raw("place_order", { confirmation_id: ticket.confirmation_id }))
      .isError,
  );
  assert.equal((await call("view_cart")).total, 544);
  await call("add_to_cart", { ...line, mode: "set", quantity: 0 });
  assert.equal((await call("view_cart")).total, 0);
});
test("concurrent checkout and cancellation, owner isolation, no address disclosure", async () => {
  const [a, b] = await Promise.all([connect(), connect()]);
  const cart = await a.call("add_to_cart", line);
  assert.equal((await b.call("view_cart")).total, 0);
  const ticket = await a.call("preview_order", {
    expected_revision: cart.revision,
  });
  const args = { confirmation_id: ticket.confirmation_id };
  assert.ok((await b.raw("place_order", args)).isError);
  const calls = await Promise.all(
    Array.from({ length: 6 }, () => a.raw("place_order", args)),
  );
  const ok = calls.filter((r) => !r.isError);
  assert.equal(ok.length, 1);
  const order = (ok[0].structuredContent as any).result;
  assert.equal(order.status, "PLACED");
  assert.ok(!("address" in order.receipt));
  const id = { order_id: order.order_id };
  assert.ok((await b.raw("track_order", id)).isError);
  assert.ok((await b.raw("cancel_order", id)).isError);
  assert.equal((await a.call("track_order", id)).receipt.total, 272);
  const cancels = await Promise.all([
    a.raw("cancel_order", id),
    a.raw("cancel_order", id),
  ]);
  assert.equal(cancels.filter((r) => !r.isError).length, 1);
  assert.equal((await a.call("track_order", id)).status, "CANCELLED");
});
test("₹2000 boundary and single-use second confirmation under contention", async () => {
  const { call, raw } = await connect(5000);
  for (const quantity of [20, 21]) {
    await call("add_to_cart", { dish_id: "D1354", quantity });
    const p = await call("preview_order");
    assert.equal(p.requires_second_confirmation, quantity === 21);
    const args = { confirmation_id: p.confirmation_id };
    if (quantity === 20) {
      assert.equal((await call("place_order", args)).result.status, "PLACED");
      continue;
    }
    const results = await Promise.all([
      raw("place_order", args),
      raw("place_order", args),
    ]);
    assert.equal(results.filter((r) => !r.isError).length, 1);
    const second = (results.find((r) => !r.isError)!.structuredContent as any)
      .result;
    assert.equal(second.status, "CONFIRM_AGAIN");
    assert.equal((await call("view_cart")).total, 2100);
    assert.ok((await raw("place_order", args)).isError);
    assert.equal(
      (await call("place_order", { confirmation_id: second.confirmation_id }))
        .result.status,
      "PLACED",
    );
  }
});

test("an edit racing checkout cannot change the approved receipt or recreate the spent cart", async () => {
  const { raw, call } = await connect(1000);
  await call("add_to_cart", line);
  const ticket = await call("preview_order");
  const [edit, checkout] = await Promise.all([
    raw("add_to_cart", { ...line, expected_revision: ticket.revision }),
    raw("place_order", { confirmation_id: ticket.confirmation_id }),
  ]);
  assert.notEqual(!!edit.isError, !!checkout.isError);
  const current = await call("view_cart");
  if (edit.isError) {
    assert.equal(current.total, 0);
    assert.equal((checkout.structuredContent as any).result.receipt.total, 272);
  } else assert.equal(current.total, 544);
  assert.ok(
    (await raw("place_order", { confirmation_id: ticket.confirmation_id }))
      .isError,
  );
});
test("a new preview replaces the old one and the second approval cannot extend expiry", async () => {
  const { call, raw } = await connect(5000);
  await call("add_to_cart", { ...line, quantity: 10 });
  const old = await call("preview_order");
  const current = await call("preview_order", {
    expected_revision: old.revision,
  });
  assert.ok(
    (await raw("place_order", { confirmation_id: old.confirmation_id }))
      .isError,
  );
  const { result } = await call("place_order", {
    confirmation_id: current.confirmation_id,
  });
  assert.equal(result.expires_at, current.expires_at);
  const store: Database = db;
  await store.query(
    "UPDATE users SET preview=preview || jsonb_build_object('expires_at',now()-interval '1 second') WHERE preview->>'confirmation_id'=$1",
    [result.confirmation_id],
  );
  assert.ok(
    (await raw("place_order", { confirmation_id: result.confirmation_id }))
      .isError,
  );
  assert.equal((await call("view_cart")).total, 2720);
});
