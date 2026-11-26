import { describe, expect, it } from "vitest";
import {
  TRUNCATED_OUTPUT_NOTICE,
  closeUnclosedCodeFence,
  closeUnclosedCodeFenceWithMetadata,
  finalizeTruncatedReply,
  finalizeTruncatedReplyWithMetadata,
  hasTrailingUnclosedInlineCodeHeuristic,
  hasUnclosedCodeFence,
} from "./output-utils";

describe("closeUnclosedCodeFence", () => {
  it("menutup fenced code block backtick yang belum ditutup", () => {
    const input = "Berikut contoh:\n```ts\nconst x = 1;";
    expect(closeUnclosedCodeFence(input)).toBe("Berikut contoh:\n```ts\nconst x = 1;\n```");
  });

  it("menutup fenced code block dengan panjang pembuka 4 tilde sesuai panjang aslinya", () => {
    const input = "~~~~markdown\n# Judul";
    expect(closeUnclosedCodeFence(input)).toBe("~~~~markdown\n# Judul\n~~~~");
  });

  it("tidak menambah penutup jika seluruh fenced code block sudah seimbang", () => {
    const input = "```js\nconsole.log('ok');\n```\nSelesai.";
    expect(closeUnclosedCodeFence(input)).toBe(input);
  });

  it("mengabaikan backtick penutup sebaris dan menjaga nested fence tetap akurat", () => {
    const input = "Gunakan ```inline``` di sini.\n````md\n```ts\nconst a = 1;\n```";
    expect(closeUnclosedCodeFence(input)).toBe(`${input}\n${"````"}`);
  });
});

describe("finalizeTruncatedReply", () => {
  it("menutup blok kode terbuka lalu menambahkan catatan truncation standar", () => {
    const result = finalizeTruncatedReply("```python\ndef hello():\n  print('hi')  ");
    expect(result).toBe(
      `\`\`\`python\ndef hello():\n  print('hi')\n\`\`\`\n\n${TRUNCATED_OUTPUT_NOTICE}`
    );
  });

  it("menambahkan catatan truncation tanpa pagar ekstra jika blok teks biasa seimbang", () => {
    const result = finalizeTruncatedReply("Penjelasan langkah pertama selesai.");
    expect(result).toBe(`Penjelasan langkah pertama selesai.\n\n${TRUNCATED_OUTPUT_NOTICE}`);
  });

  it("finalizeTruncatedReplyWithMetadata melacak penutup fence sintetis dan panjang mentah pra-finalisasi", () => {
    const rawCutoff = "```ts\nconst a = 1";
    const meta = finalizeTruncatedReplyWithMetadata(rawCutoff);

    expect(meta.reply).toBe(finalizeTruncatedReply(rawCutoff));
    expect(meta.rawTextBeforeFinalization).toBe(rawCutoff);
    expect(meta.rawLengthBeforeFinalization).toBe(rawCutoff.length);
    expect(meta.syntheticClosingFenceAdded).toBe(true);
    expect(meta.syntheticClosingFence).toBe("\n```");
    expect(meta.rawHasUnclosedCodeFence).toBe(true);
    expect(meta.rawHasUnclosedInlineCode).toBe(false);
    expect(meta.rawCutMidSentenceHeuristic).toBe(true);
    expect(meta.finalizedLength).toBe(meta.reply.length);
    expect(meta.finalizedLength).toBeGreaterThan(
      meta.rawLengthBeforeFinalization + "\n```".length
    );
    expect(hasUnclosedCodeFence(rawCutoff)).toBe(true);
    expect(hasUnclosedCodeFence(closeUnclosedCodeFenceWithMetadata(rawCutoff).text)).toBe(false);

    const balancedCode = "```ts\nconst a = 1;\n```";
    const balancedMeta = finalizeTruncatedReplyWithMetadata(balancedCode);
    expect(balancedMeta.syntheticClosingFenceAdded).toBe(false);
    expect(balancedMeta.syntheticClosingFence).toBeNull();
    expect(balancedMeta.rawHasUnclosedCodeFence).toBe(false);
    expect(balancedMeta.rawLengthBeforeFinalization).toBe(balancedCode.length);

    expect(hasTrailingUnclosedInlineCodeHeuristic("Cek properti `input.na")).toBe(true);
    expect(hasTrailingUnclosedInlineCodeHeuristic("Gunakan ``const a = `b` `` selesai.")).toBe(
      false
    );
  });
});
