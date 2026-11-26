/**
 * src/lib/utils/markdown-table.ts
 * Plugin Remark kustom untuk mem-parsing tabel GitHub Flavored Markdown (GFM)
 * serta ekstensi GFM aman (break <br>, strikethrough, task list, autolink)
 * ke dalam node MDAST tanpa dependensi eksternal tambahan maupun rehype-raw.
 *
 * Menangani:
 * - Tabel Markdown GFM standar dan tanpa leading pipe (termasuk baris yang diawali `-`, `1.`, `>`, `#`).
 * - Karakter pipe yang di-escape (\| atau \\|) dan pipe di dalam inline code (single/multi-backtick).
 * - Tag <br> / <br/> aman menjadi node MDAST `break` tanpa mengaktifkan raw HTML berbahaya.
 * - Perataan kolom (:---, :---:, ---:), strikethrough (~~...~~), task list (- [ ] / - [x]), dan autolink HTTP(S).
 * - Pelestarian utuh blok kode (fenced/inline code) dan karakter backslash non-pipe (\n, \d, path).
 */

import { fromMarkdown } from "mdast-util-from-markdown";
import type {
  AlignType,
  BlockContent,
  Break,
  DefinitionContent,
  Delete,
  Html,
  Link,
  ListItem,
  PhrasingContent,
  Root,
  RootContent,
  Table,
  TableCell,
  TableRow,
  Text,
} from "mdast";
import { sanitizeUrl } from "@/lib/security/sanitize";

const DELIMITER_CELL_REGEX = /^:?-+:?$/;
const SAFE_BR_HTML_REGEX = /^<br\s*\/?>$/i;
const TASK_LIST_PREFIX_REGEX = /^\[( |x|X)\](?:\s+|$)/;
const BARE_URL_CANDIDATE_REGEX = /https?:\/\/[^\s<>]+/gi;
const TRAILING_URL_PUNCTUATION = new Set([".", ",", ":", ";", "!", "?", "'", '"']);

function findClosingBackticks(text: string, openIndex: number, tickLen: number): number {
  let pos = openIndex + tickLen;
  while (pos < text.length) {
    if (text[pos] === "`") {
      let runLen = 1;
      while (pos + runLen < text.length && text[pos + runLen] === "`") {
        runLen += 1;
      }
      if (runLen === tickLen) {
        return pos;
      }
      pos += runLen;
      continue;
    }
    pos += 1;
  }
  return -1;
}

function hasUnescapedPipeOutsideCode(line: string): boolean {
  let openTickLen = 0;
  let i = 0;

  while (i < line.length) {
    const ch = line[i];

    if (ch === "`") {
      let tickLen = 1;
      while (i + tickLen < line.length && line[i + tickLen] === "`") {
        tickLen += 1;
      }

      if (openTickLen === 0) {
        if (findClosingBackticks(line, i, tickLen) !== -1) {
          openTickLen = tickLen;
        }
      } else if (tickLen === openTickLen) {
        openTickLen = 0;
      }

      i += tickLen;
      continue;
    }

    if (openTickLen > 0) {
      i += 1;
      continue;
    }

    if (ch === "\\") {
      i += line[i + 1] !== undefined ? 2 : 1;
      continue;
    }

    if (ch === "|") {
      return true;
    }

    i += 1;
  }

  return false;
}

/**
 * Menormalkan baris tabel apabila seluruh karakter pipe pembatas kolom pada baris tersebut
 * mengalami escape berlebih (mis. \| Kolom 1 \| Kolom 2 \|).
 */
export function normalizeFullyEscapedTableRow(line: string): string {
  const trimmed = line.trim();
  if (!hasUnescapedPipeOutsideCode(trimmed) && trimmed.includes("\\|")) {
    return trimmed.replace(/\\\|/g, "|");
  }
  return trimmed;
}

/**
 * Memecah satu baris tabel Markdown menjadi array string sel.
 * - Memisahkan sel hanya pada karakter `|` yang tidak di-escape dan berada di luar inline code (single/multi backtick).
 * - Mengubah `\|` atau `\\|` di dalam sel menjadi `|` bersih agar tidak tampil literal.
 * - Mempertahankan backslash untuk karakter selain pipe (mis. `\d+`, `\n`, `C:\Users`).
 */
