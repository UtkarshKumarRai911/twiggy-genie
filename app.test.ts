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
import { stage } from "./commerce.ts";
const place = (a: string, id?: string) =>
  api.post("/api/orders").set("Authorization", a).send({ confirmation_id: id });
const preview = (a: string) =>
  api.post("/api/orders/preview").set("Authorization", a);
async function ready(quantity = 1) {
  const { body } = await api
    .post("/api/eval/token")
    .send({ ...profile, budget: 5000 })
    .expect(200);
  const a = "Bearer " + body.token;
  await api
    .post("/api/cart")
    .set("Authorization", a)
    .send({ dish_id: "D2114", quantity })
    .expect(200);
  return { a, id: (await preview(a).expect(200)).body.confirmation_id };
}
test("missing, foreign, stale, expired and profile-invalidated tickets cannot place orders", async () => {
  const { a, id } = await ready();
  await place(a).expect(400);
  await place(await fresh(), id).expect(409);
  await api
    .put("/api/cart")
    .set("Authorization", a)
    .send({ dish_id: "D2114", quantity: 2 })
    .expect(200);
  await place(a, id).expect(409);
  const ticket = (await preview(a)).body;
  assert.equal(ticket.total, 544);
  await db.query(
    "UPDATE users SET preview=preview || jsonb_build_object('expires_at',now()-interval '1 minute') WHERE preview->>'confirmation_id'=$1",
    [ticket.confirmation_id],
  );
  await place(a, ticket.confirmation_id).expect(409);
  const next = (await preview(a)).body;
  await api
    .put("/api/profile")
    .set("Authorization", a)
    .send(profile)
    .expect(200);
  await place(a, next.confirmation_id).expect(409);
  await preview(a).expect(409);
});
test("one double-click produces one receipt, isolated tracking and cancellation", async () => {
  const { a, id } = await ready();
  const results = await Promise.all([place(a, id), place(a, id)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const order = results.find((r) => r.status === 200)!.body;
  assert.equal(order.status, "PLACED");
  assert.equal(order.receipt.total, 272);
  assert.equal(
    (await api.get("/api/cart").set("Authorization", a)).body.total,
    0,
  );
  const url = "/api/orders/" + order.order_id;
  const b = await fresh();
  await api.get(url).set("Authorization", b).expect(404);
  await api
    .post(url + "/cancel")
    .set("Authorization", b)
    .expect(409);
  await api
    .post(url + "/cancel")
    .set("Authorization", a)
    .expect(200);
  assert.equal(
    (await api.get(url).set("Authorization", a)).body.status,
    "CANCELLED",
  );
});
test("large order needs two distinct confirmations", async () => {
  const { a, id } = await ready(10);
  const { body } = await place(a, id).expect(200);
  assert.equal(body.status, "CONFIRM_AGAIN");
  assert.equal(body.total, 2720);
  assert.ok(!body.order_id);
  await place(a, id).expect(409);
  assert.equal(
    (await place(a, body.confirmation_id).expect(200)).body.status,
    "PLACED",
  );
});
test("simulator boundaries and cancellation cutoff", async () => {
  assert.deepEqual([0, 30, 60, 90, 120, 900].map(stage), [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "DELIVERED",
  ]);
  const { a, id } = await ready();
  const order = (await place(a, id)).body.order_id;
  await db.query(
    "UPDATE orders SET placed_at=now()-interval '65 seconds' WHERE id=$1",
    [order],
  );
  assert.equal(
    (await api.get("/api/orders/" + order).set("Authorization", a)).body.status,
    "PREPARING",
  );
  await api
    .post("/api/orders/" + order + "/cancel")
    .set("Authorization", a)
    .expect(409);
});

import { loadCart } from "./commerce.ts";
test("a delayed add using an old revision cannot double the quantity", async () => {
  const a = await fresh();
  const user = (await read(a)).body.id;
  const initial = (await loadCart(db, user)).view();
  const line = { dish_id: "D2114", quantity: 1 };
  const updated = await (
    await loadCart(db, user, initial.revision)
  ).edit(line, true);
  assert.notEqual(updated.revision, initial.revision);
  await assert.rejects(loadCart(db, user, initial.revision), /Stale cart/);
  const cart = await loadCart(db, user, updated.revision);
  assert.equal(cart.view().items[0].quantity, 1);
});

async function chat(a: string, text: string, approval?: string) {
  const r = await api
    .post("/api/chat")
    .set("Authorization", a)
    .send({ text, approval })
    .expect(200);
  const result = JSON.parse(r.text.split("event: done\ndata: ")[1]);
  return {
    ...result,
    trace: r.text
      .split("event: tool\ndata: ")
      .slice(1)
      .map((t) => JSON.parse(t.split("\n")[0])),
  };
}
async function customer(update: object) {
  const { body } = await api
    .post("/api/eval/token")
    .send({ ...profile, ...update })
    .expect(200);
  return "Bearer " + body.token;
}
test("Genie asks on ambiguity and never spends a missing or unrelated approval", async () => {
  const a = await fresh();
  assert.equal((await chat(a, "something nice")).kind, "question");
  assert.equal((await chat(a, "make it two")).kind, "question");
  const p = await chat(
    a,
    "spicy vegetarian under 300 in 30 minutes, no peanuts",
  );
  assert.equal(p.preview.total, 272);
  assert.deepEqual(p.trace, [
    "view_cart",
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "preview_order",
  ]);
  assert.equal((await chat(a, "yes")).kind, "question");
  assert.equal((await chat(a, "yes", p.approval)).kind, "question");
  const next = await chat(a, "Review cart");
  assert.equal((await chat(a, "Yes", next.approval)).kind, "placed");
  assert.equal((await chat(a, "Yes", next.approval)).kind, "question");
  assert.match((await chat(a, "cancel order")).text, /cancelled/);
});
test("Chicken biryani for two never substitutes mutton", async () => {
  const a = await customer({ city: "Mumbai", diet: "nonveg", allergens: [] });
  const result = await chat(a, "chicken biryani for two");
  assert.match(result.text, /2 × .*Chicken Biryani/i);
  assert.ok(result.preview.total <= 500);
});
test("only an explicit second approval on a separate message can place a large order", async () => {
  const a = await customer({ budget: 4000 });
  const p = await chat(a, "order 10 mysore masala dosa");
  assert.ok(p.preview.total > 2000);
  const again = await chat(a, "yes", p.approval);
  assert.notEqual(again.approval, p.approval);
  assert.match(again.text, /once more/);
  const r = await chat(a, "haan", again.approval);
  assert.equal(r.kind, "placed");
});
test("swapping respects spice and quantity, and stale previews cannot order", async () => {
  const a = await customer({ budget: 2000 });
  const original = await chat(a, "spicy vegetarian food");
  const more = await chat(a, "make it two", original.approval);
  assert.equal(more.preview.items[0].quantity, 2);
  const swap = await chat(a, "swap it for something less spicy", more.approval);
  assert.equal(swap.preview.items[0].quantity, 2);
  assert.notEqual(swap.preview.items[0].dish_id, more.preview.items[0].dish_id);
  assert.equal((await chat(a, "yes", more.approval)).kind, "question");
});
test("a blocked substitution preserves the previous cart", async () => {
  const a = await fresh();
  const before = await chat(a, "spicy veg under 300");
  const after = await chat(a, "swap for chicken biryani", before.approval);
  assert.equal(after.kind, "refused");
  assert.equal(
    (await chat(a, "review cart")).preview.total,
    before.preview.total,
  );
});
test("an overlapping session turn is rejected and profile changes reset constraints", async () => {
  const a = await fresh();
  const p = await chat(a, "a dessert under 200");
  assert.equal(p.kind, "preview");
  const user = (await read(a)).body.id;
  await db.query(
    "UPDATE sessions SET busy_until=now()+interval '10 seconds' WHERE user_id=$1",
    [user],
  );
  await api
    .post("/api/chat")
    .set("Authorization", a)
    .send({ text: "yes", approval: p.approval })
    .expect(409);
  await api
    .put("/api/profile")
    .set("Authorization", a)
    .send({ ...profile, budget: 800 })
    .expect(200);
  assert.equal((await chat(a, "yes", p.approval)).kind, "question");
  assert.equal((await chat(a, "Mysore Masala Dosa")).kind, "preview");
});
test("Hinglish preference and saved allergy both constrain suggestions", async () => {
  const a = await fresh();
  const p = await chat(a, "kuch teekha 300 ke andar, bina peanut");
  assert.equal(p.kind, "preview");
  assert.ok(p.preview.total <= 300);
  assert.equal((await chat(a, "no", p.approval)).kind, "stopped");
  assert.equal((await chat(a, "yes", p.approval)).kind, "question");
});
test("meal words alone do not imply desserts, and Jain gluten-free preferences persist", async () => {
  const a = await fresh();
  const r = await chat(a, "a vegetarian dinner without dairy under 350");
  assert.equal(r.kind, "preview");
  assert.doesNotMatch(r.text, /chikki|brownie|custard|jamun/i);
  const b = await customer({
    city: "Delhi",
    diet: "jain",
    allergens: ["gluten"],
  });
  const meal = await chat(b, "jain food, gluten free");
  assert.equal(meal.kind, "preview");
});
test("A vegetarian chicken request explains the conflict without creating consent", async () => {
  const a = await customer({ allergens: [] });
  const r = await chat(a, "under 250 spicy chicken briyani");
  assert.equal(r.kind, "refused");
  assert.match(r.text, /vegetarian diet excludes chicken biryani/i);
  assert.doesNotMatch(r.text, /undefined/);
  assert.equal(r.approval, undefined);
  assert.ok(!r.trace.includes("add_to_cart"));
  assert.equal((await chat(a, "yes")).kind, "question");
  assert.equal((await chat(a, "view cart")).kind, "empty");
});
test("A shellfish conflict only suggests an alternative and rechecks the budget", async () => {
  const a = await customer({
    city: "Chennai",
    diet: "nonveg",
    allergens: ["shellfish"],
  });
  const r = await chat(a, "prawn curry under 350");
  assert.match(r.text, /allergen restrictions/);
  assert.match(r.text, /Another option within ₹349/);
  assert.doesNotMatch(r.text, /undefined/);
  assert.equal((await chat(a, "view cart")).kind, "empty");
});
test("An over-specific model hint cannot hide a spicy match or relax restrictions", async (t) => {
  const old = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test-only-credential";
  t.after(() => {
    if (old === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = old;
  });
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      choices: [
        {
          message: {
            tool_calls: [
              {
                function: {
                  name: "search_restaurants",
                  arguments: JSON.stringify({
                    query: "something spicy",
                    max_spice: 2,
                  }),
                },
              },
            ],
          },
        },
      ],
    }),
  );
  const a = await fresh();
  const result = await chat(
    a,
    "something spicy under 300 in 30 minutes, no peanuts, vegetarian",
  );
  assert.equal(result.kind, "preview");
  assert.equal(
    result.trace.filter((name: string) => name === "search_restaurants").length,
    2,
  );
  assert.equal(result.preview.items[0].dish_id, "D2114");
  assert.equal(result.preview.total, 272);
  assert.equal(result.preview.eta, 18);
  const b = await fresh();
  assert.equal((await chat(b, "something spicy under 50")).kind, "refused");
  const c = await customer({ city: "Delhi", allergens: ["dairy"] });
  const dinner = await chat(c, "a vegetarian dinner without dairy under 350");
  assert.equal(dinner.kind, "preview");
  assert.ok(dinner.preview.total < 350);
});
test("Repeating the alternative by name keeps the portion and still requires approval", async () => {
  const a = await customer({ allergens: [] });
  const blocked = await chat(a, "under 250 spicy chicken briyani");
  const p = await chat(a, blocked.alternative.name);
  assert.equal(p.kind, "preview");
  assert.equal(p.preview.items[0].name, blocked.alternative.name);
  assert.ok(p.preview.total < 250);
  assert.ok(!p.trace.includes("place_order"));
});
async function inviteHost(budget = 1200) {
  const a = await customer({ budget });
  await api
    .post("/api/cart")
    .set("Authorization", a)
    .send({ dish_id: "D2114", quantity: 1 })
    .expect(200);
  const before = (
    await api.post("/api/orders/preview").set("Authorization", a).expect(200)
  ).body;
  const { body: g } = await api
    .post("/api/groups")
    .set("Authorization", a)
    .send({ expected_revision: before.revision })
    .expect(200);
  return { a, before, g };
}
const guestMenu = (invite: string) =>
  api.post("/api/invite/menu").send({ invite });
