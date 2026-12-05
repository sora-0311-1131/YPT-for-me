"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { installDemoFetch } from "@/demo/install";

interface AuthContextValue {
  /**
   * In the demo build this resets the demo: the data lives only in this tab's memory,
   * so reloading the page starts again from the seed.
   */
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Access the current session from any screen wrapped in <AuthGate>.
 * Kept with the production name so the screens need no changes.
 */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthGate>.");
  }
  return ctx;
}

/**
 * Demo build: there is no login. Before anything renders, every `/api/...` fetch is
 * routed to the in-browser demo API (src/demo), so the screen never talks to a server.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    installDemoFetch();
    setReady(true);
  }, []);

  const resetDemo = useCallback(async () => {
    window.location.reload();
  }, []);

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 text-sm text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
        デモを準備中...
      </div>
    );
  }

  return <AuthContext.Provider value={{ logout: resetDemo }}>{children}</AuthContext.Provider>;
}
