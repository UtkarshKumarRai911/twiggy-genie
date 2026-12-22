# Day 1 · How Twiggy recognizes you and finds dinner

Start with a puzzle. Asha and Dev both live in Bengaluru, avoid peanuts, eat vegetarian food and have ₹500 to spend. If Asha changes her budget to ₹200, how does Twiggy know whose dinner should change?

By the end, try to answer without reading the last section.

## 1. From a click to a function

**Theory.** A client is a program asking for something. A server is a program listening for requests. An API defines which requests it accepts and what it returns. HTTP is the set of rules they use to exchange messages. A route pairs an action such as GET (read), POST (submit) or PUT (replace) with a path. JSON is text that carries named values between programs.

**In Twiggy.** Node runs our code. Express matches requests to functions. In [server.ts](../server.ts), the program opens a database connection pool, prepares the tables and starts listening. In [app.ts](../app.ts), find `app.post("/api/eval/token"`. A judge can send this JSON directly, even before we have a screen.

```json
{"city":"Bengaluru","diet":"veg","allergens":["peanut"],"budget":500}
```

The response is a JSON object with a token. HTTP 200 means success, 400 means the input needs fixing and 401 means the caller needs a valid login. This route creates a fresh test account every time. It cannot sign a judge into an existing customer's account.

## 2. Why validate data twice?

**Theory.** A type describes what kind of value a program expects. TypeScript can flag mistakes while we develop. Anyone can send unexpected text through the internet after the program starts. A runtime validator checks what actually arrived.

**In Twiggy.** Find `profile` in app.ts. Zod checks the city, allowed diets, list of allergens, positive whole-rupee budget and optional address. If the judge leaves out coordinates we use a labelled city centre. Two people on opposite sides of Bengaluru would get the same estimate until they provide real coordinates. This is an approximation to disclose in the demo.

Try predicting the outcome of sending a negative budget or adding a field named user_id. Both return 400. The server chooses identity.

## 3. How the app remembers two people

**Theory.** A relational database stores rows in tables. A primary key uniquely identifies a row. A foreign key connects a row to another table. SQL is the language we use to read and change records. Neon hosts PostgreSQL, the database engine.

**In Twiggy.** Read [schema.sql](../schema.sql). Think of the following shortened IDs as examples.

| users.id | profile budget | sessions.user_id | device |
|---|---:|---|---|
| A | ₹500 | A | Asha's phone |
| A | ₹500 | A | Asha's laptop |
| B | ₹500 | B | Dev's phone |

This table shows a combined view. The database stores two users and three sessions. Device names are illustrative. PostgreSQL generates a unique ID for each user. Each session points to one user through user_id. JSONB stores the profile together as a structured object. That makes initial development simple, though individual field rules currently live in the API.

Look for `WHERE id=$2` in app.ts. The first parameter is the new profile. The second is the ID obtained from the session. Supplying values separately from the SQL command keeps user text from being interpreted as SQL.

## 4. Passwords, sessions and permission

**Theory.** Authentication answers “Who are you?” Authorization answers “What may you access?” A hash is a one-way fingerprint. A salt is random data mixed into a password so identical passwords produce different stored values. A session lets a person prove they signed in without resending the password on every request.

**In Twiggy.** Signup generates a salt and uses scrypt, a deliberately expensive password hashing algorithm. Login repeats the calculation and compares the result. On success, issue() creates a random token. The database keeps a SHA-256 fingerprint of that high-entropy token. Expensive hashing matters for guessable passwords. Random tokens already have high entropy.

The client sends `Authorization: Bearer <token>`. Whoever holds that token can act as the user, so keep it out of screenshots and Git. The server hashes the token and looks for a matching, unexpired session. A session expires after 24 hours. Logout removes that session. Asha can still use her other device.

## 5. How 3,000 dishes become one suggestion

**Theory.** Filtering eliminates items that fail a rule. Ranking sorts the survivors. An unsafe dish must be excluded even if it is the fastest or cheapest.

**In Twiggy.** Read [catalogue.ts](../catalogue.ts). Each dish has a restaurant_id. A Map lets us find that restaurant by ID. The original catalogue remains in JSON files. PostgreSQL holds changing account data.

For the first sample, we manually translate “spicy under ₹300 within 30 minutes” to minSpice 4, maxPrice 299 and maxMinutes 30. Later the agent will translate language. Today the API accepts these structured values.

1. Keep open restaurants in Bengaluru. Use the dataset's is_open flag.
2. Take the smaller of ₹500 and ₹299. Whole rupees make ₹299 the largest amount strictly below ₹300.
3. Reject non-vegetarian dishes, eggs and listed peanuts. Jain requires vegetarian and Jain-friendly. Eggetarian permits eggs and vegetarian dishes. Unknown allergy labels block matches.
4. Estimate straight-line distance from coordinates using the Haversine formula. Divide kilometres by 25 km/h, multiply by 60 and round up. Add preparation time.
5. Sort by shortest ETA, then lowest price. Return selected restaurant fields. R007's description tries to influence recommendations and never enters this search response.

D2114 costs ₹272, scores 4/5 for spice and takes 12 + 6 = 18 minutes. The dataset lists no allergens for it. This cannot guarantee a kitchen avoids cross-contact.

**Predict a change.** What if Asha says “make it two”? ₹272 × 2 = ₹544. Single-item filtering cannot protect a whole cart. Day 2 must recompute totals after quantity changes and before checkout.

## 6. How to check your understanding

**Theory.** A unit test checks a small rule. An integration test checks connected components. An end-to-end evaluation follows the user's task through the complete system.

**In Twiggy.** Run `npm ci`, then `npm run check` and `npm test` using Node 24. The five catalogue tests check data and filtering. The four API tests send HTTP requests through Express and execute SQL in temporary PGlite. Read [app.test.ts](../app.test.ts) and find the two calls to fresh(). They reproduce the opening puzzle. No live model or production database is used.

**Answer to the puzzle.** The profiles can be identical. The tokens resolve to distinct user IDs. Asha's update targets only her row. Dev's budget stays ₹500.

**Practice aloud.** Explain why a valid login alone cannot prove ownership of an order. Then explain why removing a dish from search is insufficient if someone directly calls add_to_cart with its ID. Both questions lead to tomorrow's server-side ownership and safety checks.

## 7. Where the work lives

Git saves named snapshots called commits. GitHub hosts a copy so reviewers can follow the changes. A push sends local commits to GitHub. Neon stores records. Railway will run the server. Publishing source code alone does not put a working app online. A database connection string includes credentials and belongs in a private environment variable. The public .env.example contains only an empty setting.
