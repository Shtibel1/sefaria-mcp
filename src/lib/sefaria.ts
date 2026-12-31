import { TtlCache } from "./cache.js";
import { clip, depthOf, flattenText, highlightToMarkdown, stripHtml } from "./text.js";
import { VERSION } from "../version.js";

export { VERSION };

export const DEFAULT_BASE_URL = "https://www.sefaria.org/api";
const ATTRIBUTION =
  "Source: Sefaria (https://www.sefaria.org). Every text version has its own license (see `license`); respect it, e.g. CC-BY-NC versions are for non-commercial use.";

export class SefariaApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryable = false,
  ) {
    super(message);
    this.name = "SefariaApiError";
  }
}

export interface SefariaClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  userAgent?: string;
  timeoutMs?: number;
  retries?: number;
  /** Delay before retry n is n * retryDelayMs. Default 400 ms. */
  retryDelayMs?: number;
  /** TTL for responses. 0 disables all caching. Default 10 minutes. */
  cacheTtlMs?: number;
  /** TTL for slowly changing data (library table of contents, book metadata, lexicon). Default 12 hours. */
  referenceCacheTtlMs?: number;
  cacheMaxEntries?: number;
  /** Clock, for tests. */
  now?: () => Date;
}

type Json = any;

const enc = (s: string) => encodeURIComponent(s);
/** Sefaria accepts refs with spaces or underscores; dots and colons are part of the ref syntax. */
const refPath = (ref: string) => enc(ref.trim()).replace(/%3A/gi, ":");
const tz = "Asia/Jerusalem";
const tidy = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim() : null);

export type Lang = "he" | "en";

export type SheetItem =
  | { kind: "ref"; ref: string; he_ref: string | null; he: string | null; en: string | null }
  | { kind: "bilingual_text"; he: string | null; en: string | null }
  | { kind: "text"; text: string }
  | { kind: "comment"; text: string }
  | { kind: "media"; url: string; caption: string | null };

export interface Manuscript {
  slug: string;
  title: string;
  he_title: string | null;
  description: string | null;
  he_description: string | null;
  source_url: string | null;
  page_count: number;
}

export interface ManuscriptPage {
  manuscript_slug: string;
  title: string;
  page_id: string | null;
  anchor_ref: string | null;
  matched_refs: string[];
  matched_ref_count: number;
  image_url: string | null;
  thumbnail_url: string | null;
}

export interface TextVersion {
  language: Lang;
  version_title: string;
  license: string | null;
  source_url: string | null;
  segments: { n: number | null; text: string }[];
  text: string;
  truncated: boolean;
}

function cleanTitle(t: Json): { en: string | null; he: string | null } {
  return { en: typeof t?.en === "string" && t.en ? t.en : null, he: typeof t?.he === "string" && t.he ? t.he : null };
}

