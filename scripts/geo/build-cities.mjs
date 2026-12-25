#!/usr/bin/env node
// Build the offline city list for Settings → Location → "Choose a city" (src/geo-cities.js, public/geo/cities.json).
//   node scripts/geo/build-cities.mjs [--cache <dir>] [--refetch] [--set cities5000|cities15000]
//
// Source: GeoNames (https://www.geonames.org), "cities5000" dump (every place with 5,000+ people), plus
// admin1CodesASCII.txt (state/province names) and countryInfo.txt (country names), from
// https://download.geonames.org/export/dump/ . GeoNames data is licensed under Creative Commons Attribution 4.0
// (https://creativecommons.org/licenses/by/4.0/); the credit is in public/licenses.html.
//
// Downloads go to --cache (default: <os temp>/zad-geonames), never into the repo. Output (one file):
//   { v, source, built, countries: { CC: "Name" }, admins: ["CC\tcode\tName", ...], sections, rows: "..." }
//   rows: one city per line, most people first (the order is the population ranking, so no population is kept).
//   Districts of a bigger place (GeoNames PPLX, e.g. "Zürich (Kreis 3)", "Chicago Loop") come after every other
//   place, from row index `sections` on, so they rank below towns and cities. Each row:
//     name \t round(lat*100) \t round(lng*100) \t admin index (base 36) [\t other names, "|"-separated]
//   Other names: the ASCII spelling when it differs, and for big cities (1M+ people) the Latin-script spellings
//   from the GeoNames alternatenames column of the same row (e.g. Makkah for Mecca). Nothing is typed by hand.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { fold } from "../../src/geo-cities.js"; // the app's own folding, to drop spellings that search the same anyway

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "public/geo/cities.json");
const BASE = "https://download.geonames.org/export/dump/";
const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const SET = opt("--set") || "cities5000";
const CACHE = path.resolve(opt("--cache") || path.join(os.tmpdir(), "zad-geonames"));
const ALT_MIN_POP = 1e6; // other spellings only for cities this big (keeps the file small)
const SKIP_CODES = new Set(["PPLH", "PPLQ", "PPLW", "PPLCH"]); // historical, abandoned, destroyed places

async function get(name) {
  const file = path.join(CACHE, name);
  if (!fs.existsSync(file) || args.includes("--refetch")) {
    fs.mkdirSync(CACHE, { recursive: true });
    console.log("downloading", BASE + name);
    const r = await fetch(BASE + name);
    if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  }
  return fs.readFileSync(file);
}

/** The one file inside a .zip (the GeoNames dumps hold a single .txt), via the central directory. */
function unzipOne(buf, want) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("not a zip file");
  let p = buf.readUInt32LE(eocd + 16);
  const n = buf.readUInt16LE(eocd + 10);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42), name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    if (name === want) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      return method === 0 ? data : zlib.inflateRawSync(data);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`${want} not in zip`);
}

const lines = buf => buf.toString("utf8").split("\n").filter(l => l && !l.startsWith("#"));
const latinOnly = s => /^[\p{Script=Latin}\s'’.-]+$/u.test(s);

const countries = {};
for (const l of lines(await get("countryInfo.txt"))) { const c = l.split("\t"); if (c[0] && c[4]) countries[c[0]] = c[4]; }

const adminName = new Map();
for (const l of lines(await get("admin1CodesASCII.txt"))) { const [key, name] = l.split("\t"); adminName.set(key, name); }

const txt = unzipOne(await get(`${SET}.zip`), `${SET}.txt`);
const cities = [];
for (const l of lines(txt)) {
  const c = l.split("\t");
  const [, name, ascii, alts, lat, lng, fclass, fcode, cc, , a1] = c;
  const pop = Number(c[14]) || 0;
  if (fclass !== "P" || SKIP_CODES.has(fcode) || !name) continue;
  cities.push({ id: Number(c[0]), name: name.trim(), ascii, alts, lat: Math.round(Number(lat) * 100), lng: Math.round(Number(lng) * 100), cc, a1, pop, section: fcode === "PPLX" });
}
cities.sort((a, b) => a.section - b.section || b.pop - a.pop || a.id - b.id);
const sections = cities.some(x => x.section) ? cities.findIndex(x => x.section) : cities.length;

const admins = [], adminIdx = new Map();
const admin = (cc, a1) => {
  const label = adminName.get(`${cc}.${a1}`) || "";
  const key = `${cc}\t${label ? a1 : ""}\t${label}`;
  if (!adminIdx.has(key)) { adminIdx.set(key, admins.length); admins.push(key); }
  return adminIdx.get(key);
};

const clean = s => s.replace(/[\t\n|]/g, " ").trim();
let altCount = 0;
const rows = cities.map(x => {
  const own = fold(x.name), extra = [];
  const seen = new Set([own]);
  const add = s => { s = clean(s); const f = fold(s); if (f.length >= 2 && !seen.has(f)) { seen.add(f); extra.push(s); } };
  if (x.ascii) add(x.ascii);
  if (x.pop >= ALT_MIN_POP && !x.section && x.alts) {
    for (const a of x.alts.split(",")) {
      // Latin-script spellings that start with a capital (the lower-case ones are machine transliterations of
      // other scripts), 4 to 30 letters; skip codes such as "MED" or "NYC" (all capitals)
      if (!latinOnly(a) || a.length < 4 || a.length > 30 || !/^\p{Lu}/u.test(a) || /^[A-Z]+$/.test(a)) continue;
      const before = extra.length; add(a); altCount += extra.length - before;
    }
  }
  return [clean(x.name), x.lat, x.lng, admin(x.cc, x.a1).toString(36), ...(extra.length ? [extra.join("|")] : [])].join("\t");
});

const out = { v: 1, source: `GeoNames ${SET} (geonames.org), CC BY 4.0`, built: new Date().toISOString().slice(0, 10), countries, admins, sections, rows: rows.join("\n") };
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out));
const size = fs.statSync(OUT).size;
console.log(`${OUT}: ${cities.length} cities, ${admins.length} regions, ${altCount} other spellings, ${(size / 1024 / 1024).toFixed(2)} MB (${size} bytes), gzip ${(zlib.gzipSync(fs.readFileSync(OUT)).length / 1024).toFixed(0)} KB`);
