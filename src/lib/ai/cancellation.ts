/**
 * src/lib/ai/cancellation.ts
 * Utilitas bersama untuk propagasi pembatalan request (AbortSignal) dan timeout internal
 * di seluruh lapisan (Browser -> Route Handler -> Registry -> Gemini / Groq).
 */

export const REQUEST_CANCELLED_CODE = "REQUEST_CANCELLED" as const;
export const REQUEST_CANCELLED_STATUS = 499;
export const REQUEST_CANCELLED_MESSAGE =
  "Permintaan dibatalkan oleh pengguna.";

/**
 * Error khusus untuk menandakan bahwa request dibatalkan oleh klien/pengguna,
 * bukan disebabkan oleh kegagalan provider ataupun timeout internal.
 */
export class RequestCancelledError extends Error {
  public readonly code = REQUEST_CANCELLED_CODE;
  public readonly statusCode = REQUEST_CANCELLED_STATUS;

  constructor(message: string = REQUEST_CANCELLED_MESSAGE) {
    super(message);
    this.name = "RequestCancelledError";
  }
}

/**
 * Memeriksa apakah error merupakan pembatalan atau timeout berbasis AbortError.
 */
export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const errName = "name" in error && typeof error.name === "string" ? error.name : "";
  const errMsg = "message" in error && typeof error.message === "string" ? error.message : "";
  return (
    errName === "AbortError" ||
    errMsg.toLowerCase().includes("aborted") ||
    errMsg.toLowerCase().includes("timeout")
  );
}

/**
 * Melempar RequestCancelledError apabila AbortSignal sudah berstatus aborted
 * sebelum atau di sela proses provider dijalankan.
 */
export function throwIfRequestCancelled(signal?: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new RequestCancelledError();
  }
}

export interface LinkedAbortSignalHandle {
  signal: AbortSignal;
  timedOut: () => boolean;
  cancelledByCaller: () => boolean;
  cleanup: () => void;
}

/**
 * Menggabungkan batas waktu internal (`timeoutMs`) dengan `externalSignal` opsional ke dalam
 * satu `AbortController`, sekaligus membedakan sumber pembatalan dan menyediakan fungsi `cleanup()`
 * untuk membersihkan timer dan event listener secara deterministik.
 */
export function createLinkedAbortController(
  timeoutMs: number,
  externalSignal?: AbortSignal | undefined
): LinkedAbortSignalHandle {
  throwIfRequestCancelled(externalSignal);

  const controller = new AbortController();
  let didTimeout = false;
  let didExternalAbort = false;
  let cleanedUp = false;

  const onExternalAbort = (): void => {
    didExternalAbort = true;
    controller.abort();
  };

  if (externalSignal) {
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const timeoutId = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);

  const cleanup = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  };

  return {
    signal: controller.signal,
    timedOut: () => didTimeout,
    cancelledByCaller: () => didExternalAbort || Boolean(externalSignal?.aborted),
    cleanup,
  };
}

