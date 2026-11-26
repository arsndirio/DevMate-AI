import { describe, it, expect } from "vitest";
import {
  buildSystemInstruction,
  detectRequestedDetailLevel,
  resolveDetailLevel,
} from "./prompts";
import type { AnalysisSettingsInput } from "@/validations/chat";

const BASE_SETTINGS: AnalysisSettingsInput = {
  responseLanguage: "id",
  experienceLevel: "intermediate",
  programmingLanguage: "typescript",
  analysisFocus: "error",
};

describe("buildSystemInstruction & Detail Level Resolution (src/lib/gemini/prompts.ts)", () => {
  describe("detectRequestedDetailLevel & resolveDetailLevel", () => {
    it("mendeteksi permintaan eksplisit 'ringkas', 'singkat', dan 'langsung saja' sebagai 'concise'", () => {
      expect(
        detectRequestedDetailLevel("Jelaskan perbedaan const, let, dan var secara ringkas.")
      ).toBe("concise");
      expect(detectRequestedDetailLevel("Tolong berikan jawaban singkat saja.")).toBe("concise");
      expect(detectRequestedDetailLevel("Langsung saja ke solusinya.")).toBe("concise");
    });

    it("mendeteksi permintaan eksplisit 'secara mendalam' sebagai 'deep'", () => {
      expect(
        detectRequestedDetailLevel("Jelaskan arsitektur event loop ini secara mendalam.")
      ).toBe("deep");
    });

    it("memprioritaskan permintaan 'ringkas' di pesan pengguna di atas pengaturan detailLevel 'deep'", () => {
      const settingsWithDeep: AnalysisSettingsInput = {
        ...BASE_SETTINGS,
        detailLevel: "deep",
      };

      expect(
        resolveDetailLevel(settingsWithDeep, "Jelaskan secara ringkas apa itu closure")
      ).toBe("concise");
    });

    it("menggunakan pengaturan detailLevel dari settings jika pesan tidak memuat kata kunci eksplisit", () => {
      expect(
        resolveDetailLevel({ ...BASE_SETTINGS, detailLevel: "concise" }, "Apa itu closure?")
      ).toBe("concise");
      expect(
        resolveDetailLevel({ ...BASE_SETTINGS, detailLevel: "balanced" }, "Apa itu closure?")
      ).toBe("balanced");
      expect(
        resolveDetailLevel({ ...BASE_SETTINGS, detailLevel: "deep" }, "Apa itu closure?")
      ).toBe("deep");
      expect(resolveDetailLevel(BASE_SETTINGS, "Apa itu closure?")).toBe("balanced");
    });
  });

  describe("buildSystemInstruction — Tingkat Detail Jawaban", () => {
    it("menghasilkan instruksi RINGKAS ketika detailLevel 'concise' dipilih atau diminta pengguna", () => {
      const instructionFromSetting = buildSystemInstruction({
        ...BASE_SETTINGS,
        detailLevel: "concise",
      });
      expect(instructionFromSetting).toContain("RINGKAS");
      expect(instructionFromSetting).toContain("langsung ke inti");
      expect(instructionFromSetting).toContain("jangan gunakan heading/subheading berlapis");

      const instructionFromPrompt = buildSystemInstruction(
        BASE_SETTINGS,
        "Jelaskan secara singkat perbedaan interface dan type"
      );
      expect(instructionFromPrompt).toContain("RINGKAS");
      expect(instructionFromPrompt).toContain(
        "Pengguna secara eksplisit meminta jawaban ringkas/singkat"
      );
    });

    it("menghasilkan instruksi SEDANG dan MENDALAM dengan benar", () => {
      const balancedInstruction = buildSystemInstruction({
        ...BASE_SETTINGS,
        detailLevel: "balanced",
      });
      expect(balancedInstruction).toContain("SEDANG");
      expect(balancedInstruction).toContain("terstruktur secara proporsional");

      const deepInstruction = buildSystemInstruction({
        ...BASE_SETTINGS,
        detailLevel: "deep",
      });
      expect(deepInstruction).toContain("MENDALAM");
      expect(deepInstruction).toContain("edge cases");
      expect(deepInstruction).toContain("pertimbangan arsitektur");
    });
  });

  describe("buildSystemInstruction — Prinsip Akurasi Teknis", () => {
    it("memuat seluruh guardrail akurasi teknis untuk mencegah klaim keliru", () => {
      const instruction = buildSystemInstruction(BASE_SETTINGS);

      // 1. Larangan klaim performa V8 tanpa dasar untuk const
      expect(instruction).toContain(
        "Jangan membuat klaim performa atau optimasi mesin (seperti V8 JIT compiler) tanpa dasar teknis yang kuat"
      );
      expect(instruction).toContain(
        "Jangan menyatakan bahwa penggunaan `const` otomatis membuat kode dieksekusi lebih cepat dibandingkan `let`"
      );

      // 2. Perbedaan immutability of binding vs immutability of object
      expect(instruction).toContain("immutability of binding");
      expect(instruction).toContain("immutability of object/value");
      expect(instruction).toContain("Object.freeze()");

      // 3. Kontrak read-only props React vs const
      expect(instruction).toContain(
        "Jangan menyatakan bahwa `const` memberikan proteksi khusus terhadap mutasi `props` di React"
      );
      expect(instruction).toContain(
        "React memperlakukan `props` sebagai read-only berdasarkan kontrak penggunaan dan arsitektur React"
      );

      // 4. Akurasi var (function scope) vs implicit global
      expect(instruction).toContain("Jangan menyebut `var` sebagai implicit global secara umum");
      expect(instruction).toContain("function scope");

      // 5. Kejujuran teknis & pengakuan ketidakpastian
      expect(instruction).toContain(
        "Utamakan ketepatan teknis daripada jawaban yang terdengar meyakinkan"
      );
      expect(instruction).toContain("nyatakan ketidakpastian secara eksplisit");
    });
  });
});