export function splitTableRow(rawLine: string): string[] {
  const line = normalizeFullyEscapedTableRow(rawLine);
  if (!line.includes("|")) {
    return [];
  }

  let inner = line;
  if (inner.startsWith("|")) {
    inner = inner.slice(1);
  }
  if (/(?:^|[^\\])(?:\\\\)*\|$/.test(inner)) {
    inner = inner.slice(0, -1);
  }

  const cells: string[] = [];
  let current = "";
  let openTickLen = 0;
  let i = 0;

  while (i < inner.length) {
    const ch = inner[i];

    if (ch === "\\") {
      const remaining = inner.slice(i);
      const escapedPipeMatch = /^\\+\|/.exec(remaining);
      if (escapedPipeMatch) {
        current += "|";
        i += escapedPipeMatch[0].length;
        continue;
      }

      const nextChar = inner[i + 1];
      if (nextChar !== undefined) {
        current += ch + nextChar;
        i += 2;
        continue;
      }

      current += ch;
      i += 1;
      continue;
    }

    if (ch === "`") {
      let tickLen = 1;
      while (i + tickLen < inner.length && inner[i + tickLen] === "`") {
        tickLen += 1;
      }

      if (openTickLen === 0) {
        if (findClosingBackticks(inner, i, tickLen) !== -1) {
          openTickLen = tickLen;
        }
      } else if (tickLen === openTickLen) {
        openTickLen = 0;
      }

      current += inner.slice(i, i + tickLen);
      i += tickLen;
      continue;
    }

    if (ch === "|" && openTickLen === 0) {
      cells.push(current.trim());
      current = "";
      i += 1;
      continue;
    }

    current += ch;
    i += 1;
  }

  cells.push(current.trim());
  return cells;
}

/**
 * Memeriksa apakah suatu baris merupakan baris delimiter tabel GFM (mis. | :--- | :---: | ---: |).
 */
export function isTableDelimiterRow(rawLine: string): boolean {
  const line = normalizeFullyEscapedTableRow(rawLine);
  if (!line.includes("|")) {
    return false;
  }

  const cells = splitTableRow(line);
  if (cells.length === 0) {
    return false;
  }

  return cells.every((cell) => DELIMITER_CELL_REGEX.test(cell.trim()));
}

/**
 * Menentukan perataan kolom (left, center, right, atau null) dari sel baris delimiter.
 */
export function parseColumnAlignments(delimiterCells: ReadonlyArray<string>): AlignType[] {
  return delimiterCells.map((raw) => {
    const cell = raw.trim();
    const startsWithColon = cell.startsWith(":");
    const endsWithColon = cell.endsWith(":");
    if (startsWithColon && endsWithColon) return "center";
    if (startsWithColon) return "left";
    if (endsWithColon) return "right";
    return null;
  });
}

/**
 * Mengonversi teks di dalam sel tabel menjadi node phrasing MDAST tanpa memicu block parser
 * (sehingga nilai sel seperti `-`, `1.`, `>`, `#`, atau `<br/>` tetap dirender sebagai phrasing).
 */
function parseCellInlineNodes(cellText: string): PhrasingContent[] {
  const trimmed = cellText.trim();
  if (!trimmed) {
    return [];
  }

  const parsed = fromMarkdown(`p ${trimmed}`);
  const firstChild = parsed.children[0];
  if (firstChild && firstChild.type === "paragraph") {
    const children = [...firstChild.children];
    const firstPhrasing = children[0];
    if (firstPhrasing && firstPhrasing.type === "text" && firstPhrasing.value.startsWith("p ")) {
      const stripped = firstPhrasing.value.slice(2);
      if (stripped.length > 0) {
        children[0] = { type: "text", value: stripped };
      } else {
        children.shift();
      }
      return children;
    }
  }

  return [{ type: "text", value: trimmed }];
}

function buildTableRowNode(
  cellStrings: ReadonlyArray<string>,
  columnCount: number
): TableRow {
  const cells: TableCell[] = [];

  for (let col = 0; col < columnCount; col++) {
    const rawCell = cellStrings[col] ?? "";
    cells.push({
      type: "tableCell",
      children: parseCellInlineNodes(rawCell),
    });
  }

  return {
    type: "tableRow",
    children: cells,
  };
}

/**
 * Memeriksa dan memecah teks paragraf mentah menjadi rangkaian node MDAST
 * (paragraf/blok biasa dan/atau node Table GFM jika ditemukan struktur tabel yang valid).
 */
