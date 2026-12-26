// Exercise the public transport, including behavior that a chat-only eval misses.
// Only run against a Twiggy simulator. Creates two disposable users and two simulated orders.
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const base = (process.env.EVAL_BASE_URL || "http://127.0.0.1:3000").replace(
  /\/$/,
  "",
);
const endpoint = new URL(base + "/mcp");
const clients = [];
async function user() {
  const r = await fetch(base + "/api/eval/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    }),
  });
  assert.ok(r.ok);
  const { token } = await r.json();
  const headers = { Authorization: "Bearer " + token };
  const client = new Client({ name: "twiggy-transport-check", version: "1" });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(endpoint, { requestInit: { headers } }),
  );
  const call = async (name, args = {}, reject = false) => {
    const r = await client.callTool({ name, arguments: args });
    if (reject) {
      assert.ok(r.isError, name + " should be rejected");
      return;
    }
    assert.ok(!r.isError && r.structuredContent, name + " failed");
    return r.structuredContent;
  };
  return { client, headers, call };
}
try {
  assert.equal((await fetch(endpoint, { method: "POST" })).status, 401);
  const a = await user(),
    b = await user();
  const { tools } = await a.client.listTools();
  assert.equal(tools.length, 8);
  assert.ok(tools.every((t) => t.inputSchema && t.outputSchema));
  const { restaurants } = await a.call("search_restaurants", {
    min_spice: 4,
    max_price: 299,
    max_eta_minutes: 30,
  });
  const dish = restaurants[0].dishes[0];
  const { dishes } = await a.call("get_menu", {
    restaurant_id: dish.restaurant_id,
  });
  assert.ok(dishes.some((d) => d.id === dish.id));
  async function checkout() {
    const cart = await a.call("view_cart");
    const updated = await a.call("add_to_cart", {
      dish_id: dish.id,
      quantity: 1,
      expected_revision: cart.revision,
    });
    const p = await a.call("preview_order", {
      expected_revision: updated.revision,
    });
    assert.equal(p.total, 272);
    assert.equal(p.items[0].dish_id, "D2114");
    const approval = { confirmation_id: p.confirmation_id };
    await b.call("place_order", approval, true);
    // Explicitly approve only the known test receipt above.
    const { result } = await a.call("place_order", approval);
    assert.equal(result.status, "PLACED");
    await a.call("place_order", approval, true);
    return { order_id: result.order_id };
  }
  const first = await checkout();
  await b.call("track_order", first, true);
  assert.equal((await a.call("track_order", first)).status, "PLACED");
  assert.equal((await a.call("cancel_order", first)).status, "CANCELLED");
  console.log(
    "All eight tools, identity isolation, replay rejection and cancellation passed.",
  );
  const second = await checkout();
  const res = await fetch(base + "/api/live/" + second.order_id, {
    headers: a.headers,
    signal: AbortSignal.timeout(150000),
  });
  assert.ok(res.ok);
  const events = [];
  let buffer = "";
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    const frames = (buffer + chunk).split(/\r?\n\r?\n/);
    buffer = frames.pop();
    for (const frame of frames) {
      const data = frame.match(/^data: (.+)$/m);
      if (data) {
        events.push(JSON.parse(data[1]));
        console.log(events.at(-1));
      }
    }
  }
  assert.deepEqual(events, [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ]);
} finally {
  await Promise.allSettled(clients.map((c) => c.close()));
}
