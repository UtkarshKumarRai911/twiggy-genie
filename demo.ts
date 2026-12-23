import { PGlite } from "@electric-sql/pglite";
import request from "supertest";
import { readFile } from "node:fs/promises";
import { createApp } from "./app.ts";

const db = new PGlite();
try {
  await db.exec(await readFile("schema.sql", "utf8"));
  const client = request(createApp(db));
  const { body } = await client
    .post("/api/eval/token")
    .send({
      city: "Bengaluru",
      diet: "veg",
      budget: 500,
      allergens: ["peanut"],
    })
    .expect(200);
  const auth = "Bearer " + body.token;
  const add = () =>
    client
      .post("/api/cart")
      .set("Authorization", auth)
      .send({ dish_id: "D2114", quantity: 1 });
  console.log("1. First dosa", (await add().expect(200)).body);
  console.log("2. Second dosa", (await add().expect(422)).body);
  const preview = (
    await client
      .post("/api/orders/preview")
      .set("Authorization", auth)
      .expect(200)
  ).body;
  console.log("3. Preview total ₹" + preview.total);
  // Simulate a yes for this disposable test user only.
  const yes = () =>
    client
      .post("/api/orders")
      .set("Authorization", auth)
      .send({ confirmation_id: preview.confirmation_id });
  const order = (await yes().expect(200)).body;
  console.log("4. Simulated yes", order.status);
  console.log("5. Repeated yes", (await yes().expect(409)).body);
  console.log(
    "6. Cancel",
    (
      await client
        .post("/api/orders/" + order.order_id + "/cancel")
        .set("Authorization", auth)
        .expect(200)
    ).body.status,
  );
} finally {
  await db.close();
}