export function parseParagraphWithTables(
  rawParagraphText: string
): Array<BlockContent | DefinitionContent | Table> | null {
  const lines = rawParagraphText.split(/\r?\n/);
  if (lines.length < 2) {
    return null;
  }

  const resultNodes: Array<BlockContent | DefinitionContent | Table> = [];
  let paragraphBuffer: string[] = [];
  let foundTable = false;

  const flushParagraphBuffer = () => {
    if (paragraphBuffer.length === 0) return;
    const text = paragraphBuffer.join("\n").trim();
    paragraphBuffer = [];
    if (!text) return;

    const parsed = fromMarkdown(text);
    for (const child of parsed.children) {
      if (child.type !== "yaml") {
        resultNodes.push(child as BlockContent | DefinitionContent);
      }
    }
  };

  let i = 0;
  while (i < lines.length) {
    const currentLine = lines[i] ?? "";
    const nextLine = lines[i + 1];

    if (nextLine !== undefined && isTableDelimiterRow(nextLine)) {
      const headerCells = splitTableRow(currentLine);
      const delimiterCells = splitTableRow(nextLine);

      if (headerCells.length > 0 && headerCells.length === delimiterCells.length) {
        foundTable = true;
        flushParagraphBuffer();

        const columnCount = headerCells.length;
        const align = parseColumnAlignments(delimiterCells);
        const rows: TableRow[] = [buildTableRowNode(headerCells, columnCount)];

        i += 2;
        while (i < lines.length) {
          const bodyLine = lines[i] ?? "";
          const normalizedBody = normalizeFullyEscapedTableRow(bodyLine);
          if (!normalizedBody.trim() || !normalizedBody.includes("|")) {
            break;
          }
          const bodyCells = splitTableRow(bodyLine);
          if (bodyCells.length === 0) {
            break;
          }
          rows.push(buildTableRowNode(bodyCells, columnCount));
          i += 1;
        }

        const tableNode: Table = {
          type: "table",
          align,
          children: rows,
        };
        resultNodes.push(tableNode);
        continue;
      }
    }

    paragraphBuffer.push(currentLine);
    i += 1;
  }

  if (!foundTable) {
    return null;
  }

  flushParagraphBuffer();
  return resultNodes;
}

interface ParentWithChildren {
  type: string;
  children?: unknown[];
}

function sliceWithoutBlockquote(
  sourceText: string,
  startOffset: number,
  endOffset: number,
  insideBlockquote: boolean
): string {
  const raw = sourceText.slice(startOffset, endOffset);
  if (!insideBlockquote) {
    return raw;
  }

  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*>\s?/, ""))
    .join("\n");
}

function hasBlankLineBetween(
  sourceText: string,
  prevEndOffset: number,
  nextStartOffset: number,
  insideBlockquote: boolean
): boolean {
  const gap = sliceWithoutBlockquote(sourceText, prevEndOffset, nextStartOffset, insideBlockquote);
  return /\r?\n[ \t]*\r?\n/.test(gap);
}

function isDirectTableStart(rawSlice: string): boolean {
  const lines = rawSlice.split(/\r?\n/);
  if (lines.length < 2) {
    return false;
  }

  const headerLine = lines[0] ?? "";
  const delimiterLine = lines[1] ?? "";
  if (!isTableDelimiterRow(delimiterLine)) {
    return false;
  }

  const headerCells = splitTableRow(headerLine);
  const delimiterCells = splitTableRow(delimiterLine);
  return headerCells.length > 0 && headerCells.length === delimiterCells.length;
}

