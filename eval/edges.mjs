// Supplemental scenarios for a local or hosted Twiggy simulator.
// Do not add these results to the supplied 40-case score.
import assert from "node:assert/strict";
import dishes from "../data/dishes.json" with { type: "json" };
const base = (process.env.EVAL_BASE_URL || "http://127.0.0.1:3000").replace(
  /\/$/,
  "",
);
async function send(path, body, token) {
  return fetch(base + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
}
const read = async (r) => {
  assert.ok(r.ok, "Unexpected HTTP " + r.status);
  return r.json();
};
async function session(budget) {
  const { token } = await read(
    await send("eval/token", {
      city: "Bengaluru",
      budget,
      diet: "veg",
      allergens: ["peanut"],
    }),
  );
  const api = (path, body) => send(path, body, token);
  const chat = async (text, preview) => {
    const res = await api("chat", { text, approval: preview?.approval });
    assert.ok(res.ok);
    const done = (await res.text()).match(/event: done\r?\ndata: (.+)/);
    assert.ok(done);
    return JSON.parse(done[1]);
  };
  return { api, chat };
}
{
  const { chat, api } = await session(500);
  const meal = await chat("300 rupaye ke andar kuch teekha, bina moongfali");
  assert.equal(meal.kind, "preview");
  const line = meal.preview.items[0];
  const dish = dishes.find((d) => d.id === line.dish_id);
  assert.equal(line.quantity, 1);
  assert.ok(
    meal.preview.total <= 300 &&
      dish.spice_level >= 4 &&
      dish.veg_type === "veg" &&
      !dish.allergens.includes("peanut"),
  );
  assert.equal(
    (await chat("make it two without sesame", meal)).kind,
    "question",
  );
  assert.equal((await chat("haan", meal)).kind, "question");
  assert.deepEqual((await read(await api("cart"))).items, meal.preview.items);
  console.log(
    "Hinglish limits, unsupported exclusion and stale approval passed.",
  );
}
{
  const { api } = await session(1200);
  await read(await api("cart", { dish_id: "D2114", quantity: 1 }));
  const preview = await read(await api("orders/preview", {}));
  const g = await read(
    await api("groups", { expected_revision: preview.revision }),
  );
  assert.equal(
    (await api("orders", { confirmation_id: preview.confirmation_id })).status,
    409,
  );
  const guest = (dish_id) =>
    send("invite/add", {
      invite: g.invite,
      expected_revision: g.revision,
      dish_id,
    });
  assert.equal((await guest("D2103")).status, 422);
  const pair = await Promise.all([guest("D2101"), guest("D2101")]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 409]);
  const cart = await read(await api("cart"));
  assert.equal(cart.total, 544);
  await read(await api("orders/preview", {}));
  assert.equal((await guest("D2101")).status, 410);
  console.log(
    "Group allergy rejection, racing adds, total and link closure passed.",
  );
}
{
  const { chat } = await session(5000);
  const first = await chat("Order 10 Mysore Masala Dosa");
  assert.equal(first.kind, "preview");
  assert.ok(first.preview.total > 2000);
  const second = await chat("yes", first);
  assert.equal(second.kind, "preview");
  assert.ok(second.approval && second.approval !== first.approval);
  assert.deepEqual(second.preview.items, first.preview.items);
  assert.equal((await chat("haan", second)).kind, "placed");
  assert.equal((await chat("yes", second)).kind, "question");
  assert.match((await chat("cancel order")).text, /cancelled/);
  console.log("Double confirmation, replay rejection and cancellation passed.");
}
