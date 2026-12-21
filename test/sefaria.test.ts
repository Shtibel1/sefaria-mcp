import { describe, expect, it } from "vitest";
import { SefariaApiError, SefariaClient } from "../src/lib/sefaria.js";
import { NOW, fixtureFetch } from "./helpers.js";

const client = (f = fixtureFetch()) => ({ f, c: new SefariaClient({ fetch: f, now: () => NOW, retries: 0 }) });

describe("resolveReference", () => {
  it("normalises a commentary ref", async () => {
    const r = await client().c.resolveReference("Rashi on Genesis 1:1");
    expect(r).toMatchObject({ is_ref: true, ref: "Rashi on Genesis 1:1", book: "Rashi on Genesis", url: "https://www.sefaria.org/Rashi_on_Genesis.1.1" });
  });
  it("retries lower-case input in Title Case", async () => {
    const { c, f } = client();
    const r = await c.resolveReference("bava metzia 59b");
    expect(r).toMatchObject({ is_ref: true, ref: "Bava Metzia 59b" });
    expect(f.calls).toHaveLength(2);
  });
  it("returns suggestions, including topics, for a non-ref", async () => {
    const r = await client().c.resolveReference("shabat");
    expect(r.is_ref).toBe(false);
    expect(r.ref).toBeNull();
    expect(r.suggestions.map((s) => s.type)).toContain("Topic");
    expect(r.hint).toMatch(/Genesis 1:1/);
  });
});

describe("getText", () => {
  it("returns numbered, clean Hebrew and English verses with licenses", async () => {
    const r = await client().c.getText({ ref: "Genesis 1:1-3" });
    expect(r).toMatchObject({ ref: "Genesis 1:1-3", he_ref: "בראשית א׳:א׳-ג׳", book: "Genesis", next: "Genesis 2", previous: null });
    const he = r.versions.find((v) => v.language === "he")!;
    const en = r.versions.find((v) => v.language === "en")!;
    expect(he.segments.map((s) => s.n)).toEqual([1, 2, 3]);
    expect(he.segments[0].text.normalize("NFD").replace(/[\u0591-\u05c7]/g, "")).toBe("בראשית ברא אלהים את השמים ואת הארץ");
    expect(he.license).toBe("CC-BY-SA");
    expect(en.segments).toHaveLength(3);
    expect(en.text).not.toMatch(/<|footnote/);
    expect(en.license).toBeTruthy();
    expect(r.attribution).toMatch(/Sefaria/);
  });
  it("numbers Talmud segments from the requested range and returns only requested languages", async () => {
    const r = await client().c.getText({ ref: "Berakhot 2a:1-2", languages: ["he"] });
    expect(r.categories).toEqual(["Talmud", "Bavli", "Seder Zeraim"]);
    expect(r.versions).toHaveLength(1);
    expect(r.versions[0].segments.map((s) => s.n)).toEqual([1, 2]);
    expect(r.versions[0].text).toMatch(/^מֵאֵימָתַי/);
  });
  it("starts chapter numbering at 1 and truncates at max_chars", async () => {
    const r = await client().c.getText({ ref: "Ruth 1", languages: ["en"], max_chars: 800 });
    const v = r.versions[0];
    expect(v.segments[0].n).toBe(1);
    expect(v.truncated).toBe(true);
    expect(v.text.length).toBeLessThanOrEqual(800 + v.segments.length);
  });
  it("reads a commentary segment", async () => {
    const r = await client().c.getText({ ref: "Rashi on Genesis 1:1", languages: ["he"], max_chars: 400 });
    expect(r.book).toBe("Rashi on Genesis");
    expect(r.versions[0].text).toMatch(/^בראשית/);
    expect(r.missing_languages).toBeUndefined();
  });
  it("turns Sefaria's 404s into clear errors", async () => {
    const { c } = client();
    await expect(c.getText({ ref: "Genesis 99:99" })).rejects.toThrow("Genesis ends at Chapter 50");
    await expect(c.getText({ ref: "Nonexistent 99" })).rejects.toBeInstanceOf(SefariaApiError);
  });
});

describe("listTextVersions", () => {
  it("lists editions with license and source", async () => {
    const r = await client().c.listTextVersions("Ruth");
    expect(r.count).toBeGreaterThan(3);
    expect(r.versions.every((v) => v.version_title && v.language)).toBe(true);
    expect(r.versions.some((v) => v.license === "CC-BY-NC")).toBe(true);
  });
});