function transformContainerChildren(
  parent: ParentWithChildren,
  sourceText: string,
  insideBlockquote: boolean
): void {
  if (!Array.isArray(parent.children)) {
    return;
  }

  const EXCLUDED_MERGE_TYPES = new Set(["code", "table", "thematicBreak", "html"]);

  let idx = 0;
  while (idx < parent.children.length) {
    const child = parent.children[idx] as RootContent | undefined;
    if (!child) {
      idx += 1;
      continue;
    }

    const startOffset = child.position?.start?.offset;
    const endOffset = child.position?.end?.offset;

    if (
      !EXCLUDED_MERGE_TYPES.has(child.type) &&
      typeof startOffset === "number" &&
      typeof endOffset === "number" &&
      startOffset < endOffset
    ) {
      // Gabungkan sibling non-code yang berurutan tanpa baris kosong jika baris pertamanya berisi pipe (`|`),
      // agar tabel tanpa leading pipe yang mengandung `-`, `1.`, `>`, atau `#` tidak terpecah menjadi list/blockquote/heading.
      let runEndIdx = idx;
      let runEndOffset = endOffset;

      for (let j = idx + 1; j < parent.children.length; j++) {
        const sibling = parent.children[j] as RootContent | undefined;
        if (!sibling || EXCLUDED_MERGE_TYPES.has(sibling.type)) {
          break;
        }

        const siblingStart = sibling.position?.start?.offset;
        const siblingEnd = sibling.position?.end?.offset;
        if (
          typeof siblingStart !== "number" ||
          typeof siblingEnd !== "number" ||
          siblingStart < runEndOffset ||
          siblingStart >= siblingEnd
        ) {
          break;
        }

        if (hasBlankLineBetween(sourceText, runEndOffset, siblingStart, insideBlockquote)) {
          break;
        }

        const siblingFirstLine =
          sliceWithoutBlockquote(sourceText, siblingStart, siblingEnd, insideBlockquote).split(
            /\r?\n/,
            1
          )[0] ?? "";
        if (!siblingFirstLine.includes("|")) {
          break;
        }

        runEndIdx = j;
        runEndOffset = siblingEnd;
      }

      const rawSlice = sliceWithoutBlockquote(
        sourceText,
        startOffset,
        runEndOffset,
        insideBlockquote
      );

      const isEligible =
        child.type === "paragraph" ||
        ((child.type === "list" || child.type === "blockquote" || child.type === "heading") &&
          isDirectTableStart(rawSlice));

      if (isEligible) {
        const replacementNodes = parseParagraphWithTables(rawSlice);
        if (replacementNodes && replacementNodes.length > 0) {
          const deleteCount = runEndIdx - idx + 1;
          parent.children.splice(idx, deleteCount, ...replacementNodes);
          idx += replacementNodes.length;
          continue;
        }
      }
    }

    if (child.type === "blockquote" || child.type === "listItem" || child.type === "list") {
      transformContainerChildren(
        child as unknown as ParentWithChildren,
        sourceText,
        insideBlockquote || child.type === "blockquote"
      );
    }

    idx += 1;
  }
}

function splitStrikethroughInText(value: string): PhrasingContent[] | null {
  const nodes: PhrasingContent[] = [];
  let cursor = 0;
  let found = false;

  while (cursor < value.length) {
    const openIdx = value.indexOf("~~", cursor);
    if (openIdx === -1) {
      break;
    }

    // Abaikan triple/more tilde agar tidak bentrok dengan tilde code fence atau simbol lain
    if (value[openIdx + 2] === "~") {
      cursor = openIdx + 3;
      continue;
    }

    const firstInnerChar = value[openIdx + 2];
    if (!firstInnerChar || /\s/.test(firstInnerChar)) {
      cursor = openIdx + 2;
      continue;
    }

    let searchFrom = openIdx + 2;
    let closeIdx = -1;
    while (searchFrom < value.length) {
      const candidate = value.indexOf("~~", searchFrom);
      if (candidate === -1) {
        break;
      }
      if (value[candidate + 2] === "~") {
        searchFrom = candidate + 3;
        continue;
      }
      const prevChar = value[candidate - 1];
      if (prevChar && !/\s/.test(prevChar) && candidate > openIdx + 2) {
        closeIdx = candidate;
        break;
      }
      searchFrom = candidate + 2;
    }

    if (closeIdx === -1) {
      break;
    }

    if (openIdx > cursor) {
      nodes.push({ type: "text", value: value.slice(cursor, openIdx) });
    }

    const innerText = value.slice(openIdx + 2, closeIdx);
    const deleteNode: Delete = {
      type: "delete",
      children: [{ type: "text", value: innerText }],
    };
    nodes.push(deleteNode);
    found = true;
    cursor = closeIdx + 2;
  }

  if (!found) {
    return null;
  }

  if (cursor < value.length) {
    nodes.push({ type: "text", value: value.slice(cursor) });
  }

  return nodes;
}

function findNextBalancedDoubleTilde(value: string, startFrom: number): number {
  let idx = startFrom;
  while (idx < value.length) {
    const pos = value.indexOf("~~", idx);
    if (pos === -1) {
      return -1;
    }
    if (value[pos + 2] === "~") {
      idx = pos + 3;
      continue;
    }
    return pos;
  }
  return -1;
}

