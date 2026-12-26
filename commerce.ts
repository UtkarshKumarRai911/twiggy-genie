import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Express } from "express";
import type { Database } from "./app.ts";
import { compatible, travelMinutes, type Profile } from "./catalogue.ts";
import dishes from "./data/dishes.json" with { type: "json" };
import restaurants from "./data/restaurants.json" with { type: "json" };

const foods = new Map(dishes.map((d) => [d.id, d]));
const shops = new Map(restaurants.map((r) => [r.id, r]));
export class CommerceError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}
function restaurant(id: string, p: Profile) {
  const r = shops.get(id);
  if (!r || r.city !== p.city)
    throw new CommerceError("Restaurant unavailable in your city", 404);
  if (!r.is_open) throw new CommerceError("Restaurant closed");
  return r;
}
export function menu(id: string, p: Profile) {
  const r = restaurant(id, p);
  const travel = travelMinutes(r, p.address);
  return {
    id,
    name: r.name,
    cuisine: r.cuisine,
    rating: r.rating,
    dishes: dishes
      .filter((d) => d.restaurant_id === id && compatible(d, p))
      .map((d) => ({ ...d, eta: d.prep_minutes + travel })),
  };
}

type Cart = Record<string, number>;
export function price(cart: Cart, p: Profile) {
  let total = 0,
    eta = 0,
    restaurant_id = "";
  const items = Object.entries(cart)
    .sort()
    .map(([id, quantity]) => {
      const d = foods.get(id);
      if (!d) throw new CommerceError("Unknown dish", 404);
      const r = restaurant(d.restaurant_id, p);
      if (restaurant_id && restaurant_id !== r.id)
        throw new CommerceError("Choose one restaurant per cart");
      restaurant_id = r.id;
      if (!compatible(d, p))
        throw new CommerceError("Dish conflicts with diet or allergens", 422);
      total += quantity * d.price;
      eta = Math.max(eta, d.prep_minutes + travelMinutes(r, p.address));
      return { dish_id: id, name: d.name, quantity, unit_price: d.price };
    });
  if (total > p.budget) throw new CommerceError("Cart exceeds budget", 422);
  return { restaurant_id, items, total, eta };
}
const change = z.strictObject({
  dish_id: z.string().regex(/^D\d{4}$/),
  quantity: z.int().min(0).max(100),
});
export async function loadCart(
  db: Database,
  user: string,
  expectedRevision?: string,
) {
  const {
    rows: [state],
  } = await db.query(
    "SELECT cart,profile,revision,preview FROM users WHERE id=$1",
    [user],
  );
  const { cart, profile, revision, preview } = state as {
    cart: Cart;
    profile: Profile;
    revision: string;
    preview: null | {
      confirmation_id: string;
      expires_at: string;
      second: boolean;
      summary: ReturnType<typeof price>;
    };
  };
  if (expectedRevision !== undefined && expectedRevision !== String(revision))
    throw new CommerceError(
      "Stale cart revision. View the cart before retrying.",
    );
  async function update(
    sql: string,
    value: unknown,
    requireLivePreview = false,
  ) {
    const result = await db.query(
      "UPDATE users SET " +
        sql +
        ",revision=revision+1 WHERE id=$1 AND revision=$2" +
        (requireLivePreview
          ? " AND (preview->>'expires_at')::timestamptz > clock_timestamp()"
          : "") +
        " RETURNING revision",
      [user, revision, JSON.stringify(value)],
    );
    if (!result.rows.length)
      throw new CommerceError("Cart changed. Refresh and try again.");
    return String(result.rows[0].revision);
  }
  return {
    view: () => ({ ...price(cart, profile), revision: String(revision) }),
    async edit(input: unknown, add = false, replace?: string) {
      const { dish_id, quantity } = change.parse(input);
      if (add && !quantity)
        throw new CommerceError("Positive quantity required", 400);
      const next = { ...cart };
      if (replace) {
        if (!next[replace] || replace === dish_id || !quantity)
          throw new CommerceError(
            "Choose an existing item and a different replacement",
          );
        delete next[replace];
      }
      if (quantity) next[dish_id] = quantity + (add ? (cart[dish_id] ?? 0) : 0);
      else delete next[dish_id];
      if (next[dish_id] > 100)
        throw new CommerceError("Maximum quantity is 100", 422);
      const summary = price(next, profile);
      const revision = await update("cart=$3,preview=NULL", next);
      return { ...summary, revision };
    },
    async previewOrder() {
      const summary = price(cart, profile);
      if (!summary.items.length) throw new CommerceError("Empty cart");
      const ticket = {
        confirmation_id: randomUUID(),
        expires_at: new Date(Date.now() + 300000).toISOString(),
        second: false,
        summary,
      };
      const nextRevision = await update("preview=$3", ticket);
      return {
        ...summary,
        revision: nextRevision,
        confirmation_id: ticket.confirmation_id,
        expires_at: ticket.expires_at,
        requires_second_confirmation: summary.total > 2000,
      };
    },
    async place(input: unknown) {
      const { confirmation_id } = z
        .strictObject({ confirmation_id: z.uuid() })
        .parse(input);
      if (
        !preview ||
        preview.confirmation_id !== confirmation_id ||
        Date.parse(preview.expires_at) <= Date.now()
      )
        throw new CommerceError("Invalid or expired confirmation");
      const summary = price(cart, profile);
      if (!isDeepStrictEqual(summary, preview.summary))
        throw new CommerceError("Review the changed cart");
      if (summary.total > 2000 && !preview.second) {
        const ticket = {
          ...preview,
          second: true,
          confirmation_id: randomUUID(),
        };
        const nextRevision = await update("preview=$3", ticket, true);
        return {
          ...summary,
          status: "CONFIRM_AGAIN",
          revision: nextRevision,
          confirmation_id: ticket.confirmation_id,
          expires_at: ticket.expires_at,
        };
      }
      // Only the request that consumes this exact preview can insert a receipt.
      const {
        rows: [order],
      } = await db.query(
        `
        WITH consumed AS (
          UPDATE users SET cart='{}',preview=NULL,revision=revision+1
          WHERE id=$1 AND revision=$2 AND preview->>'confirmation_id'=$3
            AND (preview->>'expires_at')::timestamptz > clock_timestamp()
          RETURNING id
        )
        INSERT INTO orders(user_id,receipt) SELECT id,$4::jsonb FROM consumed
        RETURNING id AS order_id,placed_at,receipt`,
        [
          user,
          revision,
          confirmation_id,
          JSON.stringify({
            ...summary,
            address: profile.address,
            city: profile.city,
          }),
        ],
      );
      if (!order)
        throw new CommerceError("Confirmation expired or already used");
      return { ...order, status: "PLACED" };
    },
    async clear() {
      await update("cart=$3,preview=NULL", {});
      return price({}, profile);
    },
  };
}
export const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;
export function stage(seconds: number) {
  return stages[Math.min(4, Math.max(0, Math.floor(seconds / 30)))];
}
export async function orderFor(
  db: Database,
  user: string,
  id: string,
  cancel = false,
) {
  z.uuid().parse(id);
  const fields =
    "id AS order_id,receipt,placed_at,cancelled_at,EXTRACT(EPOCH FROM (clock_timestamp()-placed_at)) AS elapsed";
  const {
    rows: [row],
  } = await db.query(
    cancel
      ? `UPDATE orders SET cancelled_at=clock_timestamp() WHERE user_id=$1 AND id=$2 AND cancelled_at IS NULL AND placed_at>clock_timestamp()-interval '60 seconds' RETURNING ${fields}`
      : `SELECT ${fields} FROM orders WHERE user_id=$1 AND id=$2`,
    [user, id],
  );
  if (!row)
    throw new CommerceError(
      cancel ? "Order unavailable for cancellation" : "Order unavailable",
      cancel ? 409 : 404,
    );
  const { elapsed, ...order } = row;
  return {
    ...order,
    status: row.cancelled_at ? "CANCELLED" : stage(Number(elapsed)),
  };
}
export function commerce(app: Express, db: Database) {
  app.post("/api/orders/preview", async (_, res) =>
    res.json(await (await loadCart(db, res.locals.user.id)).previewOrder()),
  );
  app.post("/api/orders", async (req, res) =>
    res.json(await (await loadCart(db, res.locals.user.id)).place(req.body)),
  );
  app.get("/api/orders/:id", async (req, res) =>
    res.json(await orderFor(db, res.locals.user.id, req.params.id)),
  );
  app.post("/api/orders/:id/cancel", async (req, res) =>
    res.json(await orderFor(db, res.locals.user.id, req.params.id, true)),
  );
  app.get("/api/restaurants/:id/menu", (req, res) =>
    res.json(menu(req.params.id, res.locals.user.profile)),
  );
  app.get("/api/cart", async (_, res) =>
    res.json((await loadCart(db, res.locals.user.id)).view()),
  );
  for (const method of ["post", "put"] as const) {
    app[method]("/api/cart", async (req, res) =>
      res.json(
        await (
          await loadCart(db, res.locals.user.id)
        ).edit(req.body, method === "post"),
      ),
    );
  }
  app.delete("/api/cart", async (_, res) =>
    res.json(await (await loadCart(db, res.locals.user.id)).clear()),
  );
}