export class SefariaClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly userAgent: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly retryDelayMs: number;
  private readonly cache: TtlCache<Json>;
  private readonly referenceTtlMs: number;
  private readonly now: () => Date;

  constructor(options: SefariaClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.fetchFn = options.fetch ?? fetch;
    this.userAgent = options.userAgent ?? `sefaria-mcp/${VERSION} (+https://github.com/Shtibel1/sefaria-mcp)`;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.retries = options.retries ?? 2;
    this.retryDelayMs = options.retryDelayMs ?? 400;
    const ttl = options.cacheTtlMs ?? 10 * 60_000;
    this.cache = new TtlCache<Json>(ttl, options.cacheMaxEntries ?? 128);
    this.referenceTtlMs = ttl > 0 ? (options.referenceCacheTtlMs ?? 12 * 3600_000) : 0;
    this.now = options.now ?? (() => new Date());
  }

  // ---------------------------------------------------------------- transport

  private async fetchOnce(url: string, init: RequestInit): Promise<Json> {
    let res: Response;
    try {
      res = await this.fetchFn(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new SefariaApiError(timedOut ? `Sefaria did not answer within ${this.timeoutMs} ms` : `Could not reach Sefaria: ${(err as Error).message}`, undefined, true);
    }
    const body = await res.text();
    let parsed: Json = null;
    try {
      parsed = body ? JSON.parse(body) : null;
    } catch {
      /* not JSON */
    }
    if (res.ok) {
      if (parsed === null) throw new SefariaApiError("Sefaria returned a response that is not JSON", res.status, false);
      return parsed;
    }
    const detail = typeof parsed?.error === "string" ? parsed.error : body.slice(0, 200).replace(/\s+/g, " ").trim();
    throw new SefariaApiError(`Sefaria answered HTTP ${res.status}${detail ? `: ${detail}` : ""}`, res.status, res.status >= 500 || res.status === 429);
  }

  private async request(path: string, init: RequestInit = {}): Promise<Json> {
    const url = `${this.baseUrl}${path}`;
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      try {
        return await this.fetchOnce(url, { ...init, headers: { Accept: "application/json", "User-Agent": this.userAgent, ...(init.body ? { "Content-Type": "application/json" } : {}) } });
      } catch (err) {
        lastError = err;
        if (!(err instanceof SefariaApiError) || !err.retryable || attempt === this.retries) break;
        await new Promise((r) => setTimeout(r, this.retryDelayMs * (attempt + 1)));
      }
    }
    throw lastError;
  }

  private get(path: string, ttl?: number): Promise<Json> {
    return this.cache.getOrCreate(`GET ${path}`, () => this.request(path), ttl);
  }

  private post(path: string, body: unknown): Promise<Json> {
    const payload = JSON.stringify(body);
    return this.cache.getOrCreate(`POST ${path} ${payload}`, () => this.request(path, { method: "POST", body: payload }));
  }

  // -------------------------------------------------------------------- tools

  /** Resolve free text into a normalised reference, a book, a category or suggestions. */
  async resolveReference(query: string, limit = 8) {
    const q = query.trim();
    let r = await this.get(`/name/${enc(q)}?limit=${limit}`);
    if (!r.is_ref) {
      // The name service is case-sensitive about book titles: retry once with Title Case ('bava metzia 59b').
      const titled = q.replace(/(^|[\s(])([a-z])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase());
      if (titled !== q) {
        const retry = await this.get(`/name/${enc(titled)}?limit=${limit}`);
        if (retry.is_ref) r = retry;
      }
    }
    const completions: { title: string; type: string; key: string | string[] }[] = (r.completion_objects ?? []).map((c: Json) => ({ title: c.title, type: c.type, key: c.key }));
    return {
      query: q,
      is_ref: Boolean(r.is_ref),
      ref: r.is_ref ? (r.ref ?? null) : null,
      he_ref: r.is_ref ? (r.heRef ?? null) : null,
      url: r.is_ref && r.url ? `https://www.sefaria.org/${r.url}` : null,
      book: r.is_ref ? (r.book ?? null) : null,
      kind: r.is_ref ? (r.is_book ? "book" : r.is_segment ? "segment" : r.is_range ? "range" : r.is_section ? "section" : "ref") : null,
      sections: r.is_ref ? (r.sections ?? null) : null,
      suggestions: completions,
      hint: r.is_ref ? undefined : "Not a recognised reference. Try a book title plus location, e.g. 'Genesis 1:1', 'Berakhot 2a' or 'רש\"י על בראשית א:א'.",
    };
  }

  async getText(args: { ref: string; languages?: Lang[]; version_he?: string; version_en?: string; max_chars?: number }) {
    const langs = args.languages?.length ? [...new Set(args.languages)] : (["he", "en"] as Lang[]);
    const maxChars = args.max_chars ?? 6000;
    const versionParam = (lang: Lang, title?: string) => `version=${enc(title ? `${lang}|${title}` : lang === "he" ? "hebrew" : "english")}`;
    const params = langs.map((l) => versionParam(l, l === "he" ? args.version_he : args.version_en));
    const r = await this.get(`/v3/texts/${refPath(args.ref)}?${params.join("&")}`);
    const versions: TextVersion[] = [];
    const sections: string[] = (r.sections ?? []).map(String);
    for (const v of (r.versions ?? []) as Json[]) {
      const lang: Lang = v.language === "he" ? "he" : "en";
      const depth = depthOf(v.text);
      const flat = Array.isArray(v.text) && depth === 1;
      // For a flat range such as Genesis 1:3-5 the numbering starts at the last section; a whole chapter starts at 1.
      const firstNumber = flat && sections.length >= (r.textDepth ?? sections.length + 1) ? Number(sections[sections.length - 1]) : 1;
      const raw = flattenText(v.text).map(stripHtml);
      const segments: TextVersion["segments"] = [];
      let used = 0;
      let truncated = false;
      raw.forEach((text, i) => {
        if (!text) return;
        if (used >= maxChars) {
          truncated = true;
          return;
        }
        const room = maxChars - used;
        const t = clip(text, room);
        if (t.length < text.length) truncated = true;
        used += t.length;
        segments.push({ n: flat && Number.isFinite(firstNumber) ? firstNumber + i : null, text: t });
      });
      versions.push({
        language: lang,
        version_title: v.versionTitle,
        license: v.license ?? null,
        source_url: v.versionSource ?? null,
        segments,
        text: segments.map((s) => s.text).join("\n"),
        truncated,
      });
    }
    const missing = langs.filter((l) => !versions.some((v) => v.language === l));
    return {
      ref: r.ref,
      he_ref: r.heRef,
      book: r.book ?? null,
      he_book: r.heTitle ?? null,
      categories: r.categories ?? [],
      section_ref: r.sectionRef ?? null,
      previous: r.prev ?? null,
      next: r.next ?? null,
      versions,
      missing_languages: missing.length ? missing : undefined,
      note: versions.length === 0 ? "No text exists for this reference in the requested languages." : undefined,
      attribution: ATTRIBUTION,
    };
  }

  async listTextVersions(title: string) {
    const r = await this.get(`/texts/versions/${refPath(title)}`, this.referenceTtlMs);
    const versions = (Array.isArray(r) ? r : []).map((v: Json) => ({
      language: v.actualLanguage ?? v.language,
      version_title: v.versionTitle,
      short_title: v.shortVersionTitle || null,
      license: v.license ?? null,
      source_url: v.versionSource ?? null,
      digitized_by_sefaria: Boolean(v.digitizedBySefaria),
      notes: v.versionNotes ? clip(stripHtml(v.versionNotes), 400) : null,
    }));
    return { title, count: versions.length, versions, usage: "Pass a version_title as version_he / version_en of get_text.", attribution: ATTRIBUTION };
  }

  async searchTexts(args: { query: string; categories?: string[]; exact?: boolean; size?: number; offset?: number }) {
    const size = args.size ?? 10;
    const body = {
      query: args.query,
      type: "text",
      size,
      from: args.offset ?? 0,
      field: args.exact ? "exact" : "naive_lemmatizer",
      slop: 0,
      filters: args.categories?.length ? [args.categories.join("/")] : [],
      filter_fields: args.categories?.length ? ["path"] : [],
      sort_type: "relevance",
    };
    const r = await this.post("/search-wrapper", body);
    const total = typeof r.hits?.total === "number" ? r.hits.total : (r.hits?.total?.value ?? 0);
    const hits = ((r.hits?.hits ?? []) as Json[]).map((h) => {
      const id = String(h._id ?? "");
      const m = /^(.*?) \((.*)\s\[(he|en)\]\)$/s.exec(id);
      const snippets: string[] = Object.values(h.highlight ?? {}).flat() as string[];
      return {
        ref: m ? m[1] : id,
        version_title: m ? m[2] : null,
        language: m ? (m[3] as Lang) : null,
        snippet: snippets.length ? clip(highlightToMarkdown(snippets[0]), 500) : null,
        score: typeof h._score === "number" ? Math.round(h._score * 100) / 100 : null,
      };
    });
    return {
      query: args.query,
      mode: args.exact ? "exact" : "lemmatized (matches other forms of the same Hebrew/English word)",
      categories: args.categories ?? null,
      total,
      offset: args.offset ?? 0,
      returned: hits.length,
      has_more: (args.offset ?? 0) + hits.length < total,
      hits,
      tip: "Use get_text with a hit's ref (and its version_title) to read the full passage.",
    };
  }

  async getBookInfo(title: string) {
    const r = await this.get(`/v2/index/${refPath(title)}`, this.referenceTtlMs);
    const lengths: number[] | undefined = r.schema?.lengths;
    const range = (a: Json): string | null => (Array.isArray(a) && a.length ? (a.length === 1 || a[0] === a[1] ? String(a[0]) : `${a[0]} to ${a[1]}`) : null);
    return {
      title: r.title,
      he_title: r.heTitle ?? null,
      categories: r.categories ?? [],
      authors: ((r.authors ?? []) as Json[]).map((a) => cleanTitle(a)).filter((a) => a.en || a.he),
      description: r.enDesc ? clip(stripHtml(r.enDesc), 1200) : null,
      description_he: r.heDesc ? clip(stripHtml(r.heDesc), 1200) : null,
      composed: tidy(r.compDateString?.en) ?? range(r.compDate),
      composed_place: r.compPlaceString?.en ?? r.compPlace ?? null,
      published: tidy(r.pubDateString?.en) ?? range(r.pubDate),
      era: r.era ?? null,
      is_commentary: r.dependence === "Commentary" || undefined,
      base_texts: r.base_text_titles ? (r.base_text_titles as Json[]).map((b) => (typeof b === "string" ? b : b?.en)).filter(Boolean) : undefined,
      structure: {
        section_names: r.sectionNames ?? r.schema?.sectionNames ?? [],
        he_section_names: r.schema?.heSectionNames ?? undefined,
        depth: r.depth ?? r.schema?.depth ?? null,
        counts: lengths ?? undefined,
        alternate_structures: Object.keys(r.alts ?? {}),
        complex: r.schema?.nodes ? true : undefined,
        sub_nodes: r.schema?.nodes ? (r.schema.nodes as Json[]).slice(0, 60).map((n) => n.title || n.heTitle || n.key).filter(Boolean) : undefined,
      },
      title_variants: ((r.titleVariants ?? []) as string[]).slice(0, 20),
      he_title_variants: ((r.heTitleVariants ?? []) as string[]).slice(0, 20),
      url: `https://www.sefaria.org/${enc(String(r.title).replace(/ /g, "_"))}`,
    };
  }

  /** List what sits under a library category path, e.g. [] (top level), ["Tanakh"] or ["Talmud","Bavli","Seder Zeraim"]. */
  async browseLibrary(path: string[] = [], offset = 0, limit = 100) {
    const toc: Json[] = await this.get("/index", this.referenceTtlMs);
    let level: Json[] = toc;
    const walked: string[] = [];
    let node: Json | undefined;
    for (const wanted of path) {
      const key = wanted.trim().toLowerCase();
      node = level.find((c) => c.category && (String(c.category).toLowerCase() === key || String(c.heCategory ?? "") === wanted.trim()));
      if (!node) {
        const options = level.filter((c) => c.category).map((c) => c.category);
        throw new SefariaApiError(`No category '${wanted}' under /${walked.join("/")}. Available categories here: ${options.join(", ") || "(none, this level only has books)"}`);
      }
      walked.push(node.category);
      level = node.contents ?? [];
    }
    const items = level.map((c) =>
      c.category
        ? { type: "category" as const, name: c.category, he_name: c.heCategory ?? null, description: c.enShortDesc || undefined, items: Array.isArray(c.contents) ? c.contents.length : 0 }
        : { type: "book" as const, title: c.title, he_title: c.heTitle ?? null, description: c.enShortDesc || undefined, categories: c.categories ?? undefined },
    );
    const page = items.slice(offset, offset + limit);
    return {
      path: walked,
      description: node?.enDesc ? clip(stripHtml(node.enDesc), 600) : undefined,
      total: items.length,
      offset,
      returned: page.length,
      has_more: offset + page.length < items.length,
      items: page,
      tip: "Drill down by passing a category name appended to path; use get_book_info or get_text with a book title.",
    };
  }

  /** Texts linked to a ref (commentaries, midrash, halakhah, ...), optionally with their text. */
  async getConnections(args: { ref: string; category?: string; book?: string; with_text?: boolean; max_text_chars?: number; limit?: number; offset?: number }) {
    const withText = args.with_text ?? true;
    const maxText = args.max_text_chars ?? 500;
    const limit = args.limit ?? 15;
    const offset = args.offset ?? 0;
    const all: Json[] = await this.get(`/links/${refPath(args.ref)}?with_text=${withText ? 1 : 0}`);
    if (!Array.isArray(all)) throw new SefariaApiError(typeof (all as Json)?.error === "string" ? (all as Json).error : "Unexpected response from Sefaria");
    const cat = args.category?.toLowerCase();
    const book = args.book?.toLowerCase();
    const matching = all
      .filter((l) => !cat || String(l.category).toLowerCase() === cat)
      .filter((l) => !book || String(l.index_title).toLowerCase().includes(book) || String(l.collectiveTitle?.en ?? "").toLowerCase().includes(book));
    // Commentaries come in canonical order; keep it, but put segments with an English translation first only within equal category.
    const page = matching.slice(offset, offset + limit).map((l) => ({
      ref: l.ref,
      he_ref: l.sourceHeRef ?? null,
      book: l.index_title,
      author_title: cleanTitle(l.collectiveTitle),
      category: l.category,
      type: l.type || null,
      anchor_ref: l.anchorRef,
      ...(withText
        ? {
            he: l.he ? clip(stripHtml(flattenText(l.he).join(" ")), maxText) : null,
            en: l.text ? clip(stripHtml(flattenText(l.text).join(" ")), maxText) : null,
            he_license: l.heLicense ?? null,
            en_license: l.license ?? null,
            en_version_title: l.versionTitle ?? null,
          }
        : { has_english: Boolean(l.sourceHasEn) }),
    }));
    return {
      ref: args.ref,
      category: args.category ?? null,
      book: args.book ?? null,
      total: matching.length,
      offset,
      returned: page.length,
      has_more: offset + page.length < matching.length,
      connections: page,
      attribution: ATTRIBUTION,
    };
  }

  /** What is connected to a ref: counts per category and per book, topics and sheets. */
  async getConnectionSummary(ref: string, topBooks = 8) {
    const r = await this.get(`/related/${refPath(ref)}`);
    const links: Json[] = r.links ?? [];
    const byCategory = new Map<string, { count: number; books: Map<string, number> }>();
    for (const l of links) {
      const c = byCategory.get(l.category) ?? { count: 0, books: new Map() };
      c.count++;
      const name = l.collectiveTitle?.en || l.index_title;
      c.books.set(name, (c.books.get(name) ?? 0) + 1);
      byCategory.set(l.category, c);
    }
    const categories = [...byCategory.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .map(([category, c]) => ({
        category,
        count: c.count,
        top_books: [...c.books.entries()].sort((a, b) => b[1] - a[1]).slice(0, topBooks).map(([book, count]) => ({ book, count })),
      }));
    const topics = ((r.topics ?? []) as Json[]).slice(0, 25).map((t) => ({
      slug: t.topic,
      title: cleanTitle(t.title),
      description: t.descriptions?.en?.prompt || t.descriptions?.he?.prompt || undefined,
    }));
    return {
      ref,
      total_links: links.length,
      categories,
      topics,
      source_sheets: (r.sheets ?? []).length,
      manuscripts: (r.manuscripts ?? []).length,
      media: (r.media ?? []).length,
      tip: "Use get_connections with `category` (e.g. Commentary, Midrash, Halakhah) to read them and get_topic with a topic slug for background. Use get_manuscripts to view manuscript pages.",
    };
  }

  /** The Jewish learning calendar for a date: weekly parasha, haftarah, daf yomi, daily mishnah, Rambam ... */
  async getCalendar(args: { date?: string; israel?: boolean }) {
    const date = args.date ?? new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(this.now());
    const [y, m, d] = date.split("-").map(Number);
    const israel = args.israel ?? true;
    const r = await this.get(`/calendars?diaspora=${israel ? 0 : 1}&year=${y}&month=${m}&day=${d}&timezone=${enc(tz)}`);
    const items = ((r.calendar_items ?? []) as Json[]).map((i) => ({
      calendar: i.title?.en ?? null,
      he_calendar: i.title?.he ?? null,
      value: i.displayValue?.en ?? null,
      he_value: i.displayValue?.he ?? null,
      ref: i.ref ?? null,
      he_ref: i.heRef ?? null,
      aliyot: i.extraDetails?.aliyot ?? undefined,
      description: i.description?.en ? clip(stripHtml(i.description.en), 400) : undefined,
    }));
    return { date, location_rules: israel ? "Israel" : "Diaspora", count: items.length, items };
  }

  async findTopics(query: string, limit = 10) {
    const r = await this.get(`/name/${enc(query.trim())}?limit=${Math.max(limit * 3, 15)}&type=Topic`);
    const topics = ((r.completion_objects ?? []) as Json[])
      .filter((c) => c.type === "Topic" || c.type === "PersonTopic" || c.type === "AuthorTopic")
      .slice(0, limit)
      .map((c) => ({ slug: c.key as string, title: c.title as string, kind: c.type as string }));
    return { query, count: topics.length, topics, tip: "Pass a slug to get_topic for the description, related topics and key sources." };
  }

  async getTopic(slug: string, maxSources = 10, maxRelated = 12) {
    const [t, r] = await Promise.all([this.get(`/v2/topics/${enc(slug)}?with_links=1&with_refs=0`, this.referenceTtlMs), this.get(`/v2/topics/${enc(slug)}?with_links=0&with_refs=1`, this.referenceTtlMs)]);
    if (!t || !t.slug) throw new SefariaApiError(`No topic with slug '${slug}'. Find one with find_topics.`, 404);
    const related: { relation: string; slug: string }[] = [];
    for (const [relation, group] of Object.entries((t.links ?? {}) as Record<string, Json>)) {
      if (relation.includes("sheets")) continue;
      for (const l of (group.links ?? []) as Json[]) related.push({ relation, slug: l.topic });
    }
    const sources = (((r.refs ?? {}) as Json).about?.refs ?? ([] as Json[])) as Json[];
    return {
      slug: t.slug,
      title: cleanTitle({ en: t.primaryTitle?.en, he: t.primaryTitle?.he }),
      kind: t.subclass ?? "topic",
      aliases: ((t.titles ?? []) as Json[]).filter((x) => !x.primary).map((x) => x.text).slice(0, 12),
      description: t.description?.en ? clip(stripHtml(t.description.en.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")), 1500) : null,
      description_he: t.description?.he ? clip(stripHtml(t.description.he.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")), 1500) : null,
      wikipedia: t.properties?.enWikiLink?.value ?? undefined,
      source_count: t.numSources ?? null,
      related_topics: related.slice(0, maxRelated),
      key_sources: sources.slice(0, maxSources).map((s) => ({
        ref: s.ref,
        title: s.descriptions?.en?.title || undefined,
        summary: s.descriptions?.en?.prompt ? clip(s.descriptions.en.prompt, 300) : undefined,
      })),
      url: `https://www.sefaria.org/topics/${enc(slug)}`,
    };
  }

  async lookupWord(word: string, limit = 10) {
    const r = await this.get(`/words/${enc(word.trim())}`, this.referenceTtlMs);
    if (!Array.isArray(r)) throw new SefariaApiError(typeof r?.error === "string" ? r.error : "Unexpected response from Sefaria");
    const definitions = (senses: Json[] | undefined, depth = 0): string[] =>
      (senses ?? []).flatMap((s) => [
        ...(s.definition ? [`${s.number ? `${s.number}. ` : ""}${stripHtml(String(s.definition))}`] : []),
        ...(depth < 2 ? definitions(s.senses, depth + 1) : []),
      ]);
    const entries = r.slice(0, limit).map((e) => ({
      headword: e.headword,
      lexicon: e.parent_lexicon,
      part_of_speech: e.content?.morphology || undefined,
      definitions: definitions(e.content?.senses).slice(0, 12),
      strong_number: e.strong_number || undefined,
      transliteration: e.transliteration || undefined,
    }));
    return {
      word,
      total_entries: r.length,
      entries,
      note: r.length === 0 ? "No lexicon entry found. Try the unvocalised form, a root or the singular." : undefined,
    };
  }

  async searchSheets(args: { query: string; size?: number; offset?: number }) {
    const size = args.size ?? 10;
    const offset = args.offset ?? 0;
    const body = {
      query: args.query,
      type: "sheet",
      size,
      from: offset,
      field: "content",
      slop: 0,
      filters: [],
      filter_fields: [],
      source_proj: true,
    };
    const r = await this.post("/search-wrapper", body);
    const total = typeof r.hits?.total === "number" ? r.hits.total : (r.hits?.total?.value ?? 0);
    const hits = ((r.hits?.hits ?? []) as Json[]).map((h) => {
      const s = h._source ?? {};
      const id = Number(s.sheetId ?? h._id);
      const hi: string | undefined = h.highlight?.content?.[0];
      const snippet = hi
        ? clip(highlightToMarkdown(hi), 350)
        : s.content
          ? clip(stripHtml(String(s.content)), 350)
          : null;
      return {
        id: Number.isFinite(id) ? id : null,
        title: stripHtml(String(s.title ?? "")),
        author: tidy(s.owner_name),
        summary: s.summary ? clip(stripHtml(String(s.summary)), 300) : null,
        views: typeof s.views === "number" ? s.views : null,
        topics: ((s.topic_slugs ?? []) as string[]).filter(Boolean).slice(0, 10),
        collections: ((s.collections ?? []) as Json[])
          .map((c) => tidy(c?.name ?? c?.slug))
          .filter((x): x is string => Boolean(x)),
        date_published: s.datePublished ?? null,
        url: Number.isFinite(id) ? `https://www.sefaria.org/sheets/${id}` : null,
        snippet,
      };
    });
    return {
      query: args.query,
      total,
      offset,
      returned: hits.length,
      has_more: offset + hits.length < total,
      hits,
      tip: "Pass a sheet id to get_sheet to read its full sources, commentary and included references.",
      attribution: ATTRIBUTION,
    };
  }

  /** Public community-curated source sheets linked to a reference. Shares the cached /related response. */
  async getRelatedSheets(args: { ref: string; limit?: number; offset?: number; sort?: "relevance" | "views" }) {
    const limit = args.limit ?? 10;
    const offset = args.offset ?? 0;
    const sort = args.sort ?? "relevance";
    const r = await this.get(`/related/${refPath(args.ref)}`);
    const sheets = ((r.sheets ?? []) as Json[]).filter((s) => s.public !== false && s.status !== "unlisted");
    const ordered = [...sheets].sort((a, b) =>
      sort === "views" ? (b.views ?? 0) - (a.views ?? 0) : (b.combined_score ?? 0) - (a.combined_score ?? 0),
    );
    const page = ordered.slice(offset, offset + limit).map((s) => {
      const id = Number(s.id);
      const seenTopics = new Set<string>();
      const topics: { slug: string; en: string | null; he: string | null }[] = [];
      for (const t of (s.topics ?? []) as Json[]) {
        if (!t?.slug || seenTopics.has(t.slug)) continue;
        seenTopics.add(t.slug);
        topics.push({ slug: t.slug, en: tidy(t.en), he: tidy(t.he) });
        if (topics.length >= 10) break;
      }
      return {
        id: Number.isFinite(id) ? id : null,
        title: stripHtml(String(s.title ?? "")),
        author: tidy(s.ownerName),
        summary: s.summary ? clip(stripHtml(String(s.summary)), 300) : null,
        views: typeof s.views === "number" ? s.views : null,
        language: s.options?.language ?? null,
        topics,
        date_created: s.dateCreated ?? null,
        url: Number.isFinite(id) ? `https://www.sefaria.org/sheets/${id}` : null,
      };
    });
    return {
      ref: args.ref,
      sort,
      total: ordered.length,
      offset,
      returned: page.length,
      has_more: offset + page.length < ordered.length,
      sheets: page,
      tip: "Pass a sheet id to get_sheet to read its sources, commentary and references.",
      attribution: ATTRIBUTION,
    };
  }

  /** Read a Sefaria source sheet by its numeric ID. */
  async getSheet(args: { id: number; max_chars?: number; max_sources?: number }) {
    if (!Number.isInteger(args.id) || args.id <= 0) {
      throw new SefariaApiError(`Invalid sheet id '${args.id}'. Expected a positive integer.`, 400);
    }
    const maxChars = args.max_chars ?? 8000;
    const maxSources = args.max_sources ?? 30;
    const r = await this.get(`/sheets/${args.id}`);
    if (!r || typeof r.error === "string" || !r.id) {
      throw new SefariaApiError(typeof r?.error === "string" ? r.error : `No source sheet with id ${args.id}.`, 404);
    }
    const rawSources = (Array.isArray(r.sources) ? r.sources : []) as Json[];
    const normalized: SheetItem[] = [];
    for (const s of rawSources) {
      if (s.ref) {
        const he = s.text?.he ? stripHtml(flattenText(s.text.he).join(" ")) : null;
        const en = s.text?.en ? stripHtml(flattenText(s.text.en).join(" ")) : null;
        normalized.push({ kind: "ref", ref: String(s.ref), he_ref: tidy(s.heRef), he: he || null, en: en || null });
      } else if (s.outsideBiText) {
        const he = s.outsideBiText.he ? stripHtml(String(s.outsideBiText.he)) : null;
        const en = s.outsideBiText.en ? stripHtml(String(s.outsideBiText.en)) : null;
        if (he || en) normalized.push({ kind: "bilingual_text", he: he || null, en: en || null });
      } else if (s.outsideText) {
        const text = stripHtml(String(s.outsideText));
        if (text) normalized.push({ kind: "text", text });
      } else if (s.comment) {
        const text = stripHtml(String(s.comment));
        if (text) normalized.push({ kind: "comment", text });
      } else if (s.media) {
        const caption = s.caption?.en || s.caption?.he ? stripHtml(String(s.caption.en ?? s.caption.he)) : null;
        normalized.push({ kind: "media", url: String(s.media), caption: caption || null });
      }
    }

    const sources: SheetItem[] = [];
    let used = 0;
    let truncated = false;
    for (const item of normalized) {
      if (sources.length >= maxSources || used >= maxChars) {
        truncated = true;
        break;
      }
      const room = () => Math.max(0, maxChars - used);
      const take = (str: string | null): string | null => {
        if (!str) return null;
        const r0 = room();
        if (r0 <= 0) {
          truncated = true;
          return null;
        }
        const clipped = clip(str, r0);
        if (clipped.length < str.length) truncated = true;
        used += clipped.length;
        return clipped;
      };
      if (item.kind === "ref") {
        const he = take(item.he);
        const en = take(item.en);
        sources.push({ kind: "ref", ref: item.ref, he_ref: item.he_ref, he, en });
      } else if (item.kind === "bilingual_text") {
        const he = take(item.he);
        const en = take(item.en);
        if (he || en) sources.push({ kind: "bilingual_text", he, en });
      } else if (item.kind === "text" || item.kind === "comment") {
        const text = take(item.text);
        if (text) sources.push({ kind: item.kind, text });
      } else {
        sources.push(item);
      }
    }

    const seenTopics = new Set<string>();
    const topics: { slug: string; en: string | null; he: string | null }[] = [];
    for (const t of (r.topics ?? []) as Json[]) {
      if (!t?.slug || seenTopics.has(t.slug)) continue;
      seenTopics.add(t.slug);
      topics.push({ slug: t.slug, en: tidy(t.en), he: tidy(t.he) });
      if (topics.length >= 15) break;
    }

    const id = Number(r.id);
    return {
      id,
      title: stripHtml(String(r.title ?? "")),
      summary: r.summary ? clip(stripHtml(String(r.summary)), 500) : null,
      status: r.status ?? null,
      language: r.sheetLanguage ?? r.options?.language ?? null,
      views: typeof r.views === "number" ? r.views : null,
      date_created: r.dateCreated ?? null,
      date_modified: r.dateModified ?? null,
      topics,
      collections: ((r.collections ?? []) as Json[])
        .map((c) => ({ name: tidy(c?.name), slug: tidy(c?.slug) }))
        .filter((c) => c.name || c.slug),
      included_refs: ((r.includedRefs ?? []) as string[]).slice(0, 50),
      total_sources: normalized.length,
      returned_sources: sources.length,
      truncated,
      sources,
      url: `https://www.sefaria.org/sheets/${id}`,
      attribution: ATTRIBUTION,
    };
  }

  /** Digitized manuscript pages and early printed editions for a reference. */
  async getManuscripts(args: { ref: string; manuscript?: string; limit?: number; offset?: number }) {
    const limit = args.limit ?? 10;
    const offset = args.offset ?? 0;
    let ref = args.ref.trim();
    if (!ref) throw new SefariaApiError("A reference is required, e.g. 'Genesis 1:1'.", 400);
    const fetchPages = (r: string) => this.get(`/manuscripts/${refPath(r)}`, this.referenceTtlMs);
    let r = await fetchPages(ref);
    if (r && !Array.isArray(r) && typeof r.error === "string") {
      const originalError: string = r.error;
      // The manuscripts endpoint is case-sensitive; fall back to Sefaria's name service.
      if (/unrecognized reference/i.test(originalError)) {
        const resolved = await this.resolveReference(ref, 1);
        if (resolved.is_ref && typeof resolved.ref === "string" && resolved.ref !== ref) {
          ref = resolved.ref;
          r = await fetchPages(ref);
        }
      }
      if (!Array.isArray(r)) {
        const error = typeof r?.error === "string" ? r.error : originalError;
        throw new SefariaApiError(`${error}: '${args.ref}'. Use resolve_reference to find a canonical reference.`, 404);
      }
    }
    if (!Array.isArray(r)) throw new SefariaApiError("Unexpected response from Sefaria");

    const url = (v: unknown): string | null => {
      if (typeof v !== "string" || !v.trim()) return null;
      try {
        const u = new URL(v.trim());
        return u.protocol === "https:" || u.protocol === "http:" ? v.trim() : null;
      } catch {
        return null;
      }
    };
    const clean = (v: unknown): string | null => (typeof v === "string" && v.trim() ? clip(stripHtml(v), 800) : null);

    const manuscripts = new Map<string, Manuscript>();
    const allPages: ManuscriptPage[] = [];
    const seen = new Set<string>();
    for (const p of r as Json[]) {
      if (!p || typeof p !== "object") continue;
      const m = p.manuscript ?? {};
      const slug = tidy(p.manuscript_slug) ?? tidy(m.slug);
      if (!slug) continue;
      const title = tidy(m.title) ?? slug;
      if (!manuscripts.has(slug)) {
        manuscripts.set(slug, {
          slug,
          title,
          he_title: tidy(m.he_title),
          description: clean(m.description),
          he_description: clean(m.he_description),
          source_url: url(m.source),
          page_count: 0,
        });
      }
      const pageId = tidy(p.page_id);
      const anchor = tidy(p.anchorRef);
      const image = url(p.image_url);
      const key = JSON.stringify([slug, pageId, image]);
      if (seen.has(key)) continue;
      seen.add(key);
      const matched = [...new Set(((Array.isArray(p.anchorRefExpanded) ? p.anchorRefExpanded : []) as unknown[]).filter((x): x is string => typeof x === "string" && x.length > 0))];
      manuscripts.get(slug)!.page_count++;
      allPages.push({
        manuscript_slug: slug,
        title,
        page_id: pageId,
        anchor_ref: anchor,
        matched_refs: matched.slice(0, 20),
        matched_ref_count: matched.length,
        image_url: image,
        thumbnail_url: url(p.thumbnail_url),
      });
    }

    const filter = args.manuscript?.trim().toLowerCase() || null;
    const available = [...manuscripts.values()].filter((m) => m.page_count > 0);
    const selected = new Set(
      available
        .filter((m) => !filter || [m.slug, m.title, m.he_title ?? ""].some((v) => v.toLowerCase().includes(filter)))
        .map((m) => m.slug),
    );
    const matching = allPages.filter((p) => selected.has(p.manuscript_slug));
    const pages = matching.slice(offset, offset + limit);
    return {
      ref,
      manuscript: args.manuscript?.trim() || null,
      // Always list every manuscript so a failed filter still shows the available choices.
      manuscripts: available,
      total: matching.length,
      offset,
      returned: pages.length,
      has_more: offset + pages.length < matching.length,
      pages,
      note:
        allPages.length === 0
          ? "Sefaria has no digitized manuscript pages for this reference."
          : matching.length === 0
            ? `No manuscript matches '${args.manuscript}'. Available manuscripts: ${available.map((m) => m.title).join("; ")}.`
            : undefined,
      tip: "Open image_url or thumbnail_url to view a page; use get_text with the reference to read the digital text. These pages also include early printed editions.",
      attribution:
        "Source: Sefaria (https://www.sefaria.org). Manuscript images belong to their holding institutions; see each manuscript's source_url and description for attribution.",
    };
  }
}