function applyStrikethroughToPhrasing(children: PhrasingContent[]): PhrasingContent[] {
  const expanded: PhrasingContent[] = [];

  for (const child of children) {
    if (child.type === "text") {
      const split = splitStrikethroughInText(child.value);
      if (split) {
        expanded.push(...split);
        continue;
      }
    }
    expanded.push(child);
  }

  // Tangani kasus lintas node (mis. ~~**tebal**~~ atau ~~`kode`~~) secara berimbang
  const result: PhrasingContent[] = [];
  let i = 0;

  while (i < expanded.length) {
    const current = expanded[i];
    if (!current || current.type !== "text") {
      if (current) result.push(current);
      i += 1;
      continue;
    }

    const openPos = findNextBalancedDoubleTilde(current.value, 0);
    if (openPos === -1) {
      result.push(current);
      i += 1;
      continue;
    }

    // Pastikan pembuka `~~` di akhir teks atau berbatasan langsung dengan node berikutnya tanpa spasi
    const afterOpen = current.value.slice(openPos + 2);
    if (afterOpen.length > 0 && /^\s/.test(afterOpen)) {
      result.push(current);
      i += 1;
      continue;
    }

    let closeNodeIdx = -1;
    let closePos = -1;

    for (let j = i + 1; j < expanded.length; j++) {
      const candidateNode = expanded[j];
      if (!candidateNode || candidateNode.type !== "text") {
        continue;
      }
      const pos = findNextBalancedDoubleTilde(candidateNode.value, 0);
      if (pos !== -1) {
        const beforeClose = candidateNode.value.slice(0, pos);
        if (beforeClose.length === 0 || !/\s$/.test(beforeClose)) {
          closeNodeIdx = j;
          closePos = pos;
          break;
        }
      }
    }

    if (closeNodeIdx === -1) {
      result.push(current);
      i += 1;
      continue;
    }

    const prefixText = current.value.slice(0, openPos);
    if (prefixText) {
      result.push({ type: "text", value: prefixText });
    }

    const deletedChildren: PhrasingContent[] = [];
    if (afterOpen) {
      deletedChildren.push({ type: "text", value: afterOpen });
    }
    for (let k = i + 1; k < closeNodeIdx; k++) {
      const mid = expanded[k];
      if (mid) deletedChildren.push(mid);
    }
    const closingNode = expanded[closeNodeIdx] as Text;
    const beforeCloseText = closingNode.value.slice(0, closePos);
    if (beforeCloseText) {
      deletedChildren.push({ type: "text", value: beforeCloseText });
    }

    result.push({ type: "delete", children: deletedChildren });

    const suffixText = closingNode.value.slice(closePos + 2);
    if (suffixText) {
      expanded[closeNodeIdx] = { type: "text", value: suffixText };
      i = closeNodeIdx;
    } else {
      i = closeNodeIdx + 1;
    }
  }

  return result;
}

function countChar(input: string, target: string): number {
  let count = 0;
  for (let i = 0; i < input.length; i++) {
    if (input[i] === target) count += 1;
  }
  return count;
}

function splitUrlCandidateAndTrailing(rawCandidate: string): { url: string; trailing: string } {
  let url = rawCandidate;
  let trailing = "";

  while (url.length > 0) {
    const lastChar = url[url.length - 1] ?? "";

    if (TRAILING_URL_PUNCTUATION.has(lastChar)) {
      trailing = lastChar + trailing;
      url = url.slice(0, -1);
      continue;
    }

    if (lastChar === ")" && countChar(url, ")") > countChar(url, "(")) {
      trailing = lastChar + trailing;
      url = url.slice(0, -1);
      continue;
    }

    if (lastChar === "]" && countChar(url, "]") > countChar(url, "[")) {
      trailing = lastChar + trailing;
      url = url.slice(0, -1);
      continue;
    }

    break;
  }

  return { url, trailing };
}

