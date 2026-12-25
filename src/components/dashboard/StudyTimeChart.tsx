"use client";

import { BarChart3 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { TimeSeriesBucket } from "@/lib/analytics-service";
import { formatDurationHm } from "@/lib/format";

type Granularity = "daily" | "weekly" | "monthly";

interface StudyTimeChartProps {
  timeSeries: {
    daily: TimeSeriesBucket[];
    weekly: TimeSeriesBucket[];
    monthly: TimeSeriesBucket[];
  };
}

const GRANULARITY_LABELS: Record<Granularity, string> = {
  daily: "日別",
  weekly: "週別",
  monthly: "月別",
};

function formatAxisTick(sec: number): string {
  if (sec <= 0) return "0";
  const hours = sec / 3600;
  if (hours >= 1) {
    return `${hours >= 10 ? Math.round(hours) : Math.round(hours * 10) / 10}h`;
  }
  return `${Math.round(sec / 60)}m`;
}

export function StudyTimeChart({ timeSeries }: StudyTimeChartProps) {
  const [granularity, setGranularity] = useState<Granularity>("daily");
  const buckets = timeSeries[granularity];

  const defaultSelectedKey = useMemo(() => {
    for (let i = buckets.length - 1; i >= 0; i -= 1) {
      if (buckets[i].total_sec > 0) return buckets[i].key;
    }
    return buckets[buckets.length - 1]?.key ?? null;
  }, [buckets]);

  const [selectedKey, setSelectedKey] = useState<string | null>(defaultSelectedKey);

  useEffect(() => {
    setSelectedKey(defaultSelectedKey);
  }, [defaultSelectedKey]);

  const selectedBucket = useMemo(
    () => buckets.find((b) => b.key === selectedKey) ?? buckets[buckets.length - 1] ?? null,
    [buckets, selectedKey]
  );

  const maxSec = useMemo(
    () => Math.max(3600, ...buckets.map((b) => b.total_sec)),
    [buckets]
  );

  const legendItems = useMemo(() => {
    const map = new Map<string, { category_id: string; name: string; color: string; total_sec: number }>();
    for (const b of buckets) {
      for (const seg of b.segments) {
        const existing = map.get(seg.category_id);
        if (existing) {
          existing.total_sec += seg.total_sec;
        } else {
          map.set(seg.category_id, { ...seg });
        }
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.total_sec - a.total_sec)
      .slice(0, 8);
  }, [buckets]);

  const periodTotalSec = useMemo(
    () => buckets.reduce((sum, b) => sum + b.total_sec, 0),
    [buckets]
  );

  const labelStep = buckets.length > 20 ? 5 : buckets.length > 12 ? 2 : 1;

  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-6 dark:border-zinc-800 dark:bg-zinc-900/70">
      <div className="flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            <BarChart3 className="h-4 w-4 text-blue-500" />
            勉強時間グラフ
          </div>
          <p className="mt-0.5 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
            {granularity === "daily"
              ? `直近${buckets.length}日間`
              : granularity === "weekly"
                ? `直近${buckets.length}週間`
                : `直近${buckets.length}ヶ月間`}
            {" "}計 {formatDurationHm(periodTotalSec)}
          </p>
        </div>

        <div className="grid grid-cols-3 items-center gap-1 rounded-xl bg-zinc-100 p-1 sm:flex dark:bg-zinc-800">
          {(["daily", "weekly", "monthly"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setGranularity(option)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition sm:py-1 ${
                granularity === option
                  ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-950 dark:text-zinc-50"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              {GRANULARITY_LABELS[option]}
            </button>
          ))}
        </div>
      </div>

      {/* Selected bucket detail bar */}
      {selectedBucket && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950/70">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">
              {selectedBucket.sublabel}
            </span>
            <span className="font-mono font-bold tabular-nums text-blue-600 dark:text-blue-400">
              {formatDurationHm(selectedBucket.total_sec)}
            </span>
            <span className="font-mono text-zinc-500 dark:text-zinc-400">
              ({selectedBucket.session_count}回)
            </span>
          </div>
          {selectedBucket.segments.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedBucket.segments.slice(0, 4).map((seg) => (
                <span
                  key={seg.category_id}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 font-mono text-[10px] text-zinc-700 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700"
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: seg.color }}
                  />
                  {seg.name} {formatDurationHm(seg.total_sec)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Stacked bar chart */}
      <div className="mt-5 flex gap-2">
        {/* Y-axis ticks */}
        <div className="flex h-44 shrink-0 flex-col justify-between pb-6 text-right font-mono text-[10px] text-zinc-400">
          <span>{formatAxisTick(maxSec)}</span>
          <span>{formatAxisTick(maxSec / 2)}</span>
          <span>0</span>
        </div>

        {/* Scrollable bar plot */}
        <div className="min-w-0 flex-1 overflow-x-auto pb-1">
          <div className={`relative flex h-44 items-end gap-1 ${buckets.length > 18 ? "min-w-[480px]" : "min-w-[300px]"}`}>
            {/* Horizontal grid lines */}
            <div className="pointer-events-none absolute inset-x-0 top-0 bottom-6 flex flex-col justify-between">
              <div className="border-t border-dashed border-zinc-200 dark:border-zinc-800" />
              <div className="border-t border-dashed border-zinc-200 dark:border-zinc-800" />
              <div className="border-t border-zinc-200 dark:border-zinc-700" />
            </div>

            {buckets.map((bucket, idx) => {
              const heightPct = bucket.total_sec > 0 ? Math.max(3, (bucket.total_sec / maxSec) * 100) : 0;
              const isSelected = selectedBucket?.key === bucket.key;
              const showLabel =
                idx === 0 ||
                idx === buckets.length - 1 ||
                idx % labelStep === 0;

              return (
                <button
                  key={bucket.key}
                  type="button"
                  onClick={() => setSelectedKey(bucket.key)}
                  aria-label={`${bucket.sublabel}: ${formatDurationHm(bucket.total_sec)} (${bucket.session_count}回)`}
                  title={`${bucket.sublabel}: ${formatDurationHm(bucket.total_sec)} (${bucket.session_count}回)`}
                  className="group relative z-10 flex h-full min-w-0 flex-1 flex-col items-center justify-end focus:outline-none"
                >
                  <div className="flex w-full flex-1 items-end justify-center">
                    <div
                      className={`flex w-full max-w-[32px] flex-col-reverse overflow-hidden rounded-t-[4px] transition ${
                        isSelected
                          ? "ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-zinc-900"
                          : "group-hover:opacity-85"
                      }`}
                      style={{ height: `${heightPct}%` }}
                    >
                      {bucket.segments.map((seg) => {
                        const segPct =
                          bucket.total_sec > 0 ? (seg.total_sec / bucket.total_sec) * 100 : 0;
                        return (
                          <div
                            key={seg.category_id}
                            style={{
                              height: `${segPct}%`,
                              backgroundColor: seg.color,
                            }}
                          />
                        );
                      })}
                    </div>
                  </div>
                  <span
                    className={`mt-1.5 h-4 truncate text-[10px] tabular-nums ${
                      isSelected
                        ? "font-semibold text-blue-600 dark:text-blue-400"
                        : "text-zinc-400 dark:text-zinc-500"
                    }`}
                  >
                    {showLabel ? bucket.label : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Category legend */}
      {legendItems.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-zinc-100 pt-3 dark:border-zinc-800/80">
          {legendItems.map((item) => (
            <span
              key={item.category_id}
              className="inline-flex items-center gap-1.5 text-[11px] text-zinc-600 dark:text-zinc-400"
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-sm"
                style={{ backgroundColor: item.color }}
              />
              <span className="truncate">{item.name}</span>
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
