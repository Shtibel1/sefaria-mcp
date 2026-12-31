<div align="center">

<img src=".github/banner.svg" alt="sefaria-mcp" width="100%"/>

[![CI](https://github.com/Shtibel1/sefaria-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Shtibel1/sefaria-mcp/actions/workflows/ci.yml)
[![version](https://img.shields.io/github/package-json/v/Shtibel1/sefaria-mcp?color=818cf8)](package.json)
[![license](https://img.shields.io/github/license/Shtibel1/sefaria-mcp?color=34d399)](LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
[![MCP](https://img.shields.io/badge/Model_Context_Protocol-server-4f46e5)](https://modelcontextprotocol.io)
![Data](https://img.shields.io/badge/data-Sefaria-312e81)

**The Jewish library for any MCP client: read Tanakh, Talmud, Mishnah, Midrash and thousands of commentaries in Hebrew and English, search them in full text, follow cross-references, look up words and topics, and see today's parasha and Daf Yomi.**

</div>

<p align="center"><a href="#quick-start">Quick start</a> · <a href="#tools">Tools</a> · <a href="#live-example">Live example</a> · <a href="#architecture">Architecture</a> · <a href="#roadmap">Roadmap</a></p>

A [Model Context Protocol](https://modelcontextprotocol.io) server that gives AI agents the open library of [Sefaria](https://www.sefaria.org): the Hebrew Bible with Rashi, Ramban, Ibn Ezra and hundreds of other commentators, the Babylonian and Jerusalem Talmud, Mishnah, Midrash, Halakhah (Mishneh Torah, Shulchan Arukh), Kabbalah, Chasidut, Musar and liturgy — in the original Hebrew/Aramaic and in English translation.

It talks directly to Sefaria's free, public REST API (`www.sefaria.org/api`): no API key, no scraping. The server turns Sefaria's HTML-flavoured, deeply nested JSON into clean, numbered plain text with the exact edition and **license of every version**, resolves messy references (`bava metzia 59b`, `Bereshit 1`, `רש"י על שמות ג:יד`), and bundles the multi-call lookups (a chapter with its commentaries, what is linked to a verse, a topic with its key sources) into single tools.

Part of a small family of Israeli MCP servers: [knesset-mcp](https://github.com/Shtibel1/knesset-mcp) (the Knesset's open parliamentary data), [cbs-mcp](https://github.com/Shtibel1/cbs-mcp) (Central Bureau of Statistics price indices), [boi-mcp](https://github.com/Shtibel1/boi-mcp) (Bank of Israel exchange rates and interest rate), [il-opendata-mcp](https://github.com/Shtibel1/il-opendata-mcp) (data.gov.il datasets) and [hebrew-il-mcp](https://github.com/Shtibel1/hebrew-il-mcp) (ID, phone, VAT, IBAN validators and the Hebrew calendar).

## Tools

| Tool | What it does |
| --- | --- |
| `resolve_reference` | Turn free text into a canonical reference: English or Hebrew titles, abbreviations and transliterations (`gen 1 1`, `bava metzia 59b`, `ברכות ב`). Returns the normalised ref, whether it is a book / section / segment / range, and autocomplete suggestions (books, categories, topics) when it is not a ref. |
| `get_text` | Read a verse, a range, a chapter, a Talmud daf or a Rashi comment in Hebrew, English or both. Clean numbered segments (footnotes and HTML removed, niqqud kept), the version title and **license**, previous/next section, `max_chars` cut-off. Pick editions with `version_he` / `version_en`. |
| `list_text_versions` | Every Hebrew and English edition or translation of a book with license, source and notes. |
| `search_texts` | Full-text search over the whole library in Hebrew or English. Lemmatised by default (שמע also finds שמעו), `exact` for literal matches, `categories` (`["Talmud","Bavli"]`) to narrow. Returns ref, edition, language and a highlighted snippet; pageable. |
| `get_book_info` | A book's Hebrew title, category path, authors, description, composition and publication data, structure (chapters, verses, dapim, alternate structures such as parashot) and title variants. |
| `browse_library` | Walk the table of contents: top-level categories, then any category path down to the books. |
| `get_connections` | The texts Sefaria links to a reference — commentaries, Targum, Midrash, Talmud, Halakhah, Kabbalah, Chasidut… — with Hebrew and English text, filterable by `category` and `book` (`Rashi`), clipped and pageable. |
| `get_connection_summary` | What is connected to a reference: links per category with the most prolific books, related topics with descriptions, and counts of source sheets, manuscripts and media. |
| `get_calendar` | The learning calendar for a date: weekly parasha with its aliyot, haftarah, Daf Yomi, Daily Mishnah, Daily Rambam, Halakhah Yomit, Tanakh Yomi, 929, Tanya Yomi and more, each with a ref for `get_text`. Israel or Diaspora rules; defaults to today in Israel. |
| `find_topics` | Search topics (people, places, concepts, holidays, authors) by name in English or Hebrew. |
| `get_topic` | A topic page: names, description, related topics by relation type and the key source passages about it. |
| `lookup_word` | Hebrew/Aramaic lexicon entries (BDB, Klein, Jastrow…) with part of speech and numbered English definitions; works with or without niqqud. |
| `search_sheets` | Full-text search across Sefaria's community-curated source sheets (study guides, parasha sheets, essays and thematic collections) with highlighted snippets. |
| `get_related_sheets` | Public source sheets linked to a reference, sorted by relevance or view count. |
| `get_sheet` | Read a source sheet by numeric ID: metadata, topics, included references and cleaned source items (cited texts, bilingual excerpts, essays, comments, media) clipped to `max_chars`. |
| `get_manuscripts` | Digitized manuscript pages and early printed editions for a reference (Leningrad Codex, Kaufmann, Munich 95, Vilna printings…): bilingual manuscript details, source institution, full-size and thumbnail image links, and the passages on each page. Filter with `manuscript` (English or Hebrew) and page through results. |

### Resources

| URI | Content |
| --- | --- |
| `sefaria://library` | Top-level categories of the library (same as `browse_library`) |
| `sefaria://calendar/today` | Today's learning calendar in Israel (same as `get_calendar`) |
| `sefaria://text/{ref}` | A passage in Hebrew and English by URL-encoded reference (same as `get_text`) |
| `sefaria://book/{title}` | A book's metadata and structure (same as `get_book_info`) |
| `sefaria://topic/{slug}` | A topic page (same as `get_topic`) |
| `sefaria://sheet/{id}` | A source sheet by numeric ID (same as `get_sheet`) |
| `sefaria://manuscripts/{ref}` | Digitized manuscript pages by URL-encoded reference (same as `get_manuscripts`) |

### Prompts

Ready-made study workflows (MCP prompts) that chain the tools. Clients such as Claude Desktop show them as slash commands; arguments autocomplete.

| Prompt | Arguments | What it sets up |
| --- | --- | --- |
| `study_passage` | `ref`, `focus` (overview, plain-meaning, commentaries, halakha, hebrew-language), `answer_language` | Read the passage, check what links to it, then explain it from the chosen angle with cited sources |
| `daily_learning` | `cycle` (Daf Yomi, Parashat Hashavua, Daily Rambam, Halakhah Yomit, 929, ...), `date`, `location` | Fetches the calendar **when the prompt is requested**, so the message already holds that day's portion, its Sefaria reference and the parasha's aliyot. Partial and Hebrew cycle names match (`rambam`, `דף יומי`) |
| `explore_topic` | `topic`, `sources` | Find the topic, read its key sources and give a sourced overview from Tanakh to later authorities |
| `word_study` | `word` | Lexicon entries, the root, and characteristic uses in Tanakh and rabbinic texts |

Every tool returns human-readable JSON text and `structuredContent`. Bad input (unknown book, chapter out of range, unknown category or topic, malformed date) produces an MCP `isError` result with a clear message instead of crashing the session, and arguments are validated with zod before any request is made.

## Quick start

### Claude Desktop / Cursor / any MCP client

```json
{
  "mcpServers": {
    "sefaria": {
      "command": "npx",
      "args": ["-y", "github:Shtibel1/sefaria-mcp"]
    }
  }
}
```

Claude Desktop: put this in `claude_desktop_config.json`. Cursor: `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project).

### Claude Code

```bash
claude mcp add sefaria -- npx -y github:Shtibel1/sefaria-mcp
```

Or from a local clone:

```bash
npm install && npm run build
node dist/cli.js   # speaks MCP over stdio
```

Then ask your agent things like:

- "What is this week's parasha? Show me the first aliyah in Hebrew and English, and what Rashi says on its first verse."
- "מה הדף היומי היום? תביא לי את הדף בארמית ותסביר את הסוגיה."
- "Find every place in the Talmud that discusses 'love your neighbor' and summarise the three most relevant."
- "Compare Rashi, Ramban and Ibn Ezra on Genesis 1:1."
- "What does the word שלום mean in the different lexicons?"
- "איפה מופיע 'ואהבת לרעך כמוך' במדרש ובחסידות?"
- "Who is Maimonides, and which passages does Sefaria list as key sources about him?"

### Hosted: Streamable HTTP

```bash
npx -y github:Shtibel1/sefaria-mcp --http --port 3000
# → sefaria-mcp listening on http://127.0.0.1:3000/mcp
curl http://127.0.0.1:3000/healthz   # {"status":"ok","name":"sefaria-mcp","version":"0.4.0"}
```

```json
{ "mcpServers": { "sefaria": { "url": "http://127.0.0.1:3000/mcp" } } }
```

| Flag | Env | Default | Notes |
| --- | --- | --- | --- |
| `--http` | | off | Serve [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http) instead of stdio |
| `--port` | `PORT` | `3000` | |
| `--host` | `HOST` | `127.0.0.1` | Binds to loopback by default; use `0.0.0.0` inside a container |
| `--allowed-origin` | `ALLOWED_ORIGINS` | none | Repeatable flag, or a comma-separated env var. Browser requests from any other `Origin` get `403` (DNS-rebinding protection); non-browser clients without `Origin` are always allowed |
| `--cache-ttl` | `SEFARIA_CACHE_TTL` | `600` | Seconds to cache API responses; the table of contents, book metadata, topics and lexicon are kept 12 hours. `0` disables caching |
| `--version` | | | Print the version and exit |

The HTTP mode is **stateless**: every `POST /mcp` gets a fresh server and transport (sharing one cached client), there are no session ids, and `GET`/`DELETE /mcp` return `405`, so instances can sit behind any load balancer. Bodies over 1 MB get `413`, malformed JSON gets `400`.

### Docker

```bash
docker build -t sefaria-mcp .
docker run --rm -p 3000:3000 -e ALLOWED_ORIGINS=https://app.example sefaria-mcp
```

The image runs as the unprivileged `node` user and has a `/healthz` health check.

### As a library

```ts
import { SefariaClient } from "sefaria-mcp";

const sefaria = new SefariaClient({ cacheTtlMs: 60_000 });
const today = await sefaria.getCalendar({});            // parasha, daf yomi, ...
const verse = await sefaria.getText({ ref: "Genesis 1:1", languages: ["he"] });
const hits = await sefaria.searchTexts({ query: "ואהבת לרעך כמוך", categories: ["Midrash"] });
```

## Live example

`get_text` for `Genesis 1:1-3` (Hebrew; the English version is returned alongside), recorded from the live API on 2026-12-11:

```json
{
  "ref": "Genesis 1:1-3",
  "he_ref": "בראשית א׳:א׳-ג׳",
  "categories": ["Tanakh", "Torah"],
  "next": "Genesis 2",
  "versions": [
    {
      "language": "he",
      "version_title": "Miqra according to the Masorah",
      "license": "CC-BY-SA",
      "segments": [
        { "n": 1, "text": "בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים אֵ֥ת הַשָּׁמַ֖יִם וְאֵ֥ת הָאָֽרֶץ׃" },
        { "n": 2, "text": "וְהָאָ֗רֶץ הָיְתָ֥ה תֹ֙הוּ֙ וָבֹ֔הוּ וְחֹ֖שֶׁךְ עַל־פְּנֵ֣י תְה֑וֹם וְר֣וּחַ אֱלֹהִ֔ים מְרַחֶ֖פֶת עַל־פְּנֵ֥י הַמָּֽיִם׃" }
      ]
    }
  ]
}
```

`get_calendar` on Friday 11 December 2026 (Israel):

| Calendar | Value | Ref |
| --- | --- | --- |
| Parashat Hashavua | Miketz (מקץ) | Genesis 41:1-44:17 |
| Haftarah | I Kings 7:40-50 | I Kings 7:40-50 |
| Daf Yomi | Arakhin 24 | Arakhin 24 |
| Daily Mishnah | Mishnah Negaim 7:5-8:1 | Mishnah Negaim 7:5-8:1 |
| Daily Rambam | Ritual Slaughter 14 | Mishneh Torah, Ritual Slaughter 14 |

## Architecture

```mermaid
flowchart LR
  C["MCP client<br/>(Claude Desktop, Cursor, agents)"] -- stdio --> CLI[cli.ts]
  R["Remote agents"] -- "POST /mcp" --> H["http.ts<br/>stateless Streamable HTTP<br/>origin check · /healthz"]
  CLI --> S["server.ts<br/>16 tools · 2 resources + 5 templates<br/>zod schemas · isError results"]
  CLI -- "--http" --> H
  H -- "new server per request<br/>shared SefariaClient" --> S
  S --> K
  subgraph L["src/lib — no MCP imports"]
    K["sefaria.ts<br/>injectable fetch · retries · ref resolution<br/>text segmentation · link aggregation"]
    CACHE["cache.ts<br/>TTL · in-flight dedupe"]
    TX["text.ts<br/>HTML + footnote stripping · entity decoding<br/>nested-array flattening"]
    K --> CACHE
    K --> TX
  end
  K -- "HTTPS · JSON" --> API["sefaria.org/api<br/>/v3/texts · /search-wrapper · /links · /related · /sheets ·<br/>/index · /manuscripts · /v2/index · /v2/topics · /calendars · /words · /name"]
  APP["Your TS app"] -- import --> L
```

### How the data is fetched

| Need | Sefaria endpoints |
| --- | --- |
| References and names | `/name/{query}` (retried in Title Case, because the service is case-sensitive) |
| Texts | `/v3/texts/{ref}?version=hebrew&version=english` or `version=he\|<title>`; HTML, footnotes and nesting are cleaned locally |
| Versions | `/texts/versions/{title}` |
| Search | `POST /search-wrapper` with `field` = `naive_lemmatizer` or `exact`, `filters` + `filter_fields: ["path"]` for categories |
| Books and library | `/v2/index/{title}` for metadata, `/index` (the full table of contents) walked locally for `browse_library` |
| Connections | `/links/{ref}?with_text=1` filtered by category/book; `/related/{ref}` aggregated for the summary |
| Manuscripts | `/manuscripts/{ref}`; grouped by manuscript, filtered and paged locally (retrying through `/name` for unrecognized lowercase references) |
| Calendar | `/calendars?diaspora=0\|1&year&month&day&timezone=Asia/Jerusalem` |
| Topics and words | `/name/{q}` (type Topic), `/v2/topics/{slug}`, `/words/{word}` |
| Source sheets | `POST /search-wrapper` (`type: "sheet"`, `field: "content"`), `/related/{ref}`, `/sheets/{id}` |

### Behaviours worth knowing

- Sefaria's text API answers HTTP 404 with a JSON `error` for unknown books or out-of-range chapters; the message is passed through (`Genesis ends at Chapter 50.`).
- `/links` and `/related` can be several megabytes for popular verses; they are fetched once, filtered in the server and cached, so only the page you asked for reaches the model.
- Texts that are not available in a language simply do not appear (`missing_languages` says so), e.g. many commentaries have no English translation.
- Unknown topics return an empty object from the API; the server turns that into a clear error.
- Requests identify themselves with a `sefaria-mcp/<version>` User-Agent, are cached, and are retried only on 429 and 5xx.

### Layout

```
src/
  lib/sefaria.ts   injectable-fetch client: retries, caching, every tool's logic
  lib/text.ts      HTML / footnote stripping, entity decoding, nested text flattening
  lib/cache.ts     promise-based TTL cache with in-flight de-duplication
  server.ts        MCP tools, resources and resource templates (zod schemas)
  prompts.ts       MCP prompts (study workflows) with argument completion
  http.ts          stateless Streamable HTTP transport (node:http, no framework)
  cli.ts           entry: stdio by default, --http for hosted mode
  version.ts       single source of the version
scripts/
  record-fixtures.mjs  re-records every fixture from the live API (trimming very large responses)
test/
  scenarios.mjs    the live calls whose responses are recorded (shared by the recorder and the tests)
  fixtures/        real Sefaria API responses recorded on 2026-12-11
  *.test.ts        85 vitest tests; fetch replays the fixtures, so CI never hits the network
```

## Development

```bash
npm test                  # vitest, replaying recorded Sefaria responses (no network)
npm run typecheck
npm run build
npm run record-fixtures   # refresh fixtures from the live API (then update expected values)
npm run record-fixtures -- --only '^topic'   # re-record only matching scenarios, merged into the manifest
```

## Attribution and terms

This is an unofficial client with no affiliation with Sefaria. All content comes from the [Sefaria](https://www.sefaria.org) public API ([developer docs](https://developers.sefaria.org)). **Texts are published under per-version licenses** (CC0, CC-BY, CC-BY-SA, CC-BY-NC, Public Domain, and some with all rights reserved by the publisher); every `get_text` result carries the version title and license, and `list_text_versions` shows them all. Respect them — for example CC-BY-NC versions may not be used commercially and CC-BY-SA versions require share-alike attribution. Please read Sefaria's [terms of use](https://www.sefaria.org/terms) and keep request volume reasonable (the server caches and identifies itself with a User-Agent). Calendar, topic and commentary-link data are Sefaria's own curation.

## Roadmap

- [ ] Publish to npm so `npx sefaria-mcp` works without the GitHub shorthand
- [x] Manuscript pages (`get_manuscripts`, `sefaria://manuscripts/{ref}`) (v0.4.0)
- [x] Source sheets (`search_sheets`, `get_related_sheets`, `get_sheet`, `sefaria://sheet/{id}`) (v0.3.0)
- [ ] Hebrew text normalisation helpers (strip niqqud/teamim for matching, gematria for chapter numbers)
- [x] MCP prompts for passage study, the daily learning cycles, topics and word studies, with argument completion (v0.2.0)
- [x] Texts, versions, search, connections, topics, lexicon and calendar with Streamable HTTP and Docker (v0.1.0)

## Contributing

Issues and PRs are welcome. Keep API logic in `src/lib` with unit tests and add an end-to-end case in `test/server.test.ts` for new tools. New fixtures must be real recorded responses (`npm run record-fixtures`), never hand-written API data.

## License

[MIT](LICENSE) © Nadav Shtibel — the code. Sefaria's texts keep their own licenses (see above).