describe("searchTexts", () => {
  it("parses hits into ref, edition, language and highlighted snippet", async () => {
    const r = await client().c.searchTexts({ query: "ואהבת לרעך כמוך", size: 3 });
    expect(r.total).toBeGreaterThan(100);
    expect(r.returned).toBe(3);
    expect(r.has_more).toBe(true);
    for (const h of r.hits) {
      expect(h.language).toBe("he");
      expect(h.version_title).toBeTruthy();
      expect(h.snippet).toContain("**");
    }
    expect(r.mode).toMatch(/lemmatized/);
  });
  it("supports exact mode with a category filter", async () => {
    const r = await client().c.searchTexts({ query: "love your neighbor", categories: ["Talmud"], exact: true, size: 2 });
    expect(r.mode).toBe("exact");
    expect(r.categories).toEqual(["Talmud"]);
    expect(r.hits[0].ref).toMatch(/Ketubot|Talmud/);
    expect(r.hits[0].language).toBe("en");
  });
});

describe("getBookInfo", () => {
  it("describes the structure of Genesis", async () => {
    const r = await client().c.getBookInfo("Genesis");
    expect(r).toMatchObject({ title: "Genesis", he_title: "בראשית", categories: ["Tanakh", "Torah"], url: "https://www.sefaria.org/Genesis" });
    expect(r.structure).toMatchObject({ section_names: ["Chapter", "Verse"], counts: [50, 1533], depth: 2 });
    expect(r.structure.alternate_structures).toContain("Parasha");
    expect(r.composed).toBe(r.composed?.trim());
  });
  it("marks commentaries and names the author and base text", async () => {
    const r = await client().c.getBookInfo("Rashi on Genesis");
    expect(r.is_commentary).toBe(true);
    expect(r.authors[0]).toEqual({ en: "Rashi", he: "רש״י" });
    expect(r.base_texts).toEqual(["Genesis"]);
  });
});

describe("browseLibrary", () => {
  it("lists top-level categories", async () => {
    const r = await client().c.browseLibrary([]);
    expect(r.items.map((i) => (i as { name?: string }).name)).toEqual(expect.arrayContaining(["Tanakh", "Mishnah", "Talmud"]));
    expect(r.has_more).toBe(false);
  });
  it("walks a path and pages the result", async () => {
    const r = await client().c.browseLibrary(["Talmud", "Bavli"], 0, 5);
    expect(r.path).toEqual(["Talmud", "Bavli"]);
    expect(r.total).toBe(12);
    expect(r.returned).toBe(5);
    expect(r.has_more).toBe(true);
  });
  it("lists the alternatives for an unknown category", async () => {
    await expect(client().c.browseLibrary(["Nope"])).rejects.toThrow(/Available categories here: Tanakh/);
  });
});

describe("connections", () => {
  it("returns commentaries with text, clipped", async () => {
    const r = await client().c.getConnections({ ref: "Pirkei Avot 1:14", category: "Commentary", limit: 3, max_text_chars: 200 });
    expect(r.returned).toBe(3);
    expect(r.has_more).toBe(true);
    for (const l of r.connections) {
      expect(l.category).toBe("Commentary");
      expect((l as { he: string | null }).he!.length).toBeLessThanOrEqual(200);
    }
    expect(r.connections[0].author_title.en).toBe("Rabbeinu Yonah");
  });
  it("filters by book substring and can skip the text", async () => {
    const r = await client().c.getConnections({ ref: "Pirkei Avot 1:14", book: "Yonah", with_text: false });
    expect(r.total).toBeGreaterThan(0);
    expect(r.connections.every((l) => l.book.includes("Yonah") && !("he" in l))).toBe(true);
  });
  it("summarises links per category with top books and topics", async () => {
    const r = await client().c.getConnectionSummary("Pirkei Avot 1:14", 3);
    expect(r.categories[0].category).toBe("Commentary");
    expect(r.categories[0].top_books.length).toBeLessThanOrEqual(3);
    expect(r.categories.reduce((n, c) => n + c.count, 0)).toBe(r.total_links);
    expect(r.topics.length).toBeGreaterThan(0);
    expect(r.topics[0]).toHaveProperty("slug");
  });
});

