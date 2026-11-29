// Builds dist-demo/index.html: one self-contained page (JS, CSS and font inlined).
// Usage: npm run build && node demo/build.mjs   (reuses the Tailwind CSS from .next)
import { build } from "esbuild";
import { readFileSync, readdirSync, mkdirSync, writeFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const res = await build({
  entryPoints: [join(root, "demo/main.tsx")],
  bundle: true,
  minify: true,
  write: false,
  format: "iife",
  jsx: "automatic",
  target: "es2020",
  // The single-file demo always runs the in-browser engine (no Supabase).
  define: {
    "process.env.NODE_ENV": '"production"',
    "process.env.NEXT_PUBLIC_SUPABASE_URL": '""',
    "process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY": '""',
    "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": '""',
  },
  alias: {
    "@": join(root, "src"),
    "next/link": join(root, "demo/shims/link.tsx"),
    "next/navigation": join(root, "demo/shims/navigation.ts"),
  },
  logLevel: "warning",
  logOverride: { "unsupported-directive": "silent" },
});
const js = res.outputFiles[0].text;

// Find the compiled Tailwind stylesheet from the Next build.
const cssFiles = [];
const walk = (d) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith(".css") && cssFiles.push(join(d, f))));
walk(join(root, ".next/static"));
let css = cssFiles.map((f) => readFileSync(f, "utf8")).join("\n");
css = css.replace(/@font-face\{[^}]*\}/g, ""); // drop next/font faces; we inline our own below
const font = readFileSync(join(root, "src/app/fonts/archivo.woff2")).toString("base64");
const serif = readFileSync(join(root, "src/app/fonts/newsreader.woff2")).toString("base64");
const serifItalic = readFileSync(join(root, "src/app/fonts/newsreader-italic.woff2")).toString("base64");
const fontCss =
  `@font-face{font-family:"Archivo";src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:100 900;font-stretch:62% 125%;font-display:swap}` +
  `@font-face{font-family:"Newsreader";src:url(data:font/woff2;base64,${serif}) format("woff2");font-weight:200 800;font-style:normal;font-display:swap}` +
  `@font-face{font-family:"Newsreader";src:url(data:font/woff2;base64,${serifItalic}) format("woff2");font-weight:200 800;font-style:italic;font-display:swap}` +
  `:root{--font-archivo:"Archivo";--font-newsreader:"Newsreader"}`;

const html = `<!DOCTYPE html>
<html lang="en" class="h-full"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Courtside: tennis prediction market prototype</title>
<style>${fontCss}\n${css.replace(/<\/style/gi, "<\\/style")}</style></head>
<body class="min-h-full"><div id="root"></div><script>${js.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
mkdirSync(join(root, "dist-demo"), { recursive: true });
writeFileSync(join(root, "dist-demo/index.html"), html);
console.log(`dist-demo/index.html ${(html.length / 1024).toFixed(0)} KB (css from ${cssFiles.length} file(s))`);
