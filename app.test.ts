import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import request from "supertest";
import { createApp } from "./app.ts";
const db = new PGlite();
before(async () => {
  await db.exec(await readFile("schema.sql", "utf8"));
});
after(async () => {
  await db.close();
});
const api = request(createApp(db));
const profile = {
  diet: "veg",
  city: "Bengaluru",
  allergens: ["peanut"],
  budget: 500,
};
async function fresh() {
  const { body } = await api.post("/api/eval/token").send(profile).expect(200);
  assert.match(body.token, /^[a-f0-9]{64}$/);
  return "Bearer " + body.token;
}
const read = (auth: string) =>
  api.get("/api/profile").set("Authorization", auth);
test("fresh identities and isolated profile changes", async () => {
  const a = await fresh(),
    b = await fresh();
  assert.notEqual((await read(a)).body.id, (await read(b)).body.id);
  await api
    .put("/api/profile")
    .set("Authorization", a)
    .send({ ...profile, budget: 200 })
    .expect(200);
  assert.equal((await read(a)).body.profile.budget, 200);
  assert.equal((await read(b)).body.profile.budget, 500);
});
test("reject forged identity and invalid profile", async () => {
  await api.get("/api/profile").expect(401);
  await read("Bearer " + "a".repeat(64)).expect(401);
  for (const extra of [
    { diet: "anything" },
    { budget: -1 },
    { user_id: "someone" },
  ]) {
    await api
      .post("/api/eval/token")
      .send({ ...profile, ...extra })
      .expect(400);
  }
});
test("search respects profile and refuses diet overrides", async () => {
  const auth = await fresh();
  const search = (body: object) =>
    api.post("/api/search").set("Authorization", auth).send(body);
  await search({ diet: "nonveg" }).expect(400);
  const result = await search({
    minSpice: 4,
    maxPrice: 299,
    maxMinutes: 30,
  }).expect(200);
  assert.equal(result.body[0].dish.id, "D2114");
});
test("signup, duplicate email, password check, logout and expiry", async () => {
  const account = { email: "demo@example.org", password: "test-only-password" };
  const body = { ...account, profile };
  await api.post("/api/auth/signup").send(body).expect(200);
  await api.post("/api/auth/signup").send(body).expect(409);
  await api
    .post("/api/auth/login")
    .send({ ...account, password: "wrong-password" })
    .expect(401);
  const login = await api.post("/api/auth/login").send(account).expect(200);
  const auth = "Bearer " + login.body.token;
  await read(auth).expect(200);
  await api.post("/api/logout").set("Authorization", auth).expect(204);
  await read(auth).expect(401);
  const other = await fresh();
  await db.query("UPDATE sessions SET expires_at=now()");
  await read(other).expect(401);
});
test("menu and direct cart writes enforce the same restrictions", async () => {
  const auth = await fresh();
  const menu = await api
    .get("/api/restaurants/R001/menu")
    .set("Authorization", auth)
    .expect(200);
  assert.ok(menu.body.dishes.some((d: any) => d.id === "D0001"));
  assert.ok(!menu.body.dishes.some((d: any) => d.id === "D0010"));
  for (const [dish_id, status] of [
    ["D0002", 422],
    ["D0010", 422],
    ["D0301", 409],
    ["D9999", 404],
  ] as const) {
    await api
      .post("/api/cart")
      .set("Authorization", auth)
      .send({ dish_id, quantity: 1 })
      .expect(status);
  }
});
test("cart quantity, budget, ownership and removal", async () => {
  const auth = await fresh(),
    other = await fresh();
  const line = { dish_id: "D2114", quantity: 1 };
  const add = () => api.post("/api/cart").set("Authorization", auth).send(line);
  assert.equal((await add().expect(200)).body.total, 272);
  await add().expect(422);
  assert.equal(
    (await api.get("/api/cart").set("Authorization", other)).body.total,
    0,
  );
  assert.equal(
    (await api.get("/api/cart").set("Authorization", auth)).body.total,
    272,
  );
  const removed = await api
    .put("/api/cart")
    .set("Authorization", auth)
    .send({ ...line, quantity: 0 })
    .expect(200);
  assert.equal(removed.body.total, 0);
});
