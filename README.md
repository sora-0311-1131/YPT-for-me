# YPT for me

NFCタグ（PC貼付シール / ICOCA）× iOSショートカット × Next.js + Supabase で構築する、自分専用の学習・作業トラッカー。

物理トリガーに iPhone をかざすだけで、**iOS の勉強用「集中モード」ON/OFF** と **Supabase への学習セッション打刻（高精度位置情報・気象・大学時限の自動付与付き）** を同時に実行し、一つの画面（`/`）でリアルタイム計測・分析・履歴の編集・各種設定を行う。パスコードでログインしたときだけ使える。

## 技術スタック

- **Frontend / API**: Next.js (App Router / TypeScript) + Tailwind CSS
- **Database / Realtime**: LifeOS の Supabase プロジェクト（PostgreSQL / Realtime）。DB のみ LifeOS と共有し、サーバーからは権限を絞った DB ロール `ypt_app` で直接つなぐ（postgres.js）。テーブル定義・権限・マイグレーションは LifeOS リポジトリで管理する（LifeOS `docs/study/design.md` §8）
- **External API**: Open-Meteo（緯度・経度から天気・気温・気圧をサーバー側で無料補完）
- **Hosting**: Vercel
- **Client Trigger**: NFC (`NTAG215` / ICOCA) + iOS ショートカット（オフラインキュー同期対応）

## ドキュメント

- [docs/spec.md](docs/spec.md) — 技術仕様書完全版（アーキテクチャ、DB設計、API仕様、オフライン同期、iOSショートカット設計、`/` 画面設計、ディレクトリ構成）

> プロジェクトの目的・背景・生活習慣改革全体での位置づけ・LT登壇構想については、Notion 個人ワークスペースの `🏷️ 01｜YPT for me` ページで管理。

## 開発ロードマップ

- **Phase 1（MVPコア）**
  - 専用 Supabase プロジェクト作成＆マイグレーション（`app_settings`, `categories`, `spots`, `study_sessions`）
  - Next.js API Routes 実装（`status`, `start`, `stop`, `sync` ＋ スポット入れ子判定・気象・大学時限補完）＆ Vercel デプロイ
  - iOS ショートカット構築（オフラインキュー含む）＆ ICOCA / NFC シールでの実戦投入
- **Phase 2（画面 `/`、パスコード保護）**
  - タブ構成：Overview / Analytics / History / Categories / Spots / Settings（`/admin` は `/` に転送）
  - Overview（ダーク基調・ライト切替可）：リアルタイムタイマー（拡大表示ボタン付き）、計測中の手動終了と終了時刻の補正、要確認セッションの解消（開始は NFC タグのみ）、Daily Goal プログレスバー、Streak（30分基準・設定可）、科目別グラフ
  - History：カテゴリ・スポット・日付・要確認・未登録スポットでの絞り込み、時刻・カテゴリ・スポット・メモの編集、手動追加、削除
  - Categories / Spots / Settings：カテゴリ管理、スポット管理（未登録座標からの逆引き登録＆過去ログ一括再判定）、アプリ設定（日付境界・時限・目標時間等）
- **Phase 3（Analytics タブ充実＆A4 LT仕上げ）**
  - GitHub草カレンダー、曜日×時間帯ヒートマップ、大学時限別グラフ、スポット別比較、天気・気圧帯別比較

## 想定環境変数

| 変数名 | 用途 |
| :--- | :--- |
| `LIFEOS_DATABASE_URL` | LifeOS の DB への接続文字列（`ypt_app` ロール・Supavisor の transaction pooler、ポート 6543）。サーバー限定で、`NEXT_PUBLIC_` を付けない |
| `LIFEOS_USER_ID` | LifeOS のユーザー ID（UUID）。記録はすべてこのユーザーのものとして読み書きする |
| `NEXT_PUBLIC_SUPABASE_URL` | LifeOS の Supabase プロジェクト URL（画面の Realtime 購読用） |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | LifeOS の Supabase Anon Key（画面の Realtime 購読用。読めるのは `study_realtime_signals` だけ） |
| `API_SECRET` | iOS ショートカット、および画面（`/`）のログイン用シークレット |

## 開発・テスト手順

### 1. セットアップ
```bash
cp .env.example .env.local
# .env.local に LifeOS の DB 接続情報・Supabase キー・API_SECRET を設定
# 接続確認（読み取りのみ）: npm run db:check
npm install
```

### 2. ローカル起動・画面確認
```bash
npm run dev
# ブラウザで http://localhost:3000 を開き、`API_SECRET` のパスコードでログインして確認
```

### 3. コマンドでの検証
```bash
npm test       # Vitest 単体テスト実行
npm run lint   # ESLint チェック
npm run build  # TypeScript 型チェック＋本番ビルド確認
```

### 4. iPhone 実機（NFC・ショートカット）でのテスト
GitHub リポジトリを Vercel に連携すると、PR ごとに HTTPS の Preview URL が自動発行されます。iOS ショートカットの送信先 URL に Preview URL（または本番 URL）を指定することで、そのまま実機テストが可能です。
