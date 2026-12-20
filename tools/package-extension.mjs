import JSZip from "jszip";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Script } from "node:vm";
import { fileURLToPath } from "node:url";

const source = new URL("../browser-extension/", import.meta.url);
const web = process.argv[2] === "--web";
const folder = new URL(web ? "../apps/web/dist/downloads/" : "../dist/", import.meta.url);
const output = new URL("UniBridgeAI-Form-Assistant.zip", folder);
const manifest = JSON.parse(await readFile(new URL("manifest.json", source), "utf8"));
const tag = web ? undefined : process.argv[2];
if (tag) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error("Expected a release tag like v0.8.0");
  manifest.version_name = manifest.version + " · " + tag;
}
const zip = new JSZip();
const files = new Set([
  ...Object.values(manifest.icons),
  manifest.background.service_worker,
  ...manifest.content_scripts.flatMap(script => script.js),
  manifest.side_panel.default_path, "panel.css", "messages.js", "panel.js", "portal-session.js", "portal-research.js",
  "README.md", "RELEASE_NOTES.md",
]);
const add = (name, bytes) => {
  if (!/^[\w.-]+$/.test(name) || /sk-or-v1-[\w-]+|ubx1\.[a-f0-9]{64}/.test(bytes.toString()))
    throw new Error("Refusing to package " + name);
  if (name.endsWith(".js")) new Script(bytes.toString(), { filename: name });
  zip.file(name, bytes, { date: new Date("2024-01-01T00:00:00Z") });
};
add("manifest.json", JSON.stringify(manifest, null, 2) + "\n");
for (const file of [...files].sort()) add(file, await readFile(new URL(file, source)));
const archive = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
await mkdir(new URL(".", output), { recursive: true });
await writeFile(output, archive);
if (web) {
  await writeFile(new URL("UniBridgeAI-Form-Assistant.json", folder), JSON.stringify({ version: manifest.version }));
}
console.log(manifest.name, manifest.version_name || manifest.version, fileURLToPath(output));
