"use client";

import {
  ChevronLeft,
  ChevronRight,
  CloudRain,
  Flame,
  Gauge,
  MapPin,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDurationHm } from "@/lib/format";
import type { WrappedResponse } from "@/lib/wrapped-service";

interface WrappedModalProps {
  year: number;
  onClose: () => void;
  onUnauthorized: () => Promise<void>;
}

const TOTAL_SLIDES = 7;
const JP_WEEKDAY = ["日", "月", "火", "水", "木", "金", "土"] as const;

const SLIDE_GRADIENTS = [
  "from-indigo-950 via-violet-950 to-slate-950",
  "from-fuchsia-950 via-purple-950 to-indigo-950",
  "from-sky-950 via-blue-950 to-slate-950",
  "from-orange-950 via-rose-950 to-zinc-950",
  "from-teal-950 via-emerald-950 to-slate-950",
  "from-cyan-950 via-slate-950 to-indigo-950",
  "from-zinc-950 via-indigo-950 to-violet-950",
] as const;

function formatShortDate(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number);
  return `${m}月${d}日`;
}

function formatTotalHours(sec: number): string {
  const hours = sec / 3600;
  if (hours >= 100) return `${Math.round(hours)}`;
  if (hours >= 10) return `${Math.round(hours * 10) / 10}`;
  return `${Math.round(hours * 10) / 10}`;
}

