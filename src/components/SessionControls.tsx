"use client";

import { AlertTriangle, CheckCircle2, Smartphone, Square } from "lucide-react";
import { useState } from "react";
import { isoToJstDatetimeLocal, jstDatetimeLocalToIso } from "@/lib/datetime-local";
import { formatDurationHm, formatJstDateHm } from "@/lib/format";
import type { AdminSessionDto, CategoryRow, PublicSessionDto } from "@/lib/types";

interface SessionControlsProps {
  /** The session currently being measured (taken from the dashboard, not a paged list). */
  activeSession: PublicSessionDto | null;
  reviewSessions: AdminSessionDto[];
  /** Subjects to pick from when pretending to press the shortcut (demo only). */
  categories: CategoryRow[];
  onRefresh: () => Promise<void>;
  onUnauthorized: () => Promise<void> | void;
}

/**
 * Stop / fix the running session and resolve "needs review" sessions.
 * Lives on the Overview tab under the timer. In production sessions are started and
 * stopped from the iOS shortcut; the demo build adds a button that pretends the shortcut
 * was pressed (with the subject picked, like the shortcut's list).
 */
export function SessionControls({
  activeSession,
  reviewSessions,
  categories,
  onRefresh,
  onUnauthorized,
}: SessionControlsProps) {
  const [customEndLocal, setCustomEndLocal] = useState("");
  // "" = same subject as last time, which is what the shortcut does without a choice
  const [demoCategoryId, setDemoCategoryId] = useState("");
  const selectableCategories = categories.filter((c) => !c.is_archived);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  const jsonHeaders = { "Content-Type": "application/json" };

  const handleManualStopNow = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/study/stop", {
        method: "POST",
        credentials: "same-origin",
        headers: jsonHeaders,
        body: JSON.stringify({}),
      });
      if (res.status === 401) {
        await onUnauthorized();
        return;
      }
      const json = (await res.json()) as { error?: string; duration_min?: number };
      if (!res.ok) {
        setFeedback({ type: "error", text: json.error ?? "終了に失敗しました。" });
        return;
      }
      setFeedback({ type: "ok", text: `計測を終了しました（${json.duration_min ?? 0}分）。` });
      await onRefresh();
    } catch {
      setFeedback({ type: "error", text: "通信エラーが発生しました。" });
    } finally {
      setBusy(false);
    }
  };

  // Demo only: the same call the iOS shortcut makes (start when idle, stop when running)
  const handleDemoShortcut = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const query =
        !activeSession && demoCategoryId
          ? `?category_id=${encodeURIComponent(demoCategoryId)}`
          : "";
      const res = await fetch(`/api/study/toggle${query}`, {
        method: "POST",
        credentials: "same-origin",
      });
      const json = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setFeedback({ type: "error", text: json.error ?? "ショートカットの処理に失敗しました。" });
        return;
      }
      setFeedback({ type: "ok", text: json.message ?? "完了しました。" });
      await onRefresh();
    } catch {
      setFeedback({ type: "error", text: "通信エラーが発生しました。" });
    } finally {
      setBusy(false);
    }
  };

  const handleCloseWithCustomTime = async () => {
    if (!activeSession || !customEndLocal) return;
    const endedIso = jstDatetimeLocalToIso(customEndLocal);
    if (!endedIso) {
      setFeedback({ type: "error", text: "終了時刻の形式が正しくありません。" });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/sessions/${activeSession.id}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: jsonHeaders,
        body: JSON.stringify({ ended_at: endedIso, needs_review: false }),
      });
      if (res.status === 401) {
        await onUnauthorized();
        return;
      }
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ type: "error", text: json.error ?? "終了時刻の補正に失敗しました。" });
        return;
      }
      setCustomEndLocal("");
      setFeedback({ type: "ok", text: "指定時刻でセッションを終了・補正しました。" });
      await onRefresh();
    } catch {
      setFeedback({ type: "error", text: "通信エラーが発生しました。" });
    } finally {
      setBusy(false);
    }
  };

  const handleResolveReview = async (sessionId: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/sessions/${sessionId}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: jsonHeaders,
        body: JSON.stringify({ needs_review: false }),
      });
      if (res.status === 401) {
        await onUnauthorized();
        return;
      }
      if (!res.ok) {
        setFeedback({ type: "error", text: "要確認フラグの解除に失敗しました。" });
        return;
      }
      setFeedback({ type: "ok", text: "確認済みにしました。" });
      await onRefresh();
    } catch {
      setFeedback({ type: "error", text: "通信エラーが発生しました。" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-blue-500/30 bg-blue-500/5 p-4 sm:p-6">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          {activeSession ? "計測を終えてみる" : "計測を始めてみる"}
        </h2>
        <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
          {activeSession
            ? "本番では開始と同じく、iPhone のショートカットをもう一度押して終了します。"
            : "本番では iPhone のショートカットで科目を選んで開始します。デモではここで代わりに開始でき、場所・天気・時限も自動で付きます。"}
        </p>
        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
          {!activeSession && (
            <select
              value={demoCategoryId}
              onChange={(e) => setDemoCategoryId(e.target.value)}
              disabled={busy}
              aria-label="科目"
              className="h-11 w-full rounded-lg border border-zinc-200 bg-white px-3 text-base text-zinc-900 sm:w-auto sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            >
              <option value="">前回と同じ科目</option>
              {selectableCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDemoShortcut()}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50 sm:w-auto"
          >
            <Smartphone className="h-4 w-4" />
            {activeSession
              ? "iPhoneのショートカットを押して終了"
              : "iPhoneのショートカットを押して開始"}
          </button>
        </div>
      </section>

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

      {/* needs_review alerts */}
      {reviewSessions.length > 0 && (
        <section className="space-y-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-800 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4" />
            要確認セッション（{reviewSessions.length}件）
          </div>

          {reviewSessions.map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/80 p-3.5 text-xs dark:bg-zinc-950/70"
            >
              <div>
                <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                  {s.category_name}（{s.location_label}）
                </div>
                <div className="mt-0.5 font-mono text-zinc-500 dark:text-zinc-400">
                  {formatJstDateHm(s.started_at)} 〜{" "}
                  {s.ended_at ? formatJstDateHm(s.ended_at) : "計測中"}{" "}
                  {s.duration_sec !== null && `(${formatDurationHm(s.duration_sec)})`}
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResolveReview(s.id)}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white transition hover:bg-emerald-500 disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                確認済みにする
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Stop / correct the running session */}
      {activeSession && (
        <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-6 dark:border-zinc-800 dark:bg-zinc-900/70">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            計測の操作
          </h2>

          <div className="mt-4 space-y-4 sm:space-y-5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleManualStopNow()}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-red-500 disabled:opacity-50 sm:w-auto"
            >
              <Square className="h-4 w-4 fill-current" />
              今すぐ計測を終了
            </button>

            <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
              <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                終了し忘れ補正（終了時刻を JST で指定して確定）
              </div>
              <div className="mt-2.5 flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <input
                  type="datetime-local"
                  value={customEndLocal}
                  onChange={(e) => setCustomEndLocal(e.target.value)}
                  placeholder={isoToJstDatetimeLocal(new Date().toISOString())}
                  className="h-11 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-base text-zinc-900 sm:h-9 sm:w-auto sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                <button
                  type="button"
                  disabled={busy || !customEndLocal}
                  onClick={() => void handleCloseWithCustomTime()}
                  className="h-11 w-full rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 sm:h-9 sm:w-auto dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                >
                  指定時刻で終了
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
