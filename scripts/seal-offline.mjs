import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parsePublicContract, validatePointer, validatePointerPath, publicDataFiles } from "./public-data-integrity.mjs";

const dist = resolve("dist");
const pointer = JSON.parse(await readFile(resolve(dist, "data/current.json"), "utf8"));
validatePointerPath(pointer);
const contractBytes = await readFile(resolve(dist, pointer.dataUrl.slice(1)));
const searchBytes = await readFile(resolve(dist, "data/nav_search.js"));
const contract = parsePublicContract(contractBytes, searchBytes);
validatePointer(pointer, contract);
await publicDataFiles(resolve(dist,"data"),pointer);
const indexPath = resolve(dist, "index.html");
const index = await readFile(indexPath, "utf8");
const searchScript = '<script src="/data/nav_search.js" defer></script>';
if (index.split(searchScript).length !== 2) throw Error("Search script marker mismatch");
const searchIntegrity = Buffer.from(contract.search.sha256, "hex").toString("base64");
await writeFile(indexPath, index.replace(searchScript,
  `<script src="/data/nav_search.js" integrity="sha256-${searchIntegrity}" data-search-sha256="${contract.search.sha256}" defer></script>`));

const assets = (await readdir(resolve(dist, "assets"))).filter(name => /\.(?:css|js)$/.test(name));
if (!assets.some(name => name.endsWith(".js")) || !assets.some(name => name.endsWith(".css"))) throw Error("Missing build assets");
const paths = ["/index.html", ...assets.map(name => "/assets/" + name), "/data/current.json", pointer.dataUrl, "/data/nav_search.js"];
const files = {};
for (const file of paths) {
  const bytes = await readFile(resolve(dist, file.slice(1)));
  files[file] = createHash("sha256").update(bytes).digest("hex");
}
const worker = resolve(dist, "sw.js");
const source = await readFile(worker, "utf8");
const marker = "const required33 = null;";
if (source.split(marker).length !== 2) throw Error("Offline manifest placeholder mismatch");
await writeFile(worker, source.replace(marker, "const required33 = " + JSON.stringify(files) + ";"));
console.log("Offline assets sealed:", paths.length);
