import { describe, it, expect } from "vitest";
import {
  DOMAIN_OUT_OF_SCOPE_REPLY,
  evaluateProgrammingDomainScope,
} from "./domain-guard";

describe("evaluateProgrammingDomainScope (src/lib/ai/domain-guard.ts)", () => {
  it("menolak topik yang jelas di luar pemrograman tanpa sinyal teknis untuk menghemat kuota API", () => {
    const offTopicPrompts = [
      "Buatkan resep nasi goreng spesial yang enak",
      "Siapa presiden Indonesia saat ini?",
      "Apa ibu kota negara Jepang?",
      "Buatkan puisi cinta untuk ulang tahun",
      "Bagaimana ramalan zodiak Leo hari ini?",
      "Obat sakit kepala yang paling ampuh apa ya?",
    ];

    for (const content of offTopicPrompts) {
      const res = evaluateProgrammingDomainScope([{ role: "user", content }]);
      expect(res.allowed).toBe(false);
      if (!res.allowed) {
        expect(res.reason).toBe("explicit_off_topic");
        expect(res.reply).toBe(DOMAIN_OUT_OF_SCOPE_REPLY);
      }
    }
  });

  it("meloloskan sapaan seperti halo agar dijawab AI dengan konteks menawarkan bantuan programming", () => {
    for (const greeting of ["halo", "Halo!", "hai devmate", "Selamat pagi", "hello"]) {
      const res = evaluateProgrammingDomainScope([{ role: "user", content: greeting }]);
      expect(res).toEqual({ allowed: true, reason: "pass_to_llm" });
    }
  });

  it("meloloskan pertanyaan pemrograman dan tetap menghindari false positive bila mengandung kode atau istilah teknis", () => {
    const validProgrammingPrompts = [
      "Kenapa muncul TypeError: Cannot read properties of undefined?",
      "Tolong review query SQL ini agar lebih aman dari injection",
      "Bagaimana cara membuat tabel HTML daftar resep masakan?",
      "Contoh fetch JSON data presiden dari endpoint API Next.js",
      "```ts\nconst x = items.map((item) => item.id);\n```",
      "Lanjutkan penjelasan poin nomor 2 tadi",
      "apa itu java? jelaskan singkat saja",
    ];

    for (const content of validProgrammingPrompts) {
      const res = evaluateProgrammingDomainScope([{ role: "user", content }]);
      expect(res.allowed).toBe(true);
    }
  });
});
