/**
 * Pemberitahuan standar yang ditambahkan pada akhir jawaban saat output model
 * terpotong oleh batas panjang token maksimum provider.
 */
export const TRUNCATED_OUTPUT_NOTICE =
  "> **Catatan:** Respons terpotong karena mencapai batas panjang token maksimum. Anda dapat meminta untuk melanjutkan bagian berikutnya." as const;

export interface CodeFenceClosureResult {
  readonly text: string;
  readonly syntheticClosingFenceAdded: boolean;
  readonly syntheticClosingFence: string | null;
}

export interface FinalizedTruncatedReplyResult {
  readonly reply: string;
  readonly rawTextBeforeFinalization: string;
  readonly rawLengthBeforeFinalization: number;
  readonly finalizedLength: number;
  readonly syntheticClosingFenceAdded: boolean;
  readonly syntheticClosingFence: string | null;
  readonly rawHasUnclosedCodeFence: boolean;
  readonly rawHasUnclosedInlineCode: boolean;
  readonly rawCutMidSentenceHeuristic: boolean;
}

function findUnclosedFenceMarker(markdown: string): { char: "`" | "~"; length: number } | null {
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;

  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/);
    if (!match) continue;
    const fence = match[1];
    if (!fence) continue;
    const rest = match[2] ?? "";
    const fenceChar = fence[0] as "`" | "~";

    if (activeFenceChar === null) {
      if (fenceChar === "`" && rest.includes("`")) {
        continue;
      }
      activeFenceChar = fenceChar;
      activeFenceLen = fence.length;
    } else if (
      fenceChar === activeFenceChar &&
      fence.length >= activeFenceLen &&
      rest.trim().length === 0
    ) {
      activeFenceChar = null;
      activeFenceLen = 0;
    }
  }

  return activeFenceChar !== null ? { char: activeFenceChar, length: activeFenceLen } : null;
}

/**
 * Memeriksa apakah markdown memiliki fenced code block pembuka yang belum ditutup di akhir teks.
 */
export function hasUnclosedCodeFence(markdown: string): boolean {
  return findUnclosedFenceMarker(markdown) !== null;
}

/**
 * Memeriksa secara heuristik apakah baris prosa terakhir di luar fenced code block
 * berakhir dengan inline code span backtick yang belum ditutup.
 */
export function hasTrailingUnclosedInlineCodeHeuristic(markdown: string): boolean {
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;
  let lastNonEmptyProseLine: string | null = null;

  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/);
    if (match && match[1]) {
      const fence = match[1];
      const rest = match[2] ?? "";
      const fenceChar = fence[0] as "`" | "~";

      if (activeFenceChar === null) {
        if (!(fenceChar === "`" && rest.includes("`"))) {
          activeFenceChar = fenceChar;
          activeFenceLen = fence.length;
          lastNonEmptyProseLine = null;
          continue;
        }
      } else if (
        fenceChar === activeFenceChar &&
        fence.length >= activeFenceLen &&
        rest.trim().length === 0
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
        lastNonEmptyProseLine = null;
        continue;
      }
    }

    if (activeFenceChar === null && line.trim().length > 0) {
      lastNonEmptyProseLine = line.trimEnd();
    }
  }

  if (activeFenceChar !== null || !lastNonEmptyProseLine) {
    return false;
  }

  let openBacktickRunLen: number | null = null;
  let idx = 0;

  while (idx < lastNonEmptyProseLine.length) {
    const ch = lastNonEmptyProseLine[idx];
    if (openBacktickRunLen === null && ch === "\\") {
      idx += 2;
      continue;
    }

    if (ch === "`") {
      let runLen = 1;
      while (idx + runLen < lastNonEmptyProseLine.length && lastNonEmptyProseLine[idx + runLen] === "`") {
        runLen += 1;
      }
      if (openBacktickRunLen === null) {
        openBacktickRunLen = runLen;
      } else if (runLen === openBacktickRunLen) {
        openBacktickRunLen = null;
      }
      idx += runLen;
      continue;
    }

    idx += 1;
  }

  return openBacktickRunLen !== null;
}

