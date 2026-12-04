"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  AdminSessionDto,
  AppSettingsRow,
  CategoryRow,
  SpotRow,
  UnregisteredWifiSsidItem,
} from "@/lib/types";

type FilteredSessionsResult =
  | { unauthorized: true }
  | { unauthorized: false; sessions: AdminSessionDto[] };

const FETCH_OPTS: RequestInit = { credentials: "same-origin", cache: "no-store" };

async function fetchAllFilteredSessions(
  filterParam: "needs_review=true" | "unregistered_spot=true"
): Promise<FilteredSessionsResult> {
  const collected: AdminSessionDto[] = [];
  let offset = 0;
  const pageSize = 200;
  while (true) {
    const res = await fetch(
      `/api/admin/sessions?${filterParam}&limit=${pageSize}&offset=${offset}`,
      FETCH_OPTS
    );
    if (res.status === 401) return { unauthorized: true };
    if (!res.ok) throw new Error(`Failed to load ${filterParam} sessions`);
    const json = (await res.json()) as { sessions: AdminSessionDto[]; has_more?: boolean };
    collected.push(...json.sessions);
    if (!json.has_more || json.sessions.length === 0) break;
    offset += json.sessions.length;
  }
  return { unauthorized: false, sessions: collected };
}

export interface AdminData {
  reviewSessions: AdminSessionDto[];
  unregisteredSessions: AdminSessionDto[];
  categories: CategoryRow[];
  spots: SpotRow[];
  unregisteredWifiSsids: UnregisteredWifiSsidItem[];
  settings: AppSettingsRow | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

/**
 * Loads everything the editing screens need (categories, spots, settings and the
 * "needs review" / "unregistered spot" session lists). The paged session history
 * is loaded by the History tab itself, since it depends on that tab's filters.
 */
export function useAdminData(onUnauthorized: () => Promise<void> | void): AdminData {
  const [reviewSessions, setReviewSessions] = useState<AdminSessionDto[]>([]);
  const [unregisteredSessions, setUnregisteredSessions] = useState<AdminSessionDto[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [spots, setSpots] = useState<SpotRow[]>([]);
  const [unregisteredWifiSsids, setUnregisteredWifiSsids] = useState<UnregisteredWifiSsidItem[]>(
    []
  );
  const [settings, setSettings] = useState<AppSettingsRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [reviewResult, unregResult, catRes, spotRes, setRes] = await Promise.all([
        fetchAllFilteredSessions("needs_review=true"),
        fetchAllFilteredSessions("unregistered_spot=true"),
        fetch("/api/admin/categories", FETCH_OPTS),
        fetch("/api/admin/spots", FETCH_OPTS),
        fetch("/api/admin/settings", FETCH_OPTS),
      ]);

      if (
        reviewResult.unauthorized ||
        unregResult.unauthorized ||
        [catRes, spotRes, setRes].some((r) => r.status === 401)
      ) {
        await onUnauthorized();
        return;
      }

      if (!catRes.ok || !spotRes.ok || !setRes.ok) {
        throw new Error("Admin data load failed");
      }

      const [catJson, spotJson, setJson] = (await Promise.all([
        catRes.json(),
        spotRes.json(),
        setRes.json(),
      ])) as [
        { categories: CategoryRow[] },
        { spots: SpotRow[]; unregistered_wifi_ssids?: UnregisteredWifiSsidItem[] },
        { settings: AppSettingsRow },
      ];

      setReviewSessions(reviewResult.sessions);
      setUnregisteredSessions(unregResult.sessions);
      setCategories(catJson.categories);
      setSpots(spotJson.spots);
      setUnregisteredWifiSsids(spotJson.unregistered_wifi_ssids ?? []);
      setSettings(setJson.settings);
      setError(null);
    } catch {
      setError("編集用データの取得に失敗しました。");
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return {
    reviewSessions,
    unregisteredSessions,
    categories,
    spots,
    unregisteredWifiSsids,
    settings,
    loading,
    error,
    reload,
  };
}