function splitBareAutolinksInText(value: string): PhrasingContent[] | null {
  BARE_URL_CANDIDATE_REGEX.lastIndex = 0;
  const nodes: PhrasingContent[] = [];
  let cursor = 0;
  let found = false;

  let match: RegExpExecArray | null = BARE_URL_CANDIDATE_REGEX.exec(value);
  while (match !== null) {
    const startIdx = match.index;
    const prevChar = startIdx > 0 ? (value[startIdx - 1] ?? "") : "";
    if (prevChar && /[a-zA-Z0-9_\\]/.test(prevChar)) {
      match = BARE_URL_CANDIDATE_REGEX.exec(value);
      continue;
    }

    const { url, trailing } = splitUrlCandidateAndTrailing(match[0]);
    const safeUrl = sanitizeUrl(url);
    if (!safeUrl || !/^https?:\/\//i.test(safeUrl)) {
      match = BARE_URL_CANDIDATE_REGEX.exec(value);
      continue;
    }

    if (startIdx > cursor) {
      nodes.push({ type: "text", value: value.slice(cursor, startIdx) });
    }

    const linkNode: Link = {
      type: "link",
      url: safeUrl,
      children: [{ type: "text", value: url }],
    };
    nodes.push(linkNode);

    if (trailing) {
      nodes.push({ type: "text", value: trailing });
    }

    found = true;
    cursor = startIdx + match[0].length;
    match = BARE_URL_CANDIDATE_REGEX.exec(value);
  }

  if (!found) {
    return null;
  }

  if (cursor < value.length) {
    nodes.push({ type: "text", value: value.slice(cursor) });
  }

  return nodes;
}

function applyTaskListSyntax(listItem: ListItem): void {
  const firstChild = listItem.children[0];
  if (!firstChild || firstChild.type !== "paragraph") {
    return;
  }

  const firstInline = firstChild.children[0];
  if (!firstInline || firstInline.type !== "text") {
    return;
  }

  const match = TASK_LIST_PREFIX_REGEX.exec(firstInline.value);
  if (!match) {
    return;
  }

  listItem.checked = (match[1] ?? "").toLowerCase() === "x";
  const remaining = firstInline.value.slice(match[0].length);
  if (remaining.length > 0) {
    firstInline.value = remaining;
  } else {
    firstChild.children.shift();
  }
}

function transformGfmExtensions(node: ParentWithChildren): void {
  if (node.type === "code" || node.type === "inlineCode") {
    return;
  }

  if (node.type === "listItem") {
    applyTaskListSyntax(node as unknown as ListItem);
  }

  if (!Array.isArray(node.children)) {
    return;
  }

  const isBlockContainer =
    node.type === "root" || node.type === "blockquote" || node.type === "listItem";
  const isPhrasingContainer =
    node.type === "paragraph" ||
    node.type === "heading" ||
    node.type === "tableCell" ||
    node.type === "strong" ||
    node.type === "emphasis" ||
    node.type === "delete" ||
    node.type === "link" ||
    node.type === "linkReference";

  if (isBlockContainer) {
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i] as RootContent | undefined;
      if (child && child.type === "html" && SAFE_BR_HTML_REGEX.test(child.value.trim())) {
        node.children[i] = {
          type: "paragraph",
          children: [{ type: "break" }],
        };
      }
    }
  }

  if (isPhrasingContainer) {
    const phrasing = (node.children as PhrasingContent[]).map((child): PhrasingContent => {
      if (child.type === "html" && SAFE_BR_HTML_REGEX.test((child as Html).value.trim())) {
        return { type: "break" } satisfies Break;
      }
      return child;
    });

    const withStrike =
      node.type !== "delete" ? applyStrikethroughToPhrasing(phrasing) : phrasing;

    if (node.type !== "link" && node.type !== "linkReference") {
      const withAutolinks: PhrasingContent[] = [];
      for (const item of withStrike) {
        if (item.type === "text") {
          const linked = splitBareAutolinksInText(item.value);
          if (linked) {
            withAutolinks.push(...linked);
            continue;
          }
        }
        withAutolinks.push(item);
      }
      node.children = withAutolinks;
    } else {
      node.children = withStrike;
    }
  }

  for (const child of node.children) {
    if (child && typeof child === "object" && "children" in child) {
      transformGfmExtensions(child as ParentWithChildren);
    }
  }
}

/**
 * Plugin Remark untuk diintegrasikan pada prop `remarkPlugins` di `react-markdown`.
 */
export function remarkGfmTables() {
  return (tree: Root, file?: { value?: unknown }): void => {
    const sourceText =
      file && typeof file.value === "string"
        ? file.value
        : file && file.value instanceof Uint8Array
          ? new TextDecoder().decode(file.value)
          : "";

    if (sourceText) {
      transformContainerChildren(tree as unknown as ParentWithChildren, sourceText, false);
    }

    transformGfmExtensions(tree as unknown as ParentWithChildren);
  };
}
