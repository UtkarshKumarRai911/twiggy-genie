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
function price(cart: Cart, p: Profile) {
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
export async function loadCart(db: Database, user: string) {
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
    preview: any;
  };
  async function update(sql: string, value: unknown) {
    const result = await db.query(
      "UPDATE users SET " +
        sql +
        ",revision=revision+1 WHERE id=$1 AND revision=$2 RETURNING id",
      [user, revision, JSON.stringify(value)],
    );
    if (!result.rows.length)
      throw new CommerceError("Cart changed. Refresh and try again.");
  }
  return {
    view: () => price(cart, profile),
    async edit(input: unknown, add = false) {
      const { dish_id, quantity } = change.parse(input);
      if (add && !quantity)
        throw new CommerceError("Positive quantity required", 400);
      const next = { ...cart };
      if (quantity) next[dish_id] = quantity + (add ? (cart[dish_id] ?? 0) : 0);
      else delete next[dish_id];
      if (next[dish_id] > 100)
        throw new CommerceError("Maximum quantity is 100", 422);
      const summary = price(next, profile);
      await update("cart=$3,preview=NULL", next);
      return summary;
    },
    async clear() {
      await update("cart=$3,preview=NULL", {});
      return price({}, profile);
    },
  };
}
export function commerce(app: Express, db: Database) {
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
