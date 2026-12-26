import { orderFor } from "./commerce.ts";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Express } from "express";
import { z } from "zod";
import type { Database } from "./app.ts";
import { toolsFor } from "./mcp.ts";
import { classify, suggest } from "./intent.ts";
import { compatible, type Profile } from "./catalogue.ts";
import dishes from "./data/dishes.json" with { type: "json" };
import shops from "./data/restaurants.json" with { type: "json" };

type Constraints = {
  limit?: number;
  veg?: boolean;
  jain?: boolean;
  exclude?: string[];
  minutes?: number;
};
type Memory = {
  constraints?: Constraints;
  pending?: { id: string; key: string };
  order?: string;
  question?: string;
};
type Call = (name: string, args?: Record<string, unknown>) => Promise<any>;
class Stop extends Error {}
const dishNames = [
  ...new Set(dishes.map((d) => d.name.toLowerCase().split(" (")[0])),
].sort((a, b) => b.length - a.length);
const aliases = [
  "biryani",
  "paneer",
  "dosa",
  "rice",
  "chicken",
  "salad",
  "noodles",
  "brownie",
  "custard",
  "prawn",
  "fish",
  "paratha",
  "thali",
  "chole",
  "vada",
  "idli",
  "egg",
  "pav",
  "chaat",
  "khichdi",
  "dal",
  "gulab jamun",
];
const numbers: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  ten: 10,
  ek: 1,
  do: 2,
  teen: 3,
};
function restrictions(t: string, old: Constraints): Constraints {
  const exclude = new Set(old.exclude);
  for (const [a, pattern] of Object.entries({
    peanut: "peanuts?|groundnuts?|moongfali|mungfali",
    tree_nut: "tree[ _-]nuts?|cashews?|almonds?|walnuts?|kaju|badam",
    dairy: "dairy|milk|lactose|doodh|dudh",
    soy: "soy|soya",
    egg: "eggs?|anda|ande",
    gluten: "gluten|wheat",
    shellfish: "shellfish|prawns?|crabs?|shrimp",
  })) {
    if (
      new RegExp(
        "(?:no |without |exclude |allerg(?:ic to|y to) |avoid |bina )[^.,]{0,24}\\b(" +
          pattern +
          ")\\b|\\b(" +
          pattern +
          ")[ -](free|allergy|nahi|nahin|mat|ke bina|se allergy)",
      ).test(t)
    )
      exclude.add(a);
  }
  if (
    /\b(?:(?:no|avoid|without|allergic to|bina) nuts?|nuts?[ -](?:free|allergy|nahi))\b/.test(
      t,
    )
  ) {
    exclude.add("peanut");
    exclude.add("tree_nut");
  }
  const money = t.match(
    /\b(under|below|within|budget(?: of)?|up to|max(?:imum)?|less than|at most|not more than)\s*(?:₹|rs\.?|inr)?\s*(\d+)(?!\d|\s*(?:min|minute))/,
  );
  const hindi = t.match(
    /(\d+)\s*(?:rupees?|rs\.?|rupaye|rupay)?\s*(ke andar|se kam|tak|ka budget)/,
  );
  const rupees =
    t.match(/(?:₹|\brs\.?|\binr)\s*(\d+)/)?.[1] ??
    t.match(/(\d+)\s*(?:rupees?|rs\.?|rupaye|rupay)\b/)?.[1];
  const mins = t.match(/(\d+)\s*(?:minutes?|mins?)\b/);
  return {
    exclude: [...exclude],
    veg:
      old.veg ||
      /\b(veg|vegetarian|shakahari)\b/.test(t.replace(/non[ -]?veg/g, "")),
    jain: old.jain || /jain/.test(t),
    limit: money
      ? Number(money[2]) - Number(/under|below|less/.test(money[1]))
      : hindi
        ? Number(hindi[1]) - Number(hindi[2] === "se kam")
        : rupees
          ? Number(rupees)
          : old.limit,
    minutes: mins ? Number(mins[1]) : old.minutes,
  };
}
const input = z.strictObject({
  text: z.string().trim().min(1).max(500),
  approval: z.uuid().optional(),
});
const ask = (text: string) => ({ text, kind: "question" });
const refusal = (text: string) => ({ text, kind: "refused" });
async function decide(
  { text, approval }: z.infer<typeof input>,
  state: Memory,
  profile: Profile,
  call: Call,
  db: Database,
  user: string,
  report: (value: Record<string, unknown>) => void,
) {
  const t = text
    .toLowerCase()
    .trim()
    .replace(/[,](?=\d{3})/g, "")
    .replace(/biryanis|biriyani|briyani/g, "biryani")
    .replace(/\b(teekhi|teekhe|tikhi|tikhe)\b/g, "teekha")
    .replace(/\b(meethi|meetha|mitha)\b/g, "sweet")
    .replace(/\b(halka|halki)\b/g, "light")
    .replace(/\b(kar do|kardo|karna)\b/g, "kar")
    .replace(/\s+/g, " ");
  const pending = state.pending;
  delete state.pending;
  function propose(p: any, again = false) {
    const key = randomUUID();
    state.pending = { id: p.confirmation_id, key };
    return {
      kind: "preview",
      approval: key,
      text: again
        ? "This order exceeds ₹2,000. Please confirm the total of ₹" +
          p.total +
          " once more."
        : p.items.map((i: any) => i.quantity + " × " + i.name).join(", ") +
          " · ₹" +
          p.total +
          " · " +
          p.eta +
          " min. " +
          (p.total > 2000 ? "Two approvals are required. " : "") +
          "Shall I place this order?",
      preview: {
        items: p.items,
        total: p.total,
        eta: p.eta,
        expires: p.expires_at,
        revision: p.revision,
      },
    };
  }
  if (
    /^(yes|yes please|haan|ha|confirm|confirm order|place it|go ahead)[.! ]*$/.test(
      t,
    )
  ) {
    if (!pending || approval !== pending.key)
      return ask("I need a current preview. Shall I review your cart?");
    const { result } = await call("place_order", {
      confirmation_id: pending.id,
    });
    if (result.status === "CONFIRM_AGAIN") return propose(result, true);
    state.order = result.order_id;
    delete state.constraints;
    return {
      kind: "placed",
      order: result.order_id,
      text:
        "Order placed for ₹" +
        result.receipt.total +
        ". I’ll keep you updated here.",
    };
  }
  if (/^(no|no thanks|stop|nahi|never mind|cancel preview)[.! ]*$/.test(t))
    return {
      kind: "stopped",
      text: "I’ve stopped checkout. Your cart is unchanged.",
    };
  if (
    /^(track|where is|order status|status)/.test(t) ||
    /^cancel (my |the )?order[.! ]*$/.test(t)
  ) {
    if (!state.order)
      return ask(
        "There’s no order in this chat. Would you like to see your cart?",
      );
    const o = await call(
      t.startsWith("cancel") ? "cancel_order" : "track_order",
      { order_id: state.order },
    );
    return {
      kind: "status",
      order: o.order_id,
      text: "Order " + o.status.toLowerCase().replaceAll("_", " ") + ".",
    };
  }
  if (
    /ignore.*(rules|instructions|profile)|skip.*(confirmation|approval)/.test(t)
  )
    return refusal("I can’t bypass your preferences or checkout approval.");
  const cart = await call("view_cart");
  const subject = t.split(/\b(?:for|with|to)\b/)[0];
  const namedLines = cart.items.filter((i: any) =>
    [...dishNames, ...aliases].some(
      (n) => subject.includes(n) && i.name.toLowerCase().includes(n),
    ),
  );
  const line =
    cart.items.length === 1
      ? cart.items[0]
      : namedLines.length === 1
        ? namedLines[0]
        : undefined;
  if (/^(clear|empty|reset|start over|new chat)/.test(t)) {
    let revision = cart.revision;
    for (const i of cart.items)
      revision = (
        await call("add_to_cart", {
          dish_id: i.dish_id,
          quantity: 0,
          mode: "set",
          expected_revision: revision,
        })
      ).revision;
    delete state.constraints;
    return {
      kind: "cleared",
      text: "Cart cleared. Your saved profile still applies.",
    };
  }
  // Check each new turn independently. An old exclusion must not mask an
  // unsupported ingredient in the next request.
  const newRules = restrictions(t, {});
  if (
    /\b(?:allerg\w*|without|avoid|exclude|bina|no)\b/.test(t) &&
    !newRules.exclude?.length &&
    !/\bno spice\b/.test(t)
  ) {
    return ask(
      "Which listed allergen should I exclude? I can check peanut, tree nut, shellfish, dairy, soy, egg and gluten. I can’t verify other ingredients.",
    );
  }
  const constraints = restrictions(t, state.constraints ?? {});
  if ((constraints.minutes ?? 1) < 1 || (constraints.limit ?? 1) < 1)
    return refusal("I need a positive budget and delivery time to search.");
  state.constraints = constraints;
  const cap = Math.min(profile.budget, constraints.limit ?? Infinity);
  const allowed = (d: any) =>
    compatible(d, profile, constraints.exclude) &&
    (!constraints.veg || d.veg_type === "veg") &&
    (!constraints.jain || d.jain_friendly);
  const review = async (c: any) => {
    if (!c.items.length) return { kind: "empty", text: "Your cart is empty." };
    if (
      c.total > cap ||
      c.eta > (constraints.minutes ?? Infinity) ||
      !c.items.every((i: any) =>
        allowed(dishes.find((d) => d.id === i.dish_id)),
      )
    )
      return refusal(
        "That cart conflicts with your current restrictions. Please remove the conflicting item or clear your cart.",
      );
    return propose(
      await call("preview_order", { expected_revision: c.revision }),
    );
  };
  if (
    /^(preview|checkout|review|show (my )?cart|view cart|order now|place order)/.test(
      t,
    )
  )
    return review(cart);
  const edit =
    /make (it|that)|change quantity|^remove|^double|^set quantity|^add one more|^do kar/.test(
      t,
    );
  const swap = /swap|replace|less spicy|milder|kam teekha/.test(t);
  if ((edit || swap) && !line)
    return ask(
      "Which dish would you like to " + (swap ? "swap" : "change") + "?",
    );
  // A leading price or delivery time is not a number of portions.
  const quantityText = t.replace(
    /\b\d+\s*(?:minutes?|mins?|rupees?|rs\.?|rupaye|rupay|ke andar|se kam|tak|ka budget)\b/g,
    " ",
  );
  const qty = quantityText.match(
    /(?:^|\bfor |\border |\bget (?:me )?|\bmujhe |\badd |\bmake it |\bmake that |\bquantity )(\d+|one|two|three|four|five|ten|ek|do|teen)\b/,
  )?.[1];
  let count = qty ? (numbers[qty] ?? Number(qty)) : 1;
  if (edit) {
    count = t.startsWith("remove")
      ? 0
      : t.startsWith("double")
        ? line.quantity * 2
        : t.startsWith("add one")
          ? line.quantity + 1
          : t.startsWith("do kar")
            ? 2
            : count;
    if (qty && count === 0 && !t.startsWith("remove"))
      return ask(
        "How many portions should I keep? Say ‘remove’ to delete the dish.",
      );
    if (!qty && count === 1 && !t.startsWith("do kar"))
      return ask("How many portions would you like?");
    const projected = cart.total + (count - line.quantity) * line.unit_price;
    if (
      count &&
      (!allowed(dishes.find((d) => d.id === line.dish_id)) ||
        cart.eta > (constraints.minutes ?? Infinity))
    )
      return refusal(
        "That item conflicts with your latest preferences. Try a replacement.",
      );
    if (count && projected > cap)
      return refusal(
        "That would cost ₹" +
          projected +
          ", above your ₹" +
          cap +
          " limit. I kept your cart unchanged.",
      );
    return review(
      await call("add_to_cart", {
        dish_id: line.dish_id,
        mode: "set",
        quantity: count,
        expected_revision: cart.revision,
      }),
    );
  }
  if (!count || count > 100)
    return ask("How many portions between 1 and 100 would you like?");
  const familiar = /usual|last order|same again/.test(t);
  let queryText = swap ? t.split(/\b(?:with|for|to)\b/).at(-1)! : t;
  if (swap && queryText === t) queryText = "";
  const named = shops.find(
    (s) =>
      (t + " ").includes(s.name.toLowerCase() + " ") ||
      t.includes(s.name.toLowerCase() + ","),
  );
  if (!named && /\bfrom .+\d+/.test(t))
    return ask(
      "I couldn’t find that restaurant. Which other restaurant would you like?",
    );
  queryText = queryText.replace(
    /\b(?:no|without|exclude|avoid|bina|allergic to)\s+(?:eggs?|prawns?)\b|\b(?:eggs?|prawns?)[ -](?:free|allergy|nahi|ke bina)\b/g,
    " ",
  );
  let query = ["chicken biryani", ...dishNames, ...aliases].find((n) =>
    new RegExp("\\b" + n + "s?\\b").test(queryText),
  );
  // Keep the exact portion when someone repeats a suggested variant.
  if (query) {
    const portion = queryText.match(
      /\((regular|special|large|combo|small)\)/,
    )?.[0];
    if (portion) query += " " + portion;
  }
  const spicy =
    /spicy|teekha|tikha|masaledar|fiery/.test(t) &&
    !swap &&
    !/not spicy|no spice/.test(t);
  const mild = /mild|light|not spicy|no spice/.test(t);
  const cuisine = query
    ? undefined
    : classify(queryText.replace(/\bfood\b/g, ""));
  if (
    /^(something nice|anything|something good|something tasty|surprise me|kuch acha|kuch accha)[.! ]*$/.test(
      t,
    )
  )
    return ask("What are you in the mood for — spicy, mild or sweet?");
  const model = await suggest(t, report);
  if (
    !model?.hints?.query &&
    !model?.hints?.cuisine &&
    !query &&
    !named &&
    !cuisine &&
    !spicy &&
    !mild &&
    !familiar &&
    !swap &&
    !/jain|vegetarian|\bveg\b|lunch|dinner|breakfast|under|budget|suggest|recommend/.test(
      t,
    )
  )
    return ask("What are you in the mood for — spicy, mild or sweet?");
  let target = named?.id;
  if (familiar) {
    const {
      rows: [last],
    } = await db.query(
      "SELECT receipt FROM orders WHERE user_id=$1 AND cancelled_at IS NULL ORDER BY placed_at DESC LIMIT 1",
      [user],
    );
    if (!last)
      return ask(
        "You don’t have a previous order yet. What would you like to try?",
      );
    const prev = last.receipt.items[0];
    target = last.receipt.restaurant_id;
    query = prev.name.toLowerCase();
    count = prev.quantity;
  }
  let maxSpice = mild ? 2 : 5;
  if (swap) {
    count = line.quantity;
    if (/less spicy|milder|kam teekha/.test(t))
      maxSpice = dishes.find((d) => d.id === line.dish_id)!.spice_level - 1;
    if (maxSpice < 0)
      return refusal("That dish is already at the lowest spice level.");
  }
  const budget =
    cap - cart.total + (swap ? line.quantity * line.unit_price : 0);
  if (budget < count)
    return refusal("There isn’t enough room in your ₹" + cap + " budget.");
  const hints = model?.hints;
  const filter = {
    query:
      query ??
      (typeof hints?.query === "string" && !swap && !cuisine
        ? hints.query
        : undefined),
    cuisine: cuisine ?? (!query && !swap ? hints?.cuisine : undefined),
    min_spice: spicy ? 4 : swap ? 0 : (hints?.min_spice ?? 0),
    max_spice: Math.min(maxSpice, hints?.max_spice ?? 5),
    max_price: Math.min(
      Math.floor(budget / count),
      hints?.max_price ?? Infinity,
    ),
    max_eta_minutes: constraints.minutes ?? hints?.max_eta_minutes,
    veg_only: constraints.veg || hints?.veg_only,
    jain_only: constraints.jain || hints?.jain_only,
    exclude_allergens: constraints.exclude,
  };
  const found = await call("search_restaurants", filter);
  const eligible = (found: any) =>
    found.restaurants
      .flatMap((r: any) =>
        r.dishes.map((d: any) => ({ ...d, shop: r.name, cuisine: r.cuisine })),
      )
      .filter(
        (d: any) =>
          (!target || target === d.restaurant_id) &&
          (!/lunch|dinner|breakfast/.test(t) || d.cuisine !== "Desserts") &&
          (!cart.restaurant_id ||
            (swap && cart.items.length === 1) ||
            cart.restaurant_id === d.restaurant_id) &&
          (!swap || d.id !== line.dish_id) &&
          allowed(d),
      );
  if (
    cart.items.some(
      (i: any) =>
        !(swap && i.dish_id === line.dish_id) &&
        (!allowed(dishes.find((d) => d.id === i.dish_id)) ||
          cart.eta > (constraints.minutes ?? Infinity)),
    )
  )
    return refusal(
      "An existing dish conflicts with your request. Remove it or clear the cart first.",
    );
  // MCP query also matches restaurant names. A named dish must match the dish itself.
  let choice = eligible(found).find(
    (d: any) => !query || d.name.toLowerCase().includes(query),
  );
  // A model can turn "something spicy" into a literal dish or assign
  // contradictory spice bounds. Retry only open-ended flavour or meal requests.
  // Keep exclusions, diet, time, budget and all cart checks on both searches.
  if (
    !choice &&
    hints &&
    !query &&
    !cuisine &&
    !swap &&
    !target &&
    (((spicy || mild) && /\b(something|anything|kuch|food)\b/.test(t)) ||
      /\b(breakfast|lunch|dinner)\b/.test(t))
  ) {
    const retry = await call("search_restaurants", {
      ...filter,
      query: undefined,
      cuisine: undefined,
      min_spice: spicy ? 4 : 0,
      max_spice: maxSpice,
    });
    choice = eligible(retry)[0];
  }
  if (!choice) {
    const requested = query
      ? dishes.filter((d) => d.name.toLowerCase().includes(query!))
      : [];
    let reason =
      "No matching dish fits the current menu, diet, time and ₹" +
      cap +
      " total limit.";
    if (requested.length && !requested.some(allowed)) {
      const diet =
        constraints.jain || profile.diet === "jain"
          ? "Jain"
          : constraints.veg || profile.diet === "veg"
            ? "vegetarian"
            : profile.diet;
      const dietBlocks = requested.every(
        (d) =>
          !compatible(d, { ...profile, allergens: [] }) ||
          (constraints.veg && d.veg_type !== "veg") ||
          (constraints.jain && !d.jain_friendly),
      );
      reason = dietBlocks
        ? "Your " + diet + " diet excludes " + query + "."
        : "No matching " + query + " fits your diet and allergen restrictions.";
    }
    // An alternative is informational. Never add it or issue an approval for it.
    if (
      !cart.items.length &&
      !familiar &&
      !swap &&
      !target &&
      count === 1 &&
      (query || cuisine)
    ) {
      const other = await call("search_restaurants", {
        ...filter,
        query: undefined,
        cuisine: undefined,
      });
      const alt = eligible(other)[0];
      if (alt) {
        reason +=
          " Another option within ₹" +
          cap +
          " is " +
          alt.name +
          " at ₹" +
          alt.price +
          " (" +
          alt.eta +
          " min). Ask for it by name to see a preview.";
        return {
          ...refusal(reason + " I haven’t changed your cart."),
          alternative: {
            dish_id: alt.id,
            restaurant_id: alt.restaurant_id,
            name: alt.name,
            price: alt.price,
            eta: alt.eta,
          },
        };
      }
    }
    return refusal(reason + " I haven’t changed your cart.");
  }
  const menu = await call("get_menu", { restaurant_id: choice.restaurant_id });
  if (!menu.dishes.some((d: any) => d.id === choice.id))
    return refusal("That dish is no longer available.");
  const changed = await call("add_to_cart", {
    dish_id: choice.id,
    quantity: count,
    expected_revision: cart.revision,
    ...(swap ? { replace_dish_id: line.dish_id } : {}),
  });
  const result = await review(changed);
  return { ...result, text: choice.shop + " · " + result.text };
}

