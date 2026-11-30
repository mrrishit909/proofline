// Writes walkthrough/standalone.html: the /walkthrough interaction as one file with its script and styles inline.
// The file makes no network request, so it uses system fonts. Run: npm run walkthrough
import { readFileSync, writeFileSync } from "node:fs";
import { buildSync } from "esbuild";
const root = new URL("..", import.meta.url);
const js = buildSync({ entryPoints: [new URL("src/walkthrough/standalone.ts", root).pathname], bundle: true, format: "iife", target: "es2022", write: false }).outputFiles[0].text;
const css = readFileSync(new URL("src/walkthrough/walkthrough.css", root), "utf8");
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Proofline walkthrough: read a record as it stood on any date</title>
<meta name="description" content="Self-contained walkthrough with synthetic data. It makes no network request.">
<style>
body{margin:0;background:#F4F0FA}
${css}</style>
</head>
<body>
<main id="wt"></main>
<script>
${js.replace(/<\/script/g, "<\\/script")}</script>
</body>
</html>
`;
writeFileSync(new URL("walkthrough/standalone.html", root), html);
console.log(`walkthrough/standalone.html ${html.length} bytes`);
