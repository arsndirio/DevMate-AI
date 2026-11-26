/**
 * src/lib/utils/code-block.ts
 * Utilitas murni untuk menormalisasi identifier bahasa kode (termasuk c++, c#, objective-c)
 * dan merapikan baris kosong terluar tanpa menghapus indentasi bermakna.
 */

const PRISM_LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
  "c++": "cpp",
  cpp: "cpp",
  cxx: "cpp",
  cc: "cpp",
  "h++": "cpp",
  hpp: "cpp",
  "c#": "csharp",
  cs: "csharp",
  csharp: "csharp",
  "objective-c": "objectivec",
  "obj-c": "objectivec",
  objc: "objectivec",
  objectivec: "objectivec",
  "f#": "fsharp",
  fs: "fsharp",
  fsharp: "fsharp",
  js: "javascript",
  ts: "typescript",
  py: "python",
  rb: "ruby",
  rs: "rust",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  yml: "yaml",
  md: "markdown",
  html: "markup",
  xml: "markup",
  svg: "markup",
  plaintext: "text",
  plain: "text",
  txt: "text",
  text: "text",
} as const;

export interface NormalizedCodeLanguage {
  displayLanguage: string;
  prismLanguage: string;
}

/**
 * Menormalkan label bahasa blok kode menjadi label tampilan dan key bahasa Prism.
 * Bahasa yang tidak dikenal tetap diteruskan apa adanya agar Prism melakukan fallback teks aman.
 */
export function normalizeCodeLanguage(rawLanguage?: string): NormalizedCodeLanguage {
  if (rawLanguage === undefined) {
    return {
      displayLanguage: "typescript",
      prismLanguage: "typescript",
    };
  }

  const token = rawLanguage.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (!token) {
    return {
      displayLanguage: "text",
      prismLanguage: "text",
    };
  }

  return {
    displayLanguage: token,
    prismLanguage: PRISM_LANGUAGE_ALIASES[token] ?? token,
  };
}

/**
 * Menghapus baris kosong di awal/akhir blok kode tanpa menghilangkan spasi atau tab
 * indentasi yang bermakna pada baris pertama maupun baris-baris lainnya.
 */
export function stripOuterBlankLines(rawCode: string): string {
  const withoutTrailingNewline = rawCode.replace(/\r?\n$/, "");
  return withoutTrailingNewline
    .replace(/^(?:[ \t]*\r?\n)+/, "")
    .replace(/(?:\r?\n[ \t]*)+$/, "");
}

