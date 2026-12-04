# YPT for me 仕様の穴・改善ポイント解析レポート

リポジトリ全体（DB マイグレーション・API Routes・ドメインロジック・UI・iOS ショートカット手順書・技術仕様書）を精査し、**新機能の追加ではなく「現状ある仕組みの仕様の穴・不整合・データ欠損リスク・改善策」** に絞って整理しました。

重要度順（🔴 **データ欠損・誤判定バグ級** → 🟡 **仕様の不整合・運用上の罠** → 🟢 **パフォーマンス・堅牢性・ドキュメント乖離**）でまとめています。

---

## 1. 挙げていただいた3点の深掘りと、そこに隠れている連動バグ

### 1-1. 🔴 Wi-Fi 優先 vs GPS 優先（現状は「誤判定」が起きる構造）
- **該当箇所**: [src/lib/geo.ts](../src/lib/geo.ts#L80-L100)
- **仕様の穴**:
  `findMatchingSpot()` は `wifi_ssid` が一致するスポットが1件でも見つかると、**GPS 距離（`distance <= spot.radius_m`）を一切確認せずに即確定** します。これにより大学キャンパス等で以下の2パターンの破綻が起きます。
  1. **入れ子判定の無効化**: `大学キャンパス (500m)` に `KUWiFi-x` を設定し、`大学図書館 (40m)` に Wi-Fi を設定しなかった場合、図書館のど真ん中にいても Wi-Fi 一致が勝って常に `大学キャンパス` になります。
  2. **別建物への誤吸い込み（バグ）**: 逆に `大学図書館 (40m)` と `講義棟 (60m)` の両方に `KUWiFi-x` を設定した場合、[src/lib/geo.ts](../src/lib/geo.ts#L88-L93) は座標距離を見ずに `spot.radius_m` の小ささだけで比較するため、**講義棟にいても（たとえ自宅にいても同じ SSID 名なら）常に半径が小さい `大学図書館` と判定されます**。
- **改善策**:
  - **最小修正**: 座標が取得できている場合、Wi-Fi 一致スポットも「GPS 圏内（または妥当な距離内）にあるもの」を優先し、GPS 圏内候補と Wi-Fi 候補を統合したうえで最小 `radius_m`（またはスポット単位の優先フラグ）で勝者を決める。
  - **スポット単位の優先度設計**: `spots` テーブルに `match_mode`（例: `wifi_first` = 自宅など GPS がブレやすい場所向け / `gps_only` または `wifi_within_radius` = 学内の個別建物向け）を1カラム足すと、自宅と大学内の入れ子スポットを完全に両立できます。

### 1-2. 🟡 学内共通 Wi-Fi 等の「無視リスト」と、見落としやすい3つの連動箇所
- **該当箇所**:
  - [src/app/api/admin/spots/route.ts](../src/app/api/admin/spots/route.ts#L17-L56)
  - [src/app/api/admin/sessions/route.ts](../src/app/api/admin/sessions/route.ts#L36-L40)
  - [src/components/admin/SpotsTab.tsx](../src/components/admin/SpotsTab.tsx#L291-L338)
- **仕様の穴**:
  1. **未登録 Wi-Fi リストへの永久残留**: `spots.wifi_ssid` に紐づけない限り、過去1,000セッション内に1度でも登場した SSID（`KUWiFi-x`、新幹線 Wi-Fi、カフェのフリー Wi-Fi 等）が出続けます。
  2. **「未登録座標のセッション」側への残留（連動穴）**: [src/app/api/admin/sessions/route.ts](../src/app/api/admin/sessions/route.ts#L38-L39) の `unregistered_spot=true` フィルタが `.is("spot_id", null).or("...,wifi_ssid.not.is.null")` になっているため、**Wi-Fi 無視リストだけ作っても、その Wi-Fi を掴んだ `spot_id = null` のセッションが今度は「未登録スポット / 未登録座標のセッション」一覧に残り続けます**。
  3. **ワンクリック「紐づける」実行時の再適用漏れ**: [src/components/admin/SpotsTab.tsx](../src/components/admin/SpotsTab.tsx#L310-L333) の `handleLinkWifiToSpot` は `PATCH /api/admin/spots` しか呼んでおらず `/reapply` を呼ばないため、既存スポットに未登録 Wi-Fi を紐づけても過去セッションが `Other` のまま更新されません（新規スポット登録時は自動再適用があるのに非対称）。
- **改善策**:
  - `app_settings` に `ignored_wifi_ssids text[] not null default '{}'` を追加し、`GET /api/admin/spots` の未登録 SSID 抽出と `GET /api/admin/sessions?unregistered_spot=true` の条件の両方から除外する。
  - `handleLinkWifiToSpot` 成功時にも未登録セッションへの自動 `reapply` を実行する。

### 1-3. 🟡 オフライン同期時の過去気象補完 ＋ 通常 `start` API の過去時刻バグ
- **該当箇所**:
  - [src/lib/study-sync.ts](../src/lib/study-sync.ts#L219-L220)
  - [src/lib/weather.ts](../src/lib/weather.ts#L64-L158)
  - [src/app/api/study/start/route.ts](../src/app/api/study/start/route.ts#L38-L48)
- **仕様の穴**:
  1. `sync` 経由で 30分以上経過したイベントは `skip_weather: true` になり、天気・気温・気圧・3h/6h気圧変化がすべて `null` になります。
  2. 逆に `POST /api/study/start` は `occurred_at` を受け取れるにもかかわらず **`skip_weather` 判定をしていないため、過去の `occurred_at` を送ると「過去のセッションに現在時刻の天気」が書き込まれる** 不整合があります。
  3. また `/admin` の手動セッション追加 ([src/app/api/admin/sessions/route.ts](../src/app/api/admin/sessions/route.ts#L129-L145)) ではスポットを選択しても気象補完が一切走りません。
- **改善策**:
  - Open-Meteo の無料 `/v1/forecast` API は、キー不要のまま `past_days=92`（最大約3ヶ月前）までの `hourly=weather_code,temperature_2m,surface_pressure` を取得でき、それ以前も `archive-api.open-meteo.com/v1/archive` で取得できます。
  - `fetchWeatherSnapshot(lat, lng, { occurredAt })` に対象時刻を渡し、現在時刻から30分以上離れている場合は `start_date`（`occurredAt` の6時間前の日付）〜 `end_date`（`occurredAt` の日付）を指定して `hourly` の該当時刻から天気・気温・気圧・3h/6h差を算出するように統一すれば、オフライン遅延同期でも手動過去追加（スポット座標利用）でも欠損しなくなります。

---

## 2. その他リポジトリ全体から見つかった重大な仕様の穴

> [!WARNING]
> 以下の **2-1（オフライン同期時のファイル消失）** と **2-2（日跨ぎ時の合計時間巻き戻り）** は、日常運用で実際に記録ロストや数値の矛盾が発生する可能性が高いポイントです。

### 2-1. 🔴 オフライン同期で1件でもエラーが混ざると、未送信ファイルがサイレントに全削除される
- **該当箇所**:
  - [src/lib/study-sync.ts](../src/lib/study-sync.ts#L169-L181)
  - [docs/ios-shortcut.md](ios-shortcut.md#L289-L293) / [#L309](ios-shortcut.md#L309)
- **仕様の穴**:
  サーバー側の `syncStudyEvents` は、カテゴリ名が見つからない等のエラー時にそのイベントを `processed_event_ids` に入れず保護する設計になっています。しかし iOS ショートカット側（手順 26〜27）は、`processed_event_ids` が返ってきたら **`pending` フォルダ内の `[未送信ファイル]` を丸ごと全削除** しています。
  たとえば `/admin` でカテゴリ名を変更したあと、`categories.txt` 更新前にオフライン打刻していたデータがあると、**通知も出ないまま勉強記録ファイルが消滅** します（さらに `processed_event_ids` が空配列 `[]` でも、iOS ショートカットの「任意の値」判定の挙動次第で削除分岐に入る危険があります）。
- **改善策**:
  iOS ショートカット側で1ファイルずつ ID 照合ループを組むとアクションが複雑化するため、**サーバー側の `syncStudyEvents` で未知の `category_name` が来た場合はエラーで捨てず、フォールバックカテゴリ（例: `その他` または先頭カテゴリ）＋ `needs_review: true` ＋ `memo` に元のカテゴリ名を退避して保存** するのが最も安全です。

### 2-2. 🔴 日付境界（04:00 等）をまたいで勉強すると、終了した瞬間に「今日の合計時間」が巻き戻る
- **該当箇所**:
  - フロント（按分あり）: [src/components/dashboard/DashboardShell.tsx](../src/components/dashboard/DashboardShell.tsx#L108-L120)
  - サーバー（按分なし・開始日一括計上）: [src/lib/dashboard-service.ts](../src/lib/dashboard-service.ts#L164-L176), [src/lib/study-service.ts](../src/lib/study-service.ts#L134-L155), [src/lib/analytics-service.ts](../src/lib/analytics-service.ts#L185-L230)
- **仕様の穴**:
  - 計測中のライブ表示 (`DashboardShell.tsx`) は `getOverlapSeconds` で日付境界（例: 04:00）以降の秒数だけを「今日の合計」に足しています。
  - 一方、サーバー側の集計はすべて **「`started_at` が属する論理日付」に `duration_sec` 全量を丸ごと計上** しています（Analytics の曜日×時間帯ヒートマップだけが実時間按分）。
  - **再現例**: 03:00 に開始し 05:00 に終了（2時間）した場合、04:59 時点では「今日の合計 59m」と表示されているのに、**05:00 に NFC で終了した瞬間に 2時間すべてが前日に計上され、今日の合計が `0m` に戻り、iOS の終了通知にも `（今日合計 0分）` と表示されます**。
  - 加えて [src/components/dashboard/DashboardShell.tsx](../src/components/dashboard/DashboardShell.tsx#L109) は画面を開きっぱなしで 04:00 を越えた際、`data.today.logical_date` が初回取得時のまま更新されないため、再読み込みするまでライブ集計の加算が止まります。
- **改善策**:
  - サーバー側の日別集計（`today`, `week`, `streak`, `calendar`, 終了時の `computeTodayTotalMinutes`）も `getOverlapSeconds` を用いた論理日付境界での按分に統一する。
  - `DashboardShell` の 1秒タイマー内で現在の論理日付が `data.today.logical_date` と変わった瞬間に `fetchDashboard()` を自動実行する。

### 2-3. 🟡 スポット名変更・スポット削除時の `location_label` 不整合（幽霊ラベルと上書き事故）
- **該当箇所**:
  - [src/app/api/admin/spots/route.ts](../src/app/api/admin/spots/route.ts#L189-L237)
  - [supabase/migrations/20261125011957_init_schema.sql](../supabase/migrations/20261125011957_init_schema.sql#L52)
  - [src/components/admin/SessionsTab.tsx](../src/components/admin/SessionsTab.tsx#L137-L149)
  - [src/app/api/admin/sessions/[id]/route.ts](../src/app/api/admin/sessions/%5Bid%5D/route.ts#L110-L116)
- **仕様の穴**:
  1. **スポット改名時**: `spots.name` を変更しても過去セッションの `study_sessions.location_label` が更新されないため、公開画面のスポット別集計やフィルタで旧名と新名に分裂します。
  2. **スポット削除時**: DB 制約 `on delete set null` で `spot_id` だけ `NULL` になり、**削除したはずのスポット名が `location_label` に残り続けて公開ダッシュボードに表示され続けます**。
  3. **セッション編集時の巻き添え初期化**: その状態で `SessionsTab` からメモだけ直して保存すると、`spot_id: null` が送信されて [src/app/api/admin/sessions/[id]/route.ts](../src/app/api/admin/sessions/%5Bid%5D/route.ts#L114) が `location_label = "Other"` に強制上書きします。また GPS 誤差で圏外だったセッションに手動設定したスポットも、「全件再適用 (`include_all: true`)」を押すと座標不一致扱いになり `Other` に剥がされます。
- **改善策**:
  - スポット名 `PATCH` 時に `spot_id = id` のセッションの `location_label` を連動更新し、`DELETE` 時には `spot_id = id` の `location_label` を `'Other'` に戻す。
  - セッション編集時は `spot_id` が変更されていない限り既存の `location_label` を維持できるようにする。

### 2-4. 🟡 セッションの時間帯重複（ダブルブッキング）が防がれていない
- **該当箇所**:
  - [src/app/api/admin/sessions/route.ts](../src/app/api/admin/sessions/route.ts#L88-L98)
  - [src/app/api/admin/sessions/[id]/route.ts](../src/app/api/admin/sessions/%5Bid%5D/route.ts#L85-L92)
  - [src/lib/study-sync.ts](../src/lib/study-sync.ts#L133-L304)
- **仕様の穴**:
  DB 側で保証しているのは「`ended_at IS NULL` が同時に1件のみ」だけで、**終了済みセッション同士の時間帯重複チェックがありません**。手動追加や時刻修正の入力ミス、あるいはオフラインキューの遅延反映によって、同じ時間帯に2つのセッションが重なり **1日の勉強時間が24時間を超える** 状態が作れてしまいます。
- **改善策**:
  - `/admin` の手動追加・時刻編集 API では `started_at < existing.ended_at AND ended_at > existing.started_at` の重複セッションが存在する場合に `409 Conflict` を返す。
  - `sync` API では記録を止めない方針を維持しつつ、既存セッションと時間帯が重なった場合は `needs_review = true` を自動付与する。

### 2-5. 🟡 管理画面（`/admin`）操作系の仕様漏れ・エッジケース
1. **手動開始 (`ControlTab`) でスポットが選べず、常に `Other` ＆ 気象 `null` になる**:
   - [docs/spec.md](spec.md#L249) には「手動 Start / Stop（カテゴリ・スポット・メモ選択可）」とありますが、[src/components/admin/ControlTab.tsx](../src/components/admin/ControlTab.tsx#L307-L346) と `startStudySession` ([src/lib/study-service.ts](../src/lib/study-service.ts#L249-L260)) が `spot_id` に未対応です。`spot_id` を選択可能にすれば、登録スポットの座標を使って Web 手動開始時でも Open-Meteo の天気・気圧を自動付与できます。
2. **`ControlTab` のアクティブセッション検出が「最新50件」に依存している**:
   - [src/components/admin/ControlTab.tsx](../src/components/admin/ControlTab.tsx#L26) は `sessions.find((s) => s.ended_at === null)` で計測中判定をしていますが、`sessions` は `started_at desc` の先頭50件のみ ([src/components/admin/AdminShell.tsx](../src/components/admin/AdminShell.tsx#L81)) です。古い未終了セッションがある状態で50件以上の履歴が上に入ると、計測中を見失って開始も終了もできなくなります。
3. **`ControlTab` の「要確認アラート」にその場での時刻修正機能がない**:
   - [src/components/admin/ControlTab.tsx](../src/components/admin/ControlTab.tsx#L215-L240) では、自動クローズされた `needs_review` セッションに対して「確認済みにする」ボタンしかなく、仮置きされた終了時刻を直したい場合は `Sessions` タブへ移動して探し直す必要があります。
4. **大学時限設定の隙間時間と重複未検証**:
   - デフォルト時限 ([src/lib/study-service.ts](../src/lib/study-service.ts#L18-L28)) は `10:20〜10:30`、`14:30〜14:40`、`16:10〜16:20` の休み時間10分間がどの時限にも属さず、休み時間中に打刻すると `univ_period = null`（「時間割外」）になります。また [src/lib/admin-validation.ts](../src/lib/admin-validation.ts#L29-L74) で時限レンジの重複チェックがないため、重複設定時に配列順で暗黙に勝敗が決まります。
   - さらに `Settings` で `univ_periods` の `key` を削除・変更したり `day_boundary_hour` を変えたりしても、過去セッションの `univ_period` / `day_type` は再計算されず、Analytics ([src/lib/analytics-service.ts](../src/lib/analytics-service.ts#L225-L229)) に内部 `key` 文字列がそのまま表示されます。

### 2-6. 🟡 iOS ショートカット手順書 (`docs/ios-shortcut.md`) の穴
1. **`wifi_ssid` の送信手順が未記載**:
   - サーバー側は `wifi_ssid` に対応済みですが、[docs/ios-shortcut.md](ios-shortcut.md#L145-L150)（Part A）および [#L254-L263](ios-shortcut.md#L254-L263)（Part B）に「ネットワークの詳細を取得（Wi-Fi → ネットワーク名）」から `wifi_ssid` を渡す手順がまだ入っていません。
2. **Part A の終了分岐で `/api/study/stop` ではなく `/api/study/toggle` を呼んでいる**:
   - [docs/ios-shortcut.md](ios-shortcut.md#L122-L125) で `toggle` を使っているため、万一 Web 管理画面等で先に停止済みだった場合、**終了するつもりが新規セッションを誤開始** してしまいます。`/api/study/stop` レスポンスにも通知用 `message` を含めたうえで `/api/study/stop` を呼ぶのが安全です。

---

## 3. パフォーマンス・セキュリティ・UI/ドキュメントの細かい穴

| 区分 | 箇所 | 現状の問題点 | 改善策 |
| :--- | :--- | :--- | :--- |
| **🟢 Realtime 通知ストーム** | [src/app/api/admin/spots/[id]/reapply/route.ts](../src/app/api/admin/spots/%5Bid%5D/reapply/route.ts#L92-L109)<br>[src/components/dashboard/DashboardShell.tsx](../src/components/dashboard/DashboardShell.tsx#L69-L75) | `reapply` が1行ずつ直列 `UPDATE` するため、更新件数分だけトリガーが発火し、閲覧中の全ダッシュボードが何十回も連続で `/api/dashboard`（365日分走査）を再フェッチする。また URL が `/spots/[id]/reapply` なのに中身は全スポット再判定になっている。 | 変更対象の更新をまとめる（RPC または `spot_id`/`location_label` ごとの `.in("id", ids)` 一括更新）＋ クライアント側の Realtime 再フェッチに 300ms デバウンスを入れる。 |
| **🟢 クエリインデックス** | [src/lib/dashboard-service.ts](../src/lib/dashboard-service.ts#L252-L265)<br>[supabase/migrations/20261125011957_init_schema.sql](../supabase/migrations/20261125011957_init_schema.sql#L78-L79) | `gte("started_at", startIso).order("id", { ascending: true })` でページングしているが、インデックスが `(started_at desc)` 単体しかない。 | `(started_at, id)` の複合インデックスを追加するか、`started_at asc, id asc` のキーセットページネーションにする。 |
| **🟢 History の件数切り捨て** | [src/components/dashboard/HistoryView.tsx](../src/components/dashboard/HistoryView.tsx#L53)<br>[src/lib/dashboard-service.ts](../src/lib/dashboard-service.ts#L295-L309) | フィルタ時の上限が 100件固定で「さらに読み込む」がなく、101件以上あるカテゴリでも最新100件分の合計時間が通算のように表示される。また日付指定以外のフィルタでは365日より前の履歴が検索対象に入らない。 | `has_more`（または総件数・総時間）を返して切り捨てを明示するか、ページングを追加する。 |
| **🟢 認証エンドポイント防御** | [src/app/api/admin/verify/route.ts](../src/app/api/admin/verify/route.ts#L17-L45)<br>[src/lib/auth.ts](../src/lib/auth.ts#L75-L80) | `/api/admin/verify` に試行回数制限がなく、スマホ入力用に短い `API_SECRET` にすると総当たりに弱い。また Cookie 認証時の状態変更 POST（特にボディ不要の `/api/study/toggle`）に `Origin` 検証がない。 | Cookie 認証経路では同一 `Origin` チェックを追加し、`API_SECRET` は十分な長さにする（または失敗時ウェイトを入れる）。 |
| **🟢 テーマ切替 FOUC** | [src/app/layout.tsx](../src/app/layout.tsx#L30)<br>[src/components/ThemeToggle.tsx](../src/components/ThemeToggle.tsx#L11-L20) | `<html className="dark">` が SSR 固定で、`useEffect` まで `localStorage` を読まないため、ライトモード利用時にリロードすると一瞬ダーク画面がフラッシュする。 | `<head>` 内に `localStorage` を即座に反映する最小インラインスクリプトを置く。 |
| **🟢 仕様書の陳腐化** | [docs/spec.md](spec.md#L174-L253) | 管理画面認証が「`localStorage` に保持」のまま（実装は `HttpOnly` Cookie）、`/api/study/toggle` 未記載、オフラインキューが `pending_events.json` のまま（手順書は `pending/[記録ID].json`）。 | 実態に合わせて `docs/spec.md` を更新する。 |
