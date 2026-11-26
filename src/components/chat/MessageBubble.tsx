"use client";

/**
 * src/components/chat/MessageBubble.tsx
 * Tampilan pesan percakapan yang mengutamakan tipografi, keterbacaan kode,
 * sanitasi tautan anti-XSS, dan hierarki visual bersih.
 */

import { useState } from "react";
import Markdown from "react-markdown";
import type { ChatMessage } from "@/types/chat";
import { sanitizeUrl } from "@/lib/security/sanitize";
import { remarkGfmTables } from "@/lib/utils/markdown-table";
import { formatModelDisplayBadge } from "@/lib/ai/model-catalog";
import { Icon } from "@/components/ui/Icon";
import { CodeBlock } from "./CodeBlock";

export interface MessageBubbleProps {
  message: ChatMessage;
}

interface HastNodeLike {
  type?: string;
  value?: unknown;
  children?: ReadonlyArray<HastNodeLike>;
}

function extractHastText(node: HastNodeLike): string {
  if (node.type === "text" && typeof node.value === "string") {
    return node.value;
  }
  if (!Array.isArray(node.children)) {
    return "";
  }
  return node.children.map((child) => extractHastText(child)).join("");
}

function getTableAlignmentClass(align?: string): string {
  if (align === "center") return "text-center";
  if (align === "right") return "text-right";
  return "text-left";
}

