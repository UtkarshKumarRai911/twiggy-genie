import test from "node:test";
import assert from "node:assert/strict";
import { suggest } from "./intent.ts";

test("Groq reports usage without credentials, and rejects non-search calls and invalid hints", async (t) => {
  const old = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test-only-credential";
  t.after(() => {
    if (old === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = old;
  });
  let name = "search_restaurants",
    args: object = { query: "dosa" },
    ok = true;
  t.mock.method(globalThis, "fetch", async () =>
    ok
      ? Response.json({
          usage: { prompt_tokens: 105, completion_tokens: 8 },
          choices: [
            {
              message: {
                tool_calls: [
                  { function: { name, arguments: JSON.stringify(args) } },
                ],
              },
            },
          ],
        })
      : Response.json(
          { error: { message: process.env.GROQ_API_KEY } },
          { status: 401 },
        ),
  );
  const reports: Record<string, unknown>[] = [];
  const run = () => suggest("sample request", (v) => reports.push(v));
  assert.deepEqual((await run())?.hints, args);
  assert.equal(reports[0].provider, "groq");
  assert.equal(reports[0].completion_tokens, 8);
  name = "place_order";
  assert.equal(await run(), undefined);
  name = "search_restaurants";
  args = { max_price: -1 };
  assert.equal(await run(), undefined);
  ok = false;
  assert.equal(await run(), undefined);
  assert.deepEqual(
    reports.slice(1).map((x) => x.reason),
    ["no_search_call", "invalid_hints", "http_401"],
  );
  assert.doesNotMatch(
    JSON.stringify(reports),
    /test-only-credential|sample request/,
  );
});

import { mealSuggestion } from "./web/meal.ts";
test("Meal suggestions use India time across midnight and all meal boundaries", () => {
  const pick = (hour: string) =>
    mealSuggestion(new Date("2026-12-26T" + hour + ":00Z"))[0];
  assert.equal(pick("23:29"), "Late-night pick");
  assert.equal(pick("23:30"), "Breakfast pick");
  assert.equal(pick("05:30"), "Lunch pick");
  assert.equal(pick("10:30"), "Evening snack");
  assert.equal(pick("13:30"), "Dinner pick");
  assert.equal(pick("17:30"), "Late-night pick");
});
