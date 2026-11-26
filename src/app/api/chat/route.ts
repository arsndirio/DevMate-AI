/**
 * src/app/api/chat/route.ts
 * Next.js App Router Route Handler untuk POST /api/chat.
 * Menangani pemeriksaan keamanan (origin, content-type, ukuran body, rate limit),
 * validasi input Zod, dan pemanggilan service Gemini di sisi server.
 */

import { NextResponse } from "next/server";
import { ChatRequestSchema, MAX_REQUEST_BODY_BYTES } from "@/validations/chat";
import { GeminiServiceError } from "@/lib/gemini/client";
import { GroqServiceError } from "@/lib/groq/client";
import { dispatchChatGeneration } from "@/lib/ai/registry";
import { evaluateProgrammingDomainScope } from "@/lib/ai/domain-guard";
import {
  DEFAULT_AI_PROVIDER,
  DEFAULT_GEMINI_MODEL_ID,
  DEFAULT_GROQ_MODEL_ID,
} from "@/lib/ai/model-catalog";
import {
  RequestCancelledError,
  REQUEST_CANCELLED_CODE,
  REQUEST_CANCELLED_MESSAGE,
  REQUEST_CANCELLED_STATUS,
  throwIfRequestCancelled,
} from "@/lib/ai/cancellation";
import { validateRequestOrigin } from "@/lib/security/origin-check";
import { checkRateLimit, resolveClientIdentifier } from "@/lib/security/rate-limiter";
import { redactSecrets } from "@/lib/security/sanitize";

const SECURITY_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  "X-Content-Type-Options": "nosniff",
};

