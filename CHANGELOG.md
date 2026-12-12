# Changelog

## 0.2.0 — 2026-12-12

- MCP prompts: `study_passage` (five study angles), `daily_learning` (resolves a learning cycle in the calendar when the prompt is requested and puts that day's reference and aliyot in the message), `explore_topic` and `word_study`.
- Argument completion for prompt arguments (learning cycles, study focus, Israel/Diaspora).
- `matchCycle` and `LEARNING_CYCLES` exported for library use; cycle matching prefers an exact title, then a partial English or Hebrew one.
- 71 tests (12 new), all on recorded fixtures.

## 0.1.0 — 2026-12-11

First release.

- Twelve tools over the public Sefaria API: `resolve_reference`, `get_text`, `list_text_versions`, `search_texts`, `get_book_info`, `browse_library`, `get_connections`, `get_connection_summary`, `get_calendar`, `find_topics`, `get_topic`, `lookup_word`.
- Resources `sefaria://library`, `sefaria://calendar/today` and templates `sefaria://text/{ref}`, `sefaria://book/{title}`, `sefaria://topic/{slug}`.
- Clean text: footnotes and HTML are stripped (niqqud and cantillation are kept), segments are numbered, every version reports its title and license.
- Stdio and stateless Streamable HTTP transports (origin check, `/healthz`, 1 MB body limit), promise-based TTL cache with in-flight de-duplication, retries on 429/5xx, Docker image running as an unprivileged user.
- 59 tests, with fixtures recorded from the live API on 2026-12-11; CI on Node 20, 22 and 24 plus a Docker smoke test.
