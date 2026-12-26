import { createHash, randomBytes } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import type { Express } from "express";
import { z } from "zod";
import type { Database } from "./app.ts";
import { compatible, type Profile } from "./catalogue.ts";
import { CommerceError, menu, price } from "./commerce.ts";

const key = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z.string().regex(/^\d{1,19}$/);
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const inspect = z.strictObject({ invite: key });
const add = inspect.extend({
  dish_id: z.string().regex(/^D\d{4}$/),
  expected_revision: revision,
});
const stale = () =>
  new CommerceError("The cart changed. Refresh the group menu before adding.");
const closed = () =>
  new CommerceError("This invitation is closed or has expired.", 410);

type Share = {
  profile: Profile;
  cart: Record<string, number>;
  revision: string;
  restrictions: {
    limit?: number;
    minutes?: number;
    exclude?: string[];
    veg?: boolean;
    jain?: boolean;
  };
};
function options({ profile, cart, revision, restrictions: r }: Share) {
  const current = price(cart, profile);
  if (!current.items.length)
    throw new CommerceError("Choose a restaurant by adding a dish first.");
  const kitchen = menu(current.restaurant_id, profile);
  const budget = Math.min(profile.budget, r.limit ?? Infinity);
  const safe = kitchen.dishes.filter(
    (d) =>
      compatible(d, profile, r.exclude) &&
      (!(r.veg || r.jain) || d.veg_type === "veg") &&
      (!r.jain || d.jain_friendly) &&
      d.eta <= (r.minutes ?? Infinity),
  );
  if (
    current.total > budget ||
    current.items.some((i) => !safe.some((d) => d.id === i.dish_id))
  )
    throw new CommerceError(
      "Please review your cart and preferences before sharing.",
    );
  const dishes = safe
    .filter((d) => current.total + d.price <= budget && (cart[d.id] ?? 0) < 100)
    .map(
      ({
        id,
        name,
        price,
        veg_type,
        jain_friendly,
        allergens,
        spice_level,
      }) => ({
        id,
        name,
        price,
        veg_type,
        jain_friendly,
        allergens,
        spice_level,
      }),
    );
  return { restaurant: kitchen.name, revision: String(revision), dishes };
}

// The invite is a separate add-only capability. It is never accepted as login.
export function guestRoutes(app: Express, db: Database) {
  app.use("/api/invite", rateLimit({ windowMs: 60000, limit: 120 }));
  for (const path of ["menu", "add"] as const) {
    app.post("/api/invite/" + path, async (req, res) => {
      const input: z.infer<typeof inspect> & Partial<z.infer<typeof add>> =
        path === "add" ? add.parse(req.body) : inspect.parse(req.body);
      const hash = digest(input.invite);
      const {
        rows: [host],
      } = await db.query(
        `SELECT u.id,u.profile,u.cart,u.revision,s.restrictions
        FROM cart_shares s JOIN users u ON u.id=s.owner_id AND u.revision=s.revision
        WHERE s.key_hash=$1 AND s.expires_at>clock_timestamp()`,
        [hash],
      );
      if (!host) throw closed();
      const choices = options(host);
      if (!input.dish_id) {
        res.json(choices);
        return;
      }
      if (choices.revision !== input.expected_revision) throw stale();
      const id = input.dish_id;
      if (!choices.dishes.some((d) => d.id === id))
        throw new CommerceError("Dish unavailable for this cart.", 422);
      const next = { ...host.cart, [id]: (host.cart[id] ?? 0) + 1 };
      price(next, host.profile);
      // Owner activity ends the invitation by advancing only the user revision.
      // A friend advances BOTH revisions in one statement, never a checkout ID.
      const {
        rows: [saved],
      } = await db.query(
        `WITH changed AS (
        UPDATE users u SET cart=$3,preview=NULL,revision=u.revision+1
        FROM cart_shares s WHERE u.id=$1 AND u.revision=$2 AND s.owner_id=u.id
        AND s.revision=u.revision AND s.key_hash=$4 AND s.expires_at>clock_timestamp()
        RETURNING u.id,u.revision)
        UPDATE cart_shares s SET revision=c.revision FROM changed c
        WHERE s.owner_id=c.id RETURNING s.revision`,
        [host.id, host.revision, JSON.stringify(next), hash],
      );
      if (!saved) throw stale();
      res.json(options({ ...host, cart: next, revision: saved.revision }));
    });
  }
}
export function hostRoutes(app: Express, db: Database) {
  app.post("/api/groups", async (req, res) => {
    const { expected_revision } = z
      .strictObject({ expected_revision: revision })
      .parse(req.body);
    const { user, hash } = res.locals;
    const {
      rows: [host],
    } = await db.query(
      `SELECT u.cart,u.revision,u.profile,
      COALESCE(s.genie->'constraints','{}'::jsonb) AS restrictions FROM users u JOIN sessions s
      ON u.id=s.user_id WHERE u.id=$1 AND s.token_hash=$2 AND u.revision=$3
      AND (s.busy_until IS NULL OR s.busy_until<clock_timestamp())`,
      [user.id, hash, expected_revision],
    );
    if (!host) throw stale();
    if (!options(host).dishes.length)
      throw new CommerceError(
        "No more dishes fit the current limits. Start with a smaller cart or review your budget.",
      );
    const invite = randomBytes(32).toString("hex");
    const {
      rows: [share],
    } = await db.query(
      `WITH changed AS (
      UPDATE users SET preview=NULL,revision=revision+1 WHERE id=$1 AND revision=$2 RETURNING id,revision)
      INSERT INTO cart_shares (owner_id,revision,key_hash,restrictions,expires_at)
      SELECT id,revision,$3,$4::jsonb,clock_timestamp()+interval '15 minutes' FROM changed
      ON CONFLICT (owner_id) DO UPDATE SET revision=excluded.revision,key_hash=excluded.key_hash,
      restrictions=excluded.restrictions,expires_at=excluded.expires_at RETURNING expires_at,revision`,
      [
        user.id,
        expected_revision,
        digest(invite),
        JSON.stringify(host.restrictions),
      ],
    );
    if (!share) throw stale();
    res.json({ ...share, revision: String(share.revision), invite });
  });
  app.get("/api/groups", async (_, res) => {
    const {
      rows: [share],
    } = await db.query(
      `SELECT s.expires_at,s.revision FROM cart_shares s
      JOIN users u ON s.owner_id=u.id AND u.revision=s.revision
      WHERE u.id=$1 AND s.expires_at>clock_timestamp()`,
      [res.locals.user.id],
    );
    res.json(share ? { ...share, revision: String(share.revision) } : null);
  });
  app.delete("/api/groups", async (req, res) => {
    const { expected_revision } = z
      .strictObject({ expected_revision: revision })
      .parse(req.body);
    const {
      rows: [changed],
    } = await db.query(
      `UPDATE users u SET revision=u.revision+1
      FROM cart_shares s WHERE s.owner_id=u.id AND u.id=$1 AND u.revision=$2 AND s.revision=u.revision
      RETURNING u.revision`,
      [res.locals.user.id, expected_revision],
    );
    if (!changed) throw stale();
    res.json({ revision: String(changed.revision) });
  });
}