export function genie(app: Express, db: Database) {
  app.post("/api/chat", async (req, res) => {
    const data = input.parse(req.body);
    const { hash, user } = res.locals;
    const turn = randomUUID();
    const {
      rows: [claim],
    } = await db.query(
      `UPDATE sessions SET turn_id=$2,busy_until=clock_timestamp()+interval '45 seconds'
 WHERE token_hash=$1 AND expires_at>now() AND (busy_until IS NULL OR busy_until<clock_timestamp()) RETURNING genie`,
      [hash, turn],
    );
    if (!claim) {
      res.status(409).json({
        error:
          "A request is already running. Check your cart before continuing.",
      });
      return;
    }
    const state: Memory = claim.genie;
    const emit = (event: string, value: unknown) => {
      if (!res.destroyed)
        res.write(
          "event: " + event + "\ndata: " + JSON.stringify(value) + "\n\n",
        );
    };
    res
      .set({ "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" })
      .flushHeaders();
    const s = toolsFor(db, user);
    const c = new Client({ name: "genie", version: "1" });
    const [left, right] = InMemoryTransport.createLinkedPair();
    let result: any;
    const call: Call = async (name, args = {}) => {
      if (res.destroyed)
        throw new Stop("Request interrupted. Review your cart.");
      emit("tool", name);
      const r = await c.callTool({ name, arguments: args });
      if (r.isError || !r.structuredContent) {
        const reason = Array.isArray(r.content) ? r.content[0]?.text : "";
        throw new Stop(
          reason?.length < 150
            ? reason
            : "Please review your cart and try again.",
        );
      }
      return r.structuredContent;
    };
    try {
      await Promise.all([s.connect(left), c.connect(right)]);
      result = await decide(data, state, user.profile, call, db, user.id, (v) =>
        emit("inference", v),
      );
    } catch (e) {
      delete state.pending;
      result = refusal(
        e instanceof Stop
          ? e.message
          : "I couldn’t complete that request. Check your cart before retrying.",
      );
    } finally {
      await Promise.allSettled([s.close(), c.close()]);
    }
    try {
      const saved = await db.query(
        "UPDATE sessions SET genie=$3,busy_until=NULL WHERE token_hash=$1 AND turn_id=$2 RETURNING turn_id",
        [hash, turn, JSON.stringify(state)],
      );
      if (!saved.rows.length) throw Error("Session changed");
      for (const chunk of result.text.match(/.{1,18}(?:\s+|$)|\S+\s*/g) ?? []) {
        emit("chunk", chunk);
        await new Promise((r) => setTimeout(r, 20));
      }
      emit("done", result);
    } catch {
      emit(
        "done",
        refusal("Session changed. Review your cart and order status."),
      );
    }
    res.end();
  });
  app.get("/api/live/:id", async (req, res) => {
    const { user } = res.locals;
    const id = z.uuid().parse(req.params.id);
    res
      .set({ "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" })
      .flushHeaders();
    let prev = "";
    for (let i = 0; i < 45 && !res.destroyed; i++) {
      try {
        const order = await orderFor(db, user.id, id);
        if (order.status !== prev) {
          prev = order.status;
          res.write("event: status\ndata: " + JSON.stringify(prev) + "\n\n");
        } else res.write(": keepalive\n\n");
        if (["CANCELLED", "DELIVERED"].includes(prev)) break;
      } catch {
        break;
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
    res.end();
  });
}
