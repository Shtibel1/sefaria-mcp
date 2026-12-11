import { describe, expect, it } from "vitest";
import { clip, depthOf, flattenText, highlightToMarkdown, stripHtml } from "../src/lib/text.js";

describe("stripHtml", () => {
  it("drops footnotes and markers, keeps niqqud, decodes entities", () => {
    const html = 'When God began to create<sup class="footnote-marker">a</sup><i class="footnote"><b>When God began</b> a note</i> heaven&nbsp;and earth &amp; more';
    expect(stripHtml(html)).toBe("When God began to create heaven and earth & more");
    expect(stripHtml("<big>בְּ</big>רֵאשִׁ֖ית")).toBe("בְּרֵאשִׁ֖ית");
  });
  it("turns <br> into newlines and collapses whitespace", () => {
    expect(stripHtml("a<br>b <br/>  c\n\n\n\nd")).toBe("a\nb\nc\n\nd");
  });
  it("decodes numeric entities and leaves unknown ones alone", () => {
    expect(stripHtml("&#1488;&#x5d1; &bogus;")).toBe("אב &bogus;");
  });
});

describe("highlightToMarkdown", () => {
  it("maps <b> to markdown bold", () => {
    expect(highlightToMarkdown("x <b>שמע</b> <b>ישראל</b> y")).toBe("x **שמע** **ישראל** y");
  });
});

describe("helpers", () => {
  it("clips with an ellipsis", () => {
    expect(clip("abcdef", 4)).toBe("abc…");
    expect(clip("abc", 4)).toBe("abc");
  });
  it("flattens nested arrays and objects and measures depth", () => {
    expect(flattenText([["a", "b"], ["c"], { x: "d" }, 3])).toEqual(["a", "b", "c", "d"]);
    expect(depthOf([["a"], ["b"]])).toBe(2);
    expect(depthOf("a")).toBe(0);
  });
});
