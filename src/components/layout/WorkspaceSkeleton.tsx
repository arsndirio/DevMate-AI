"use client";

/**
 * src/components/layout/WorkspaceSkeleton.tsx
 * Placeholder loading berstruktur Workspace saat aplikasi memulihkan state dari localStorage.
 * Mencegah flicker tampilan Landing Page dan layout shift saat refresh browser.
 */

export function WorkspaceSkeleton() {
  return (
    <div
      role="status"
      aria-label="Memuat ruang kerja DevMate AI..."
      className="flex h-screen w-screen overflow-hidden bg-white font-sans text-zinc-900 antialiased select-none"
    >
      {/* Sidebar Skeleton (hanya tampil di desktop) */}
      <aside className="hidden md:flex flex-col w-64 bg-zinc-50 border-r border-zinc-200/90 shrink-0">
        <div className="h-12 px-3.5 border-b border-zinc-200/80 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="h-4 w-4 rounded bg-zinc-200/80 animate-pulse" />
            <div className="h-3.5 w-24 rounded bg-zinc-200/70 animate-pulse" />
          </div>
        </div>

        <div className="p-3 border-b border-zinc-200/60">
          <div className="h-8 w-full rounded-md bg-zinc-200/60 animate-pulse" />
        </div>

        <div className="flex-1 p-3 space-y-4 overflow-hidden">
          <div className="space-y-2">
            <div className="h-2.5 w-16 rounded bg-zinc-200/60 animate-pulse" />
            <div className="space-y-1.5">
              <div className="h-7 w-full rounded bg-zinc-200/50 animate-pulse" />
              <div className="h-7 w-5/6 rounded bg-zinc-200/40 animate-pulse" />
              <div className="h-7 w-4/5 rounded bg-zinc-200/40 animate-pulse" />
            </div>
          </div>

          <div className="space-y-2 pt-2">
            <div className="h-2.5 w-20 rounded bg-zinc-200/60 animate-pulse" />
            <div className="space-y-1.5">
              <div className="h-7 w-full rounded bg-zinc-200/40 animate-pulse" />
              <div className="h-7 w-3/4 rounded bg-zinc-200/40 animate-pulse" />
            </div>
          </div>
        </div>

        <div className="p-3 border-t border-zinc-200/80 bg-zinc-50 space-y-1.5">
          <div className="h-6 w-full rounded bg-zinc-200/50 animate-pulse" />
        </div>
      </aside>

      {/* Main Content Area Skeleton */}
      <div className="flex flex-col flex-1 h-full min-w-0 bg-white overflow-hidden">
        {/* Header Placeholder */}
        <header className="h-12 border-b border-zinc-200/90 bg-white/95 flex items-center justify-between px-3.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-6 w-6 rounded bg-zinc-100 animate-pulse" />
            <div className="h-3.5 w-36 rounded bg-zinc-200/70 animate-pulse" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-7 w-24 rounded bg-zinc-100 animate-pulse" />
          </div>
        </header>

        {/* Chat Content Placeholder */}
        <main className="flex-1 overflow-y-auto px-4 py-5 md:px-8">
          <div className="max-w-3xl mx-auto space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-100">
              <div className="h-3.5 w-48 rounded bg-zinc-200/60 animate-pulse" />
              <div className="h-3 w-16 rounded bg-zinc-100 animate-pulse" />
            </div>

            <div className="space-y-4">
              {/* User message placeholder */}
              <div className="flex flex-col items-end max-w-xl ml-auto space-y-1.5">
                <div className="h-2.5 w-20 rounded bg-zinc-100 animate-pulse" />
                <div className="h-14 w-full rounded-lg bg-zinc-100 animate-pulse" />
              </div>

              {/* Assistant message placeholder */}
              <div className="flex flex-col max-w-2xl mr-auto space-y-2 pt-2">
                <div className="h-2.5 w-24 rounded bg-zinc-100 animate-pulse" />
                <div className="h-28 w-full rounded-lg bg-zinc-50 border border-zinc-100 animate-pulse" />
              </div>
            </div>
          </div>
        </main>

        {/* Bottom Composer Placeholder */}
        <footer className="pt-2 bg-white shrink-0">
          <div className="w-full max-w-3xl mx-auto px-4 pb-4">
            <div className="h-16 w-full rounded-lg border border-zinc-200/80 bg-zinc-50/60 animate-pulse" />
          </div>
        </footer>
      </div>
    </div>
  );
}

