/**
 * src/lib/ai/domain-guard.ts
 * Lapis 2 pra-filter domain pemrograman deterministik di sisi server (zero-cost / hemat kuota API).
 * Menolak pertanyaan yang jelas-jelas di luar domain pemrograman sebelum memanggil Gemini/Groq,
 * sambil meloloskan sapaan singkat, kode/istilah teknis, serta pertanyaan ambigu atau lanjutan ke Lapis 1.
 */

import type { ChatMessageInput } from "@/validations/chat";

export const DOMAIN_OUT_OF_SCOPE_REPLY =
  "Maaf, saya adalah **DevMate AI** yang difokuskan khusus untuk membantu pemecahan masalah pemrograman (debugging bug, analisis pesan error, code review, dan refactoring). Saya tidak melayani pertanyaan umum di luar topik pemrograman. Silakan kirimkan pesan error, potongan kode, atau kendala teknis yang sedang Anda hadapi.";

const CODE_SYNTAX_SIGNAL_REGEX =
  /```|~~~|`[^`\n]+`|=>|===|!==|<\/|\/>|\b(?:import|export|const|let|var|def|class|interface|struct|fn|async|await)\b\s+[a-zA-Z_$]|function\s*\(|->|::|\$[a-zA-Z_]\w*|\.[a-zA-Z_]\w*\(/i;

const PROGRAMMING_KEYWORD_REGEX =
  /\b(?:bug|bugs|debug|debugging|error|errors|exception|stack\s*trace|traceback|koding|coding|kode|program|pemrograman|programming|programmer|developer|syntax|compile|compiler|runtime|refactor|refactoring|code\s*review|lint|eslint|typecheck|tsc|unit\s*test|vitest|jest|playwright|cypress|algoritma|algorithm|struktur\s*data|data\s*structure|variabel|variable|fungsi|function|method|interface|enum|generic|promise|callback|closure|hook|usestate|useeffect|usememo|usecallback|component|props|state|dom|html|css|scss|tailwind|javascript|typescript|tsx|jsx|react|next\.?js|vue|nuxt|angular|svelte|node\.?js|express|nestjs|npm|yarn|pnpm|python|django|flask|fastapi|php|laravel|composer|java|spring|kotlin|swift|flutter|dart|golang|rust|c\+\+|c#|dotnet|sql|mysql|mariadb|postgres|postgresql|sqlite|mongodb|redis|prisma|drizzle|query|database|tabel|schema|migration|api|rest|restful|graphql|endpoint|webhook|http|https|fetch|axios|cors|json|xml|yaml|toml|env|jwt|oauth|auth|authentication|cookie|session|middleware|route|router|server|backend|frontend|fullstack|git|github|commit|branch|merge|rebase|docker|kubernetes|linux|ubuntu|bash|shell|powershell|terminal|cli|regex|cron|null|undefined|nan|typeerror|referenceerror|syntaxerror|localhost|deploy|deployment|vercel)\b/i;

const EXPLICIT_OFF_TOPIC_PATTERNS: ReadonlyArray<RegExp> = [
  // Kuliner & resep masakan
  /\b(?:resep(?:\s+masakan)?|cara\s+(?:memasak|bikin|membuat)\s+(?:nasi|mie|kue|soto|bakso|rendang|ayam|sambal|kopi|teh|minuman|makanan|roti|bolu)|bumbu\s+(?:dasar|masak)|menu\s+makan(?:an)?)\b/i,
  // Politik, tokoh negara, geografi & sejarah umum
  /\b(?:ibu\s+kota\s+(?:negara|[a-z]+)|presiden\s+(?:indonesia|amerika|ri|ke-?\d|saat\s+ini|pertama|sekarang)|wakil\s+presiden|perdana\s+menteri|menteri\s+(?:keuangan|pendidikan|kesehatan)|pemilu|pilpres|sejarah\s+(?:kemerdekaan|perang\s+dunia|kerajaan|majapahit)|pahlawan\s+nasional)\b/i,
  // Hiburan, sastra umum, ramalan, olahraga non-IT
  /\b(?:ramalan\s+zodiak|zodiak\s+(?:hari\s+ini|kamu)|arti\s+mimpi|buatkan\s+(?:puisi|pantun|cerpen|cerita\s+(?:cinta|horor|lucu)|lirik\s+lagu|khutbah|pidato)|jadwal\s+(?:bola|pertandingan|sholat)|klasemen\s+liga|skor\s+pertandingan|tebak\s+(?:togel|shio))\b/i,
  // Kesehatan, diet & percintaan
  /\b(?:obat\s+(?:sakit|demam|batuk|pilek|kepala|maag)|gejala\s+penyakit|cara\s+(?:diet|menurunkan\s+berat\s+badan|pdkt|melupakan\s+mantan)|tips\s+(?:percintaan|asmara|rumah\s+tangga))\b/i,
];

export type DomainScopeCheckResult =
  | { readonly allowed: true; readonly reason: "programming_signal" | "pass_to_llm" }
  | { readonly allowed: false; readonly reason: "explicit_off_topic"; readonly reply: string };

/**
 * Memeriksa apakah pesan pengguna terbaru merupakan permintaan di luar domain pemrograman
 * yang dapat ditolak secara lokal sebelum memanggil provider AI eksternal.
 */
export function evaluateProgrammingDomainScope(
  messages: ReadonlyArray<ChatMessageInput>
): DomainScopeCheckResult {
  const latestMessage = messages[messages.length - 1];
  const content = latestMessage?.content?.trim() ?? "";

  if (!content) {
    return { allowed: true, reason: "pass_to_llm" };
  }

  if (CODE_SYNTAX_SIGNAL_REGEX.test(content) || PROGRAMMING_KEYWORD_REGEX.test(content)) {
    return { allowed: true, reason: "programming_signal" };
  }

  for (const pattern of EXPLICIT_OFF_TOPIC_PATTERNS) {
    if (pattern.test(content)) {
      return {
        allowed: false,
        reason: "explicit_off_topic",
        reply: DOMAIN_OUT_OF_SCOPE_REPLY,
      };
    }
  }

  return { allowed: true, reason: "pass_to_llm" };
}
