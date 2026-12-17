import { describe, expect, it } from "vitest";
import { KEY_LINE_RE, inlineListItems, splitFrontmatter, unquote } from "./frontmatter";

describe("splitFrontmatter", () => {
  it("splits a leading fence from the text after it, CRLF included", () => {
    expect(splitFrontmatter("---\r\na: 1\r\n---\r\nBody")).toEqual({ frontmatter: "a: 1", body: "Body", fenced: true });
  });

  it("leaves text with no leading fence whole", () => {
    expect(splitFrontmatter("Body\n---\na: 1\n---\n")).toEqual({ frontmatter: "", body: "Body\n---\na: 1\n---\n", fenced: false });
  });

  it("takes blanks after the closing --- with the fence, or leaves them in the body, as asked", () => {
    expect(splitFrontmatter("---\na: 1\n--- \t\nBody").body).toBe("Body");
    expect(splitFrontmatter("---\na: 1\n--- \t\r\nBody", "in-body").body).toBe(" \t\r\nBody");
    expect(splitFrontmatter("---\na: 1\n--- > x", "in-body").body).toBe(" > x");
    for (const close of ["---\n", "---\r\n", "---\r", "---", "---x"]) {
      const text = `---\na: 1\n${close}Body`;
      expect(splitFrontmatter(text, "in-body")).toEqual(splitFrontmatter(text));
    }
    expect(splitFrontmatter("---\na: 1\n---\rBody").body).toBe("Body");
  });
});

describe("the value readers", () => {
  it("reads a key line", () => {
    expect("aliases:  [a]".match(KEY_LINE_RE)?.slice(1)).toEqual(["aliases", "[a]"]);
    expect("member-of: x".match(KEY_LINE_RE)?.[1]).toBe("member-of");
    expect("_draft: x".match(KEY_LINE_RE)?.[1]).toBe("_draft");
    expect("  nested: x".match(KEY_LINE_RE)).toBeNull();
  });

  it("removes one matching pair of quotes", () => {
    expect([unquote(` "a" `), unquote(`'b'`), unquote(`"c'`), unquote(`"`)]).toEqual(["a", "b", `"c'`, `"`]);
  });

  it("splits an inline list on commas outside the given quotes", () => {
    expect(inlineListItems(`[a, "b, c", 'd, e', ]`, `"`)).toEqual(["a", "b, c", "'d", "e'"]);
    expect(inlineListItems(`[a, "b, c", 'd, e']`, `"'`)).toEqual(["a", "b, c", "d, e"]);
    expect(inlineListItems("[a, , b]", `"`)).toEqual(["a", "b"]);
    expect(inlineListItems("[a, b", `"`)).toEqual([]);
    expect(inlineListItems("[]", `"`)).toEqual([]);
    expect(inlineListItems("a, b", `"`)).toEqual([]);
  });
});
