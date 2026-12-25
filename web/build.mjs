import { build } from "esbuild";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
const bundle = await build({
  entryPoints: ["web/main.tsx"],
  bundle: true,
  minify: true,
  write: false,
  loader: { ".jpg": "dataurl", ".woff2": "dataurl" },
  define: { "process.env.NODE_ENV": '"production"' },
});
const css = readFileSync("web/style.css", "utf8");
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Twiggy Genie · Food assistant</title><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#fffbf6"><style>${css}</style></head><body><div id="root"></div><script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script></body></html>`;
mkdirSync("dist", { recursive: true });
writeFileSync("dist/index.html", html);
