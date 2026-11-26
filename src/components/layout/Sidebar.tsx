"use client";

/**
 * src/components/layout/Sidebar.tsx
 * Bilah navigasi samping yang tenang, fungsional, dan rapi.
 */

import type { ChatConversation } from "@/types/chat";
import { Icon } from "@/components/ui/Icon";

export interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  conversations: ChatConversation[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onDeleteConversation?: (id: string) => void;
  onClearAllConversations?: () => void;
  onResetToDefault: () => void;
  onOpenSettings: () => void;
  onBackToLanding?: () => void;
}

export function Sidebar({
  isOpen,
  onClose,
  conversations,
  activeConversationId,
  onSelectConversation,
  onNewChat,
  onDeleteConversation,
  onClearAllConversations,
  onResetToDefault,
  onOpenSettings,
  onBackToLanding,
}: SidebarProps) {
  const todayChats = conversations.filter((c) => c.category === "today");
  const yesterdayChats = conversations.filter((c) => c.category === "yesterday");
  const earlierChats = conversations.filter((c) => c.category === "earlier");

  if (!isOpen) {
    return null;
  }

  const renderConversationGroup = (label: string, items: ChatConversation[]) => {
    if (items.length === 0) return null;

    return (
      <div>
        <span className="block px-2 mb-1 text-[10px] font-medium text-zinc-400 uppercase tracking-wider">
          {label}
        </span>
        <div className="space-y-0.5">
          {items.map((chat) => {
            const isActive = activeConversationId === chat.id;
            return (
              <div
                key={chat.id}
                className={`group flex items-center gap-1 rounded-md pr-1 transition-colors ${
                  isActive
                    ? "bg-zinc-200/70 text-zinc-900 font-medium"
                    : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100/70"
                }`}
              >
                <button
                  onClick={() => onSelectConversation(chat.id)}
                  type="button"
                  className="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 text-left cursor-pointer"
                >
                  <Icon
                    name="message-square"
                    size={13}
                    className={isActive ? "text-zinc-800 shrink-0" : "text-zinc-400 shrink-0"}
                  />
                  <span className="truncate flex-1 text-xs">{chat.title}</span>
                </button>

                {onDeleteConversation ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteConversation(chat.id);
                    }}
                    title="Hapus percakapan"
                    aria-label={`Hapus percakapan ${chat.title}`}
                    className="opacity-70 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 p-1 rounded text-zinc-400 hover:text-red-600 hover:bg-zinc-200/60 transition-opacity cursor-pointer shrink-0"
                  >
                    <Icon name="trash" size={12} />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Mobile Backdrop */}
      <div
        className="fixed inset-0 bg-zinc-900/20 z-30 md:hidden backdrop-blur-2xs"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Sidebar Panel */}
      <aside className="fixed inset-y-0 left-0 z-40 w-64 bg-zinc-50 border-r border-zinc-200/90 flex flex-col md:static md:z-auto transition-all duration-150 select-none">
        {/* Brand Header */}
        <div className="h-12 px-3.5 border-b border-zinc-200/80 flex items-center justify-between">
          {onBackToLanding ? (
            <button
              type="button"
              onClick={onBackToLanding}
              title="Kembali ke Halaman Pengenalan"
              className="flex items-center gap-1.5 text-xs font-semibold tracking-tight text-zinc-900 hover:text-zinc-600 font-mono transition-colors cursor-pointer"
            >
              <Icon name="terminal" size={13} className="text-zinc-700" />
              <span>DevMate AI</span>
            </button>
          ) : (
            <span className="text-xs font-semibold tracking-tight text-zinc-900 font-mono">
              DevMate AI
            </span>
          )}

          <button
            onClick={onClose}
            className="md:hidden p-1 rounded-md text-zinc-400 hover:text-zinc-700"
            title="Tutup Menu"
          >
            <Icon name="close" size={15} />
          </button>
        </div>

        {/* New Chat Button */}
        <div className="p-3 border-b border-zinc-200/60">
          <button
            onClick={onNewChat}
            type="button"
            className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-medium text-zinc-800 bg-white hover:bg-zinc-100/80 border border-zinc-200/90 rounded-md transition-colors cursor-pointer shadow-2xs"
          >
            <Icon name="plus" size={13} className="text-zinc-600" />
            <span>Percakapan Baru</span>
          </button>
        </div>

        {/* Conversation List */}
        <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-3.5 text-xs">
          {conversations.length === 0 ? (
            <div className="px-2.5 py-6 text-center text-zinc-400 text-xs">
              Belum ada riwayat percakapan.
            </div>
          ) : (
            <>
              {renderConversationGroup("Hari Ini", todayChats)}
              {renderConversationGroup("Kemarin", yesterdayChats)}
              {renderConversationGroup("Sebelumnya", earlierChats)}
            </>
          )}
        </div>

        {/* Footer actions */}
        <div className="p-3 border-t border-zinc-200/80 bg-zinc-50 space-y-1">
          <button
            onClick={onOpenSettings}
            type="button"
            className="w-full flex items-center gap-2 px-2 py-1.5 text-xs text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 rounded-md transition-colors cursor-pointer"
          >
            <Icon name="sliders" size={13} className="text-zinc-500" />
            <span>Pengaturan Analisis</span>
          </button>

          {onClearAllConversations && conversations.length > 0 ? (
            <button
              onClick={onClearAllConversations}
              type="button"
              className="w-full flex items-center gap-2 px-2 py-1.5 text-xs text-zinc-500 hover:text-red-700 hover:bg-red-50/70 rounded-md transition-colors cursor-pointer"
            >
              <Icon name="trash" size={13} className="text-zinc-400" />
              <span>Bersihkan Riwayat</span>
            </button>
          ) : null}

          <button
            onClick={onResetToDefault}
            type="button"
            className="w-full flex items-center gap-2 px-2 py-1.5 text-xs text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 rounded-md transition-colors cursor-pointer"
          >
            <Icon name="refresh" size={13} className="text-zinc-400" />
            <span>Muat Contoh Awal</span>
          </button>

          {onBackToLanding ? (
            <button
              onClick={onBackToLanding}
              type="button"
              className="w-full flex items-center gap-2 px-2 py-1.5 text-xs text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 rounded-md transition-colors cursor-pointer"
            >
              <Icon name="info" size={13} className="text-zinc-400" />
              <span>Halaman Pengenalan</span>
            </button>
          ) : null}

          <div className="pt-1 text-center">
            <a
              href="https://arsndirio.my.id"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[10px] font-mono text-zinc-400 hover:text-zinc-700 transition-colors"
            >
              © arsndirio.my.id
            </a>
          </div>
        </div>
      </aside>
    </>
  );
}
