# デモ版 設計書（`demo` ブランチ）

A4 LT（2026-12-07）で QR を配り、聞いている人に自分のスマホで画面を触ってもらうための「デモ版」の設計。

## 1. ゴールと前提

**やりたいこと**

- QR を読むだけで、ログインなしで画面（`/`）が開く
- 全タブ（Overview / Analytics / History / Categories / Spots / Settings）を触れる。追加・編集・削除・設定変更もできる
- 計測の開始と終了も試せる。本番と同じく、科目を選んでショートカットを押すと開始、もう一度押すと終了する。そのための「ショートカットを押したことにする」ボタンを用意する

**守ること**

- 本物のデータ（自分の記録・場所・Wi-Fi 名）には、仕組み上たどり着けない
- 本番（`main` ブランチ、本番の Vercel プロジェクト、Supabase）には一切手を入れない
- 触った人の編集は、その人のブラウザの中だけで反映する。サーバーにも DB にも送らない

## 2. 全体像

```
                        本番（main）                            デモ（demo）
┌────────────┐     ┌──────────────────────┐        ┌────────────┐
│  AppShell  │──fetch("/api/...")──▶│ Next.js API Routes │        │  AppShell  │
│  各タブ     │     │  → Supabase          │        │  各タブ     │
└────────────┘     └──────────────────────┘        └─────┬──────┘
                                                          │ fetch("/api/...")
                                                          ▼
                                              ┌───────────────────────┐
                                              │ demoFetch（ブラウザ内） │
                                              │  ├ router（URL→処理）   │
                                              │  ├ handlers            │
                                              │  └ DemoStore（メモリ）  │
                                              └───────────┬───────────┘
                                                          │ 既存の純粋関数を流用
                                                          ▼
                                     buildDashboardSummary / buildAnalyticsSummary
                                     findMatchingSpot / getUnivPeriod / validateUnivPeriods など
```

- 画面のコンポーネントは、ほぼそのまま使う。データの経路が `/api/...` への fetch だけなので、その **fetch をブラウザ内の偽 API（`demoFetch`）に差し替える**
- 偽 API は、メモリ上の `DemoStore` を読み書きして、本物の API と同じ形の JSON を返す
- 集計（Overview の数字、Analytics のグラフ）は、既存の純粋関数 `buildDashboardSummary` / `buildAnalyticsSummary` に DemoStore のデータを渡して計算する。**編集するとグラフにも反映される**
- 再読み込みすると、DemoStore は初期のダミーデータに戻る

## 3. ブランチと公開の仕方

- `demo` ブランチは `feat/unify-screens`（統合画面の最新）から切った
- Vercel で **同じ GitHub リポジトリから新しいプロジェクトを作り**、Production Branch を `demo` にする
  - ブランチごとの Preview URL は、Vercel のログインを求められる設定（Deployment Protection）になっていることがあり、QR を読んだ人がそこで止まる。だから別プロジェクトの Production URL を使う
- デモ用プロジェクトの環境変数は **何も設定しない**
  - Supabase の URL・キーも `API_SECRET` も持たないので、仮にサーバー側のコードが動いても本物の DB には届かない（二重の安全策）
- 本番の変更をあとで取り込みたくなったら、`git merge main` で取り込む。そのため、デモ用の変更は **新しいファイルに寄せて、既存ファイルへの変更は最小限**にする

## 4. 変更するファイル

### 新しく作るファイル（`src/demo/`）

| ファイル | 役割 |
| :--- | :--- |
| `src/demo/install.ts` | `window.fetch` を包んで、`/api/` で始まる URL だけ `demoFetch` に回す。それ以外（フォントなど）は元の fetch に流す |
| `src/demo/router.ts` | メソッドとパス（`/api/admin/sessions/[id]` などの動的部分を含む）から処理を選ぶ |
| `src/demo/store.ts` | `DemoStore`：categories / spots / settings / sessions をメモリに持つ。ID 採番、`updated_at` 更新もここ |
| `src/demo/seed.ts` | ダミーデータの生成。「今日」を基準に過去のセッションを作る（6章） |
| `src/demo/handlers/*.ts` | 各 API の処理（5章） |
| `src/demo/respond.ts` | `Response` を作る小さなヘルパー（`json(data, status)`、`error(message, status)`） |
| `src/demo/__tests__/*.test.ts` | ストアと各処理のテスト |

### 既存ファイルの変更

