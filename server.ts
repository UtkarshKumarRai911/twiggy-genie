import { Pool } from "pg";
import { readFile } from "node:fs/promises";
import { createApp } from "./app.ts";

if (!process.env.DATABASE_URL) throw Error("Set DATABASE_URL in .env");
const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
await db.query(
  await readFile(new URL("./schema.sql", import.meta.url), "utf8"),
);
const app = createApp(db);
app.get("/", (_, res) =>
  res.sendFile("dist/index.html", { root: process.cwd() }),
);
app.listen(Number(process.env.PORT || 3000));
