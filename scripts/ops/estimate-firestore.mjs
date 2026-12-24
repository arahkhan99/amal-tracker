#!/usr/bin/env node
// Rough Firestore load and cost for Zad's cloud backup (src/cloud.js), before and after the cheap change check
// (Dec 2026). Usage:
//   node scripts/ops/estimate-firestore.mjs                      1k / 10k / 100k daily users
//   node scripts/ops/estimate-firestore.mjs --users 25000 --opens 10 --years 3 --multi 0.2
// Every number below is an assumption you can override with a flag of the same name.
//
// Per-sync costs come from tests/cloud-sync.test.js (the Firestore fake bills like Firestore: getDoc = 1 read, a
// query = 1 read per document returned and 1 when it finds none, every document written = 1 write):
//   before: every sync reads main + every year document (1 + years); each sync after a change writes main + the
//           changed year (2); the first sync after each cold start rewrote main + every year (1 + years).
//   after:  a sync where nothing changed elsewhere reads main only (1); a change on another phone, and the
//           once-a-day full read, read 1 + years; a change here writes 2 in one batch; a cold start writes nothing.
//
// Prices: https://cloud.google.com/firestore/pricing (read 24 Dec 2026), Standard edition, "Pricing by location"
// table, which lists nam5 with the same default prices as the regional locations: reads $0.03 / 100k, writes
// $0.09 / 100k, deletes $0.01 / 100k, storage $0.000205479 per GiB-hour (about $0.15 / GiB-month). Google has billed
// multi-region locations such as nam5 at about twice that ($0.06 reads, $0.18 writes per 100k, $0.18 / GiB-month)
// in the past, so the "x2" column shows that case too: check the console's billing report after launch.
// Free quota (Spark, and Blaze's no-cost tier, https://firebase.google.com/pricing): 50,000 reads, 20,000 writes,
// 20,000 deletes per day, 1 GiB stored, 10 GiB/month egress.

const args = Object.fromEntries(process.argv.slice(2).reduce((out, a, i, all) => {
  if (a.startsWith("--")) out.push([a.slice(2), all[i + 1]]);
  return out;
}, []));
const num = (k, d) => (args[k] !== undefined ? Number(args[k]) : d);

const A = {
  opens: num("opens", 8), // app opens a day per user (5 prayers + a few looks): each is a cold start or a foreground sync
  cold: num("cold", 0.5), // share of opens that are cold starts (Android often kills the WebView in the background)
  writes: num("writes", 6), // syncs a day that carry a change made here (logs within 3 s go out together)
  years: num("years", 2), // year documents per user (one per year used; a heavy note-taker's year can be 2)
  multi: num("multi", 0.15), // share of users signed in on two phones (or phone + web)
  syncShare: num("sync", 1), // share of daily users signed in to backup (1 = worst case, everyone)
  kbPerUser: num("kb", 250), // stored per user: main ~50-150 KB + years ~100-400 KB each (tests/doc-size.test.js)
  usersPerDaily: num("total", 2.5), // signed-in users stored per daily user (storage grows with everyone, not DAU)
};
const PRICE = { read: 0.03 / 1e5, write: 0.09 / 1e5, gibMonth: 0.15 };
const FREE = { read: 50000, write: 20000, gib: 1 };

/** Reads and writes per signed-in daily user per day. */
function perUser(after) {
  const syncs = A.opens + A.writes;
  const y = Math.max(1, A.years); // an empty years query still costs one read
  if (!after) {
    return {
      reads: syncs * (1 + y),
      writes: A.writes * 2 + A.opens * A.cold * (1 + A.years), // the first sync after a cold start rewrote everything
    };
  }
  // the other phone's changes: each of its change-syncs makes this phone's next sync read the years (at most once per open)
  const fromOther = A.multi * Math.min(A.opens, A.writes) * y;
  return {
    reads: syncs * 1 + y /* daily full read */ + fromOther + A.multi * A.writes * 0.2 /* both write at once */,
    writes: A.writes * 2 + A.multi * A.writes * 0.3 * 2, // now and then the other phone writes its merge back
  };
}

function day(daily, after) {
  const u = daily * A.syncShare, p = perUser(after);
  const reads = u * p.reads, writes = u * p.writes;
  const gib = (daily * A.usersPerDaily * A.syncShare * A.kbPerUser * 1000) / 2 ** 30;
  const month = (r, w, g, x = 1) => x * (Math.max(0, r - FREE.read) * PRICE.read * 30 + Math.max(0, w - FREE.write) * PRICE.write * 30 + Math.max(0, g - FREE.gib) * PRICE.gibMonth);
  return { reads, writes, gib, cost: month(reads, writes, gib), cost2: month(reads, writes, gib, 2), free: reads <= FREE.read && writes <= FREE.write && gib <= FREE.gib };
}

const fmt = n => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : n.toFixed(0));
const usd = n => `$${n.toFixed(2)}`;
const sizes = args.users ? [Number(args.users)] : [1000, 10000, 100000];

console.log("Zad Firestore estimate (cloud backup sync)");
console.log("assumptions:", JSON.stringify(A));
const b = perUser(false), a = perUser(true);
console.log(`per signed-in user per day: before ${b.reads.toFixed(1)} reads / ${b.writes.toFixed(1)} writes; after ${a.reads.toFixed(1)} reads / ${a.writes.toFixed(1)} writes`);
console.log(`free quota per day: ${fmt(FREE.read)} reads, ${fmt(FREE.write)} writes, ${FREE.gib} GiB stored\n`);
const rows = [["daily users", "", "reads/day", "writes/day", "stored GiB", "within free?", "USD/month", "USD/month x2"]];
for (const n of sizes) {
  for (const after of [false, true]) {
    const d = day(n, after);
    rows.push([fmt(n), after ? "after" : "before", fmt(d.reads), fmt(d.writes), d.gib.toFixed(2), d.free ? "yes" : "no", usd(d.cost), usd(d.cost2)]);
  }
}
const w = rows[0].map((_, i) => Math.max(...rows.map(r => String(r[i]).length)));
for (const r of rows) console.log(r.map((c, i) => String(c).padEnd(w[i])).join("  "));
console.log("\nUSD/month: (daily use over the free quota) x 30 x price, plus storage over 1 GiB. x2: if nam5 bills at the");
console.log("multi-region rates. Not included: Auth (free to 50k MAU), feedback documents, Hijri committee reads.");