| ファイル | 変更内容 |
| :--- | :--- |
| `src/components/AuthGate.tsx` | ログイン画面を出さない。描画の前に `installDemoFetch()` を呼び、終わってから子要素を描画する。`useAuth().logout` は「デモをリセット」（ストアを初期化して再取得）にする。`AuthGate` / `useAuth` という名前は変えないので、使う側は変更不要 |
| `src/components/AppShell.tsx` | ヘッダーの下にデモ用の帯を出す：「デモ版：編集はこのブラウザの中だけに反映されます。再読み込みで元に戻ります」＋「リセット」ボタン。ログアウトのアイコンはリセットのアイコンに変える |
| `src/components/SessionControls.tsx` | 「iPhoneのショートカットを押して開始／終了」ボタンを常に出す（`POST /api/study/toggle` を呼ぶ）。計測中でないときは科目を選べる（初期値は「前回と同じ科目」）。本番では開始も終了もショートカットからなので、これはデモ専用 |
| `src/components/dashboard/AnalyticsView.tsx` | スマホでは年間カレンダーが横スクロールになり、開いた時点では1年前（空の部分）が見えてしまう。データを読み込んだら右端（直近の週）までスクロールしておく。本番にもそのまま入れてよい変更 |
| `src/middleware.ts`（新規） | `/api/*` へのリクエストに 404 を返す。デモ用デプロイのサーバー側 API を完全に閉じる |

Realtime の購読は変更不要。`getSupabaseBrowserClient()` は環境変数がないと `null` を返し、`AppShell` はそのとき購読しない作りになっている。

## 5. 各 API のデモ実装

画面から呼ばれている API だけを実装する。レスポンスの形は本物の API と同じにする（型は `src/lib/types.ts`・`dashboard-service.ts`・`analytics-service.ts` のものを import して使う）。

| API | デモでの動き | 流用する既存ロジック |
| :--- | :--- | :--- |
| `GET /api/admin/verify` | 常に 200（ログイン済み扱い） | — |
| `POST`・`DELETE /api/admin/verify` | 呼ばれない想定。200 を返すだけ | — |
| `GET /api/dashboard` | ストアのセッションから集計を返す | `buildDashboardSummary`（`sanitize` 済みの行を渡す） |
| `GET /api/analytics?days=` | 同上 | `buildAnalyticsSummary` |
| `GET /api/admin/sessions` | `needs_review` / `unregistered_spot` / カテゴリ / スポット / 日付での絞り込み、`limit` / `offset` のページング | 絞り込み条件は本物の route を見て合わせる |
| `POST /api/admin/sessions` | 手動追加。`duration_sec`、日付の種別、時限を計算して保存 | `getUnivPeriod`、時刻系ヘルパー |
| `PATCH`・`DELETE /api/admin/sessions/[id]` | 編集・削除。終了時刻を補正したら `duration_sec` を再計算 | 同上 |
| `GET`・`POST`・`PATCH /api/admin/categories` | 一覧・追加・編集（アーカイブ含む） | `isValidHexColor` |
| `GET`・`POST`・`PATCH`・`DELETE /api/admin/spots` | 一覧（未登録 Wi-Fi の集計込み）・追加・編集・削除 | `isValidSpotGroup`、`parseSpotWifiSsids` |
| `POST /api/admin/spots/[id]/reapply` | 過去のセッションの場所をまとめて判定し直す | `findMatchingSpot` |
| `GET`・`PATCH /api/admin/settings` | 設定の取得・更新 | `validateUnivPeriods` |
| `POST /api/admin/settings/reapply-periods` | 過去のセッションの時限を付け直す | `getUnivPeriod` |
| `POST /api/study/stop` | 計測中のセッションを終了 | — |
| `POST /api/study/toggle` | デモ専用ボタンから呼ぶ。計測中なら終了、なければ開始。開始時は `category_id` で指定された科目（なければ前回の科目）にする。場所（登録済みからランダム）・Wi-Fi（その場所のもの）・座標（その場所の範囲内）・天気・気温・気圧は押すたびにランダム。時限と平日/休日だけは今の時刻から計算する | `getUnivPeriod` |

**実装の方針**

- バリデーションやエラーメッセージは、本物の route のものをできるだけそのまま写す。画面のエラー表示がそのまま動くようにするため
- 画面から呼ばれていない API（`/api/study/start`・`/status`・`/sync`）は実装しない。router で該当がなければ 404 を返し、コンソールに警告を出す
- 外部 API（Open-Meteo）は呼ばない。天気はダミーで付ける

## 6. ダミーデータ

「今日」を基準に毎回生成するので、いつ開いても直近のデータがある状態になる。乱数はシード固定にして、誰が開いても同じ見た目になるようにする。

**カテゴリ（5件）**：課題、開発、資格、英語、その他（色はバラバラに）

**スポット（4件）**：自宅（Home）、大学図書館（Univ）、駅前カフェ（Cafe）、マクド（Cafe）

- 座標は実在の場所と結びつかない架空の値にする。Wi-Fi 名も `home-wifi`、`univ-library` のような架空のものにする

**設定**：本番のスキーマの初期値に合わせる（[init_schema.sql](../supabase/migrations/20261125011957_init_schema.sql)）。日付の切り替えは朝4時、1日の目標は平日 180 分・休日 360 分、連続日数の基準は 30 分、長時間の警告は 360 分、時限は朝・1〜5限・昼休み・放課後・深夜

