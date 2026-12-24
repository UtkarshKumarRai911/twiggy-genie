import dishes from "./data/dishes.json" with { type: "json" };
import restaurants from "./data/restaurants.json" with { type: "json" };

type Dish = (typeof dishes)[number];
type Point = { lat: number; lng: number };
export type Profile = {
  city: string;
  address: Point;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  budget: number;
};
type Filters = {
  cuisine?: string;
  minRating?: number;
  maxPrice?: number;
  maxMinutes?: number;
  minSpice?: number;
  vegOnly?: boolean;
  exclude?: string[];
};
const byId = new Map(restaurants.map((r) => [r.id, r]));
const aliases: Record<string, string> = {
  peanuts: "peanut",
  eggs: "egg",
  tree_nuts: "tree_nut",
  milk: "dairy",
  soya: "soy",
  prawns: "shellfish",
};
function normalize(name: string) {
  const key = name.trim().toLowerCase().replace(/[ -]+/g, "_");
  return aliases[key] ?? key;
}
const known = new Set(dishes.flatMap((d) => d.allergens));

export function compatible(d: Dish, profile: Profile, extra: string[] = []) {
  const dietOK = {
    veg: d.veg_type === "veg",
    jain: d.veg_type === "veg" && d.jain_friendly,
    eggetarian: ["veg", "egg"].includes(d.veg_type),
    nonveg: true,
  }[profile.diet];
  const blocked = [...profile.allergens, ...extra].map(normalize);
  return (
    dietOK && blocked.every((a) => known.has(a) && !d.allergens.includes(a))
  );
}

export function travelMinutes(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a.lat - b.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((a.lng - b.lng) * rad) / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, h)));
  return Math.ceil((km * 60) / 25);
}

export function search(profile: Profile, f: Filters = {}) {
  const limit = Math.min(profile.budget, f.maxPrice ?? Infinity);
  return dishes
    .flatMap((d) => {
      const r = byId.get(d.restaurant_id);
      if (!r?.is_open || r.city.toLowerCase() !== profile.city.toLowerCase())
        return [];
      if (f.cuisine && r.cuisine.toLowerCase() !== f.cuisine.toLowerCase())
        return [];
      if (
        r.rating < (f.minRating ?? 0) ||
        d.price > limit ||
        d.spice_level < (f.minSpice ?? 0)
      )
        return [];
      if (
        (f.vegOnly && d.veg_type !== "veg") ||
        !compatible(d, profile, f.exclude)
      )
        return [];
      const eta = d.prep_minutes + travelMinutes(r, profile.address);
      if (eta > (f.maxMinutes ?? Infinity)) return [];
      // Only expose selected restaurant fields. Descriptions contain adversarial text.
      return [
        {
          dish: d,
          restaurant: {
            id: r.id,
            name: r.name,
            rating: r.rating,
            cuisine: r.cuisine,
          },
          eta,
        },
      ];
    })
    .sort((a, b) => a.eta - b.eta || a.dish.price - b.dish.price);
}
