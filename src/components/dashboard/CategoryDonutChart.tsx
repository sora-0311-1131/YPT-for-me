"use client";

import { PieChart } from "lucide-react";
import { useState } from "react";
import type { CategoryAnalyticsItem } from "@/lib/analytics-service";
import { formatDurationHm } from "@/lib/format";

interface CategoryDonutChartProps {
  categories: CategoryAnalyticsItem[];
  totalSec: number;
}

const SIZE = 180;
const STROKE = 24;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function CategoryDonutChart({ categories, totalSec }: CategoryDonutChartProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selected = categories.find((c) => c.category_id === selectedId) ?? null;

  let cumulativeOffset = 0;
  const slices = categories.map((item) => {
    const fraction = totalSec > 0 ? item.total_sec / totalSec : 0;
    const dash = fraction * CIRCUMFERENCE;
    const slice = {
      item,
      dash,
      offset: cumulativeOffset,
    };
    cumulativeOffset += dash;
    return slice;
  });

  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-6 dark:border-zinc-800 dark:bg-zinc-900/70">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          <PieChart className="h-4 w-4 text-violet-500" />
          カテゴリ別の割合
        </div>
        <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
          計 {formatDurationHm(totalSec)}
        </span>
      </div>

      {categories.length === 0 || totalSec <= 0 ? (
        <p className="mt-4 text-xs text-zinc-500 dark:text-zinc-400">
          この期間の記録がありません。
        </p>
      ) : (
        <div className="mt-5 grid items-center gap-6 sm:grid-cols-[200px_1fr]">
          {/* Donut SVG */}
          <div className="relative mx-auto flex h-[180px] w-[180px] items-center justify-center">
            <svg
              viewBox={`0 0 ${SIZE} ${SIZE}`}
              className="h-full w-full -rotate-90"
              role="img"
              aria-label="カテゴリ別勉強時間の割合"
            >
              <circle
                cx={SIZE / 2}
                cy={SIZE / 2}
                r={RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth={STROKE}
                className="text-zinc-100 dark:text-zinc-800"
              />
              {slices.map(({ item, dash, offset }) => {
                const isSelected = selectedId === item.category_id;
                const dimmed = selectedId !== null && !isSelected;
                return (
                  <circle
                    key={item.category_id}
                    cx={SIZE / 2}
                    cy={SIZE / 2}
                    r={RADIUS}
                    fill="none"
                    stroke={item.color}
                    strokeWidth={isSelected ? STROKE + 4 : STROKE}
                    strokeDasharray={`${dash} ${CIRCUMFERENCE}`}
                    strokeDashoffset={-offset}
                    className={`cursor-pointer transition-all duration-200 ${
                      dimmed ? "opacity-35" : "opacity-100"
                    }`}
                    onClick={() =>
                      setSelectedId((prev) =>
                        prev === item.category_id ? null : item.category_id
                      )
                    }
                  />
                );
              })}
            </svg>

            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
              {selected ? (
                <>
                  <span className="max-w-full truncate text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    {selected.name}
                  </span>
                  <span className="font-mono text-lg font-bold tabular-nums text-zinc-900 dark:text-zinc-50">
                    {selected.percentage}%
                  </span>
                  <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                    {formatDurationHm(selected.total_sec)}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    合計
                  </span>
                  <span className="font-mono text-lg font-bold tabular-nums text-zinc-900 dark:text-zinc-50">
                    {formatDurationHm(totalSec)}
                  </span>
                  <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                    {categories.length}カテゴリ
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Ranked category list */}
          <ul className="space-y-2.5">
            {categories.map((item) => {
              const isSelected = selectedId === item.category_id;
              return (
                <li key={item.category_id}>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedId((prev) =>
                        prev === item.category_id ? null : item.category_id
                      )
                    }
                    className={`w-full rounded-xl p-2 text-left transition ${
                      isSelected
                        ? "bg-zinc-100 ring-1 ring-zinc-300 dark:bg-zinc-800/80 dark:ring-zinc-600"
                        : "hover:bg-zinc-50 dark:hover:bg-zinc-800/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="truncate font-semibold text-zinc-800 dark:text-zinc-200">
                          {item.name}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                        {formatDurationHm(item.total_sec)} · {item.percentage}%
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.max(2, item.percentage)}%`,
                            backgroundColor: item.color,
                          }}
                        />
                      </div>
                      <span className="w-10 text-right font-mono text-[10px] text-zinc-400">
                        {item.session_count}回
                      </span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
