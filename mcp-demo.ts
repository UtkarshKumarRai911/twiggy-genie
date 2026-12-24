// A local human-operated MCP client. No LLM, persistent database or API keys.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { createInterface } from "node:readline/promises";
import { createApp } from "./app.ts";

const db = new PGlite();
await db.exec(await readFile("schema.sql", "utf8"));
const server = createApp(db).listen(0, "127.0.0.1");
const client = new Client({ name: "twiggy-lesson", version: "1" });
async function run() {
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw Error("Local server unavailable");
  const base = "http://127.0.0.1:" + address.port;
  const response = await fetch(base + "/api/eval/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    }),
  });
  if (!response.ok) throw Error("Test account unavailable");
  const { token } = await response.json();
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  console.log(
    "Discovered:",
    (await client.listTools()).tools.map((t) => t.name).join(", "),
  );
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError || !result.structuredContent)
      throw Error(name + " failed");
    console.log("→", name);
    return result.structuredContent as Record<string, any>;
  }
  const { restaurants } = await call("search_restaurants", {
    min_spice: 4,
    max_price: 299,
    max_eta_minutes: 30,
  });
  const best = restaurants[0];
  const { dishes } = await call("get_menu", { restaurant_id: best.id });
  const dish = dishes.find((d: { id: string }) => d.id === best.dishes[0].id);
  const cart = await call("view_cart");
  const updated = await call("add_to_cart", {
    dish_id: dish.id,
    quantity: 1,
    expected_revision: cart.revision,
  });
  const preview = await call("preview_order", {
    expected_revision: updated.revision,
  });
  console.log(
    best.name,
    "·",
    preview.items[0].name,
    "× 1 · ₹" + preview.total,
    "·",
    preview.eta,
    "min",
  );
  const input = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const answer = await input.question(
      "Place this simulated order? Type yes to approve: ",
    );
    if (answer.trim().toLowerCase() !== "yes") {
      console.log("Stopped before checkout.");
      return;
    }
    const { result } = await call("place_order", {
      confirmation_id: preview.confirmation_id,
    });
    if (result.status !== "PLACED")
      throw Error("Expected a single low-value confirmation");
    const id = { order_id: result.order_id };
    console.log((await call("track_order", id)).status);
    const cancel = await input.question(
      "Cancel this simulated order? Type yes to cancel: ",
    );
    if (cancel.trim().toLowerCase() === "yes")
      console.log((await call("cancel_order", id)).status);
  } finally {
    input.close();
  }
}
try {
  await run();
} finally {
  await client.close();
  server.close();
  await db.close();
}
