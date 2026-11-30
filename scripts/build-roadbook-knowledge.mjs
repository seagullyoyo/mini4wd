import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const directory = path.join(root, "knowledge", "roadbook");
const names = (await readdir(directory))
  .filter((name) => name.endsWith(".md"))
  .sort((a, b) => a.localeCompare(b, "en"));
const files = await Promise.all(names.map(async (name) => ({
  name,
  markdown: await readFile(path.join(directory, name), "utf8"),
})));
const target = path.join(directory, "knowledge-bundle.js");
await writeFile(target, "globalThis.Mini4wdRoadbookKnowledge = " + JSON.stringify(files) + ";\n");
console.log("Bundled " + files.length + " roadbook Markdown file(s) into " + path.relative(root, target));