function createErrorResponse(
  code: string,
  message: string,
  status: number,
  extraHeaders: Record<string, string> = {}
): NextResponse {
  const safeMessage = redactSecrets(message, [
    process.env.GEMINI_API_KEY,
    process.env.GROQ_API_KEY,
  ]);
  return NextResponse.json(
    {
      error: {
        code,
        message: safeMessage,
      },
    },
    {
      status,
      headers: {
        ...SECURITY_HEADERS,
        ...extraHeaders,
      },
    }
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    // 0. Hentikan segera jika request sudah dibatalkan oleh klien sebelum diproses
    if (request.signal?.aborted) {
      return createErrorResponse(
        REQUEST_CANCELLED_CODE,
        REQUEST_CANCELLED_MESSAGE,
        REQUEST_CANCELLED_STATUS
      );
    }

    // 1. Pemeriksaan Origin / Sec-Fetch-Site
    const originCheck = validateRequestOrigin(request);
    if (!originCheck.valid) {
      return createErrorResponse(
        "FORBIDDEN_ORIGIN",
        originCheck.reason ?? "Origin permintaan tidak diizinkan.",
        403
      );
    }

    // 2. Pemeriksaan Content-Type
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return createErrorResponse(
        "INVALID_CONTENT_TYPE",
        "Header Content-Type harus berupa application/json.",
        400
      );
    }

    // 3. Pemeriksaan awal Content-Length jika tersedia
    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader) {
      const contentLength = Number.parseInt(contentLengthHeader, 10);
      if (!Number.isNaN(contentLength) && contentLength > MAX_REQUEST_BODY_BYTES) {
        return createErrorResponse(
          "PAYLOAD_TOO_LARGE",
          "Ukuran permintaan melebihi batas maksimum yang diizinkan.",
          413
        );
      }
    }

    // 4. Rate Limiting Server-Side
    const clientKey = resolveClientIdentifier(request);
    const rateLimit = checkRateLimit(clientKey);
    if (!rateLimit.allowed) {
      return createErrorResponse(
        "RATE_LIMIT_EXCEEDED",
        `Terlalu banyak permintaan dalam waktu singkat. Silakan coba lagi dalam ${rateLimit.retryAfterSeconds} detik.`,
        429,
        {
          "Retry-After": String(rateLimit.retryAfterSeconds),
        }
      );
    }

    // 5. Baca dan batasi ukuran body aktual sebelum JSON.parse
    const rawBody = await request.text();
    if (!rawBody || rawBody.trim().length === 0) {
      return createErrorResponse(
        "EMPTY_BODY",
        "Body permintaan tidak boleh kosong.",
        400
      );
    }

    const byteLength = Buffer.byteLength(rawBody, "utf8");
    if (byteLength > MAX_REQUEST_BODY_BYTES) {
      return createErrorResponse(
        "PAYLOAD_TOO_LARGE",
        "Ukuran permintaan melebihi batas maksimum yang diizinkan.",
        413
      );
    }

    // 6. Parsing JSON dengan aman
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return createErrorResponse(
        "INVALID_JSON",
        "Format JSON pada body permintaan tidak valid.",
        400
      );
    }

    // 7. Validasi skema menggunakan Zod
    const validation = ChatRequestSchema.safeParse(parsedJson);
    if (!validation.success) {
      const firstIssue = validation.error.issues[0];
      const issueMessage = firstIssue?.message ?? "Data permintaan tidak valid.";
      return createErrorResponse("VALIDATION_ERROR", issueMessage, 400);
    }

    // 7b. Periksa ulang pembatalan tepat sebelum memanggil provider (mis. dibatalkan saat membaca body)
    throwIfRequestCancelled(request.signal);

    // 7c. Lapis 2 Domain Guard: tolak pertanyaan yang jelas di luar pemrograman tanpa memakai kuota API
    const domainCheck = evaluateProgrammingDomainScope(validation.data.messages);
    if (!domainCheck.allowed) {
      const effectiveProvider =
        validation.data.provider ?? validation.data.settings?.provider ?? DEFAULT_AI_PROVIDER;
      const effectiveModel =
        validation.data.model ??
        validation.data.settings?.model ??
        (effectiveProvider === "groq" ? DEFAULT_GROQ_MODEL_ID : DEFAULT_GEMINI_MODEL_ID);
      const timestamp = new Date().toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
      });

      return NextResponse.json(
        {
          reply: domainCheck.reply,
          model: effectiveModel,
          provider: effectiveProvider,
          fallbackUsed: false,
          primaryErrorCode: null,
          domainFiltered: true,
          timestamp,
        },
        {
          status: 200,
          headers: SECURITY_HEADERS,
        }
      );
    }

    // 8. Panggil service AI sesuai provider yang dipilih (melalui registry server)
    const result = await dispatchChatGeneration({
      messages: validation.data.messages,
      settings: validation.data.settings,
      provider: validation.data.provider,
      model: validation.data.model,
      signal: request.signal,
    });

    const timestamp = new Date().toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
    });

    return NextResponse.json(
      {
        reply: result.reply,
        model: result.model,
        provider: result.provider,
        fallbackUsed: result.fallbackUsed,
        primaryErrorCode: result.primaryErrorCode,
        timestamp,
      },
      {
        status: 200,
        headers: SECURITY_HEADERS,
      }
    );
  } catch (error: unknown) {
    if (error instanceof RequestCancelledError || request.signal?.aborted) {
      return createErrorResponse(
        REQUEST_CANCELLED_CODE,
        REQUEST_CANCELLED_MESSAGE,
        REQUEST_CANCELLED_STATUS
      );
    }

    if (error instanceof GeminiServiceError || error instanceof GroqServiceError) {
      return createErrorResponse(error.code, error.message, error.statusCode);
    }

    return createErrorResponse(
      "INTERNAL_SERVER_ERROR",
      "Terjadi kesalahan internal saat memproses permintaan Anda.",
      500
    );
  }
}

function handleMethodNotAllowed(): NextResponse {
  return createErrorResponse(
    "METHOD_NOT_ALLOWED",
    "Metode HTTP tidak diizinkan. Gunakan metode POST.",
    405,
    { Allow: "POST" }
  );
}

export async function GET(): Promise<NextResponse> {
  return handleMethodNotAllowed();
}

export async function PUT(): Promise<NextResponse> {
  return handleMethodNotAllowed();
}

export async function DELETE(): Promise<NextResponse> {
  return handleMethodNotAllowed();
}

export async function PATCH(): Promise<NextResponse> {
  return handleMethodNotAllowed();
}