export function WrappedModal({ year: initialYear, onClose, onUnauthorized }: WrappedModalProps) {
  const [year, setYear] = useState(initialYear);
  const [data, setData] = useState<WrappedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [slide, setSlide] = useState(0);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setSlide(0);

    fetch(`/api/analytics/wrapped?year=${year}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (res.status === 401) {
          await onUnauthorized();
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as WrappedResponse;
        setData(json);
      })
      .catch((err) => {
        if ((err as Error).name === "AbortError") return;
        setError("Wrappedデータの読み込みに失敗しました。");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [year, onUnauthorized]);

  const goNext = useCallback(() => {
    setSlide((s) => Math.min(TOTAL_SLIDES - 1, s + 1));
  }, []);

  const goPrev = useCallback(() => {
    setSlide((s) => Math.max(0, s - 1));
  }, []);

  // Lock background scroll & handle keyboard navigation
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.target instanceof HTMLSelectElement) return;
      if (e.key === "ArrowRight") goNext();
      if (e.key === "ArrowLeft") goPrev();
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, goNext, goPrev]);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const delta = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(delta) < 50) return;
    if (delta < 0) goNext();
    else goPrev();
  };

  const gradientClass = SLIDE_GRADIENTS[slide] ?? SLIDE_GRADIENTS[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${year} Wrapped`}
    >
      <div
        className={`relative flex h-full w-full flex-col overflow-hidden bg-gradient-to-br text-white shadow-2xl transition-all duration-500 sm:h-[min(720px,92vh)] sm:max-w-[440px] sm:rounded-3xl sm:ring-1 sm:ring-white/15 ${gradientClass}`}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {/* Top bar: progress segments + controls */}
        <div className="relative z-20 px-4 pt-4 pb-2 sm:px-5 sm:pt-5">
          <div className="flex gap-1">
            {Array.from({ length: TOTAL_SLIDES }, (_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setSlide(idx)}
                aria-label={`スライド ${idx + 1}`}
                className="h-1 flex-1 overflow-hidden rounded-full bg-white/20"
              >
                <div
                  className={`h-full rounded-full bg-white transition-all duration-300 ${
                    idx <= slide ? "w-full" : "w-0"
                  }`}
                />
              </button>
            ))}
          </div>

          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-300" />
              <select
                value={year}
                onChange={(e) => {
                  setYear(Number(e.target.value));
                  e.currentTarget.blur();
                }}
                aria-label="対象年を選択"
                className="rounded-lg bg-white/10 px-2 py-1 text-xs font-semibold text-white backdrop-blur-sm focus:outline-none focus:ring-2 focus:ring-white/40"
              >
                {[initialYear, initialYear - 1].map((y) => (
                  <option key={y} value={y} className="bg-zinc-900 text-white">
                    {y} Wrapped
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="閉じる"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Slide Content */}
        <div className="relative flex flex-1 flex-col overflow-y-auto px-6 py-6 sm:px-7 [&>*]:my-auto">
          {loading ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-white" />
              <p className="text-sm text-white/70">{year}年の記録を集計中...</p>
            </div>
          ) : error ? (
            <div className="rounded-2xl bg-red-500/20 p-5 text-center text-sm text-red-100 ring-1 ring-red-400/30">
              {error}
            </div>
          ) : !data || data.total_sessions === 0 ? (
            <div className="space-y-3 text-center">
              <p className="text-4xl font-black tracking-tight">{year}</p>
              <p className="text-base font-semibold text-white/90">
                まだこの年の学習記録がありません
              </p>
              <p className="text-xs text-white/60">
                NFCタグで学習を記録すると、ここに1年のストーリーが生成されます。
              </p>
            </div>
          ) : (
            <>
              {/* Slide 0: Intro */}
              {slide === 0 && (
                <div className="space-y-6 text-center">
                  <p className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold tracking-wider text-amber-200 uppercase">
                    Your Year in Study
                  </p>
                  <div>
                    <h2 className="text-5xl font-black tracking-tight sm:text-6xl">
                      {data.year}
                    </h2>
                    <p className="mt-1 text-sm font-medium text-white/70">
                      あなたの1年間の学びを振り返ろう
                    </p>
                  </div>

                  <div className="rounded-3xl bg-white/10 p-6 backdrop-blur-md ring-1 ring-white/15">
                    <p className="text-xs font-medium text-white/70">合計勉強時間</p>
                    <p className="mt-1 font-mono text-6xl font-black tabular-nums tracking-tight text-white">
                      {formatTotalHours(data.total_sec)}
                      <span className="ml-1 text-2xl font-bold text-white/70">h</span>
                    </p>
                    <p className="mt-1 font-mono text-xs text-white/60">
                      {formatDurationHm(data.total_sec)}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-center">
                    <div className="rounded-2xl bg-white/10 p-3.5 ring-1 ring-white/10">
                      <p className="font-mono text-2xl font-bold tabular-nums">
                        {data.total_sessions}
                      </p>
                      <p className="text-[11px] text-white/70">セッション</p>
                    </div>
                    <div className="rounded-2xl bg-white/10 p-3.5 ring-1 ring-white/10">
                      <p className="font-mono text-2xl font-bold tabular-nums">
                        {data.active_days}
                      </p>
                      <p className="text-[11px] text-white/70">学習した日</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Slide 1: Top Categories */}
              {slide === 1 && (
                <div className="space-y-5">
                  <div className="text-center">
                    <p className="text-xs font-semibold tracking-wider text-fuchsia-200 uppercase">
                      Top Categories
                    </p>
                    <h2 className="mt-1 text-2xl font-black tracking-tight">
                      最も時間を使ったカテゴリ
                    </h2>
                  </div>

                  {data.top_categories[0] && (
                    <div className="rounded-3xl bg-white/10 p-5 text-center ring-1 ring-white/15 backdrop-blur-md">
                      <span className="inline-block rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[11px] font-bold text-amber-200">
                        No.1
                      </span>
                      <div className="mt-2 flex items-center justify-center gap-2">
                        <span
                          className="h-3.5 w-3.5 rounded-full ring-2 ring-white/40"
                          style={{ backgroundColor: data.top_categories[0].color }}
                        />
                        <p className="text-2xl font-black">{data.top_categories[0].name}</p>
                      </div>
                      <p className="mt-1 font-mono text-lg font-bold text-white/90">
                        {formatDurationHm(data.top_categories[0].total_sec)} ({data.top_categories[0].percentage}%)
                      </p>
                    </div>
                  )}

                  <ul className="space-y-3">
                    {data.top_categories.map((cat, idx) => (
                      <li key={cat.category_id} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="flex min-w-0 items-center gap-2 font-semibold">
                            <span className="w-4 font-mono text-white/50">#{idx + 1}</span>
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: cat.color }}
                            />
                            <span className="truncate">{cat.name}</span>
                          </span>
                          <span className="shrink-0 font-mono text-white/80">
                            {formatDurationHm(cat.total_sec)} ({cat.percentage}%)
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-white/15">
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{
                              width: `${Math.max(4, cat.percentage)}%`,
                              backgroundColor: cat.color,
                            }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Slide 2: Monthly Rhythm & Peak */}
              {slide === 2 && (
                <div className="space-y-5">
                  <div className="text-center">
                    <p className="text-xs font-semibold tracking-wider text-sky-200 uppercase">
                      Monthly Rhythm
                    </p>
                    <h2 className="mt-1 text-2xl font-black tracking-tight">
                      月別リズムと最高記録
                    </h2>
                  </div>

                  {/* 12-month bar chart */}
                  <div className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/15">
                    <div className="flex h-32 items-end gap-1.5">
                      {data.monthly_totals.map((m) => {
                        const maxM = Math.max(1, ...data.monthly_totals.map((x) => x.total_sec));
                        const pct = m.total_sec > 0 ? Math.max(6, (m.total_sec / maxM) * 100) : 0;
                        const isPeak = data.peak_month?.month === m.month;
                        return (
                          <div
                            key={m.month}
                            className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                            title={`${m.label}: ${formatDurationHm(m.total_sec)}`}
                          >
                            <div
                              className={`w-full rounded-t-md transition-all ${
                                isPeak
                                  ? "bg-amber-300 shadow-[0_0_12px_rgba(252,211,77,0.5)]"
                                  : m.total_sec > 0
                                    ? "bg-sky-400/80"
                                    : "bg-white/10"
                              }`}
                              style={{ height: `${pct || 3}%` }}
                            />
                            <span
                              className={`font-mono text-[10px] ${
                                isPeak ? "font-bold text-amber-200" : "text-white/50"
                              }`}
                            >
                              {m.month}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/10">
                      <p className="text-[11px] text-white/60">いちばん頑張った月</p>
                      <p className="mt-1 text-xl font-black text-amber-200">
                        {data.peak_month ? data.peak_month.label : "-"}
                      </p>
                      {data.peak_month && (
                        <p className="font-mono text-xs text-white/80">
                          {formatDurationHm(data.peak_month.total_sec)}
                        </p>
                      )}
                    </div>
                    <div className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/10">
                      <p className="text-[11px] text-white/60">1日の最高記録</p>
                      <p className="mt-1 font-mono text-xl font-black text-sky-200">
                        {data.peak_day ? formatDurationHm(data.peak_day.total_sec) : "-"}
                      </p>
                      {data.peak_day && (
                        <p className="text-xs text-white/70">
                          {formatShortDate(data.peak_day.date)}
                        </p>
                      )}
                    </div>
                  </div>

                  {data.longest_session && (
                    <div className="rounded-2xl bg-white/10 p-4 text-center ring-1 ring-white/10">
                      <p className="text-[11px] text-white/60">最長の1セッション</p>
                      <p className="mt-1 font-mono text-2xl font-black">
                        {formatDurationHm(data.longest_session.duration_sec)}
                      </p>
                      <p className="mt-0.5 text-xs text-white/75">
                        {formatShortDate(data.longest_session.date)} · {data.longest_session.category_name}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Slide 3: Streaks */}
              {slide === 3 && (
                <div className="space-y-6 text-center">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-orange-500/20 ring-1 ring-orange-400/40">
                    <Flame className="h-9 w-9 text-orange-300" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold tracking-wider text-orange-200 uppercase">
                      Consistency
                    </p>
                    <h2 className="mt-1 text-2xl font-black tracking-tight">
                      積み上げの連続記録
                    </h2>
                  </div>

                  <div className="rounded-3xl bg-white/10 p-6 ring-1 ring-white/15 backdrop-blur-md">
                    <p className="text-xs text-white/70">
                      最長ストリーク（{data.streak.streak_min_minutes}分/日基準）
                    </p>
                    <p className="mt-1 font-mono text-6xl font-black tabular-nums text-orange-200">
                      {data.streak.longest_streak_days}
                      <span className="ml-1 text-2xl font-bold text-white/80">日</span>
                    </p>
                    {data.streak.longest_streak_start && data.streak.longest_streak_end && (
                      <p className="mt-2 font-mono text-xs text-white/70">
                        {formatShortDate(data.streak.longest_streak_start)} 〜{" "}
                        {formatShortDate(data.streak.longest_streak_end)}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/10">
                      <p className="font-mono text-2xl font-bold">
                        {data.active_days}
                        <span className="text-xs font-normal text-white/60">
                          /{data.elapsed_days_in_year}日
                        </span>
                      </p>
                      <p className="text-[11px] text-white/70">記録した日数</p>
                    </div>
                    <div className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/10">
                      <p className="font-mono text-2xl font-bold">
                        {formatDurationHm(data.daily_avg_sec)}
                      </p>
                      <p className="text-[11px] text-white/70">学習日の1日平均</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Slide 4: Time Persona */}
              {slide === 4 && (
                <div className="space-y-5 text-center">
                  <p className="text-xs font-semibold tracking-wider text-emerald-200 uppercase">
                    Study Persona
                  </p>
                  <div>
                    <p className="text-xs text-white/70">あなたの集中タイプは...</p>
                    <h2 className="mt-2 text-3xl font-black tracking-tight text-emerald-200 sm:text-4xl">
                      {data.time_persona.title}
                    </h2>
                    <p className="mt-1 text-sm font-semibold text-white/90">
                      {data.time_persona.subtitle}
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-white/70">
                      {data.time_persona.description}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/15">
                    <div className="flex h-24 items-end gap-0.5">
                      {data.hourly_distribution.map((h) => {
                        const maxH = Math.max(
                          1,
                          ...data.hourly_distribution.map((x) => x.total_sec)
                        );
                        const pct = h.total_sec > 0 ? Math.max(6, (h.total_sec / maxH) * 100) : 0;
                        const isPeak = data.peak_hour === h.hour;
                        return (
                          <div
                            key={h.hour}
                            className={`flex-1 rounded-t-sm ${
                              isPeak
                                ? "bg-emerald-300"
                                : h.total_sec > 0
                                  ? "bg-emerald-500/60"
                                  : "bg-white/10"
                            }`}
                            style={{ height: `${pct || 4}%` }}
                          />
                        );
                      })}
                    </div>
                    <div className="mt-1.5 flex justify-between font-mono text-[10px] text-white/50">
                      <span>0</span>
                      <span>6</span>
                      <span>12</span>
                      <span>18</span>
                      <span>23</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-2xl bg-white/10 p-3.5 ring-1 ring-white/10">
                      <p className="text-[11px] text-white/60">ピーク時間帯</p>
                      <p className="mt-1 font-mono text-xl font-bold">
                        {data.peak_hour !== null ? `${data.peak_hour}:00台` : "-"}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-white/10 p-3.5 ring-1 ring-white/10">
                      <p className="text-[11px] text-white/60">いちばん集中した曜日</p>
                      <p className="mt-1 text-xl font-bold">
                        {data.peak_weekday !== null ? `${JP_WEEKDAY[data.peak_weekday]}曜日` : "-"}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Slide 5: Spots & Weather */}
              {slide === 5 && (
                <div className="space-y-5">
                  <div className="text-center">
                    <p className="text-xs font-semibold tracking-wider text-cyan-200 uppercase">
                      Spots & Weather
                    </p>
                    <h2 className="mt-1 text-2xl font-black tracking-tight">
                      あなたの定番スポットと天気
                    </h2>
                  </div>

                  <div className="space-y-2.5">
                    {data.top_spots.map((spot, idx) => (
                      <div
                        key={spot.label}
                        className="flex items-center justify-between gap-3 rounded-2xl bg-white/10 px-4 py-3.5 ring-1 ring-white/15"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <MapPin
                            className={`h-4 w-4 shrink-0 ${
                              idx === 0 ? "text-amber-300" : "text-cyan-300"
                            }`}
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold">{spot.label}</p>
                            <p className="font-mono text-[11px] text-white/60">
                              {spot.session_count}回 · {spot.percentage}%
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-sm font-bold">
                          {formatDurationHm(spot.total_sec)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/10">
                      <CloudRain className="h-5 w-5 text-sky-300" />
                      <p className="mt-2 text-[11px] text-white/60">雨の日の学習</p>
                      <p className="mt-0.5 font-mono text-xl font-bold">
                        {formatDurationHm(data.weather_trivia.rainy_sec)}
                      </p>
                      <p className="font-mono text-[11px] text-white/60">
                        {data.weather_trivia.rainy_sessions}回
                      </p>
                    </div>
                    <div className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/10">
                      <Gauge className="h-5 w-5 text-amber-300" />
                      <p className="mt-2 text-[11px] text-white/60">低気圧の日の学習</p>
                      <p className="mt-0.5 font-mono text-xl font-bold">
                        {formatDurationHm(data.weather_trivia.low_pressure_sec)}
                      </p>
                      <p className="font-mono text-[11px] text-white/60">
                        {data.weather_trivia.low_pressure_sessions}回
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Slide 6: Summary Card */}
              {slide === 6 && (
                <div className="space-y-4">
                  <div className="text-center">
                    <p className="text-xs font-semibold tracking-wider text-amber-200 uppercase">
                      {data.year} Summary
                    </p>
                    <h2 className="mt-1 text-2xl font-black tracking-tight">
                      YPT for me — {data.year}
                    </h2>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 rounded-3xl bg-white/10 p-4 ring-1 ring-white/20 backdrop-blur-md">
                    <div className="col-span-2 rounded-2xl bg-black/25 p-4 text-center">
                      <p className="text-[11px] text-white/60">合計勉強時間</p>
                      <p className="font-mono text-4xl font-black tabular-nums">
                        {formatDurationHm(data.total_sec)}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-white/60">
                        {data.total_sessions}セッション · {data.active_days}日
                      </p>
                    </div>

                    <div className="rounded-2xl bg-black/20 p-3">
                      <p className="text-[10px] text-white/60">No.1 カテゴリ</p>
                      <p className="mt-0.5 truncate text-sm font-bold">
                        {data.top_categories[0]?.name ?? "-"}
                      </p>
                      {data.top_categories[0] && (
                        <p className="font-mono text-[11px] text-white/70">
                          {formatDurationHm(data.top_categories[0].total_sec)}
                        </p>
                      )}
                    </div>

                    <div className="rounded-2xl bg-black/20 p-3">
                      <p className="text-[10px] text-white/60">最長連続記録</p>
                      <p className="mt-0.5 font-mono text-sm font-bold">
                        {data.streak.longest_streak_days}日連続
                      </p>
                      <p className="text-[11px] text-white/70">
                        平均 {formatDurationHm(data.daily_avg_sec)}/学習日
                      </p>
                    </div>

                    <div className="rounded-2xl bg-black/20 p-3">
                      <p className="text-[10px] text-white/60">集中タイプ</p>
                      <p className="mt-0.5 truncate text-sm font-bold">
                        {data.time_persona.title}
                      </p>
                      <p className="font-mono text-[11px] text-white/70">
                        ピーク {data.peak_hour !== null ? `${data.peak_hour}:00台` : "-"}
                      </p>
                    </div>

                    <div className="rounded-2xl bg-black/20 p-3">
                      <p className="text-[10px] text-white/60">No.1 スポット</p>
                      <p className="mt-0.5 truncate text-sm font-bold">
                        {data.top_spots[0]?.label ?? "-"}
                      </p>
                      {data.top_spots[0] && (
                        <p className="font-mono text-[11px] text-white/70">
                          {formatDurationHm(data.top_spots[0].total_sec)}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setSlide(0)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/25"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      最初から見る
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-full bg-white px-5 py-2 text-xs font-bold text-zinc-950 transition hover:bg-white/90"
                    >
                      閉じる
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Bottom Navigation Bar */}
        <div className="relative z-20 flex items-center justify-between px-4 pb-5 pt-2 sm:px-5">
          <button
            type="button"
            onClick={goPrev}
            disabled={slide === 0}
            aria-label="前のスライド"
            className="inline-flex h-10 items-center gap-1 rounded-full bg-white/10 px-4 text-xs font-semibold text-white transition hover:bg-white/20 disabled:opacity-30"
          >
            <ChevronLeft className="h-4 w-4" />
            戻る
          </button>

          <span className="font-mono text-xs text-white/60">
            {slide + 1} / {TOTAL_SLIDES}
          </span>

          <button
            type="button"
            onClick={slide === TOTAL_SLIDES - 1 ? onClose : goNext}
            aria-label={slide === TOTAL_SLIDES - 1 ? "閉じる" : "次のスライド"}
            className="inline-flex h-10 items-center gap-1 rounded-full bg-white px-4 text-xs font-bold text-zinc-950 transition hover:bg-white/90"
          >
            {slide === TOTAL_SLIDES - 1 ? "完了" : "次へ"}
            {slide < TOTAL_SLIDES - 1 && <ChevronRight className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
