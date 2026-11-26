import { describe, it, expect, vi, afterEach } from "vitest";
import {
  RequestCancelledError,
  REQUEST_CANCELLED_CODE,
  REQUEST_CANCELLED_STATUS,
  createLinkedAbortController,
  isAbortError,
  throwIfRequestCancelled,
} from "./cancellation";

describe("Utilitas pembatalan request (src/lib/ai/cancellation.ts)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("throwIfRequestCancelled melempar RequestCancelledError jika signal sudah aborted", () => {
    const controller = new AbortController();
    controller.abort();

    try {
      throwIfRequestCancelled(controller.signal);
      expect.fail("harus melempar RequestCancelledError");
    } catch (err) {
      expect(err).toBeInstanceOf(RequestCancelledError);
      const cancelled = err as RequestCancelledError;
      expect(cancelled.code).toBe(REQUEST_CANCELLED_CODE);
      expect(cancelled.statusCode).toBe(REQUEST_CANCELLED_STATUS);
    }

    expect(() => throwIfRequestCancelled(undefined)).not.toThrow();
    expect(() => throwIfRequestCancelled(new AbortController().signal)).not.toThrow();
  });

  it("isAbortError mengenali AbortError maupun pesan abort/timeout", () => {
    expect(isAbortError(Object.assign(new Error("aborted"), { name: "AbortError" }))).toBe(true);
    expect(isAbortError(new Error("Request timeout"))).toBe(true);
    expect(isAbortError(new Error("Network down"))).toBe(false);
    expect(isAbortError(null)).toBe(false);
  });

  it("createLinkedAbortController menolak signal yang sudah aborted sebelum membuat timer/listener", () => {
    const external = new AbortController();
    external.abort();
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const addSpy = vi.spyOn(external.signal, "addEventListener");

    expect(() => createLinkedAbortController(5000, external.signal)).toThrow(
      RequestCancelledError
    );
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(addSpy).not.toHaveBeenCalled();
  });

  it("createLinkedAbortController meneruskan abort eksternal dan membersihkan timer serta listener", () => {
    const external = new AbortController();
    const clearSpy = vi.spyOn(globalThis, "clearTimeout");
    const removeSpy = vi.spyOn(external.signal, "removeEventListener");

    const linked = createLinkedAbortController(5000, external.signal);
    expect(linked.signal.aborted).toBe(false);
    expect(linked.cancelledByCaller()).toBe(false);
    expect(linked.timedOut()).toBe(false);

    external.abort();
    expect(linked.signal.aborted).toBe(true);
    expect(linked.cancelledByCaller()).toBe(true);
    expect(linked.timedOut()).toBe(false);

    linked.cleanup();
    linked.cleanup(); // Idempoten
    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });

  it("createLinkedAbortController menandai timeout internal secara terpisah dari abort pemanggil", async () => {
    const external = new AbortController();
    const linked = createLinkedAbortController(15, external.signal);

    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(linked.signal.aborted).toBe(true);
    expect(linked.timedOut()).toBe(true);
    expect(linked.cancelledByCaller()).toBe(false);

    linked.cleanup();
  });
});

