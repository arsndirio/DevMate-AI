/**
 * src/lib/security/origin-check.ts
 * Pemeriksaan Origin dan Sec-Fetch-Site untuk melindungi endpoint POST /api/chat
 * dari pemanggilan lintas situs (CSRF / unauthorized cross-origin requests).
 */

export interface OriginCheckResult {
  valid: boolean;
  reason?: string;
}

/**
 * Memeriksa apakah request berasal dari origin yang diizinkan (same-origin
 * atau terdaftar di ALLOWED_ORIGINS).
 */
export function validateRequestOrigin(request: Request): OriginCheckResult {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite.toLowerCase() === "cross-site") {
    return {
      valid: false,
      reason: "Permintaan lintas situs (cross-site) tidak diizinkan.",
    };
  }

  const originHeader = request.headers.get("origin");

  // Jika header Origin ada (wajib dikirim browser pada POST request), validasi terhadap host
  if (originHeader) {
    if (originHeader === "null") {
      return {
        valid: false,
        reason: "Origin tidak valid.",
      };
    }

    let originUrl: URL;
    try {
      originUrl = new URL(originHeader);
    } catch {
      return {
        valid: false,
        reason: "Format header Origin tidak valid.",
      };
    }

    // Periksa daftar ALLOWED_ORIGINS dari environment jika dikonfigurasi
    const allowedOriginsEnv = process.env.ALLOWED_ORIGINS;
    if (allowedOriginsEnv) {
      const allowedList = allowedOriginsEnv
        .split(",")
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);

      if (allowedList.includes(originUrl.origin.toLowerCase())) {
        return { valid: true };
      }
    }

    // Bandingkan dengan Host header atau URL request
    const hostHeader = request.headers.get("host");
    if (hostHeader) {
      if (originUrl.host.toLowerCase() === hostHeader.toLowerCase()) {
        return { valid: true };
      }
      return {
        valid: false,
        reason: "Origin permintaan tidak sesuai dengan host aplikasi.",
      };
    }

    try {
      const reqUrl = new URL(request.url);
      if (originUrl.host.toLowerCase() === reqUrl.host.toLowerCase()) {
        return { valid: true };
      }
    } catch {
      // Abaikan jika request.url relatif
    }

    return {
      valid: false,
      reason: "Origin permintaan tidak diizinkan.",
    };
  }

  return { valid: true };
}

