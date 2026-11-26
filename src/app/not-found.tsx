/**
 * src/app/not-found.tsx
 * Halaman 404 kustom untuk rute yang tidak ditemukan.
 */

import Link from "next/link";
import { Icon } from "@/components/ui/Icon";

export default function NotFoundPage() {
  return (
    <div className="min-h-screen w-full bg-zinc-50 text-zinc-900 flex items-center justify-center p-4 font-sans antialiased">
      <div className="w-full max-w-md bg-white border border-zinc-200/90 rounded-lg p-6 shadow-xs space-y-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-md bg-zinc-100 border border-zinc-200 text-zinc-700 shrink-0">
            <Icon name="terminal" size={18} />
          </div>
          <div className="space-y-1">
            <span className="text-[11px] font-mono font-medium text-zinc-400 uppercase tracking-wider">
              Error 404
            </span>
            <h1 className="text-sm font-semibold text-zinc-900">
              Halaman Tidak Ditemukan
            </h1>
            <p className="text-xs text-zinc-600 leading-relaxed">
              Rute yang Anda tuju tidak tersedia di DevMate AI. Silakan kembali ke ruang kerja
              utama untuk melanjutkan analisis kode.
            </p>
          </div>
        </div>

        <div className="pt-2 border-t border-zinc-100 flex items-center justify-end">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-zinc-900 text-white hover:bg-zinc-800 transition-colors"
          >
            <span>Kembali ke Ruang Kerja</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

