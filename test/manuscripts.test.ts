import { describe, expect, it } from "vitest";
import { SefariaApiError, SefariaClient } from "../src/lib/sefaria.js";
import { NOW, fixtureFetch } from "./helpers.js";

const client = (f: typeof fetch = fixtureFetch()) => new SefariaClient({ fetch: f, now: () => NOW, retries: 0 });

describe("getManuscripts", () => {
  it("returns manuscript metadata once and the pages with image links", async () => {
    const r = await client().getManuscripts({ ref: "Pirkei Avot 1" });
    expect(r.total).toBe(3);
    expect(r.manuscripts).toHaveLength(2);
    expect(r.manuscripts.find((m) => m.title.startsWith("Kaufmann"))).toMatchObject({
      he_title: "כתב יד קאופמן (מאה 10 או 11)",
      source_url: "http://kaufmann.mtak.hu/en/study04.htm",
      description: null,
      page_count: 2,
    });
    expect(r.pages[0]).toMatchObject({
      page_id: "ms50-169r",
      anchor_ref: "Pirkei Avot 1:1-9",
      image_url: "https://manuscripts.sefaria.org/kaufman_a_50/ms50-169r-large.jpg",
      thumbnail_url: "https://manuscripts.sefaria.org/kaufman_a_50/ms50-169r-large_thumbnail.jpg",
      matched_ref_count: 9,
    });
    expect(r.pages[0].matched_refs).toContain("Pirkei Avot 1:1");
    expect(r.attribution).toMatch(/holding institutions/);
  });

  it("includes early printed editions alongside manuscripts", async () => {
    const r = await client().getManuscripts({ ref: "Shabbat 21b" });
    expect(r.pages.map((p) => p.title)).toEqual([
      "Munich Manuscript 95 (1342 CE)",
      "Bomberg (Venice) Pressing (1523 CE)",
      "Romm Vilna Pressing (1880-86 CE)",
    ]);
  });

  it("filters by English or Hebrew name and reuses the cached response", async () => {
    const f = fixtureFetch();
    const c = client(f);
    const en = await c.getManuscripts({ ref: "Pirkei Avot 1", manuscript: "KAUFMANN" });
    expect(en.total).toBe(2);
    expect(en.pages.every((p) => p.manuscript_slug.startsWith("kaufmann"))).toBe(true);
    const he = await c.getManuscripts({ ref: "Pirkei Avot 1", manuscript: "מינכן" });
    expect(he.pages.map((p) => p.page_id)).toEqual(["Cod. hebr. 95 pg. 1132"]);
    const none = await c.getManuscripts({ ref: "Pirkei Avot 1", manuscript: "Leningrad" });
    expect(none.pages).toEqual([]);
    expect(none.note).toMatch(/Available manuscripts:.*Kaufmann/);
    expect(none.manuscripts).toHaveLength(2);
    expect(f.calls).toHaveLength(1);
  });

  it("pages through results", async () => {
    const c = client();
    const first = await c.getManuscripts({ ref: "Pirkei Avot 1", limit: 2 });
    const second = await c.getManuscripts({ ref: "Pirkei Avot 1", limit: 2, offset: 2 });
    expect(first).toMatchObject({ total: 3, returned: 2, has_more: true });
    expect(second).toMatchObject({ total: 3, returned: 1, has_more: false });
    expect(new Set([...first.pages, ...second.pages].map((p) => p.page_id)).size).toBe(3);
    const beyond = await c.getManuscripts({ ref: "Pirkei Avot 1", offset: 10 });
    expect(beyond).toMatchObject({ returned: 0, has_more: false, pages: [] });
  });

  it("resolves lower-case references that the manuscripts endpoint rejects", async () => {
    const r = await client().getManuscripts({ ref: "pirkei avot 1:14" });
    expect(r.ref).toBe("Pirkei Avot 1:14");
    expect(r.total).toBe(2);
    expect(r.pages.every((p) => p.matched_refs.includes("Pirkei Avot 1:14"))).toBe(true);
  });

  it("distinguishes a reference without manuscripts from an unknown reference", async () => {
    const c = client();
    const empty = await c.getManuscripts({ ref: "Mishneh Torah, Foundations of the Torah 1:1" });
    expect(empty).toMatchObject({ total: 0, pages: [], manuscripts: [] });
    expect(empty.note).toMatch(/no digitized manuscript/);
    await expect(c.getManuscripts({ ref: "zzz nonsense" })).rejects.toMatchObject({ status: 404, message: expect.stringMatching(/Unrecognized Reference/) });
    await expect(c.getManuscripts({ ref: "  " })).rejects.toBeInstanceOf(SefariaApiError);
  });

  it("deduplicates pages, caps matched references and drops unsafe links", async () => {
    const page = {
      manuscript_slug: "example",
      page_id: "1",
      image_url: "javascript:alert(1)",
      thumbnail_url: "https://manuscripts.sefaria.org/1.jpg",
      anchorRef: "Genesis 1",
      anchorRefExpanded: Array.from({ length: 30 }, (_, i) => `Genesis 1:${i + 1}`),
      manuscript: { title: "Example", description: "<b>Parchment</b> codex", source: "not a url" },
    };
    const mocked = (async () => new Response(JSON.stringify([page, page]), { status: 200 })) as typeof fetch;
    const r = await client(mocked).getManuscripts({ ref: "Genesis 1" });
    expect(r.total).toBe(1);
    expect(r.manuscripts[0]).toMatchObject({ description: "Parchment codex", source_url: null, page_count: 1 });
    expect(r.pages[0]).toMatchObject({ image_url: null, matched_ref_count: 30 });
    expect(r.pages[0].matched_refs).toHaveLength(20);

    const bad = (async () => new Response(JSON.stringify({ unexpected: true }), { status: 200 })) as typeof fetch;
    await expect(client(bad).getManuscripts({ ref: "Genesis 1" })).rejects.toThrow(/Unexpected response/);
  });
});
