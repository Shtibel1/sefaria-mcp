// Shared by scripts/record-fixtures.mjs (records live responses) and the tests (replay them).
// Every scenario is one tool-level call against the client; the recorder stores each HTTP exchange it makes.
export const SCENARIOS = {
  /** Frozen clock so "today" is deterministic. */
  now: "2026-12-11T08:00:00Z",
  cases: [
    { name: "resolve-ref", run: (c) => c.resolveReference("Rashi on Genesis 1:1") },
    { name: "resolve-lowercase", run: (c) => c.resolveReference("bava metzia 59b") },
    { name: "resolve-fuzzy", run: (c) => c.resolveReference("shabat") },
    { name: "text-verses", run: (c) => c.getText({ ref: "Genesis 1:1-3" }) },
    { name: "text-talmud", run: (c) => c.getText({ ref: "Berakhot 2a:1-2", languages: ["he"] }) },
    { name: "text-chapter", run: (c) => c.getText({ ref: "Ruth 1", languages: ["en"], max_chars: 800 }) },
    { name: "text-commentary", run: (c) => c.getText({ ref: "Rashi on Genesis 1:1", languages: ["he"], max_chars: 400 }) },
    { name: "text-missing", run: (c) => c.getText({ ref: "Genesis 99:99" }).catch((e) => ({ error: e.message })) },
    { name: "text-badbook", run: (c) => c.getText({ ref: "Nonexistent 99" }).catch((e) => ({ error: e.message })) },
    { name: "versions", run: (c) => c.listTextVersions("Ruth") },
    { name: "search-lemma", run: (c) => c.searchTexts({ query: "ואהבת לרעך כמוך", size: 3 }) },
    { name: "search-exact-category", run: (c) => c.searchTexts({ query: "love your neighbor", categories: ["Talmud"], exact: true, size: 2 }) },
    { name: "book-info", run: (c) => c.getBookInfo("Genesis") },
    { name: "book-info-commentary", run: (c) => c.getBookInfo("Rashi on Genesis") },
    { name: "browse-top", run: (c) => c.browseLibrary([], 0, 100) },
    { name: "browse-bavli", run: (c) => c.browseLibrary(["Talmud", "Bavli"], 0, 5) },
    { name: "browse-bad", run: (c) => c.browseLibrary(["Nope"]).catch((e) => ({ error: e.message })) },
    { name: "connections", run: (c) => c.getConnections({ ref: "Pirkei Avot 1:14", category: "Commentary", limit: 3, max_text_chars: 200 }) },
    { name: "connections-book", run: (c) => c.getConnections({ ref: "Pirkei Avot 1:14", book: "Yonah", with_text: false }) },
    { name: "summary", run: (c) => c.getConnectionSummary("Pirkei Avot 1:14", 3) },
    { name: "calendar-today", run: (c) => c.getCalendar({}) },
    { name: "calendar-diaspora", run: (c) => c.getCalendar({ date: "2026-12-12", israel: false }) },
    { name: "find-topics", run: (c) => c.findTopics("moses", 5) },
    { name: "topic", run: (c) => c.getTopic("moses", 5, 6) },
    { name: "topic-missing", run: (c) => c.getTopic("nope-zzz").catch((e) => ({ error: e.message })) },
    { name: "word", run: (c) => c.lookupWord("שלום", 3) },
    { name: "word-none", run: (c) => c.lookupWord("זזזזקקק") },
    { name: "sheets-search", run: (c) => c.searchSheets({ query: "tikkun olam", size: 3 }) },
    { name: "sheets-related", run: (c) => c.getRelatedSheets({ ref: "Pirkei Avot 1:14", limit: 3 }) },
    { name: "sheet-get", run: (c) => c.getSheet({ id: 434545, max_chars: 1500, max_sources: 8 }) },
    { name: "sheet-missing", run: (c) => c.getSheet({ id: 999999999 }).catch((e) => ({ error: e.message })) },
    { name: "manuscripts-chapter", run: (c) => c.getManuscripts({ ref: "Pirkei Avot 1" }) },
    { name: "manuscripts-talmud", run: (c) => c.getManuscripts({ ref: "Shabbat 21b" }) },
    { name: "manuscripts-lowercase", run: (c) => c.getManuscripts({ ref: "pirkei avot 1:14" }) },
    { name: "manuscripts-none", run: (c) => c.getManuscripts({ ref: "Mishneh Torah, Foundations of the Torah 1:1" }) },
    { name: "manuscripts-bad", run: (c) => c.getManuscripts({ ref: "zzz nonsense" }).catch((e) => ({ error: e.message })) },
  ],
};

/** Stable key of an HTTP request: method, path, sorted query string and body. */
export function fixtureKey(url, init = {}) {
  const u = new URL(String(url));
  const query = [...u.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("&");
  const body = init.body ? ` ${init.body}` : "";
  return `${init.method ?? "GET"} ${u.pathname}${query ? `?${query}` : ""}${body}`;
}
