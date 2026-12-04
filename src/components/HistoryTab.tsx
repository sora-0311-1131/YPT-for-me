"use client";

import { Calendar, Cloud, MapPin, Pencil, Plus, RotateCcw, Save, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { isoToJstDatetimeLocal, jstDatetimeLocalToIso } from "@/lib/datetime-local";
import {
  formatDurationHm,
  formatJstDateHm,
  formatJstTimeHm,
  formatWeatherLabel,
} from "@/lib/format";
import type { AdminSessionDto, CategoryRow, SpotRow, UnivPeriod } from "@/lib/types";

interface HistoryTabProps {
  categories: CategoryRow[];
  spots: SpotRow[];
  /** Place names offered in the location filter. */
  locations: string[];
  univPeriods: UnivPeriod[];
  reviewSessions: AdminSessionDto[];
  unregisteredSessions: AdminSessionDto[];
  /** Bumped whenever sessions change elsewhere (Realtime, start/stop) so the list reloads. */
  refreshTick: number;
  onRefresh: () => Promise<void>;
  onUnauthorized: () => Promise<void> | void;
}

type SessionFilter = "all" | "needs_review" | "unregistered_spot";

const PAGE_SIZE = 50;

/**
 * Session history: filter by category / spot / logical date / status, and edit,
 * delete or add sessions. Replaces the old read-only History and admin Sessions screens.
 */
export function HistoryTab({
  categories,
  spots,
  locations,
  univPeriods,
  reviewSessions,
  unregisteredSessions,
  refreshTick,
  onRefresh,
  onUnauthorized,
}: HistoryTabProps) {
  const activeCategories = categories.filter((c) => !c.is_archived);

  const [filter, setFilter] = useState<SessionFilter>("all");
  const [selectedCategoryId, setSelectedCategoryId] = useState("");
  const [selectedLocation, setSelectedLocation] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [sessions, setSessions] = useState<AdminSessionDto[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [addCategoryId, setAddCategoryId] = useState(activeCategories[0]?.id ?? "");
  const [addSpotId, setAddSpotId] = useState("");
  const [addStartLocal, setAddStartLocal] = useState("");
  const [addEndLocal, setAddEndLocal] = useState("");
  const [addMemo, setAddMemo] = useState("");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategoryId, setEditCategoryId] = useState("");
  const [editSpotId, setEditSpotId] = useState("");
  const [editStartLocal, setEditStartLocal] = useState("");
  const [editEndLocal, setEditEndLocal] = useState("");
  const [editMemo, setEditMemo] = useState("");
  const [editNeedsReview, setEditNeedsReview] = useState(false);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  const jsonHeaders = { "Content-Type": "application/json" };

  const periodLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of univPeriods) map.set(p.key, p.label);
    return map;
  }, [univPeriods]);

  const hasFilter = Boolean(selectedCategoryId || selectedLocation || selectedDate);

  const buildQuery = useCallback(
    (offset: number) => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (filter === "needs_review") params.set("needs_review", "true");
      if (filter === "unregistered_spot") params.set("unregistered_spot", "true");
      if (selectedCategoryId) params.set("category_id", selectedCategoryId);
      if (selectedLocation) params.set("location", selectedLocation);
      if (selectedDate) params.set("date", selectedDate);
      return `/api/admin/sessions?${params.toString()}`;
    },
    [filter, selectedCategoryId, selectedLocation, selectedDate]
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);

    fetch(buildQuery(0), {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (res.status === 401) {
          await onUnauthorized();
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as { sessions: AdminSessionDto[]; has_more?: boolean };
        setSessions(json.sessions);
        setHasMore(Boolean(json.has_more));
      })
      .catch((err) => {
        if ((err as Error).name === "AbortError") return;
        setLoadError("履歴の読み込みに失敗しました。");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [buildQuery, refreshTick, onUnauthorized]);

  const handleLoadMore = async () => {
    setLoadingMore(true);
    try {
      const res = await fetch(buildQuery(sessions.length), {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (res.status === 401) {
        await onUnauthorized();
        return;
      }
      if (!res.ok) {
        setLoadError("追加の履歴の読み込みに失敗しました。");
        return;
      }
      const json = (await res.json()) as { sessions: AdminSessionDto[]; has_more?: boolean };
      setSessions((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...json.sessions.filter((x) => !seen.has(x.id))];
      });
      setHasMore(Boolean(json.has_more));
    } catch {
      setLoadError("通信エラーにより追加の履歴を読み込めませんでした。");
    } finally {
      setLoadingMore(false);
    }
  };

  const resetFilters = () => {
    setSelectedCategoryId("");
    setSelectedLocation("");
    setSelectedDate("");
  };

  const totalSec = sessions.reduce((sum, x) => sum + (x.duration_sec ?? 0), 0);

  const handleAddSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const startedIso = jstDatetimeLocalToIso(addStartLocal);
    const endedIso = jstDatetimeLocalToIso(addEndLocal);
    if (!startedIso || !endedIso) {
      setFeedback({ type: "error", text: "開始・終了時刻を正しく入力してください。" });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/sessions", {
        method: "POST",
        credentials: "same-origin",
        headers: jsonHeaders,
        body: JSON.stringify({
          category_id: addCategoryId || activeCategories[0]?.id,
          spot_id: addSpotId || null,
          started_at: startedIso,
          ended_at: endedIso,
          memo: addMemo.trim() || null,
        }),
      });
      if (res.status === 401) {
        await onUnauthorized();
        return;
      }
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ type: "error", text: json.error ?? "手動セッションの追加に失敗しました。" });
        return;
      }
      setShowAddForm(false);
      setAddStartLocal("");
      setAddEndLocal("");
      setAddMemo("");
      setFeedback({ type: "ok", text: "手動セッションを追加しました。" });
      await onRefresh();
    } catch {
      setFeedback({ type: "error", text: "通信エラーが発生しました。" });
    } finally {
      setBusy(false);
    }
  };

  const startEditing = (s: AdminSessionDto) => {
    setEditingId(s.id);
    setEditCategoryId(s.category_id);
    setEditSpotId(s.spot_id ?? "");
    setEditStartLocal(isoToJstDatetimeLocal(s.started_at));
    setEditEndLocal(isoToJstDatetimeLocal(s.ended_at));
    setEditMemo(s.memo ?? "");
    setEditNeedsReview(s.needs_review);
  };

  const handleSaveEdit = async (id: string) => {
    const startedIso = jstDatetimeLocalToIso(editStartLocal);
    if (!startedIso) {
      setFeedback({ type: "error", text: "開始時刻の形式が正しくありません。" });
      return;
    }
    const endedIso = editEndLocal.trim() ? jstDatetimeLocalToIso(editEndLocal) : null;
    if (editEndLocal.trim() && !endedIso) {
      setFeedback({ type: "error", text: "終了時刻の形式が正しくありません。" });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/sessions/${id}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: jsonHeaders,
        body: JSON.stringify({
          category_id: editCategoryId,
          spot_id: editSpotId || null,
          started_at: startedIso,
          ended_at: endedIso,
          memo: editMemo.trim() || null,
          needs_review: editNeedsReview,
        }),
      });
      if (res.status === 401) {
        await onUnauthorized();
        return;
      }
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ type: "error", text: json.error ?? "更新に失敗しました。" });
        return;
      }
      setEditingId(null);
      setFeedback({ type: "ok", text: "セッションを更新しました。" });
      await onRefresh();
    } catch {
      setFeedback({ type: "error", text: "通信エラーが発生しました。" });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm("このセッションを削除しますか？（元に戻せません）")) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/sessions/${id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (res.status === 401) {
        await onUnauthorized();
        return;
      }
      if (!res.ok) {
        setFeedback({ type: "error", text: "削除に失敗しました。" });
        return;
      }
      setFeedback({ type: "ok", text: "セッションを削除しました。" });
      await onRefresh();
    } catch {
      setFeedback({ type: "error", text: "通信エラーが発生しました。" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            feedback.type === "ok"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid grid-cols-3 items-center gap-1 rounded-xl bg-zinc-200/70 p-1 sm:flex dark:bg-zinc-900">
          {(
            [
              { key: "all", label: "すべて" },
              {
                key: "needs_review",
                label: `要確認 (${reviewSessions.length})`,
              },
              {
                key: "unregistered_spot",
                label: `未登録スポット (${unregisteredSessions.length})`,
              },
            ] as const
          ).map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`truncate rounded-lg px-1.5 py-2 text-[11px] font-medium transition sm:px-3 sm:py-1.5 sm:text-xs ${
                filter === key
                  ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-50"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowAddForm((v) => !v)}
          className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white transition hover:bg-zinc-800 sm:h-9 sm:w-auto dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
        >
          <Plus className="h-3.5 w-3.5" />
          手動セッションを追加
        </button>
      </div>

      {/* Filters */}
      <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            <span>カテゴリ</span>
            <select
              value={selectedCategoryId}
              onChange={(e) => setSelectedCategoryId(e.target.value)}
              className="h-11 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-base text-zinc-900 sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            >
              <option value="">すべて</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                  {cat.is_archived ? "（アーカイブ）" : ""}
                </option>
              ))}
            </select>
          </label>

          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            <span>スポット</span>
            <select
              value={selectedLocation}
              onChange={(e) => setSelectedLocation(e.target.value)}
              className="h-11 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-base text-zinc-900 sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            >
              <option value="">すべて</option>
              {locations.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </select>
          </label>

          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            <span>論理日付</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="h-11 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-base text-zinc-900 sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </label>

          <div className="flex items-end justify-between gap-2">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">
              <div>
                {sessions.length}
                {hasMore ? "+" : ""}件
              </div>
              <div className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">
                {hasMore ? "表示分 計 " : "計 "}
                {formatDurationHm(totalSec)}
              </div>
            </div>
            {hasFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex h-11 items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 sm:h-9 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                クリア
              </button>
            )}
          </div>
        </div>
      </section>

      {loadError && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {loadError}
        </div>
      )}

      {/* Add Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddSession}
          className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-5 dark:border-zinc-800 dark:bg-zinc-900/70"
        >
          <h3 className="text-sm font-semibold">手動セッション追加 (JST)</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex min-w-0 flex-col gap-1 text-xs text-zinc-500 dark:text-zinc-400">
              <span>カテゴリ</span>
              <select
                value={addCategoryId || activeCategories[0]?.id || ""}
                onChange={(e) => setAddCategoryId(e.target.value)}
                className="h-11 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-base text-zinc-900 sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              >
                {activeCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex min-w-0 flex-col gap-1 text-xs text-zinc-500 dark:text-zinc-400">
              <span>スポット（任意）</span>
              <select
                value={addSpotId}
                onChange={(e) => setAddSpotId(e.target.value)}
                className="h-11 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-base text-zinc-900 sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              >
                <option value="">Other（未指定）</option>
                {spots.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex min-w-0 flex-col gap-1 text-xs text-zinc-500 dark:text-zinc-400">
              <span>開始時刻 (JST)</span>
              <input
                type="datetime-local"
                required
                value={addStartLocal}
                onChange={(e) => setAddStartLocal(e.target.value)}
                className="h-11 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-base text-zinc-900 sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </label>

            <label className="flex min-w-0 flex-col gap-1 text-xs text-zinc-500 dark:text-zinc-400">
              <span>終了時刻 (JST)</span>
              <input
                type="datetime-local"
                required
                value={addEndLocal}
                onChange={(e) => setAddEndLocal(e.target.value)}
                className="h-11 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-base text-zinc-900 sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1 text-xs text-zinc-500 dark:text-zinc-400">
            <span>メモ（任意・ダッシュボード非表示）</span>
            <input
              type="text"
              value={addMemo}
              onChange={(e) => setAddMemo(e.target.value)}
              placeholder="作業メモ"
              className="h-11 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-base text-zinc-900 sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </label>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="h-10 rounded-lg border border-zinc-200 px-3.5 text-xs font-medium sm:h-8 dark:border-zinc-700"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-10 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50 sm:h-8"
            >
              追加する
            </button>
          </div>
        </form>
      )}

      {/* Sessions list */}
      <section className="rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
        {loading ? (
          <div className="space-y-3 p-4">
            <div className="h-14 animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-800" />
            <div className="h-14 animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-800" />
            <div className="h-14 animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-800" />
          </div>
        ) : sessions.length === 0 ? (
          <div className="p-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
            条件に一致するセッションがありません。
          </div>
        ) : (
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {sessions.map((s) => {
              const isEditing = editingId === s.id;
              return (
                <li key={s.id} className="p-4">
                  {isEditing ? (
                    <div className="space-y-3">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <select
                          value={editCategoryId}
                          onChange={(e) => setEditCategoryId(e.target.value)}
                          className="h-11 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-base sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950"
                        >
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                        <select
                          value={editSpotId}
                          onChange={(e) => setEditSpotId(e.target.value)}
                          className="h-11 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-base sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950"
                        >
                          <option value="">Other（未指定）</option>
                          {spots.map((sp) => (
                            <option key={sp.id} value={sp.id}>
                              {sp.name}
                            </option>
                          ))}
                        </select>
                        <input
                          type="datetime-local"
                          value={editStartLocal}
                          onChange={(e) => setEditStartLocal(e.target.value)}
                          className="h-11 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-base sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950"
                        />
                        <input
                          type="datetime-local"
                          value={editEndLocal}
                          onChange={(e) => setEditEndLocal(e.target.value)}
                          className="h-11 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-base sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>

                      <input
                        type="text"
                        value={editMemo}
                        onChange={(e) => setEditMemo(e.target.value)}
                        placeholder="メモ（任意・ダッシュボード非表示）"
                        className="h-11 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-base sm:h-9 sm:text-sm dark:border-zinc-700 dark:bg-zinc-950"
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex min-h-[36px] items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                          <input
                            type="checkbox"
                            checked={editNeedsReview}
                            onChange={(e) => setEditNeedsReview(e.target.checked)}
                            className="h-4 w-4"
                          />
                          要確認フラグ
                        </label>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="inline-flex h-10 items-center gap-1 rounded-lg border border-zinc-200 px-3 text-xs sm:h-8 dark:border-zinc-700"
                          >
                            <X className="h-3.5 w-3.5" />
                            キャンセル
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSaveEdit(s.id)}
                            className="inline-flex h-10 items-center gap-1 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50 sm:h-8"
                          >
                            <Save className="h-3.5 w-3.5" />
                            保存
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: s.category_color }}
                          />
                          <span className="text-sm font-semibold">{s.category_name}</span>
                          <span className="inline-flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400">
                            <MapPin className="h-3 w-3" />
                            {s.location_label}
                          </span>
                          {s.ended_at === null && (
                            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                              計測中
                            </span>
                          )}
                          {s.univ_period && (
                            <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                              {periodLabelMap.get(s.univ_period) ?? s.univ_period}
                            </span>
                          )}
                          {s.needs_review && (
                            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                              要確認
                            </span>
                          )}
                          {s.tag_id && (
                            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                              {s.tag_id}
                            </span>
                          )}
                          {s.wifi_ssid && (
                            <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                              Wi-Fi: {s.wifi_ssid}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Calendar className="h-3 w-3" />
                            {formatJstDateHm(s.started_at)}
                            {" 〜 "}
                            {s.ended_at ? formatJstTimeHm(s.ended_at) : "現在"}
                            {s.duration_sec !== null && ` (${formatDurationHm(s.duration_sec)})`}
                          </span>
                          {(s.weather_code !== null || s.temperature_c !== null) && (
                            <span className="inline-flex items-center gap-1">
                              <Cloud className="h-3 w-3" />
                              {formatWeatherLabel(s.weather_code)}
                              {s.temperature_c !== null && ` ${Math.round(s.temperature_c)}°C`}
                            </span>
                          )}
                        </div>
                        {s.memo && (
                          <div className="text-xs text-zinc-700 dark:text-zinc-300">
                            メモ: {s.memo}
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => startEditing(s)}
                          aria-label="編集"
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-200 text-zinc-600 transition hover:bg-zinc-100 sm:h-8 sm:w-8 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                        >
                          <Pencil className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(s.id)}
                          aria-label="削除"
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-red-500/30 text-red-600 transition hover:bg-red-500/10 disabled:opacity-50 sm:h-8 sm:w-8 dark:text-red-400"
                        >
                          <Trash2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {hasMore && !loading && (
        <div className="flex justify-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void handleLoadMore()}
            className="rounded-lg border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            {loadingMore ? "読み込み中..." : "過去のセッションをさらに読み込む"}
          </button>
        </div>
      )}
    </div>
  );
}
