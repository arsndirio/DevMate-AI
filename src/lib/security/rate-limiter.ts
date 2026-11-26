/**
 * src/lib/security/rate-limiter.ts
 * Pembatas laju permintaan (rate limiter) di sisi server.
 *
 * CATATAN ARSITEKTUR & KEAMANAN:
 * - Tidak mempercayai header X-Forwarded-For secara membabi buta dari klien
 *   kecuali variabel lingkungan TRUST_PROXY=true diaktifkan di balik reverse proxy tepercaya.
 * - Menggunakan penyimpanan in-memory dengan batas ukuran map (MAX_TRACKED_CLIENTS)
 *   untuk lingkungan lokal / single-instance. Untuk deployment multi-instance/serverless,
 *   gunakan penyimpan terdistribusi seperti Redis.
 */

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
}

export interface RateLimitStatus {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

interface ClientBucket {
  timestamps: number[];
}

const DEFAULT_CONFIG: RateLimitConfig = {
  windowMs: 60_000, // 1 menit
  maxRequests: 15, // Maksimal 15 request per menit
};

const MAX_TRACKED_CLIENTS = 1000;
const clientBuckets = new Map<string, ClientBucket>();

/**
 * Mengekstrak identitas klien secara aman tanpa mempercayai X-Forwarded-For mentah.
 */
export function resolveClientIdentifier(request: Request): string {
  const trustProxy = process.env.TRUST_PROXY === "true";

  if (trustProxy) {
    const forwardedFor = request.headers.get("x-forwarded-for");
    if (forwardedFor) {
      // Ambil IP paling kanan yang ditambahkan oleh proxy tepercaya terakhir, atau IP pertama jika standar
      const ips = forwardedFor
        .split(",")
        .map((ip) => ip.trim())
        .filter(Boolean);
      const trustedIp = ips[ips.length - 1];
      if (trustedIp) {
        return `ip:${trustedIp.slice(0, 64)}`;
      }
    }

    const realIp = request.headers.get("x-real-ip");
    if (realIp && realIp.trim()) {
      return `ip:${realIp.trim().slice(0, 64)}`;
    }
  }

  // Untuk server lokal atau tanpa reverse proxy yang dikonfigurasi, gunakan bucket lokal per host + user-agent hash sederhana
  const host = request.headers.get("host") ?? "localhost";
  const userAgent = (request.headers.get("user-agent") ?? "default-agent").slice(0, 80);
  return `local:${host}:${userAgent}`;
}

/**
 * Memeriksa dan mencatat permintaan untuk kunci klien tertentu.
 */
export function checkRateLimit(
  clientKey: string,
  config: RateLimitConfig = DEFAULT_CONFIG,
  nowMs: number = Date.now()
): RateLimitStatus {
  const windowStart = nowMs - config.windowMs;

  // Bersihkan entri kedaluwarsa jika jumlah klien yang dilacak mendekati batas
  if (clientBuckets.size >= MAX_TRACKED_CLIENTS && !clientBuckets.has(clientKey)) {
    for (const [key, bucket] of clientBuckets.entries()) {
      const active = bucket.timestamps.filter((t) => t > windowStart);
      if (active.length === 0) {
        clientBuckets.delete(key);
      } else {
        bucket.timestamps = active;
      }
    }
    // Jika masih penuh, hapus entri paling awal
    if (clientBuckets.size >= MAX_TRACKED_CLIENTS) {
      const oldestKey = clientBuckets.keys().next().value;
      if (oldestKey !== undefined) {
        clientBuckets.delete(oldestKey);
      }
    }
  }

  const existing = clientBuckets.get(clientKey) ?? { timestamps: [] };
  const validTimestamps = existing.timestamps.filter((t) => t > windowStart);

  if (validTimestamps.length >= config.maxRequests) {
    const oldestInWindow = validTimestamps[0] ?? nowMs;
    const retryAfterMs = Math.max(1000, oldestInWindow + config.windowMs - nowMs);
    clientBuckets.set(clientKey, { timestamps: validTimestamps });

    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  validTimestamps.push(nowMs);
  clientBuckets.set(clientKey, { timestamps: validTimestamps });

  return {
    allowed: true,
    remaining: Math.max(0, config.maxRequests - validTimestamps.length),
    retryAfterSeconds: 0,
  };
}

/**
 * Mereset seluruh state rate limiter (digunakan untuk unit testing).
 */
export function resetRateLimiter(): void {
  clientBuckets.clear();
}

