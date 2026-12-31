import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { SefariaClient, type SefariaClientOptions } from "./lib/sefaria.js";
import { registerPrompts } from "./prompts.js";
import { VERSION } from "./version.js";

const json = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  structuredContent: value as Record<string, unknown>,
});

const fail = (err: unknown) => ({
  isError: true,
  content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
});

function safe<A>(fn: (args: A) => unknown | Promise<unknown>) {
  return async (args: A) => {
    try {
      return json(await fn(args));
    } catch (err) {
      return fail(err);
    }
  };
}

const ref = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe("Sefaria reference in English or Hebrew, e.g. 'Genesis 1:1-5', 'Berakhot 2a', 'Rashi on Exodus 3:14', 'Mishnah Avot 1:1', 'בראשית א:א'");
const lang = z.enum(["he", "en"]);
const limit = (def: number, max: number) => z.number().int().min(1).max(max).optional().describe(`Max results, 1-${max} (default ${def})`);
const offset = z.number().int().min(0).max(10_000).optional().describe("Skip this many results (paging)");

const resource = (uri: URL, value: unknown) => ({
  contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(value, null, 2) }],
});

const idParam = (value: string | string[]): string => {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) throw new Error("Missing id");
  return decodeURIComponent(raw);
};

/**
 * Build the MCP server. Pass client options, or an existing SefariaClient to share
 * its response cache across server instances (the stateless HTTP transport does this).
 */
