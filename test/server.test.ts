import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";
import { NOW, fixtureFetch } from "./helpers.js";

async function connect() {
  const server = createServer({ fetch: fixtureFetch(), now: () => NOW, retries: 0 });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const call = async (client: Client, name: string, args: Record<string, unknown>) => {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[]; structuredContent?: any };
  return r;
};

describe("MCP server", () => {
  it("registers the sixteen tools and the resources", async () => {
    const client = await connect();
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(
      ["browse_library", "find_topics", "get_book_info", "get_calendar", "get_connection_summary", "get_connections", "get_manuscripts", "get_related_sheets", "get_sheet", "get_text", "get_topic", "list_text_versions", "lookup_word", "resolve_reference", "search_sheets", "search_texts"].sort(),
    );
    const templates = (await client.listResourceTemplates()).resourceTemplates.map((t) => t.uriTemplate).sort();
    expect(templates).toEqual(["sefaria://book/{title}", "sefaria://manuscripts/{ref}", "sefaria://sheet/{id}", "sefaria://text/{ref}", "sefaria://topic/{slug}"]);
    const resources = (await client.listResources()).resources.map((r) => r.uri).sort();
    expect(resources).toEqual(["sefaria://calendar/today", "sefaria://library"]);
  });

  it("every tool has a description and an object input schema", async () => {
    const client = await connect();
    for (const t of (await client.listTools()).tools) {
      expect(t.description!.length, t.name).toBeGreaterThan(40);
      expect(t.inputSchema.type).toBe("object");
    }
  });

  it("returns text and structured content", async () => {
    const client = await connect();
    const r = await call(client, "get_text", { ref: "Genesis 1:1-3" });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent.ref).toBe("Genesis 1:1-3");
    expect(JSON.parse(r.content[0].text).versions).toHaveLength(2);
  });

  it("turns API failures into isError results", async () => {
    const client = await connect();
    const r = await call(client, "get_text", { ref: "Genesis 99:99" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/Genesis ends at Chapter 50/);
    const t = await call(client, "get_topic", { slug: "nope-zzz" });
    expect(t.isError).toBe(true);
  });

  it("validates input with zod", async () => {
    const client = await connect();
    const bad = await client.callTool({ name: "search_texts", arguments: { query: "x", size: 500 } }).catch((e) => e);
    expect(bad instanceof Error || (bad as { isError?: boolean }).isError).toBeTruthy();
    const bad2 = await client.callTool({ name: "get_calendar", arguments: { date: "11/12/2026" } }).catch((e) => e);
    expect(bad2 instanceof Error || (bad2 as { isError?: boolean }).isError).toBeTruthy();
    const bad3 = await client.callTool({ name: "get_topic", arguments: { slug: "../etc" } }).catch((e) => e);
    expect(bad3 instanceof Error || (bad3 as { isError?: boolean }).isError).toBeTruthy();
  });

  it("serves the calendar and search tools", async () => {
    const client = await connect();
    const cal = await call(client, "get_calendar", {});
    expect(cal.structuredContent.items[0].value).toBe("Miketz");
    const s = await call(client, "search_texts", { query: "ואהבת לרעך כמוך", size: 3 });
    expect(s.structuredContent.hits).toHaveLength(3);
  });

  it("reads resources", async () => {
    const client = await connect();
    const lib = await client.readResource({ uri: "sefaria://library" });
    expect(JSON.parse((lib.contents[0] as { text: string }).text).items.length).toBe(14);
    const book = await client.readResource({ uri: "sefaria://book/Genesis" });
    expect(JSON.parse((book.contents[0] as { text: string }).text).he_title).toBe("בראשית");
    const topic = await client.readResource({ uri: "sefaria://topic/moses" });
    expect(JSON.parse((topic.contents[0] as { text: string }).text).slug).toBe("moses");
    const text = await client.readResource({ uri: `sefaria://text/${encodeURIComponent("Genesis 1:1-3")}` });
    expect(JSON.parse((text.contents[0] as { text: string }).text).ref).toBe("Genesis 1:1-3");
    const today = await client.readResource({ uri: "sefaria://calendar/today" });
    expect(JSON.parse((today.contents[0] as { text: string }).text).date).toBe("2026-12-11");
  });

  it("serves the source sheet tools and resource template", async () => {
    const client = await connect();
    const search = await call(client, "search_sheets", { query: "tikkun olam", size: 3 });
    expect(search.isError).toBeUndefined();
    expect(search.structuredContent.hits).toHaveLength(3);

    const related = await call(client, "get_related_sheets", { ref: "Pirkei Avot 1:14", limit: 3 });
    expect(related.isError).toBeUndefined();
    expect(related.structuredContent.sheets[0].id).toBe(434545);

    const sheet = await call(client, "get_sheet", { id: 434545, max_chars: 1500, max_sources: 8 });
    expect(sheet.isError).toBeUndefined();
    expect(sheet.structuredContent.title).toBe("Personally Connecting to Ashamnu");

    const missing = await call(client, "get_sheet", { id: 999999999 });
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toMatch(/999999999/);

    const res = await client.readResource({ uri: "sefaria://sheet/434545" });
    expect(JSON.parse((res.contents[0] as { text: string }).text).id).toBe(434545);
  });
  it("serves manuscript pages as a tool and a resource", async () => {
    const client = await connect();
    const r = await call(client, "get_manuscripts", { ref: "Pirkei Avot 1", manuscript: "Munich" });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent.pages).toHaveLength(1);
    const res = await client.readResource({ uri: `sefaria://manuscripts/${encodeURIComponent("Pirkei Avot 1")}` });
    expect(JSON.parse((res.contents[0] as { text: string }).text).pages).toHaveLength(3);
    const bad = await call(client, "get_manuscripts", { ref: "zzz nonsense" });
    expect(bad.isError).toBe(true);
    const invalid = await client.callTool({ name: "get_manuscripts", arguments: { ref: "Genesis 1:1", limit: 500 } }).catch((e) => e);
    expect(invalid instanceof Error || (invalid as { isError?: boolean }).isError).toBeTruthy();
  });
});
