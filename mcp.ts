import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { RequestHandler } from "express";
import { z } from "zod";
import type { Database } from "./app.ts";
import { search, type Profile } from "./catalogue.ts";
import { CommerceError, loadCart, menu, orderFor, stages } from "./commerce.ts";

const dishId = z.string().regex(/^D\d{4}$/);
const restaurantId = z.string().regex(/^R\d{3}$/);
const dish = z.strictObject({
  id: dishId,
  restaurant_id: restaurantId,
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.int(),
  allergens: z.array(z.string()),
  price: z.int(),
  prep_minutes: z.int(),
  rating: z.number(),
  eta: z.int(),
});
const restaurant = z.strictObject({
  id: restaurantId,
  name: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  dishes: z.array(dish),
});
const revision = z.string().regex(/^\d+$/);
const expected_revision = revision
  .optional()
  .describe(
    "Pass the latest cart or preview revision to reject stale writes. Refresh after conflicts.",
  );
const summary = z.strictObject({
  restaurant_id: z.union([restaurantId, z.literal("")]),
  items: z.array(
    z.strictObject({
      dish_id: dishId,
      name: z.string(),
      quantity: z.int(),
      unit_price: z.int(),
    }),
  ),
  total: z.int(),
  eta: z.int(),
});
const cart = summary.extend({ revision });
const confirmation = {
  confirmation_id: z.uuid(),
  expires_at: z.iso.datetime(),
};
const preview = summary.extend({
  ...confirmation,
  revision,
  requires_second_confirmation: z.boolean(),
});
const order = z.strictObject({
  order_id: z.uuid(),
  status: z.enum([...stages, "CANCELLED"]),
  placed_at: z.iso.datetime(),
  cancelled_at: z.iso.datetime().nullable(),
  receipt: summary,
});
const again = summary.extend({
  ...confirmation,
  revision,
  status: z.literal("CONFIRM_AGAIN"),
});
// MCP tool schemas require an object root. The nested union keeps the two
// checkout outcomes distinct, even for clients using JSON Schema validators.
const placement = z.strictObject({ result: z.union([order, again]) });
const orderInput = z.strictObject({ order_id: z.uuid() });
const empty = z.strictObject({});
const searchInput = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe(
      "Case-insensitive substring of dish name, restaurant name or cuisine",
    ),
  cuisine: z.string().trim().min(1).max(50).optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_price: z
    .int()
    .positive()
    .optional()
    .describe("Inclusive rupee limit per dish"),
  max_eta_minutes: z.int().positive().optional(),
  min_spice: z.int().min(0).max(5).optional(),
  max_spice: z.int().min(0).max(5).optional(),
  veg_only: z.boolean().optional(),
  jain_only: z.boolean().optional(),
  exclude_allergens: z.array(z.string().min(1).max(50)).max(30).optional(),
});
function find(profile: Profile, f: z.infer<typeof searchInput>) {
  const results = new Map<string, z.infer<typeof restaurant>>();
  const hits = search(profile, {
    cuisine: f.cuisine,
    minRating: f.min_rating,
    maxPrice: f.max_price,
    maxMinutes: f.max_eta_minutes,
    minSpice: f.min_spice,
    vegOnly: f.veg_only,
    exclude: f.exclude_allergens,
  });
  for (const { restaurant: r, dish: d, eta } of hits) {
    if (f.max_spice !== undefined && d.spice_level > f.max_spice) continue;
    if (f.jain_only && (!d.jain_friendly || d.veg_type !== "veg")) continue;
    if (
      f.query &&
      ![r.name, r.cuisine, d.name].some((name) =>
        name.toLowerCase().includes(f.query!.toLowerCase()),
      )
    )
      continue;
    const group = results.get(r.id) ?? { ...r, dishes: [] };
    if (group.dishes.length < 3) group.dishes.push(dish.parse({ ...d, eta }));
    results.set(r.id, group);
  }
  return { restaurants: [...results.values()] };
}

