import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { completable } from "@modelcontextprotocol/sdk/server/completable.js";
import { z } from "zod";
import type { SefariaClient } from "./lib/sefaria.js";

/** The learning cycles Sefaria's calendar publishes (English titles as returned by /api/calendars). */
export const LEARNING_CYCLES = [
  "Parashat Hashavua",
  "Haftarah",
  "Daf Yomi",
  "Daily Mishnah",
  "Daily Rambam",
  "Daily Rambam (3 Chapters)",
  "Halakhah Yomit",
  "Arukh HaShulchan Yomi",
  "Tanakh Yomi",
  "929",
  "Tanya Yomi",
  "Yerushalmi Yomi",
  "Daf a Week",
] as const;

const FOCUS = ["overview", "plain-meaning", "commentaries", "halakha", "hebrew-language"] as const;
type Focus = (typeof FOCUS)[number];

const FOCUS_STEPS: Record<Focus, string> = {
  overview: "Give a short orientation (where the passage sits in its book), a faithful summary, the two or three ideas the classic commentaries focus on, and one question worth discussing.",
  "plain-meaning": "Explain the plain meaning (pshat) segment by segment, quoting the Hebrew phrase before each explanation, and flag words whose meaning is disputed. Use Rashi only where he explains the plain sense.",
  commentaries: "Compare how at least three commentators from different periods read the passage (e.g. Rashi, Ibn Ezra or Ramban, and a later Acharon). Quote each briefly, state where they disagree and why.",
  halakha: "Trace the passage into practice: use get_connections with category 'Halakhah' (and 'Talmud' if relevant) to show how it reaches the Mishneh Torah and Shulchan Arukh, and state the practical ruling with its source.",
  "hebrew-language": "Pick the three to five key Hebrew or Aramaic words, look each up with lookup_word, and explain how the root and grammar shape the meaning of the passage.",
};

const user = (text: string) => ({ messages: [{ role: "user" as const, content: { type: "text" as const, text } }] });

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Match a cycle name loosely: exact title first, then a title containing the query ('rambam', 'daf', 'דף יומי'). */
export function matchCycle<T extends { calendar: string | null; he_calendar: string | null }>(items: T[], query: string): T | undefined {
  const q = norm(query);
  if (!q) return undefined;
  const names = (i: T) => [i.calendar, i.he_calendar].filter((x): x is string => Boolean(x)).map(norm);
  return items.find((i) => names(i).includes(q)) ?? items.find((i) => names(i).some((n) => n.includes(q)));
}

const suggest = (values: readonly string[], typed: string | undefined) => {
  const t = norm(typed ?? "");
  return values.filter((v) => norm(v).includes(t)).slice(0, 20);
};