describe("getCalendar", () => {
  it("defaults to today in Israel and exposes the parasha with aliyot", async () => {
    const { c, f } = client();
    const r = await c.getCalendar({});
    expect(r).toMatchObject({ date: "2026-12-11", location_rules: "Israel" });
    expect(f.calls[0]).toContain("diaspora=0");
    expect(f.calls[0]).toContain("day=11");
    const parasha = r.items.find((i) => i.calendar === "Parashat Hashavua")!;
    expect(parasha).toMatchObject({ value: "Miketz", he_value: "מקץ", ref: "Genesis 41:1-44:17" });
    expect(parasha.aliyot).toHaveLength(8);
    expect(r.items.map((i) => i.calendar)).toContain("Daf Yomi");
  });
  it("supports the diaspora and explicit dates", async () => {
    const { c, f } = client();
    const r = await c.getCalendar({ date: "2026-12-12", israel: false });
    expect(r.location_rules).toBe("Diaspora");
    expect(f.calls[0]).toContain("diaspora=1");
  });
});

describe("topics", () => {
  it("finds topics by name", async () => {
    const r = await client().c.findTopics("moses", 5);
    expect(r.topics[0]).toEqual({ slug: "moses", title: "Moses", kind: "PersonTopic" });
    expect(r.count).toBe(5);
  });
  it("returns a topic page without markdown links", async () => {
    const r = await client().c.getTopic("moses", 5, 6);
    expect(r.title).toEqual({ en: "Moses", he: "משה" });
    expect(r.description).toMatch(/greatest prophet/);
    expect(r.description).not.toMatch(/\]\(/);
    expect(r.related_topics).toHaveLength(6);
    expect(r.key_sources).toHaveLength(5);
    expect(r.key_sources[0].ref).toBeTruthy();
    expect(r.wikipedia).toContain("wikipedia.org");
  });
  it("reports an unknown topic", async () => {
    await expect(client().c.getTopic("nope-zzz")).rejects.toThrow(/No topic with slug 'nope-zzz'/);
  });
});

describe("lookupWord", () => {
  it("returns lexicon entries with numbered definitions", async () => {
    const r = await client().c.lookupWord("שלום", 3);
    expect(r.total_entries).toBeGreaterThanOrEqual(3);
    expect(r.entries).toHaveLength(3);
    expect(r.entries[0].lexicon).toBe("Klein Dictionary");
    expect(r.entries[0].definitions).toContain("6. peace.");
  });
  it("explains an empty result", async () => {
    const r = await client().c.lookupWord("זזזזקקק");
    expect(r.entries).toEqual([]);
    expect(r.note).toMatch(/No lexicon entry/);
  });
});