// Keep delivery addresses and raw DB fields out of model context.
function publicOrder(row: Record<string, any>) {
  const { restaurant_id, items, total, eta } = row.receipt;
  return {
    order_id: row.order_id,
    status: row.status,
    placed_at: new Date(row.placed_at).toISOString(),
    cancelled_at: row.cancelled_at
      ? new Date(row.cancelled_at).toISOString()
      : null,
    receipt: { restaurant_id, items, total, eta },
  };
}
async function respond(run: () => unknown) {
  try {
    const result = (await run()) as Record<string, unknown>;
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result) }],
      structuredContent: result,
    };
  } catch (err) {
    const text =
      err instanceof CommerceError
        ? err.message
        : "Tool failed. Check current state before retrying.";
    return { isError: true, content: [{ type: "text" as const, text }] };
  }
}
const read = { readOnlyHint: true };
const write = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
};
export function toolsFor(db: Database, user: { id: string; profile: Profile }) {
  const server = new McpServer({ name: "twiggy-genie", version: "1.0.0" });
  const load = (expected?: string) => loadCart(db, user.id, expected);
  server.registerTool(
    "search_restaurants",
    {
      description:
        "Find open restaurants in the saved city. Returns up to three matching dishes per restaurant, fastest first. Profile diet, allergens and budget always apply. ETA in minutes.",
      inputSchema: searchInput,
      outputSchema: z.strictObject({ restaurants: z.array(restaurant) }),
      annotations: read,
    },
    (args) => respond(() => find(user.profile, args)),
  );
  server.registerTool(
    "get_menu",
    {
      description:
        "Read the open restaurant menu filtered by saved diet and allergens. Check prices against the remaining budget.",
      inputSchema: z.strictObject({ restaurant_id: restaurantId }),
      outputSchema: restaurant,
      annotations: read,
    },
    (args) => respond(() => menu(args.restaurant_id, user.profile)),
  );
  server.registerTool(
    "view_cart",
    {
      description:
        "Read items, total rupees, ETA in minutes and cart revision.",
      inputSchema: empty,
      outputSchema: cart,
      annotations: read,
    },
    () => respond(async () => (await load()).view()),
  );
  server.registerTool(
    "add_to_cart",
    {
      description:
        "Add a quantity (default 1). For edits use mode set with the final quantity, or set quantity 0 to remove. Use expected_revision for safe retries. Any edit invalidates checkout.",
      inputSchema: z.strictObject({
        dish_id: dishId,
        quantity: z.int().min(0).max(100).optional(),
        mode: z.enum(["add", "set"]).optional(),
        replace_dish_id: dishId
          .optional()
          .describe(
            "Atomically remove this existing line while adding its replacement.",
          ),
        expected_revision,
      }),
      outputSchema: cart,
      annotations: write,
    },
    ({
      dish_id,
      quantity = 1,
      mode = "add",
      expected_revision,
      replace_dish_id,
    }) =>
      respond(async () =>
        (await load(expected_revision)).edit(
          { dish_id, quantity },
          mode === "add",
          replace_dish_id,
        ),
      ),
  );
  server.registerTool(
    "preview_order",
    {
      description:
        "Create a new five-minute preview, replacing any earlier one. Show the user the items and total and wait for an explicit yes.",
      inputSchema: z.strictObject({ expected_revision }),
      outputSchema: preview,
      annotations: write,
    },
    (args) =>
      respond(async () => (await load(args.expected_revision)).previewOrder()),
  );
  server.registerTool(
    "place_order",
    {
      description:
        "Only after explicit approval of the last preview. CONFIRM_AGAIN requires showing the total and waiting for a separate second yes before using the new ID. Only PLACED is success.",
      inputSchema: z.strictObject({ confirmation_id: z.uuid() }),
      outputSchema: placement,
      annotations: write,
    },
    (args) =>
      respond(async () => {
        const row = await (await load()).place(args);
        return {
          result: row.status === "CONFIRM_AGAIN" ? row : publicOrder(row),
        };
      }),
  );
  for (const cancel of [false, true]) {
    server.registerTool(
      cancel ? "cancel_order" : "track_order",
      {
        description: cancel
          ? "Cancel your order before preparation starts, only on user request."
          : "Get your current order status and receipt.",
        inputSchema: orderInput,
        outputSchema: order,
        annotations: cancel ? write : read,
      },
      (args) =>
        respond(async () =>
          publicOrder(await orderFor(db, user.id, args.order_id, cancel)),
        ),
    );
  }
  return server;
}

export function mcp(db: Database): RequestHandler {
  return async (req, res) => {
    if (req.method !== "POST") {
      res.set("Allow", "POST").sendStatus(405);
      return;
    }
    const origin = req.get("Origin");
    if (
      origin &&
      !(process.env.MCP_ALLOWED_ORIGINS ?? "")
        .split(",")
        .map((s) => s.trim())
        .includes(origin)
    ) {
      res.sendStatus(403);
      return;
    }
    // Never cache an authenticated identity in a shared transport.
    const server = toolsFor(db, res.locals.user);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once("close", () => {
      void server.close().catch(() => {});
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  };
}