const contribute = (g: any, dish_id = "D2101") =>
  api
    .post("/api/invite/add")
    .send({ invite: g.invite, expected_revision: g.revision, dish_id });
test("Sharing revokes old consent, exposes no personal data and checks the host budget and diet", async () => {
  const { a, before, g } = await inviteHost(600);
  await api
    .post("/api/orders")
    .set("Authorization", a)
    .send({ confirmation_id: before.confirmation_id })
    .expect(409);
  await read("Bearer " + g.invite).expect(401);
  const { body: menu } = await guestMenu(g.invite).expect(200);
  assert.deepEqual(Object.keys(menu).sort(), [
    "dishes",
    "restaurant",
    "revision",
  ]);
  assert.ok(menu.dishes.length);
  for (const id of ["D2103", "D2121", "D2102", "D0001"])
    await contribute(g, id).expect(422);
  const { body: changed } = await contribute(g).expect(200);
  assert.equal(changed.dishes.length, 0);
  await contribute({ ...g, ...changed }).expect(422);
  const review = await chat(a, "Review cart");
  assert.equal(review.preview.total, 544);
  await guestMenu(g.invite).expect(410);
  assert.equal((await chat(a, "yes", review.approval)).kind, "placed");
});
test("Two friends adding against one revision cannot double-add, and revocation closes the link", async () => {
  const { a, g } = await inviteHost();
  const results = await Promise.all([contribute(g), contribute(g)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const { body: cart } = await api
    .get("/api/cart")
    .set("Authorization", a)
    .expect(200);
  assert.equal(cart.total, 544);
  await api
    .delete("/api/groups")
    .set("Authorization", a)
    .send({ expected_revision: cart.revision })
    .expect(200);
  await guestMenu(g.invite).expect(410);
  await contribute(g).expect(410);
});
test("Replacing, expiring or changing the host profile retires the invitation", async () => {
  const { a, g } = await inviteHost();
  const { body: g2 } = await api
    .post("/api/groups")
    .set("Authorization", a)
    .send({ expected_revision: g.revision })
    .expect(200);
  await guestMenu(g.invite).expect(410);
  await db.query("UPDATE cart_shares SET expires_at=now() WHERE owner_id=$1", [
    (await read(a)).body.id,
  ]);
  await contribute(g2).expect(410);
  const { body: g3 } = await api
    .post("/api/groups")
    .set("Authorization", a)
    .send({ expected_revision: g2.revision })
    .expect(200);
  await api
    .put("/api/profile")
    .set("Authorization", a)
    .send(profile)
    .expect(200);
  await guestMenu(g3.invite).expect(410);
});
test("Sharing also respects chat-only restrictions, even on a direct add", async () => {
  const a = await customer({ allergens: [], budget: 2500 });
  const p = await chat(a, "Mysore Masala Dosa, no peanuts");
  assert.equal(p.kind, "preview");
  const { body: c } = await api.get("/api/cart").set("Authorization", a);
  const { body: g } = await api
    .post("/api/groups")
    .set("Authorization", a)
    .send({ expected_revision: c.revision })
    .expect(200);
  const { body: m } = await guestMenu(g.invite).expect(200);
  assert.ok(m.dishes.every((d: any) => !d.allergens.includes("peanut")));
  await contribute(g, "D2103").expect(422);
});
test("Hinglish leading prices and times are limits, never portions", async () => {
  for (const request of [
    "300 rupaye ke andar kuch teekha, bina moongfali",
    "30 minutes mein kuch teekhi veg dish, 300 tak",
    "Mujhe ek teekha dosa 300 se kam",
    "spicy vegetarian under Rs. 300, no groundnuts",
  ]) {
    const a = await customer({ allergens: [] });
    const reply = await chat(a, request);
    assert.equal(reply.kind, "preview", request);
    assert.equal(reply.preview.items[0].quantity, 1);
    assert.ok(reply.preview.total <= 300);
    assert.equal((await chat(a, "do kar do", reply.approval)).kind, "refused");
    assert.equal((await chat(a, "haan", reply.approval)).kind, "question");
  }
});
test("A new unsupported exclusion cannot be masked by an older allergy", async () => {
  const a = await fresh();
  const p = await chat(a, "masala dosa without peanuts");
  assert.equal(p.kind, "preview");
  const q = await chat(a, "make it two without sesame");
  assert.equal(q.kind, "question");
  assert.ok(!q.trace.includes("add_to_cart"));
  assert.equal((await chat(a, "yes", p.approval)).kind, "question");
});
test("Strict and inclusive rupee limits remain distinct, and no egg is not an egg request", async () => {
  const a = await customer({ diet: "nonveg", allergens: [] });
  assert.equal(
    (await chat(a, "Mysore masala dosa under Rs 272")).kind,
    "refused",
  );
  const p = await chat(a, "Mysore masala dosa within INR 272");
  assert.equal(p.preview.total, 272);
  const b = await customer({ diet: "nonveg", allergens: [] });
  const r = await chat(b, "egg free spicy vegetarian food under 300");
  assert.equal(r.kind, "preview");
  assert.equal(r.preview.items[0].dish_id, "D2114");
});
