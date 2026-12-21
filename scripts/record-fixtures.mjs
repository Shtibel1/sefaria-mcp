// Re-record test/fixtures from the live Sefaria API:  npm run record-fixtures
// Large responses (the 4 MB table of contents, thousands of links) are trimmed so the fixtures stay small;
// the trimming only drops entries, never rewrites them. Pass `--only <regex>` to re-record some scenarios
// and keep the rest of the manifest.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { SefariaClient } from "../dist/index.js";
import { SCENARIOS, fixtureKey } from "../test/scenarios.mjs";

const dir = new URL("../test/fixtures/", import.meta.url);
mkdirSync(dir, { recursive: true });
const onlyIdx = process.argv.indexOf("--only");
const only = onlyIdx > 0 ? new RegExp(process.argv[onlyIdx + 1] ?? "") : null;
const manifestUrl = new URL("manifest.json", dir);
const manifest = only && existsSync(manifestUrl) ? JSON.parse(readFileSync(manifestUrl, "utf8")) : {};

const KEEP_CATEGORIES = new Set(["Talmud"]);

function trimLinks(links, perCategory) {
  const seen = new Map();
  return links.filter((l) => {
    const n = seen.get(l.category) ?? 0;
    seen.set(l.category, n + 1);
    return n < perCategory;
  });
}

// Keep a category's own fields but at most 3 children, recursively, so every level of the tree stays walkable.
const shallow = (n) => (Array.isArray(n.contents) ? { ...n, contents: n.contents.slice(0, 3).map(shallow) } : n);

function trim(pathname, data) {
  if (pathname.endsWith("/api/index") && Array.isArray(data)) {
    return data.map((c) => (KEEP_CATEGORIES.has(c.category) ? c : { ...c, contents: (c.contents ?? []).slice(0, 3).map(shallow) }));
  }
  if (pathname.includes("/api/links/") && Array.isArray(data)) return trimLinks(data, 6);
  if (pathname.includes("/api/related/") && data && typeof data === "object") {
    return { ...data, links: trimLinks(data.links ?? [], 6), sheets: (data.sheets ?? []).slice(0, 3), topics: (data.topics ?? []).slice(0, 6) };
  }
  if (pathname.includes("/api/v2/topics/") && data && typeof data === "object") {
    const out = { ...data };
    if (data.refs) out.refs = Object.fromEntries(Object.entries(data.refs).map(([k, g]) => [k, { ...g, refs: (g.refs ?? []).slice(0, 8) }]));
    if (data.links) out.links = Object.fromEntries(Object.entries(data.links).map(([k, g]) => [k, { ...g, links: (g.links ?? []).slice(0, 8) }]));
    return out;
  }
  if (pathname.includes("/api/texts/versions/") && Array.isArray(data)) return data.slice(0, 12);
  if (pathname.includes("/api/words/") && Array.isArray(data)) return data.slice(0, 6);
  if (pathname.includes("/api/sheets/") && data && typeof data === "object" && Array.isArray(data.sources)) {
    return { ...data, sources: data.sources.slice(0, 25) };
  }
  return data;
}

const recordingFetch = async (input, init) => {
  const res = await fetch(input, init);
  const raw = await res.text();
  const url = new URL(String(input));
  let body = raw;
  try {
    body = JSON.stringify(trim(url.pathname, JSON.parse(raw)));
  } catch {
    /* keep raw */
  }
  const key = fixtureKey(url, init);
  const slug = url.pathname.split("/").filter(Boolean).slice(1, 3).join("-") || "root";
  const file = `${slug.replace(/[^\w.-]+/g, "_")}-${createHash("sha1").update(key).digest("hex").slice(0, 10)}.json`;
  writeFileSync(new URL(file, dir), body);
  manifest[key] = { file, status: res.status };
  return new Response(body, { status: res.status, headers: { "Content-Type": "application/json" } });
};

const client = new SefariaClient({ fetch: recordingFetch, cacheTtlMs: 60_000, retries: 3, retryDelayMs: 1000, timeoutMs: 60_000, now: () => new Date(SCENARIOS.now) });
let failed = 0;
for (const s of SCENARIOS.cases.filter((c) => !only || only.test(c.name))) {
  try {
    const out = await s.run(client);
    console.log(`=== ${s.name}: ${JSON.stringify(out).slice(0, 160)}`);
  } catch (err) {
    failed++;
    console.error(`=== ${s.name} FAILED: ${err.message}`);
  }
}
const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(manifestUrl, `${JSON.stringify(sorted, null, 1)}\n`);
console.log(`\nRecorded ${Object.keys(sorted).length} exchanges, ${failed} scenario(s) failed.`);
process.exit(failed ? 1 : 0);
