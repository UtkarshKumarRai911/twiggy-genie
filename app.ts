import { guestRoutes, hostRoutes } from "./groups.ts";
import { genie } from "./genie.ts";
import { mcp } from "./mcp.ts";
import { commerce, CommerceError } from "./commerce.ts";
import express, { type ErrorRequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { search } from "./catalogue.ts";

const centres = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
  Hyderabad: [17.385, 78.4867],
};
const profile = z
  .strictObject({
    city: z.enum(Object.keys(centres) as (keyof typeof centres)[]),
    diet: z.enum(["veg", "nonveg", "eggetarian", "jain"]),
    allergens: z.array(z.string().trim().min(1).max(50)).max(30),
    budget: z.int().positive().max(1000000),
    address: z
      .object({
        label: z.string().trim().min(1).max(240),
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
      })
      .optional(),
  })
  .transform((p) => {
    const [lat, lng] = centres[p.city];
    return {
      ...p,
      address: p.address ?? { label: p.city + " centre", lat, lng },
    };
  });
const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(10).max(128),
});
const filters = z.strictObject({
  cuisine: z.string().optional(),
  minRating: z.number().min(0).max(5).optional(),
  maxPrice: z.int().positive().optional(),
  maxMinutes: z.int().positive().optional(),
  minSpice: z.int().min(0).max(5).optional(),
  vegOnly: z.boolean().optional(),
  exclude: z.array(z.string()).optional(),
});
export type Database = {
  query: (sql: string, args?: unknown[]) => Promise<{ rows: any[] }>;
};
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      salt,
      64,
      { N: 131072, maxmem: 192 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    ),
  );
}

export function createApp(db: Database) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "12kb" }));
  app.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.use("/api/auth", rateLimit({ windowMs: 60000, limit: 12 }));
  async function issue(id: string) {
    const token = randomBytes(32).toString("hex");
    await db.query("INSERT INTO sessions(token_hash,user_id) VALUES ($1,$2)", [
      digest(token),
      id,
    ]);
    return { token };
  }
  app.post(
    "/api/eval/token",
    rateLimit({ windowMs: 60000, limit: 120 }),
    async (req, res) => {
      const p = profile.parse(req.body);
      const { rows } = await db.query(
        "INSERT INTO users(profile) VALUES ($1) RETURNING id",
        [JSON.stringify(p)],
      );
      res.json(await issue(rows[0].id));
    },
  );
  app.post("/api/auth/signup", async (req, res) => {
    const {
      email,
      password,
      profile: p,
    } = credentials.extend({ profile }).parse(req.body);
    const salt = randomBytes(16).toString("hex");
    const hash = salt + ":" + (await derive(password, salt)).toString("hex");
    const { rows } = await db.query(
      "INSERT INTO users(email,password_hash,profile) VALUES ($1,$2,$3) ON CONFLICT(email) DO NOTHING RETURNING id",
      [email, hash, JSON.stringify(p)],
    );
    if (!rows.length) {
      res.sendStatus(409);
      return;
    }
    res.json(await issue(rows[0].id));
  });
  app.post("/api/auth/login", async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const {
      rows: [user],
    } = await db.query("SELECT id,password_hash FROM users WHERE email=$1", [
      email,
    ]);
    const [salt, hash] = (user?.password_hash ?? "missing:").split(":");
    const key = await derive(password, salt);
    if (!user || !timingSafeEqual(key, Buffer.from(hash, "hex"))) {
      res.sendStatus(401);
      return;
    }
    res.json(await issue(user.id));
  });
  guestRoutes(app, db);
  app.use(["/api", "/mcp"], async (req, res, next) => {
    const token = /^Bearer ([a-f0-9]{64})$/i.exec(
      req.get("authorization") ?? "",
    )?.[1];
    if (!token) {
      res.set("WWW-Authenticate", "Bearer").sendStatus(401);
      return;
    }
    const {
      rows: [user],
    } = await db.query(
      "SELECT id,profile FROM users JOIN sessions ON users.id=sessions.user_id WHERE token_hash=$1 AND expires_at>now()",
      [digest(token)],
    );
    if (!user) {
      res.set("WWW-Authenticate", "Bearer").sendStatus(401);
      return;
    }
    res.locals.user = user;
    res.locals.hash = digest(token);
    next();
  });
  hostRoutes(app, db);
  app.all("/mcp", mcp(db));
  app.get("/api/profile", (_req, res) => res.json(res.locals.user));
  app.put("/api/profile", async (req, res) => {
    const p = profile.parse(req.body);
    await db.query(
      "WITH changed AS (UPDATE users SET profile=$1,cart='{}',preview=NULL,revision=revision+1 WHERE id=$2 RETURNING id) UPDATE sessions SET genie=genie-'constraints'-'pending', turn_id=NULL,busy_until=NULL WHERE user_id IN (SELECT id FROM changed)",
      [JSON.stringify(p), res.locals.user.id],
    );
    res.json(p);
  });
  app.post("/api/logout", async (_req, res) => {
    await db.query("DELETE FROM sessions WHERE token_hash=$1", [
      res.locals.hash,
    ]);
    res.sendStatus(204);
  });
  app.post("/api/search", (req, res) =>
    res.json(search(res.locals.user.profile, filters.parse(req.body))),
  );
  commerce(app, db);
  genie(app, db);
  const handle: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof CommerceError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({ fields: err.issues.map((i) => i.path) });
      return;
    }
    res.sendStatus([400, 413, 415].includes(err.status) ? err.status : 500);
  };
  app.use(handle);
  return app;
}
