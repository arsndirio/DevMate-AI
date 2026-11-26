import { describe, it, expect } from "vitest";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { Table, List, Blockquote } from "mdast";
import {
  normalizeFullyEscapedTableRow,
  splitTableRow,
  isTableDelimiterRow,
  parseColumnAlignments,
  parseParagraphWithTables,
  remarkGfmTables,
} from "./markdown-table";

describe("markdown-table utilities", () => {
  describe("normalizeFullyEscapedTableRow", () => {
    it("menormalkan baris yang seluruh pipe-nya di-escape", () => {
      expect(normalizeFullyEscapedTableRow("\\| Fitur \\| const \\| let \\|")).toBe(
        "| Fitur | const | let |"
      );
    });

    it("tidak mengubah baris yang memiliki pipe pembatas normal", () => {
      const row = "| Fitur | `string \\| number` | Deskripsi |";
      expect(normalizeFullyEscapedTableRow(row)).toBe(row);
    });
  });

  describe("splitTableRow", () => {
    it("memecah baris tabel GFM standar menjadi sel-sel bersih", () => {
      expect(splitTableRow("| Keyword | Scope | Reassign |")).toEqual([
        "Keyword",
        "Scope",
        "Reassign",
      ]);
    });

    it("mengubah escaped pipe (\\| dan \\\\|) di dalam sel menjadi pipe biasa tanpa memecah sel", () => {
      expect(
        splitTableRow("| Union | `string \\| number` | Pilihan A \\| B | C \\\\| D |")
      ).toEqual(["Union", "`string | number`", "Pilihan A | B", "C | D"]);
    });

    it("mempertahankan pipe tanpa escape di dalam inline code backticks sebagai satu sel utuh", () => {
      expect(splitTableRow("| Tipe | `string | number | boolean` | Valid |")).toEqual([
        "Tipe",
        "`string | number | boolean`",
        "Valid",
      ]);
    });

    it("mempertahankan backslash non-pipe seperti regex dan path Windows", () => {
      expect(splitTableRow("| Pola | `\\d+\\s*\\w+` | `C:\\Users\\DevMate` |")).toEqual([
        "Pola",
        "`\\d+\\s*\\w+`",
        "`C:\\Users\\DevMate`",
      ]);
    });
  });

  describe("isTableDelimiterRow & parseColumnAlignments", () => {
    it("mengenali baris delimiter tabel GFM dan mengekstrak perataan kolom", () => {
      const delimiter = "| :--- | :---: | ---: | --- |";
      expect(isTableDelimiterRow(delimiter)).toBe(true);

      const cells = splitTableRow(delimiter);
      expect(parseColumnAlignments(cells)).toEqual(["left", "center", "right", null]);
    });

    it("menolak horizontal rule biasa atau teks non-delimiter", () => {
      expect(isTableDelimiterRow("---")).toBe(false);
      expect(isTableDelimiterRow("| Halo | Dunia |")).toBe(false);
    });
  });

  describe("parseParagraphWithTables", () => {
    it("mengonversi paragraf berisi tabel GFM menjadi node Table MDAST", () => {
      const raw = [
        "Berikut perbandingan singkat:",
        "| Keyword | Scope |",
        "| :--- | :--- |",
        "| `const` | Block |",
        "| `var` | Function |",
      ].join("\n");

      const nodes = parseParagraphWithTables(raw);
      expect(nodes).not.toBeNull();
      expect(nodes).toHaveLength(2);
      expect(nodes?.[0]?.type).toBe("paragraph");
      expect(nodes?.[1]?.type).toBe("table");
    });

    it("mengembalikan null jika paragraf tidak mengandung tabel", () => {
      expect(parseParagraphWithTables("Baris pertama\nBaris kedua tanpa tabel")).toBeNull();
    });

    it("mempertahankan multi-backtick inline code berisi pipe di splitTableRow", () => {
      expect(splitTableRow("| A | ``foo | `bar` | baz`` | Escaped \\| ok |")).toEqual([
        "A",
        "``foo | `bar` | baz``",
        "Escaped | ok",
      ]);
      expect(
        normalizeFullyEscapedTableRow("\\| `a | b` \\| kolom \\|")
      ).toBe("| `a | b` | kolom |");
    });
  });

  describe("remarkGfmTables (integrasi MDAST & ekstensi GFM aman)", () => {
    function runPlugin(markdown: string) {
      const tree = fromMarkdown(markdown);
      remarkGfmTables()(tree, { value: markdown });
      return tree;
    }

    it("mengonversi tabel tanpa leading pipe yang mengandung '-', '1.', '>', dan '#' menjadi satu node Table utuh", () => {
      const md = [
        "Simbol | Arti | Contoh",
        ":--- | :---: | ---: |".replace(/ \|$/, ""),
        "- | Minus | `a - b`",
        "1. | Angka | `1. satu`",
        "> | Kutipan | `> teks`",
        "# | Tagar | `# judul`",
      ].join("\n");

      const tree = runPlugin(md);
      expect(tree.children).toHaveLength(1);
      const table = tree.children[0] as Table;
      expect(table.type).toBe("table");
      expect(table.align).toEqual(["left", "center", "right"]);
      expect(table.children).toHaveLength(5);
    });

    it("menangani header tabel tanpa leading pipe yang diawali '-' atau '1.' serta delimiter '- | -'", () => {
      const md1 = ["- | Keterangan", "--- | ---", "1. | Item"].join("\n");
      const tree1 = runPlugin(md1);
      expect(tree1.children).toHaveLength(1);
      expect(tree1.children[0]?.type).toBe("table");

      const md2 = ["Col A | Col B", "- | -", "x | y"].join("\n");
      const tree2 = runPlugin(md2);
      expect(tree2.children).toHaveLength(1);
      expect(tree2.children[0]?.type).toBe("table");
    });

    it("memisahkan tabel dari heading atau list sebenarnya dan tidak salah mengubah setext heading menjadi tabel", () => {
      const setextTree = runPlugin("Judul Bagian\n---\nParagraf biasa.");
      expect(setextTree.children[0]?.type).toBe("heading");

      const tableThenBlankList = runPlugin([
        "A | B",
        "--- | ---",
        "- | Baris tabel",
        "",
        "- Item list luar tabel",
      ].join("\n"));
      expect(tableThenBlankList.children[0]?.type).toBe("table");
      expect(tableThenBlankList.children[1]?.type).toBe("list");
    });

    it("tetap merender tabel di dalam blockquote dengan benar", () => {
      const md = ["> | A | B |", "> | --- | --- |", "> | 1 | 2 |"].join("\n");
      const tree = runPlugin(md);
      expect(tree.children).toHaveLength(1);
      const quote = tree.children[0] as Blockquote;
      expect(quote.type).toBe("blockquote");
      expect(quote.children[0]?.type).toBe("table");
    });

    it("mengubah <br> dan <br/> menjadi node break tanpa mengubah tag HTML lain maupun inline code", () => {
      const md = "| A | B |\n| --- | --- |\n| Baris 1<br>Baris 2<br />Baris 3 | `<br>` <script>x</script> |";
      const tree = runPlugin(md);
      const table = tree.children[0] as Table;
      const bodyRow = table.children[1];
      const cell0Children = bodyRow?.children[0]?.children ?? [];
      const breakNodes = cell0Children.filter((n) => n.type === "break");
      expect(breakNodes).toHaveLength(2);

      const cell1Children = bodyRow?.children[1]?.children ?? [];
      expect(cell1Children.some((n) => n.type === "inlineCode")).toBe(true);
      expect(cell1Children.some((n) => n.type === "break")).toBe(false);
    });

    it("mendukung strikethrough ~~...~~ tanpa merusak ~/path atau ~10ms, mendukung task list, dan autolink URL aman", () => {
      const md = [
        "Ganti ~~kode lama~~ dengan cara baru (~10ms di ~/app) dan cek (https://react.dev).",
        "",
        "- [ ] Belum dikerjakan",
        "- [x] Sudah selesai ~~draft~~",
      ].join("\n");

      const tree = runPlugin(md);
      const paragraph = tree.children[0];
      expect(paragraph?.type).toBe("paragraph");
      if (paragraph?.type === "paragraph") {
        const delNodes = paragraph.children.filter((n) => n.type === "delete");
        expect(delNodes).toHaveLength(1);
        expect(delNodes[0]?.children[0]?.type === "text" ? delNodes[0].children[0].value : "").toBe(
          "kode lama"
        );
        const linkNodes = paragraph.children.filter((n) => n.type === "link");
        expect(linkNodes).toHaveLength(1);
        expect(linkNodes[0]?.url).toBe("https://react.dev/");
      }

      const list = tree.children[1] as List;
      expect(list.type).toBe("list");
      expect(list.children[0]?.checked).toBe(false);
      expect(list.children[1]?.checked).toBe(true);
    });
  });
});

