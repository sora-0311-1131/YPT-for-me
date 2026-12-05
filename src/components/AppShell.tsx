"use client";

import {
  BarChart3,
  Clock,
  History,
  MapPin,
  RefreshCw,
  RotateCcw,
  Settings,
  Tags,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/AuthGate";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { CategoryBreakdownItem, PublicDashboardResponse } from "@/lib/dashboard-service";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { addDaysToYmd, getLogicalDayBoundsUtc, getOverlapSeconds } from "@/lib/time";
import { CategoriesTab } from "./admin/CategoriesTab";
import { SettingsTab } from "./admin/SettingsTab";
import { SpotsTab } from "./admin/SpotsTab";
import { useAdminData } from "./admin/useAdminData";
import { AnalyticsView } from "./dashboard/AnalyticsView";
import { CategoryBreakdown } from "./dashboard/CategoryBreakdown";
import { KpiSummary } from "./dashboard/KpiSummary";
import { TimerCard } from "./dashboard/TimerCard";
import { HistoryTab } from "./HistoryTab";
import { SessionControls } from "./SessionControls";

type TabKey = "overview" | "analytics" | "history" | "categories" | "spots" | "settings";

const TABS = [
  { key: "overview", label: "Overview", icon: Clock },
  { key: "analytics", label: "Analytics", icon: BarChart3 },
  { key: "history", label: "History", icon: History },
  { key: "categories", label: "Categories", icon: Tags },
  { key: "spots", label: "Spots", icon: MapPin },
  { key: "settings", label: "Settings", icon: Settings },
] as const;

/**
 * The single signed-in screen: live timer and controls, analytics, session history,
 * and the category / spot / settings editors.
 */
export function AppShell() {
  const { logout } = useAuth();
  const admin = useAdminData(logout);
  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  const [data, setData] = useState<PublicDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [refreshTick, setRefreshTick] = useState(0);

  const fetchDashboard = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store", signal });
      if (res.status === 401) {
        await logout();
        return;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as PublicDashboardResponse;
      setData(json);
      setRefreshTick((t) => t + 1);
      setError(null);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError("ダッシュボードデータの読み込みに失敗しました。");
    } finally {
      setLoading(false);
    }
  }, [logout]);

  // Refresh everything after an edit (dashboard numbers, history list, editor data)
  const { reload: reloadAdmin } = admin;
  const refreshAll = useCallback(async () => {
    await Promise.all([fetchDashboard(), reloadAdmin()]);
  }, [fetchDashboard, reloadAdmin]);

  // Initial load + visibility refresh
  useEffect(() => {
    const controller = new AbortController();
    void fetchDashboard(controller.signal);

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refreshAll();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [fetchDashboard, refreshAll]);

  // Privacy-safe Realtime subscription on study_realtime_signals
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    // One edit can fire several signals (e.g. a bulk reapply): coalesce them into one refresh
    let timer: number | undefined;
    const channel = supabase
      .channel("public-study-signals")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "study_realtime_signals" },
        () => {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => void refreshAll(), 400);
        }
      )
      .subscribe();

    return () => {
      window.clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [refreshAll]);

  // 1-second ticker when a session is active
  const activeStartedAt = data?.active_session?.started_at ?? null;
  useEffect(() => {
    if (!activeStartedAt) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeStartedAt]);

  const activeElapsedSec = useMemo(() => {
    if (!activeStartedAt) return 0;
    const startMs = new Date(activeStartedAt).getTime();
    if (Number.isNaN(startMs)) return 0;
    return Math.max(0, Math.floor((nowMs - startMs) / 1000));
  }, [activeStartedAt, nowMs]);

  const { activeTodaySec, activeWeekSec } = useMemo(() => {
    if (!data?.active_session) {
      return { activeTodaySec: 0, activeWeekSec: 0 };
    }
    const startMs = new Date(data.active_session.started_at).getTime();
    if (Number.isNaN(startMs) || nowMs <= startMs) {
      return { activeTodaySec: 0, activeWeekSec: 0 };
    }

    const boundary = data.settings_public.day_boundary_hour;
    const todayBounds = getLogicalDayBoundsUtc(data.today.logical_date, boundary);
    const weekStartYmd = addDaysToYmd(data.today.logical_date, -6);
    const weekStartBounds = getLogicalDayBoundsUtc(weekStartYmd, boundary);

    const todayStartMs = new Date(todayBounds.startIso).getTime();
    const todayEndMs = new Date(todayBounds.endIso).getTime();
    const weekStartMs = new Date(weekStartBounds.startIso).getTime();

    return {
      activeTodaySec: getOverlapSeconds(startMs, nowMs, todayStartMs, todayEndMs),
      activeWeekSec: getOverlapSeconds(startMs, nowMs, weekStartMs, todayEndMs),
    };
  }, [data, nowMs]);

  const liveTodayCategories = useMemo<CategoryBreakdownItem[]>(() => {
    if (!data) return [];
    const base = data.today.categories.map((item) => ({ ...item }));
    if (data.active_session && activeTodaySec > 0) {
      const existing = base.find((c) => c.category_id === data.active_session!.category_id);
      if (existing) {
        existing.total_sec += activeTodaySec;
      } else {
        base.push({
          category_id: data.active_session.category_id,
          name: data.active_session.category_name,
          color: data.active_session.category_color,
          total_sec: activeTodaySec,
        });
      }
      base.sort((a, b) => b.total_sec - a.total_sec);
    }
    return base;
  }, [data, activeTodaySec]);

  const reviewCount = admin.reviewSessions.length;

  const liveTodayTotalSec = (data?.today.completed_sec ?? 0) + activeTodaySec;
  const liveWeekTotalSec = (data?.week.completed_sec ?? 0) + activeWeekSec;

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 transition-colors dark:bg-zinc-950 dark:text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/80 backdrop-blur-md dark:border-zinc-800/80 dark:bg-zinc-950/80">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                data?.active_session ? "animate-pulse bg-emerald-500" : "bg-zinc-400 dark:bg-zinc-600"
              }`}
            />
            <span className="truncate text-base font-bold tracking-tight">YPT for me</span>
          </div>

          <nav
            aria-label="メインタブ"
            className="hidden items-center gap-1 rounded-xl bg-zinc-100 p-1 md:flex dark:bg-zinc-900"
          >
            {TABS.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  activeTab === key
                    ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-50"
                    : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
                {key === "overview" && reviewCount > 0 && (
                  <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white">
                    {reviewCount}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshAll()}
              aria-label="最新データを再読み込み"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <ThemeToggle />
            <button
              type="button"
              onClick={() => void logout()}
              aria-label="デモを最初の状態に戻す"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="border-t border-amber-500/30 bg-amber-500/10">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2 text-xs text-amber-800 sm:px-6 dark:text-amber-300">
            <span>
              <span className="font-semibold">デモ版</span>
              ：中身はダミーデータです。編集はこのブラウザの中だけに反映され、再読み込みで元に戻ります。
            </span>
            <button
              type="button"
              onClick={() => void logout()}
              className="shrink-0 rounded-md border border-amber-500/40 px-2 py-1 font-medium transition hover:bg-amber-500/15"
            >
              リセット
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pb-24 pt-5 sm:px-6 md:py-8">
        {(error || admin.error) && (
          <div className="mb-6 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
            {error ?? admin.error}
          </div>
        )}

        {activeTab === "categories" || activeTab === "spots" || activeTab === "settings" ? (
          admin.loading ? (
            <div className="space-y-4">
              <div className="h-40 animate-pulse rounded-2xl bg-zinc-200 dark:bg-zinc-900" />
              <div className="h-64 animate-pulse rounded-2xl bg-zinc-200 dark:bg-zinc-900" />
            </div>
          ) : activeTab === "categories" ? (
            <CategoriesTab
              categories={admin.categories}
              onRefresh={refreshAll}
              onUnauthorized={logout}
            />
          ) : activeTab === "spots" ? (
            <SpotsTab
              spots={admin.spots}
              unregisteredSessions={admin.unregisteredSessions}
              unregisteredWifiSsids={admin.unregisteredWifiSsids}
              onRefresh={refreshAll}
              onUnauthorized={logout}
            />
          ) : (
            <SettingsTab
              settings={admin.settings}
              onRefresh={refreshAll}
              onUnauthorized={logout}
            />
          )
        ) : loading && !data ? (
          <div className="space-y-4">
            <div className="h-56 animate-pulse rounded-2xl bg-zinc-200 dark:bg-zinc-900" />
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="h-32 animate-pulse rounded-2xl bg-zinc-200 dark:bg-zinc-900" />
              <div className="h-32 animate-pulse rounded-2xl bg-zinc-200 dark:bg-zinc-900" />
              <div className="h-32 animate-pulse rounded-2xl bg-zinc-200 dark:bg-zinc-900" />
            </div>
          </div>
        ) : !data ? (
          <section className="rounded-2xl border border-zinc-200 bg-white p-8 text-center dark:border-zinc-800 dark:bg-zinc-900/70">
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              データを取得できませんでした。再読み込みを試してください。
            </p>
            <button
              type="button"
              onClick={() => void refreshAll()}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white transition hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              再読み込み
            </button>
          </section>
        ) : activeTab === "overview" ? (
          <div className="space-y-6">
            <TimerCard
              activeSession={data.active_session}
              elapsedSec={activeElapsedSec}
              longSessionWarnMin={data.settings_public.long_session_warn_min}
            />

            {!admin.loading && (
              <SessionControls
                activeSession={data.active_session}
                reviewSessions={admin.reviewSessions}
                categories={admin.categories}
                onRefresh={refreshAll}
                onUnauthorized={logout}
              />
            )}

            <KpiSummary
              todayTotalSec={liveTodayTotalSec}
              todayGoalMin={data.today.goal_min}
              todayDayType={data.today.day_type}
              streakDays={data.streak_days}
              streakMinMinutes={data.settings_public.streak_min_minutes}
              weekTotalSec={liveWeekTotalSec}
            />

            <CategoryBreakdown items={liveTodayCategories} />
          </div>
        ) : activeTab === "history" ? (
          <HistoryTab
            categories={admin.categories}
            spots={admin.spots}
            locations={data.locations}
            univPeriods={data.settings_public.univ_periods}
            reviewSessions={admin.reviewSessions}
            unregisteredSessions={admin.unregisteredSessions}
            refreshTick={refreshTick}
            onRefresh={refreshAll}
            onUnauthorized={logout}
          />
        ) : (
          <AnalyticsView refreshTick={refreshTick} />
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="モバイルナビゲーション"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200/80 bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden dark:border-zinc-800/80 dark:bg-zinc-950/90"
      >
        <div className="grid grid-cols-6">
          {TABS.map(({ key, label, icon: Icon }) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`relative flex h-14 min-w-0 flex-col items-center justify-center gap-1 px-0.5 text-[10px] font-medium transition ${
                  active
                    ? "text-blue-600 dark:text-blue-400"
                    : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                <span
                  className={`relative inline-flex items-center justify-center rounded-full px-2.5 py-0.5 transition ${
                    active ? "bg-blue-500/12 dark:bg-blue-400/15" : ""
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {key === "overview" && reviewCount > 0 && (
                    <span className="absolute -right-1.5 -top-1 rounded-full bg-amber-500 px-1 text-[9px] font-bold leading-tight text-white">
                      {reviewCount}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