export function createServer(options: SefariaClientOptions | SefariaClient = {}): McpServer {
  const server = new McpServer({ name: "sefaria-mcp", version: VERSION });
  const sefaria = options instanceof SefariaClient ? options : new SefariaClient(options);

  server.registerTool(
    "resolve_reference",
    {
      title: "Resolve a reference or name",
      description:
        "Turn free text into a canonical Sefaria reference. Understands English and Hebrew book names, abbreviations and transliterations ('Bereshit 1', 'Bava Metzia 59b', 'רש\"י על שמות ג:יד'). Returns the normalised ref, its Hebrew form, whether it is a book / section / segment / range, and autocomplete suggestions (books, categories, topics) when the text is not a ref. Use it before get_text when unsure about a title.",
      inputSchema: { query: z.string().trim().min(1).max(200).describe("Text to resolve, e.g. 'gen 1 1' or 'ברכות ב'"), limit: limit(8, 25) },
    },
    safe((a: { query: string; limit?: number }) => sefaria.resolveReference(a.query, a.limit)),
  );

  server.registerTool(
    "get_text",
    {
      title: "Read a text",
      description:
        "Read a passage from the Sefaria library in Hebrew, English or both: a verse, a range, a chapter, a Talmud daf, a Rashi comment. Returns clean plain text split into numbered segments (footnotes and HTML removed, niqqud kept), the exact version title and its license, plus the previous/next section for continued reading. Long passages are cut at max_chars.",
      inputSchema: {
        ref,
        languages: z.array(lang).min(1).max(2).optional().describe("Languages to return (default both: ['he','en'])"),
        version_he: z.string().trim().min(1).max(200).optional().describe("Exact Hebrew version title (see list_text_versions); default: Sefaria's primary Hebrew version"),
        version_en: z.string().trim().min(1).max(200).optional().describe("Exact English version title (see list_text_versions); default: Sefaria's primary English version"),
        max_chars: z.number().int().min(200).max(50_000).optional().describe("Max characters per language version (default 6000)"),
      },
    },
    safe((a: { ref: string; languages?: ("he" | "en")[]; version_he?: string; version_en?: string; max_chars?: number }) => sefaria.getText(a)),
  );

  server.registerTool(
    "list_text_versions",
    {
      title: "Versions of a text",
      description: "All Hebrew and English versions (editions / translations) Sefaria has for a book, with license and source. Use the version_title with get_text. Licenses differ per version: e.g. CC0, CC-BY, CC-BY-SA, CC-BY-NC, Public Domain.",
      inputSchema: { title: z.string().trim().min(1).max(200).describe("Book title, e.g. 'Genesis', 'Berakhot', 'Rashi on Genesis'") },
    },
    safe((a: { title: string }) => sefaria.listTextVersions(a.title)),
  );

  server.registerTool(
    "search_texts",
    {
      title: "Full-text search",
      description:
        "Full-text search over the whole Sefaria library (Tanakh, Talmud, Midrash, Halakhah, Kabbalah, Chasidut, ...), in Hebrew or English. By default the search is lemmatised, so inflected forms match (שמע finds שמעו). Set exact=true for a literal match, and categories (e.g. ['Talmud','Bavli'] or ['Tanakh','Torah']) to narrow to a part of the library. Returns refs, the matching edition and a highlighted snippet.",
      inputSchema: {
        query: z.string().trim().min(1).max(300).describe("Hebrew or English words; several words must all appear nearby"),
        categories: z.array(z.string().trim().min(1).max(60)).max(5).optional().describe("Library category path, e.g. ['Tanakh','Torah'] (see browse_library)"),
        exact: z.boolean().optional().describe("Literal, non-lemmatised matching (default false)"),
        size: limit(10, 30),
        offset,
      },
    },
    safe((a: { query: string; categories?: string[]; exact?: boolean; size?: number; offset?: number }) => sefaria.searchTexts(a)),
  );

  server.registerTool(
    "get_book_info",
    {
      title: "Book metadata",
      description: "Metadata of one book: Hebrew title, category path, author(s), description, composition and publication data, structure (chapters/verses/dapim counts, section names, alternate structures such as parashot) and title variants.",
      inputSchema: { title: z.string().trim().min(1).max(200).describe("Exact or common book title, e.g. 'Genesis', 'Mishnah Avot', 'Guide for the Perplexed'") },
    },
    safe((a: { title: string }) => sefaria.getBookInfo(a.title)),
  );

  server.registerTool(
    "browse_library",
    {
      title: "Browse the library",
      description: "Walk Sefaria's table of contents. With no path it lists the top-level categories (Tanakh, Mishnah, Talmud, Midrash, Halakhah, Kabbalah, ...); pass a path such as ['Talmud','Bavli','Seder Moed'] to list the sub-categories and books there.",
      inputSchema: {
        path: z.array(z.string().trim().min(1).max(80)).max(8).optional().describe("Category path from the top, English or Hebrew names"),
        limit: limit(100, 300),
        offset,
      },
    },
    safe((a: { path?: string[]; limit?: number; offset?: number }) => sefaria.browseLibrary(a.path ?? [], a.offset ?? 0, a.limit ?? 100)),
  );

  server.registerTool(
    "get_connections",
    {
      title: "Connected texts and commentaries",
      description:
        "Texts that Sefaria links to a reference: commentaries (Rashi, Ramban, Ibn Ezra...), Targum, Midrash, Talmud, Halakhah, Kabbalah, Chasidut and more, with the linked text in Hebrew and English. Filter by `category` (Commentary, Midrash, Talmud, Halakhah, Targum, Kabbalah, Chasidut, Jewish Thought, ...) and/or `book` (substring, e.g. 'Rashi'). Start with get_connection_summary to see what exists.",
      inputSchema: {
        ref,
        category: z.string().trim().min(1).max(60).optional().describe("Link category, e.g. 'Commentary' or 'Midrash'"),
        book: z.string().trim().min(1).max(100).optional().describe("Substring of the linked book or author, e.g. 'Rashi', 'Ramban'"),
        with_text: z.boolean().optional().describe("Include the linked text (default true)"),
        max_text_chars: z.number().int().min(50).max(5000).optional().describe("Clip each linked text to this many characters (default 500)"),
        limit: limit(15, 50),
        offset,
      },
    },
    safe((a: { ref: string; category?: string; book?: string; with_text?: boolean; max_text_chars?: number; limit?: number; offset?: number }) => sefaria.getConnections(a)),
  );

  server.registerTool(
    "get_connection_summary",
    {
      title: "What is connected to a reference",
      description: "Overview of everything linked to a reference: number of links per category with the most prolific books in each, related topics (with descriptions), and counts of source sheets, manuscripts and media. A good first call before get_connections.",
      inputSchema: { ref, top_books: z.number().int().min(1).max(25).optional().describe("Books to list per category (default 8)") },
    },
    safe((a: { ref: string; top_books?: number }) => sefaria.getConnectionSummary(a.ref, a.top_books)),
  );

  server.registerTool(
    "get_calendar",
    {
      title: "Jewish learning calendar",
      description: "Daily and weekly learning schedule for a date: the weekly Torah portion (parasha) with its aliyot, haftarah, Daf Yomi, Daily Mishnah, Daily Rambam, Halakhah Yomit, Tanakh Yomi, Yerushalmi Yomi, 929, Tanya Yomi and more, each with a text reference you can open with get_text. Defaults to today in Israel and Israeli holiday/Torah-reading rules.",
      inputSchema: {
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD").optional().describe("Date as YYYY-MM-DD (default: today, Asia/Jerusalem)"),
        israel: z.boolean().optional().describe("Use Israel's calendar rules (default true); false for the Diaspora"),
      },
    },
    safe((a: { date?: string; israel?: boolean }) => sefaria.getCalendar(a)),
  );

  server.registerTool(
    "find_topics",
    {
      title: "Find topics",
      description: "Search Sefaria's topics (people, places, concepts, holidays, authors) by name in English or Hebrew, e.g. 'moses', 'שבת', 'Maimonides'. Returns slugs for get_topic.",
      inputSchema: { query: z.string().trim().min(1).max(100).describe("Topic name or prefix"), limit: limit(10, 30) },
    },
    safe((a: { query: string; limit?: number }) => sefaria.findTopics(a.query, a.limit)),
  );

  server.registerTool(
    "get_topic",
    {
      title: "Topic details",
      description: "A topic page: names in Hebrew and English, a description, related topics grouped by relation type (is-a, related-to, sibling-of ...) and the key source passages about it with short summaries.",
      inputSchema: {
        slug: z.string().trim().regex(/^[\w\-.']+$/, "a topic slug such as 'moses' (see find_topics)").max(120),
        max_sources: limit(10, 50),
        max_related: limit(12, 50),
      },
    },
    safe((a: { slug: string; max_sources?: number; max_related?: number }) => sefaria.getTopic(a.slug, a.max_sources, a.max_related)),
  );

  server.registerTool(
    "lookup_word",
    {
      title: "Hebrew / Aramaic lexicon",
      description: "Look up a Hebrew or Aramaic word in Sefaria's lexicons (BDB, Klein, Jastrow and others): headwords, part of speech and English definitions. Works with or without niqqud.",
      inputSchema: { word: z.string().trim().min(1).max(60).describe("A Hebrew/Aramaic word, e.g. 'שלום' or 'בָּרָא'"), limit: limit(10, 30) },
    },
    safe((a: { word: string; limit?: number }) => sefaria.lookupWord(a.word, a.limit)),
  );


  server.registerTool(
    "search_sheets",
    {
      title: "Search source sheets",
      description:
        "Full-text search across Sefaria's community-curated source sheets (study guides, parasha sheets, essays and thematic source collections). Returns sheet id, title, author, views, topics and a highlighted snippet.",
      inputSchema: {
        query: z.string().trim().min(1).max(200).describe("Search words or phrase in English or Hebrew, e.g. 'tikkun olam' or 'אהבת חינם'"),
        size: limit(10, 30).describe("Results per page (default 10, max 30)"),
        offset,
      },
    },
    safe((a: { query: string; size?: number; offset?: number }) => sefaria.searchSheets(a)),
  );

  server.registerTool(
    "get_related_sheets",
    {
      title: "Get related source sheets",
      description:
        "List public Sefaria source sheets linked to a reference, sorted by relevance or view count. Use get_sheet with a returned id to read a sheet's full contents.",
      inputSchema: {
        ref,
        sort: z.enum(["relevance", "views"]).optional().describe("Sort order: 'relevance' (default) or 'views'"),
        limit: limit(10, 50),
        offset,
      },
    },
    safe((a: { ref: string; sort?: "relevance" | "views"; limit?: number; offset?: number }) => sefaria.getRelatedSheets(a)),
  );

  server.registerTool(
    "get_sheet",
    {
      title: "Get source sheet",
      description:
        "Read a Sefaria source sheet by its numeric ID: title, summary, topics, collections, included references, and cleaned source items (cited texts, bilingual excerpts, essays, comments and media links).",
      inputSchema: {
        id: z.number().int().positive().describe("Numeric Sefaria sheet ID, e.g. 434545"),
        max_chars: z.number().int().min(200).max(40_000).optional().describe("Character cap across returned source items (default 8000)"),
        max_sources: z.number().int().min(1).max(100).optional().describe("Maximum number of source items to return (default 30)"),
      },
    },
    safe((a: { id: number; max_chars?: number; max_sources?: number }) => sefaria.getSheet(a)),
  );

  server.registerTool(
    "get_manuscripts",
    {
      title: "Get manuscript pages",
      description:
        "Find digitized manuscript pages and early printed editions (Leningrad Codex, Kaufmann Manuscript, Munich 95, Vilna printings…) for a reference. Returns each manuscript's English and Hebrew title, description and source institution, plus pageable full-size and thumbnail image links and the passages on each page. Filter by manuscript name in English or Hebrew.",
      inputSchema: {
        ref,
        manuscript: z.string().trim().min(1).max(200).optional().describe("Only pages of manuscripts whose slug, English title or Hebrew title contains this text, e.g. 'Kaufmann', 'Leningrad', 'מינכן'"),
        limit: limit(10, 50),
        offset,
      },
    },
    safe((a: { ref: string; manuscript?: string; limit?: number; offset?: number }) => sefaria.getManuscripts(a)),
  );

  server.registerResource(
    "manuscripts",
    new ResourceTemplate("sefaria://manuscripts/{ref}", { list: undefined }),
    { title: "Manuscript pages", description: "Digitized manuscript pages by (URL-encoded) reference (same as get_manuscripts).", mimeType: "application/json" },
    async (uri, { ref: r }) => resource(uri, await sefaria.getManuscripts({ ref: idParam(r) })),
  );

  server.registerResource(
    "text",
    new ResourceTemplate("sefaria://text/{ref}", { list: undefined }),
    { title: "Text passage", description: "A passage in Hebrew and English by (URL-encoded) reference (same as get_text).", mimeType: "application/json" },
    async (uri, { ref: r }) => resource(uri, await sefaria.getText({ ref: idParam(r) })),
  );

  server.registerResource(
    "book",
    new ResourceTemplate("sefaria://book/{title}", { list: undefined }),
    { title: "Book metadata", description: "Metadata and structure of a book by (URL-encoded) title (same as get_book_info).", mimeType: "application/json" },
    async (uri, { title }) => resource(uri, await sefaria.getBookInfo(idParam(title))),
  );

  server.registerResource(
    "topic",
    new ResourceTemplate("sefaria://topic/{slug}", { list: undefined }),
    { title: "Topic", description: "A topic page by slug (same as get_topic).", mimeType: "application/json" },
    async (uri, { slug }) => resource(uri, await sefaria.getTopic(idParam(slug))),
  );


  server.registerResource(
    "sheet",
    new ResourceTemplate("sefaria://sheet/{id}", { list: undefined }),
    { title: "Source sheet", description: "A Sefaria source sheet by numeric ID (same as get_sheet).", mimeType: "application/json" },
    async (uri, { id }) => resource(uri, await sefaria.getSheet({ id: Number(idParam(id)) })),
  );

  server.registerResource(
    "library",
    "sefaria://library",
    { title: "Library top level", description: "Top-level categories of the Sefaria library (same as browse_library with no path).", mimeType: "application/json" },
    async (uri) => resource(uri, await sefaria.browseLibrary([])),
  );

  server.registerResource(
    "calendar-today",
    "sefaria://calendar/today",
    { title: "Today's learning calendar", description: "Parasha, Daf Yomi and the other daily learning cycles for today in Israel (same as get_calendar).", mimeType: "application/json" },
    async (uri) => resource(uri, await sefaria.getCalendar({})),
  );

  registerPrompts(server, sefaria);

  return server;
}
