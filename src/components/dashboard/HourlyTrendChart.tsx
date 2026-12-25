"use client";

import { Clock } from "lucide-react";
import { useMemo, useState } from "react";
import type { HourlyDistributionItem } from "@/lib/analytics-service";
import { formatDurationHm } from "@/lib/format";

interface HourlyTrendChartProps {
  items: HourlyDistributionItem[];
}

export function HourlyTrendChart({ items }: HourlyTrendChartProps) {
  const [selectedHour, setSelectedHour] = useState<number | null>(null);

  const { maxSec, peakHour } = useMemo(() => {
    let max = 0;
    let peak: number | null = null;
    for (const item of items) {
      if (item.total_sec > max) {
        max = item.total_sec;
        peak = item.hour;
      }
    }
    return { maxSec: max, peakHour: peak };
  }, [items]);

  const activeItem =
    selectedHour !== null
      ? items.find((i) => i.hour === selectedHour) ?? null
      : peakHour !== null
        ? items.find((i) => i.hour === peakHour) ?? null
        : null;

  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-6 dark:border-zinc-800 dark:bg-zinc-900/70">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          <Clock className="h-4 w-4 text-sky-500" />
          時間帯別の傾向 (JST)
        </div>
        {peakHour !== null && maxSec > 0 && (
          <span className="rounded-full bg-sky-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-sky-700 dark:bg-sky-400/15 dark:text-sky-300">
            ピーク: {peakHour}:00台
          </span>
        )}
      </div>

      {maxSec <= 0 ? (
        <p className="mt-4 text-xs text-zinc-500 dark:text-zinc-400">
          この期間の記録がありません。
        </p>
      ) : (
        <>
          <div className="mt-5 overflow-x-auto pb-1">
            <div className="flex h-36 min-w-[380px] items-end gap-1">
              {items.map((item) => {
                const heightPct = item.total_sec > 0 ? Math.max(4, (item.total_sec / maxSec) * 100) : 0;
                const isPeak = item.hour === peakHour;
                const isSelected = item.hour === selectedHour;

                return (
                  <button
                    key={item.hour}
                    type="button"
                    onClick={() => setSelectedHour(item.hour)}
                    aria-label={`${item.hour}:00台 — ${formatDurationHm(item.total_sec)}`}
                    title={`${item.hour}:00台 — ${formatDurationHm(item.total_sec)}`}
                    className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end focus:outline-none"
                  >
                    <div className="flex w-full flex-1 items-end justify-center">
                      <div
                        className={`w-full rounded-t-[3px] transition ${
                          isPeak
                            ? "bg-sky-500 dark:bg-sky-400"
                            : item.total_sec > 0
                              ? "bg-sky-200 group-hover:bg-sky-300 dark:bg-sky-900 dark:group-hover:bg-sky-700"
                              : "bg-zinc-100 dark:bg-zinc-800/60"
                        } ${
                          isSelected
                            ? "ring-2 ring-zinc-900 ring-offset-1 dark:ring-zinc-100 dark:ring-offset-zinc-900"
                            : ""
                        }`}
                        style={{ height: `${heightPct || 2}%` }}
                      />
                    </div>
                    <span
                      className={`mt-1.5 font-mono text-[10px] ${
                        isSelected || isPeak
                          ? "font-semibold text-sky-600 dark:text-sky-400"
                          : "text-zinc-400"
                      }`}
                    >
                      {item.hour % 3 === 0 ? item.hour : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
            {activeItem ? (
              <span className="font-mono text-zinc-700 dark:text-zinc-300">
                {activeItem.hour}:00–{activeItem.hour}:59 の累計: {formatDurationHm(activeItem.total_sec)}
              </span>
            ) : (
              <span>棒をタップすると時間帯ごとの累計を表示します</span>
            )}
          </p>
        </>
      )}
    </section>
  );
}
