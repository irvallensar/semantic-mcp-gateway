"use client";

import { useEffect } from "react";

export default function GatewayErrorBoundary({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error("Mission Control render boundary caught an error:", error);
  }, [error]);

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-6 lg:p-12 flex items-center justify-center font-sans">
      <div className="max-w-lg w-full bg-slate-900 border border-rose-800/70 rounded-xl p-6 space-y-4 shadow-2xl">
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded text-[11px] font-mono font-bold uppercase bg-rose-950 text-rose-300 border border-rose-800">
            RENDER_EXCEPTION
          </span>
          {error.digest && (
            <span className="text-[11px] font-mono text-slate-400">
              Digest: {error.digest}
            </span>
          )}
        </div>
        <h1 className="text-lg font-bold text-rose-100">
          Mission Control UI Hit a Runtime Exception ({error.name || "Error"})
        </h1>
        <p className="text-sm text-slate-300 font-mono bg-slate-950 border border-slate-800 rounded-lg p-3 break-words">
          {error.message ||
            "A client rendering exception occurred without a message. Check the browser console for the full stack trace."}
        </p>
        <p className="text-xs text-slate-400">
          Your saved prompt and gateway toggle settings in local storage were
          not cleared. Click below to re-render the playground.
        </p>
        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => retry()}
            className="bg-cyan-600 hover:bg-cyan-500 text-white text-sm font-semibold px-4 py-2 rounded-lg transition cursor-pointer"
          >
            Recover Playground
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-sm font-semibold px-4 py-2 rounded-lg transition cursor-pointer"
          >
            Reload Page
          </button>
        </div>
      </div>
    </main>
  );
}
