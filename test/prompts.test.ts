import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { LEARNING_CYCLES, matchCycle } from "../src/prompts.js";
import { createServer } from "../src/server.js";
import { NOW, fixtureFetch } from "./helpers.js";

async function connect() {
  const fetch = fixtureFetch();
  const server = createServer({ fetch, now: () => NOW, retries: 0 });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, fetch };
}

const text = (r: { messages: { content: { type: string; text?: string } }[] }) => {
  expect(r.messages).toHaveLength(1);
  return r.messages[0].content.text!;
};

describe("matchCycle", () => {
  const items = [
    { calendar: "Daily Rambam", he_calendar: "הרמב\"ם היומי" },
    { calendar: "Daily Rambam (3 Chapters)", he_calendar: "הרמב\"ם היומי (3 פרקים)" },
    { calendar: "Daf Yomi", he_calendar: "דף יומי" },
  ];
  it("prefers an exact title over a partial one", () => {
    expect(matchCycle(items, "daily rambam")?.calendar).toBe("Daily Rambam");
    expect(matchCycle(items, "Daily Rambam (3 Chapters)")?.calendar).toBe("Daily Rambam (3 Chapters)");
  });
  it("matches partial, case-insensitive and Hebrew names", () => {
    expect(matchCycle(items, "DAF")?.calendar).toBe("Daf Yomi");
    expect(matchCycle(items, "דף יומי")?.calendar).toBe("Daf Yomi");
    expect(matchCycle(items, "3 chapters")?.calendar).toBe("Daily Rambam (3 Chapters)");
  });
  it("returns undefined for no match or empty input", () => {
    expect(matchCycle(items, "Tanya")).toBeUndefined();
    expect(matchCycle(items, "  ")).toBeUndefined();
  });
});

describe("MCP prompts", () => {
  it("lists four prompts with descriptions and arguments", async () => {
    const { client } = await connect();
    const prompts = (await client.listPrompts()).prompts;
    expect(prompts.map((p) => p.name).sort()).toEqual(["daily_learning", "explore_topic", "study_passage", "word_study"]);
    for (const p of prompts) {
      expect(p.description!.length, p.name).toBeGreaterThan(40);
      expect(p.arguments!.length, p.name).toBeGreaterThan(0);
    }
    const daily = prompts.find((p) => p.name === "daily_learning")!;
    expect(daily.arguments!.find((a) => a.name === "cycle")!.required).toBe(true);
    expect(daily.arguments!.find((a) => a.name === "date")!.required).toBeFalsy();
  });

  it("study_passage builds a workflow for the chosen focus without calling the API", async () => {
    const { client, fetch } = await connect();
    const r = text(await client.getPrompt({ name: "study_passage", arguments: { ref: "Genesis 12:1-3", focus: "halakha", answer_language: "Hebrew" } }));
    expect(r).toContain('"Genesis 12:1-3"');
    expect(r).toContain("get_connection_summary");
    expect(r).toMatch(/category 'Halakhah'/);
    expect(r).toMatch(/Answer in Hebrew\.$/);
    expect(fetch.calls).toHaveLength(0);
    const fallback = text(await client.getPrompt({ name: "study_passage", arguments: { ref: "Ruth 1", focus: "nonsense" } }));
    expect(fallback).toMatch(/short orientation/);
    expect(fallback).not.toMatch(/Answer in/);
  });

  it("daily_learning embeds today's Daf Yomi from the calendar", async () => {
    const { client } = await connect();
    const r = text(await client.getPrompt({ name: "daily_learning", arguments: { cycle: "daf yomi" } }));
    expect(r).toContain("2026-12-11, Israel rules");
    expect(r).toContain("Sefaria reference: Arakhin 24");
    expect(r).toContain("get_text");
  });

  it("daily_learning includes the parasha aliyot and honours diaspora dates", async () => {
    const { client } = await connect();
    const r = text(await client.getPrompt({ name: "daily_learning", arguments: { cycle: "Parashat Hashavua", date: "2026-12-12", location: "diaspora" } }));
    expect(r).toContain("2026-12-12, Diaspora rules");
    expect(r).toContain("Sefaria reference: Genesis 41:1-44:17");
    expect(r).toMatch(/Aliyot: Genesis 41/);
  });

  it("daily_learning explains a cycle without a single reference", async () => {
    const { client } = await connect();
    const r = text(await client.getPrompt({ name: "daily_learning", arguments: { cycle: "Chok LeYisrael" } }));
    expect(r).toContain("no single Sefaria reference");
  });

  it("daily_learning rejects an unknown cycle with the available ones", async () => {
    const { client } = await connect();
    await expect(client.getPrompt({ name: "daily_learning", arguments: { cycle: "Omer count" } })).rejects.toThrow(/Available: Parashat Hashavua, Haftarah, Daf Yomi/);
  });

  it("validates prompt arguments", async () => {
    const { client } = await connect();
    await expect(client.getPrompt({ name: "daily_learning", arguments: { cycle: "Daf Yomi", date: "11/12/2026" } })).rejects.toThrow();
    await expect(client.getPrompt({ name: "explore_topic", arguments: { topic: "Moses", sources: "abc" } })).rejects.toThrow();
  });

  it("explore_topic and word_study clamp and quote their arguments", async () => {
    const { client } = await connect();
    const t = text(await client.getPrompt({ name: "explore_topic", arguments: { topic: "שבת", sources: "99" } }));
    expect(t).toContain('"שבת"');
    expect(t).toContain("Read the 15 most important");
    const w = text(await client.getPrompt({ name: "word_study", arguments: { word: "חסד" } }));
    expect(w).toContain('"חסד"');
    expect(w).toContain("lookup_word");
  });

  it("completes cycle, focus and location arguments", async () => {
    const { client } = await connect();
    const complete = async (prompt: string, name: string, value: string) =>
      (await client.complete({ ref: { type: "ref/prompt", name: prompt }, argument: { name, value } })).completion.values;
    expect(await complete("daily_learning", "cycle", "ramb")).toEqual(["Daily Rambam", "Daily Rambam (3 Chapters)"]);
    expect((await complete("daily_learning", "cycle", "")).length).toBe(LEARNING_CYCLES.length);
    expect(await complete("daily_learning", "location", "dia")).toEqual(["diaspora"]);
    expect(await complete("study_passage", "focus", "comm")).toEqual(["commentaries"]);
  });
});
