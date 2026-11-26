import { describe, expect, it } from "vitest";
import { normalizeCodeLanguage, stripOuterBlankLines } from "./code-block";

describe("normalizeCodeLanguage", () => {
  it("memetakan c++, c#, dan objective-c (case-insensitive) ke key bahasa Prism yang benar", () => {
    expect(normalizeCodeLanguage("c++")).toEqual({
      displayLanguage: "c++",
      prismLanguage: "cpp",
    });
    expect(normalizeCodeLanguage("C#")).toEqual({
      displayLanguage: "c#",
      prismLanguage: "csharp",
    });
    expect(normalizeCodeLanguage("Objective-C")).toEqual({
      displayLanguage: "objective-c",
      prismLanguage: "objectivec",
    });
  });

  it("mengembalikan fallback 'text' jika bahasa kosong dan tetap mempertahankan bahasa tak dikenal untuk fallback aman", () => {
    expect(normalizeCodeLanguage("")).toEqual({
      displayLanguage: "text",
      prismLanguage: "text",
    });
    expect(normalizeCodeLanguage("plaintext")).toEqual({
      displayLanguage: "plaintext",
      prismLanguage: "text",
    });
    expect(normalizeCodeLanguage("customlang")).toEqual({
      displayLanguage: "customlang",
      prismLanguage: "customlang",
    });
    expect(normalizeCodeLanguage(undefined)).toEqual({
      displayLanguage: "typescript",
      prismLanguage: "typescript",
    });
  });
});

describe("stripOuterBlankLines", () => {
  it("mempertahankan indentasi awal pada baris pertama sambil menghapus baris kosong terluar", () => {
    const pythonIndented = "\n\n    def greet(name):\n        return f'Hi {name}'\n\n";
    expect(stripOuterBlankLines(pythonIndented)).toBe(
      "    def greet(name):\n        return f'Hi {name}'"
    );
  });

  it("mempertahankan baris kosong internal dan kode satu baris berindentasi", () => {
    expect(stripOuterBlankLines("  const x = 1;\n")).toBe("  const x = 1;");
    expect(stripOuterBlankLines("a()\n\nb()\n")).toBe("a()\n\nb()");
    expect(stripOuterBlankLines("")).toBe("");
  });
});