/**
 * Menilai secara heuristik (bukan kepastian absolut) apakah teks mentah pra-finalisasi
 * tampak terpotong di tengah kalimat, inline code, atau di dalam fenced code block.
 */
export function looksCutMidSentenceHeuristic(
  rawMarkdown: string,
  options?: {
    readonly rawHasUnclosedCodeFence?: boolean | undefined;
    readonly rawHasUnclosedInlineCode?: boolean | undefined;
  }
): boolean {
  const trimmedEnd = rawMarkdown.trimEnd();
  if (!trimmedEnd) {
    return false;
  }

  const unclosedFence = options?.rawHasUnclosedCodeFence ?? hasUnclosedCodeFence(trimmedEnd);
  if (unclosedFence) {
    return true;
  }

  const unclosedInline =
    options?.rawHasUnclosedInlineCode ?? hasTrailingUnclosedInlineCodeHeuristic(trimmedEnd);
  if (unclosedInline) {
    return true;
  }

  return !/(?:[.!?:)"'\]}`|]|```|~~~)$/.test(trimmedEnd);
}

/**
 * Menutup fenced code block Markdown yang belum sempat ditutup akibat truncation
 * sekaligus melaporkan metadata apakah penutup sintetis ditambahkan.
 */
export function closeUnclosedCodeFenceWithMetadata(markdown: string): CodeFenceClosureResult {
  const unclosed = findUnclosedFenceMarker(markdown);
  if (!unclosed) {
    return {
      text: markdown,
      syntheticClosingFenceAdded: false,
      syntheticClosingFence: null,
    };
  }

  const syntheticClosingFence = `\n${unclosed.char.repeat(unclosed.length)}`;
  return {
    text: `${markdown}${syntheticClosingFence}`,
    syntheticClosingFenceAdded: true,
    syntheticClosingFence,
  };
}

/**
 * Menutup fenced code block Markdown yang belum sempat ditutup akibat truncation
 * agar blok kode tetap ter-render dengan aman di antarmuka chat.
 */
export function closeUnclosedCodeFence(markdown: string): string {
  return closeUnclosedCodeFenceWithMetadata(markdown).text;
}

/**
 * Memformat jawaban parsial yang terpotong batas token dan mengembalikan metadata
 * pra-finalisasi vs hasil finalisasi tanpa mengubah output akhir UI.
 */
export function finalizeTruncatedReplyWithMetadata(text: string): FinalizedTruncatedReplyResult {
  const rawTextBeforeFinalization = text.trimEnd();
  const closed = closeUnclosedCodeFenceWithMetadata(rawTextBeforeFinalization);
  const reply = `${closed.text}\n\n${TRUNCATED_OUTPUT_NOTICE}`;
  const rawHasUnclosedCodeFence = closed.syntheticClosingFenceAdded;
  const rawHasUnclosedInlineCode = hasTrailingUnclosedInlineCodeHeuristic(rawTextBeforeFinalization);
  const rawCutMidSentenceHeuristic = looksCutMidSentenceHeuristic(rawTextBeforeFinalization, {
    rawHasUnclosedCodeFence,
    rawHasUnclosedInlineCode,
  });

  return {
    reply,
    rawTextBeforeFinalization,
    rawLengthBeforeFinalization: rawTextBeforeFinalization.length,
    finalizedLength: reply.length,
    syntheticClosingFenceAdded: closed.syntheticClosingFenceAdded,
    syntheticClosingFence: closed.syntheticClosingFence,
    rawHasUnclosedCodeFence,
    rawHasUnclosedInlineCode,
    rawCutMidSentenceHeuristic,
  };
}

/**
 * Memformat jawaban parsial yang terpotong batas token dengan menutup code fence
 * yang belum selesai dan menyertakan pemberitahuan truncation standar.
 */
export function finalizeTruncatedReply(text: string): string {
  return finalizeTruncatedReplyWithMetadata(text).reply;
}

