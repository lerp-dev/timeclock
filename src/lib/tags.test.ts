import { describe, it, expect } from "vitest";
import { parseTags } from "./tags";

describe("parseTags", () => {
  it("returns original message and empty tags when no tags present", () => {
    const result = parseTags("just a plain message");
    expect(result).toEqual({ message: "just a plain message", tags: [] });
  });

  it("extracts a single tag at the end", () => {
    const result = parseTags("working on docs #docs");
    expect(result).toEqual({ message: "working on docs", tags: ["docs"] });
  });

  it("extracts multiple tags", () => {
    const result = parseTags("writing API docs #docs #api");
    expect(result).toEqual({
      message: "writing API docs",
      tags: ["docs", "api"],
    });
  });

  it("extracts tags at the start of the message", () => {
    const result = parseTags("#api working on endpoints");
    expect(result).toEqual({
      message: "working on endpoints",
      tags: ["api"],
    });
  });

  it("extracts tags in the middle of the message", () => {
    const result = parseTags("working on #api endpoint docs");
    expect(result).toEqual({
      message: "working on endpoint docs",
      tags: ["api"],
    });
  });

  it("lowercases tags", () => {
    const result = parseTags("task #Docs #API");
    expect(result).toEqual({ message: "task", tags: ["docs", "api"] });
  });

  it("deduplicates tags", () => {
    const result = parseTags("task #docs #api #docs");
    expect(result).toEqual({ message: "task", tags: ["docs", "api"] });
  });

  it("deduplicates tags case-insensitively", () => {
    const result = parseTags("task #Docs #docs");
    expect(result).toEqual({ message: "task", tags: ["docs"] });
  });

  it("handles message that is only tags", () => {
    const result = parseTags("#docs #api");
    expect(result).toEqual({ message: "", tags: ["docs", "api"] });
  });

  it("handles empty string", () => {
    const result = parseTags("");
    expect(result).toEqual({ message: "", tags: [] });
  });

  it("trims extra whitespace after tag removal", () => {
    const result = parseTags("hello   #tag   world");
    expect(result).toEqual({ message: "hello world", tags: ["tag"] });
  });

  it("handles tags with numbers and hyphens", () => {
    const result = parseTags("task #project-x #v2");
    expect(result).toEqual({
      message: "task",
      tags: ["project-x", "v2"],
    });
  });

  it("does not treat # in the middle of a word as a tag", () => {
    const result = parseTags("issue C#123 is fixed");
    expect(result).toEqual({ message: "issue C#123 is fixed", tags: [] });
  });
});