export function MessageBubble({ message }: MessageBubbleProps) {
  const [copiedReply, setCopiedReply] = useState(false);
  const isUser = message.role === "user";

  const handleCopyReply = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedReply(true);
      setTimeout(() => setCopiedReply(false), 1800);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = message.content;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      setCopiedReply(true);
      setTimeout(() => setCopiedReply(false), 1800);
    }
  };

  if (isUser) {
    return (
      <div className="flex flex-col items-end my-4 w-full max-w-2xl ml-auto min-w-0">
        <div className="flex items-center gap-1.5 mb-1 text-[11px] text-zinc-400">
          <span>Anda</span>
          <span>•</span>
          <span>{message.timestamp}</span>
        </div>

        <div className="bg-zinc-100/90 text-zinc-900 border border-zinc-200/70 px-4 py-3 rounded-2xl rounded-tr-sm text-[13px] sm:text-sm leading-relaxed w-full min-w-0">
          <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.content}</p>

          {message.codeSnippet ? (
            <div className="mt-2">
              <CodeBlock
                language={message.codeSnippet.language}
                code={message.codeSnippet.code}
                filename={message.codeSnippet.filename}
              />
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  // Assistant Message (Natural reading flow)
  return (
    <div className="my-6 w-full max-w-3xl mr-auto min-w-0">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-zinc-900">DevMate</span>
          <span className="text-[11px] text-zinc-300">•</span>
          <span className="text-[11px] text-zinc-400">{message.timestamp}</span>
          {!message.isSample && (message.provider || message.model) ? (
            <span
              className="text-[10px] font-medium text-zinc-600 bg-zinc-100/80 px-2 py-0.5 rounded-full border border-zinc-200/70 font-mono"
              title={message.model ?? undefined}
            >
              {formatModelDisplayBadge(message.model, message.provider)}
            </span>
          ) : null}
          {message.isSample ? (
            <span className="text-[10px] text-zinc-500 bg-zinc-100 px-2 py-0.5 rounded-full border border-zinc-200/70 font-mono">
              contoh
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={handleCopyReply}
          title="Salin seluruh jawaban"
          aria-label="Salin seluruh jawaban"
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 transition-colors cursor-pointer shrink-0"
        >
          <Icon name={copiedReply ? "check" : "copy"} size={11} className={copiedReply ? "text-emerald-600" : ""} />
          <span>{copiedReply ? "Tersalin" : "Salin Jawaban"}</span>
        </button>
      </div>

      {/* Structured Content */}
      <div className="text-[13px] sm:text-sm text-zinc-800 leading-[1.7] space-y-3 min-w-0">
        <Markdown
          remarkPlugins={[remarkGfmTables]}
          components={{
            h1: ({ children }) => (
              <h1 className="text-sm sm:text-base font-semibold text-zinc-900 mt-4 mb-2">
                {children}
              </h1>
            ),
            h2: ({ children }) => (
              <h2 className="text-xs sm:text-sm font-semibold text-zinc-900 mt-3.5 mb-1.5">
                {children}
              </h2>
            ),
            h3: ({ children }) => (
              <h3 className="text-xs font-semibold text-zinc-900 mt-3 mb-1">
                {children}
              </h3>
            ),
            p: ({ children }) => (
              <p className="my-1.5 leading-relaxed text-zinc-700 break-words [overflow-wrap:anywhere]">
                {children}
              </p>
            ),
            ul: ({ children }) => (
              <ul className="my-1.5 list-disc pl-4 space-y-1 text-zinc-700">{children}</ul>
            ),
            ol: ({ children }) => (
              <ol className="my-1.5 list-decimal pl-4 space-y-1 text-zinc-700">{children}</ol>
            ),
            li: ({ className, children }) => {
              const isTaskItem =
                typeof className === "string" && className.includes("task-list-item");
              return (
                <li className={isTaskItem ? "leading-relaxed list-none -ml-4" : "leading-relaxed"}>
                  {children}
                </li>
              );
            },
            strong: ({ children }) => (
              <strong className="font-semibold text-zinc-900">{children}</strong>
            ),
            del: ({ children }) => <del className="line-through text-zinc-500">{children}</del>,
            input: ({ type, checked }) => {
              if (type !== "checkbox") {
                return null;
              }
              return (
                <input
                  type="checkbox"
                  checked={Boolean(checked)}
                  readOnly
                  disabled
                  aria-label={checked ? "Tugas selesai" : "Tugas belum selesai"}
                  className="mr-1.5 inline-block h-3.5 w-3.5 rounded border-zinc-300 align-middle accent-zinc-700"
                />
              );
            },
            blockquote: ({ children }) => (
              <blockquote className="my-2 pl-3 border-l-2 border-zinc-300 text-zinc-600 italic">
                {children}
              </blockquote>
            ),
            hr: () => <hr className="my-3 border-zinc-200" />,
            table: ({ children }) => (
              <div className="my-3.5 w-full max-w-full overflow-x-auto rounded-lg border border-zinc-200/90 shadow-2xs">
                <table className="min-w-full border-collapse text-left text-xs sm:text-[13px]">{children}</table>
              </div>
            ),
            thead: ({ children }) => (
              <thead className="bg-zinc-50/95 border-b border-zinc-200 text-zinc-700 font-semibold">
                {children}
              </thead>
            ),
            tbody: ({ children }) => (
              <tbody className="divide-y divide-zinc-200/70 bg-white">{children}</tbody>
            ),
            tr: ({ children }) => (
              <tr className="hover:bg-zinc-50/70 transition-colors">{children}</tr>
            ),
            th: ({ align, style, children }) => (
              <th
                className={`px-3.5 py-2.5 font-semibold text-zinc-900 whitespace-nowrap ${getTableAlignmentClass(style?.textAlign ?? align)}`}
              >
                {children}
              </th>
            ),
            td: ({ align, style, children }) => (
              <td
                className={`px-3.5 py-2.5 text-zinc-700 align-top leading-relaxed break-words ${getTableAlignmentClass(style?.textAlign ?? align)}`}
              >
                {children}
              </td>
            ),
            a: ({ href, children }) => {
              const safeHref = sanitizeUrl(href);
              if (!safeHref) {
                return (
                  <span
                    className="text-zinc-500 underline decoration-dotted"
                    title="Tautan tidak diizinkan demi keamanan"
                  >
                    {children}
                  </span>
                );
              }
              return (
                <a
                  href={safeHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-600 hover:text-blue-700 underline underline-offset-2 break-words [overflow-wrap:anywhere]"
                >
                  {children}
                </a>
              );
            },
            img: ({ alt }) => (
              <span className="inline-block text-xs text-zinc-500 italic bg-zinc-100 px-2 py-0.5 rounded border border-zinc-200">
                [Gambar: {alt || "tanpa deskripsi"}]
              </span>
            ),
            pre: ({ node, children }) => {
              const codeElement = node?.children?.[0];
              if (
                codeElement &&
                codeElement.type === "element" &&
                codeElement.tagName === "code"
              ) {
                const classNames = Array.isArray(codeElement.properties?.className)
                  ? codeElement.properties.className.map(String)
                  : typeof codeElement.properties?.className === "string"
                    ? [codeElement.properties.className]
                    : [];
                const languageClass = classNames.find((cls) => cls.startsWith("language-"));
                const rawLang = languageClass
                  ? languageClass.slice("language-".length).trim() || "text"
                  : "text";
                const rawCode = extractHastText(codeElement).replace(/\r?\n$/, "");
                return <CodeBlock language={rawLang} code={rawCode} />;
              }

              return (
                <pre className="my-3 w-full max-w-full overflow-x-auto rounded-md border border-zinc-800 bg-[#0f0f11] p-3 font-mono text-xs text-zinc-200">
                  {children}
                </pre>
              );
            },
            code: ({ className, children }) => {
              const match = /language-([^\s]+)/.exec(className || "");
              const rawText = String(children);
              if (match || rawText.includes("\n")) {
                const lang = match?.[1] ?? "text";
                return <CodeBlock language={lang} code={rawText.replace(/\r?\n$/, "")} />;
              }

              return (
                <code className="px-1 py-0.5 rounded bg-zinc-100 text-zinc-800 font-mono text-[11px] border border-zinc-200/80 break-words [overflow-wrap:anywhere]">
                  {children}
                </code>
              );
            },
          }}
        >
          {message.content}
        </Markdown>
      </div>
    </div>
  );
}
