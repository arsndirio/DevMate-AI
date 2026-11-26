/**
 * src/lib/security/sanitize.ts
 * Utilitas sanitasi URL (mencegah XSS via javascript:/data: URI pada Markdown)
 * dan redaksi secret agar API key tidak pernah bocor ke pesan error atau log.
 */

const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/**
 * Menghapus karakter kontrol ASCII/Unicode (0x00-0x1F dan 0x7F-0x9F) tanpa memicu no-control-regex.
 */
function stripControlCharacters(input: string): string {
  let result = "";
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code > 0x1f && (code < 0x7f || code > 0x9f)) {
      result += input[i];
    }
  }
  return result;
}

/**
 * Memvalidasi dan menyanitasi URL yang dirender di dalam Markdown.
 * Mengembalikan null jika URL berbahaya (mis. javascript:, data:, vbscript:).
 */
export function sanitizeUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== "string") {
    return null;
  }

  // Hapus karakter kontrol dan whitespace di awal/akhir
  const cleaned = stripControlCharacters(rawUrl).trim();
  if (!cleaned) {
    return null;
  }

  // Izinkan anchor internal (#section) atau path relatif (/docs), tetapi tolak protocol-relative (//evil.com)
  if (cleaned.startsWith("#")) {
    return cleaned;
  }
  if (cleaned.startsWith("/") && !cleaned.startsWith("//") && !cleaned.startsWith("/\\")) {
    return cleaned;
  }

  try {
    const parsed = new URL(cleaned);
    if (ALLOWED_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Menghapus pola API key Google (AIza...) dan secret yang diketahui dari teks.
 */
export function redactSecrets(
  text: string,
  knownSecrets: ReadonlyArray<string | undefined> = []
): string {
  if (!text) return "";

  let redacted = text;

  for (const secret of knownSecrets) {
    if (secret && secret.trim().length >= 6) {
      const escaped = secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      redacted = redacted.replace(new RegExp(escaped, "g"), "[REDACTED_SECRET]");
    }
  }

  // Redaksi pola Google API Key (AIza diikuti 30-45 karakter alfanumerik/dash/underscore)
  redacted = redacted.replace(/AIza[0-9A-Za-z\-_]{25,50}/g, "[REDACTED_API_KEY]");

  // Redaksi pola Groq API Key (gsk_ diikuti 20-65 karakter alfanumerik/dash/underscore)
  redacted = redacted.replace(/gsk_[0-9A-Za-z\-_]{20,65}/g, "[REDACTED_API_KEY]");

  return redacted;
}

