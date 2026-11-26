"use client";

/**
 * src/app/error.tsx
 * React Error Boundary tingkat rute untuk Next.js App Router.
 * Menangkap runtime error tak terduga di sisi klien tanpa membocorkan stack trace mentah,
 * serta menyediakan aksi pemulihan cepat (crash recovery).
 */

import { useEffect } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";

export interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  useEffect(() => {
    // Error dicatat secara aman hanya untuk keperluan diagnostik tanpa mengekspos detail ke DOM
    if (process.env.NODE_ENV === "development") {
      // eslint-disable-next-line no-console
      console.error("[DevMate ErrorBoundary]:", error.name);
    }
  }, [error]);

  return (
    <div
      role="alert"
      className="min-h-screen w-full bg-zinc-50 text-zinc-900 flex items-center justify-center p-4 font-sans antialiased"
    >
      <div className="w-full max-w-md bg-white border border-zinc-200/90 rounded-lg p-6 shadow-xs space-y-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-md bg-red-50 border border-red-200/80 text-red-600 shrink-0">
            <Icon name="bug" size={18} />
          </div>
          <div className="space-y-1">
            <h1 className="text-sm font-semibold text-zinc-900">
              Terjadi Gangguan pada Antarmuka Aplikasi
            </h1>
            <p className="text-xs text-zinc-600 leading-relaxed">
              Komponen mengalami kendala tak terduga saat memuat tampilan. Riwayat percakapan
              Anda yang tersimpan di browser tetap aman.
            </p>
          </div>
        </div>

        <div className="pt-2 border-t border-zinc-100 flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (typeof window !== "undefined") {
                window.location.href = "/";
              }
            }}
          >
            <span>Muat Ulang Halaman</span>
          </Button>

          <Button
            type="button"
            variant="primary"
            size="sm"
            icon="refresh"
            onClick={reset}
          >
            <span>Coba Muat Ulang</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