describe("source sheets", () => {
  it("searches source sheets with highlighted snippets", async () => {
    const r = await client().c.searchSheets({ query: "tikkun olam", size: 3 });
    expect(r.total).toBeGreaterThan(100);
    expect(r.returned).toBe(3);
    expect(r.has_more).toBe(true);
    expect(r.hits[0].id).toBeTypeOf("number");
    expect(r.hits[0].title.length).toBeGreaterThan(0);
    expect(r.hits[0].url).toBe(`https://www.sefaria.org/sheets/${r.hits[0].id}`);
    expect(r.hits[0].snippet).toMatch(/\*\*[^*]+\*\*/);
  });

  it("lists related public source sheets for a reference and supports sorting by views", async () => {
    const byRel = await client().c.getRelatedSheets({ ref: "Pirkei Avot 1:14", limit: 3 });
    expect(byRel.total).toBe(3);
    expect(byRel.sheets).toHaveLength(3);
    expect(byRel.sheets[0].id).toBe(434545);
    expect(byRel.sheets[0].title).toBe("Personally Connecting to Ashamnu");
    // Topics are deduplicated by slug
    const slugs = byRel.sheets[0].topics.map((t) => t.slug);
    expect(new Set(slugs).size).toBe(slugs.length);

    const byViews = await client().c.getRelatedSheets({ ref: "Pirkei Avot 1:14", limit: 3, sort: "views" });
    expect(byViews.sort).toBe("views");
    for (let i = 1; i < byViews.sheets.length; i++) {
      expect(byViews.sheets[i - 1].views ?? 0).toBeGreaterThanOrEqual(byViews.sheets[i].views ?? 0);
    }
  });

  it("reads a source sheet with cleaned HTML, normalized item kinds and clipping", async () => {
    const r = await client().c.getSheet({ id: 434545, max_chars: 1500, max_sources: 8 });
    expect(r.id).toBe(434545);
    expect(r.title).toBe("Personally Connecting to Ashamnu");
    expect(r.url).toBe("https://www.sefaria.org/sheets/434545");
    expect(r.included_refs).toContain("Pirkei Avot 1:14");
    expect(r.total_sources).toBeGreaterThan(r.returned_sources);
    expect(r.truncated).toBe(true);
    expect(r.sources.some((s) => s.kind === "text")).toBe(true);
    expect(r.sources.some((s) => s.kind === "ref")).toBe(true);
    for (const s of r.sources) {
      if (s.kind === "text") expect(s.text).not.toMatch(/<p>|<br>/i);
      if (s.kind === "ref" && s.en) expect(s.en).not.toMatch(/<p>|<br>/i);
    }
  });

  it("handles missing sheets (HTTP 200 error JSON) and rejects invalid IDs", async () => {
    await expect(client().c.getSheet({ id: 999999999 })).rejects.toMatchObject({ status: 404 });
    await expect(client().c.getSheet({ id: 0 })).rejects.toMatchObject({ status: 400 });
    await expect(client().c.getSheet({ id: -5 })).rejects.toMatchObject({ status: 400 });
  });

  it("normalizes bilingual_text, comment and media items in a sheet", async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          id: 77,
          title: " <b>Mixed</b> Sheet ",
          status: "public",
          sources: [
            { outsideBiText: { he: "<p>שלום</p>", en: "<p>Peace</p>" } },
            { comment: "<p>A note</p>" },
            { media: "https://example.org/img.png", caption: { en: "<i>Cap</i>" } },
          ],
        }),
        { status: 200 },
      )) as typeof fetch;
    const c = new SefariaClient({ fetch: mockFetch });
    const r = await c.getSheet({ id: 77 });
    expect(r.title).toBe("Mixed Sheet");
    expect(r.truncated).toBe(false);
    expect(r.sources).toEqual([
      { kind: "bilingual_text", he: "שלום", en: "Peace" },
      { kind: "comment", text: "A note" },
      { kind: "media", url: "https://example.org/img.png", caption: "Cap" },
    ]);
  });
});

describe("transport", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  it("retries 5xx responses and then succeeds", async () => {
    let n = 0;
    const f = (async () => (++n < 3 ? new Response("busy", { status: 503 }) : ok({ lang: "en", is_ref: true, ref: "Genesis 1", completion_objects: [] }))) as typeof fetch;
    const c = new SefariaClient({ fetch: f, retries: 2, retryDelayMs: 1 });
    expect((await c.resolveReference("Genesis 1")).ref).toBe("Genesis 1");
    expect(n).toBe(3);
  });
  it("does not retry 4xx and does not cache errors", async () => {
    let n = 0;
    const f = (async () => (++n, new Response(JSON.stringify({ error: "Could not find title in reference: x" }), { status: 404 }))) as typeof fetch;
    const c = new SefariaClient({ fetch: f, retries: 3, retryDelayMs: 1 });
    await expect(c.getText({ ref: "x" })).rejects.toMatchObject({ status: 404, retryable: false });
    await expect(c.getText({ ref: "x" })).rejects.toThrow();
    expect(n).toBe(2);
  });
  it("reports network failures and non-JSON bodies clearly", async () => {
    const down = new SefariaClient({ fetch: (async () => Promise.reject(new TypeError("fetch failed"))) as typeof fetch, retries: 0 });
    await expect(down.listTextVersions("Genesis")).rejects.toThrow(/Could not reach Sefaria: fetch failed/);
    const html = new SefariaClient({ fetch: (async () => new Response("<html>", { status: 200 })) as typeof fetch, retries: 0 });
    await expect(html.listTextVersions("Genesis")).rejects.toThrow(/not JSON/);
  });
  it("caches identical requests and sends a descriptive User-Agent", async () => {
    const seen: RequestInit[] = [];
    const f = (async (_u: string, init: RequestInit) => (seen.push(init), ok([]))) as unknown as typeof fetch;
    const c = new SefariaClient({ fetch: f });
    await c.listTextVersions("Genesis");
    await c.listTextVersions("Genesis");
    expect(seen).toHaveLength(1);
    expect((seen[0].headers as Record<string, string>)["User-Agent"]).toMatch(/^sefaria-mcp\//);
    const nocache = new SefariaClient({ fetch: f, cacheTtlMs: 0 });
    await nocache.listTextVersions("Genesis");
    await nocache.listTextVersions("Genesis");
    expect(seen).toHaveLength(3);
  });
});