/** Register MCP prompts: ready-made study workflows that chain the tools. */
export function registerPrompts(server: McpServer, sefaria: SefariaClient): void {
  server.registerPrompt(
    "study_passage",
    {
      title: "Study a passage",
      description: "A guided study session on one reference: read it, see what is connected to it, and explain it with sources, from a chosen angle (overview, plain meaning, commentaries, halakha or Hebrew language).",
      argsSchema: {
        ref: z.string().trim().min(1).max(200).describe("Reference, e.g. 'Genesis 12:1-3', 'Berakhot 2a', 'Mishnah Avot 1:1'"),
        focus: completable(z.string().trim().max(40).optional().describe("overview (default), plain-meaning, commentaries, halakha or hebrew-language"), (v) => suggest(FOCUS, v)),
        answer_language: z.string().trim().max(20).optional().describe("Language for the answer, e.g. 'Hebrew' or 'English' (default: the language of the conversation)"),
      },
    },
    ({ ref, focus, answer_language }) => {
      const f: Focus = (FOCUS as readonly string[]).includes(focus ?? "") ? (focus as Focus) : "overview";
      return user(
        [
          "I want to study " + JSON.stringify(ref) + " from the Sefaria library.",
          "",
          "1. Call resolve_reference if the reference may not be canonical, then get_text to read it in Hebrew and English.",
          "2. Call get_connection_summary to see which commentaries, Midrash, Talmud and halakhic sources link to it.",
          "3. " + FOCUS_STEPS[f],
          "",
          "Ground every claim in a text you actually retrieved and cite it by its Sefaria reference. Name the English translation you quote and respect its license.",
          answer_language ? "Answer in " + answer_language + "." : "",
        ]
          .filter((l, i, a) => l || a[i - 1])
          .join("\n")
          .trim(),
      );
    },
  );

  server.registerPrompt(
    "daily_learning",
    {
      title: "Today's daily learning",
      description: "Look up a learning cycle in Sefaria's calendar (Daf Yomi, the weekly parasha, Daily Mishnah, Daily Rambam, Halakhah Yomit, 929, Tanya Yomi ...) for a date and turn it into a study session on that day's portion. The calendar is fetched when the prompt is requested, so the reference is already in the message.",
      argsSchema: {
        cycle: completable(z.string().trim().min(1).max(60).describe("Learning cycle, e.g. 'Daf Yomi', 'Parashat Hashavua', 'Daily Rambam'; English or Hebrew, partial names work"), (v) => suggest(LEARNING_CYCLES, v)),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD").optional().describe("YYYY-MM-DD (default: today in Israel)"),
        location: completable(z.string().trim().max(10).optional().describe("'israel' (default) or 'diaspora' Torah-reading rules"), (v) => suggest(["israel", "diaspora"], v)),
      },
    },
    async ({ cycle, date, location }) => {
      const israel = norm(location ?? "israel") !== "diaspora";
      const cal = await sefaria.getCalendar({ date, israel });
      const item = matchCycle(cal.items, cycle);
      if (!item) {
        const available = cal.items.map((i) => i.calendar).filter(Boolean).join(", ");
        throw new Error("No learning cycle matching '" + cycle + "' on " + cal.date + ". Available: " + available + ".");
      }
      const lines = [
        "Today's portion (" + cal.date + ", " + cal.location_rules + " rules) in the " + item.calendar + " cycle" + (item.he_calendar ? " (" + item.he_calendar + ")" : "") + ": " + (item.value ?? item.ref ?? "?") + (item.he_value ? " / " + item.he_value : "") + ".",
        item.ref ? "Sefaria reference: " + item.ref + (item.he_ref ? " (" + item.he_ref + ")" : "") + "." : "This cycle has no single Sefaria reference today; use the description below.",
        item.description ? "Calendar note: " + item.description : "",
        item.aliyot?.length ? "Aliyot: " + item.aliyot.join("; ") + "." : "",
        "",
        item.ref
          ? "Read it with get_text (for a long portion, read it in sections using the next-section pointer), then give me: a summary of each section, the main ideas or rulings, one standout commentary from get_connections, and a short review question."
          : "Explain what this cycle covers today and how to start learning it.",
        "Cite Sefaria references for everything you quote.",
      ];
      return user(lines.filter((l, i, a) => l || a[i - 1]).join("\n").trim());
    },
  );

  server.registerPrompt(
    "explore_topic",
    {
      title: "Explore a topic",
      description: "Research a person, concept, place or holiday across the library: find the topic, read its key sources and present a sourced overview.",
      argsSchema: {
        topic: z.string().trim().min(1).max(100).describe("Topic name in English or Hebrew, e.g. 'Moses', 'שבת', 'repentance'"),
        sources: completable(z.string().regex(/^\d{1,2}$/, "a number 1-15").optional().describe("How many key sources to read (default 5)"), () => ["3", "5", "8"]),
      },
    },
    ({ topic, sources }) => {
      const n = Math.min(Math.max(Number(sources ?? 5) || 5, 1), 15);
      return user(
        [
          "Give me a sourced overview of the topic " + JSON.stringify(topic) + " in Jewish texts.",
          "",
          "1. Call find_topics to get its slug (pick the closest match and say which one you picked), then get_topic.",
          "2. Read the " + n + " most important key sources with get_text (keep max_chars small).",
          "3. Present: who or what it is, how the sources develop it from Tanakh through rabbinic literature to later authorities, notable tensions between sources, and two or three related topics to explore next.",
          "",
          "Quote briefly in Hebrew with translation and cite every source by its Sefaria reference.",
        ].join("\n"),
      );
    },
  );

  server.registerPrompt(
    "word_study",
    {
      title: "Hebrew word study",
      description: "Study a Hebrew or Aramaic word: lexicon definitions, its root, and how it is used in key verses and rabbinic passages.",
      argsSchema: { word: z.string().trim().min(1).max(60).describe("A Hebrew or Aramaic word, with or without niqqud, e.g. 'חסד'") },
    },
    ({ word }) =>
      user(
        [
          "Do a word study of " + JSON.stringify(word) + ".",
          "",
          "1. lookup_word for the lexicon entries (BDB, Klein, Jastrow): root, part of speech, senses.",
          "2. search_texts with categories ['Tanakh'] for its first and most characteristic uses, then search the Talmud or Midrash for how the rabbis use or interpret it.",
          "3. Explain how the meaning develops, with three to five quoted examples (Hebrew plus translation) cited by Sefaria reference, and note common mistranslations if the lexicons point to any.",
        ].join("\n"),
      ),
  );
}
