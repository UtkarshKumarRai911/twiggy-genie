import test from "node:test";
import assert from "node:assert/strict";
import { compatible, search } from "./catalogue.ts";
import dishes from "./data/dishes.json" with { type: "json" };
import restaurants from "./data/restaurants.json" with { type: "json" };
import intents from "./data/intents.json" with { type: "json" };

const user = {
  city: "Bengaluru",
  address: { lat: 12.9716, lng: 77.5946 },
  diet: "veg" as const,
  allergens: ["peanut"],
  budget: 500,
};
test("seed integrity", () => {
  assert.equal(new Set(dishes.map((d) => d.id)).size, 3000);
  assert.equal(new Set(restaurants.map((r) => r.id)).size, 120);
  assert.equal(intents.length, 40);
  for (const r of restaurants)
    assert.equal(dishes.filter((d) => d.restaurant_id === r.id).length, 25);
});
test("first intent at Bengaluru centre", () => {
  const hits = search(user, { maxPrice: 299, minSpice: 4, maxMinutes: 30 });
  assert.equal(hits[0].dish.id, "D2114");
  assert.equal(hits[0].eta, 18);
  for (const { dish: d, eta } of hits) {
    assert.ok(d.price < 300 && d.spice_level >= 4 && eta <= 30);
    assert.ok(d.veg_type === "veg" && !d.allergens.includes("peanut"));
  }
});
test("egg, meat and Jain restrictions", () => {
  const egg = { ...dishes[0], veg_type: "egg" };
  assert.ok(!compatible(egg, user));
  assert.ok(compatible(egg, { ...user, diet: "eggetarian" }));
  assert.ok(!compatible(dishes[1], { ...user, diet: "eggetarian" }));
  assert.ok(!compatible(dishes[0], { ...user, diet: "jain" }));
  assert.ok(
    compatible(
      { ...dishes[0], jain_friendly: true },
      { ...user, diet: "jain" },
    ),
  );
});
test("additional exclusions cannot override profile or budget", () => {
  assert.ok(
    !compatible({ ...dishes[0], allergens: ["peanut"] }, user, ["soy"]),
  );
  assert.ok(!compatible({ ...dishes[0], allergens: ["soy"] }, user, ["soya"]));
  assert.equal(search(user, { exclude: ["unknown"] }).length, 0);
  assert.equal(search({ ...user, budget: 1 }, { maxPrice: 500 }).length, 0);
});
test("only open local restaurants, no raw descriptions", () => {
  const hits = search(user);
  assert.ok(hits.length);
  for (const { restaurant: r } of hits) {
    const source = restaurants.find((x) => x.id === r.id)!;
    assert.ok(source.is_open && source.city === user.city);
    assert.ok(!("description" in r));
  }
});