**セッション（過去 90 日分）**

- 1日 0〜4 件。平日は大学図書館、休日や夜は自宅・カフェ・マクドが多め
- 時間帯は朝・昼・夜に山ができるように散らす。ヒートマップが映えるようにするため
- 天気コードと気圧も日ごとに変える。気圧が低い日は少し短め、などの傾向をわざと入れておくと、「気圧別」のグラフが見せ場になる
- 直近 2 週間は連続日数が途切れないようにする
- 画面の機能を見せるための仕込み
  - 「未登録スポット」のセッションを 2 件（未登録の Wi-Fi 名付き）
- 計測中のセッションは **入れない**。開いた人が「ショートカットを押したことにする」で開始して、タイマーが動くのを体験してもらう

90 日にするのは、Analytics の期間の初期値が 90 日だから。草カレンダー（365 日）の古い部分は空になるが、それで問題ない。

## 7. 状態の持ち方

- `DemoStore` は JavaScript のモジュール変数（メモリ）に持つ
- タブの再読み込みで初期状態に戻る。誰かが全部消しても、再読み込みすれば元通り
- 同時に何人が触っても、それぞれのスマホの中で別々に動くので影響し合わない
- localStorage への保存は今回はやらない。必要になったら `store.ts` に保存と復元を足すだけで対応できる

## 8. テスト

**自動テスト（Vitest）**

- `seed`：生成したデータが型どおりで、指定した仕込み（要確認 0 件、未登録 2 件、計測中なし）が入っている
- `router`：動的パスを含めて、正しい処理に振り分けられる。未実装の API は 404
- 各処理：追加・編集・削除のあとに `GET` すると反映されている。不正な入力は本物と同じステータスで弾かれる
- `dashboard` / `analytics`：シードデータで例外なく集計でき、返り値が型どおり
- 既存のテストは全部そのまま通る状態を保つ（`npm test`、`npm run lint`、`npm run build`）

**手動チェック（スマホ実機）**

1. QR を読む → ログインなしで Overview が開き、デモ用の帯が出る
2. 科目を選んで「ショートカットを押して開始」→ タイマーが動き、ヘッダーの丸が緑になる → 「ショートカットを押して終了」で止まる
3. History で 1 件編集・1 件削除 → Overview と Analytics の数字が変わる
4. 未登録スポットから場所を登録して、過去分の再判定が動く
5. Settings で目標時間を変える → Overview の進み具合が変わる
6. 再読み込み → すべて初期状態に戻る
7. 開発者ツールの Network で、`/api/` へのリクエストがサーバーに出ていない

## 9. 作業の順番と見積もり

| # | 作業 | 担当 | 目安 |
| :--- | :--- | :--- | :--- |
| 1 | `store` / `seed` / `router` / `install` の土台 | Claude | 1 時間 |
| 2 | `dashboard` / `analytics` / `verify` / `study/toggle` / `study/stop`（Overview と Analytics が動く最小構成） | Claude | 1 時間 |
| 3 | `AuthGate` の差し替え、デモ用の帯、開始ボタン、`middleware.ts` | Claude | 30 分 |
| 4 | ここで一度 Vercel のデモ用プロジェクトを作り、スマホで確認（**最初のチェックポイント**） | 自分 | 30 分 |
| 5 | sessions / categories / spots / settings と再判定系の処理 | Claude | 1.5 時間 |
| 6 | テスト、手動チェック、文言の調整 | 一緒に | 1 時間 |
| 7 | QR をスライドに貼る | 自分 | 10 分 |

- 4 まで終われば、「見る」系のデモは成立する。5 が間に合わなければ、編集系の API は「デモでは保存されません」というトーストを出して、何もしない形に落としてもいい

## 10. 割り切り・リスク

- **本物の API との形のずれ**：本物の route を写して作るので、細かい挙動（エラー文言、境界値）がずれる可能性はある。デモなので許容する
- **バンドルサイズ**：デモ用のコードとダミーデータ生成がクライアントに載る。数十 KB 程度の見込みで、問題にならない
- **`main` との差分**：既存ファイルへの変更は `AuthGate.tsx`・`AppShell.tsx`・`SessionControls.tsx`・`AnalyticsView.tsx` の 4 つに絞る。`main` を取り込むときに衝突するのはここだけ
- **QR の URL が広まる**：中身はダミーデータだけで、サーバー側の API も閉じているので、広まっても問題ない

## 11. LT のあとにやること

- 本番に「閲覧専用のゲストモード」を入れるなら、`src/demo/` の偽 API とダミーデータはそのまま流用できる
- LifeOS への DB 統合が終わってからでも、このデモ版は DB に依存しないので影響を受けない
