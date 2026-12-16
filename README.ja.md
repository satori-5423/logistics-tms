# ロジスティクス管理システム

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

モジュール型のロジスティクス管理システム（TMS + WMS）です。受注、倉庫作業、輸送、追跡、請求、レポートに加え、社内オペレーションコンソール、顧客ポータル、ドライバー PWA を提供します。

主要な社内機能は完成し、メンテナンス段階に入っています（最新タグ `v1.16.0`）。残っている open issue は外部・サードパーティ連携のみで、プロバイダー選定と認証情報が揃うまで保留しています。[メンテナンス](docs/maintenance.md)と[リリース](docs/releases.md)を参照してください。

本プロジェクトは AI エージェントが人間のアーキテクチャレビューのもとで開発しています。

## スクリーンショット

<table>
  <tr>
    <td width="38%"><img src="docs/screenshots/admin-dashboard.png" alt="運用コンソールのダッシュボード" width="100%" /></td>
    <td width="38%"><img src="docs/screenshots/customer-orders.png" alt="顧客ポータルの受注一覧" width="100%" /></td>
    <td width="24%" align="center"><img src="docs/screenshots/driver-task-detail.png" alt="ドライバー PWA の送り状詳細" width="100%" /></td>
  </tr>
  <tr>
    <td align="center"><sub>運用コンソール</sub></td>
    <td align="center"><sub>顧客ポータル</sub></td>
    <td align="center"><sub>ドライバー PWA</sub></td>
  </tr>
</table>

## 技術スタック

| レイヤー | 採用技術 |
| --- | --- |
| ランタイム | Node.js 24（`flake.nix` で宣言） |
| バックエンド | TypeScript、Fastify 5、zod、Postgres 18 |
| フロントエンド | React 19、MUI 7（Material Design）、TanStack Router/Query、Vite |
| 国際化 | react-i18next、英語 / 簡体字中国語 / 日本語 |
| テスト | Vitest（単体、結合、axe アクセシビリティ）、Playwright（ブラウザ E2E と視覚回帰）、k6 負荷テスト |
| CI | Forgejo Actions：`npm run check`、境界/秘密情報/ルート検査、フロントエンドビルド予算、マイグレーションとシードのスモークテスト |

## ディレクトリ

```
contracts/          共有 DTO、イベント、ポート、権限
modules/
  platform/         テナント、ユーザー、認証、監査、outbox、採番、ファイル、通知
  mdm/              顧客、倉庫、運送会社、商品、ドライバーと商品マスタ
  orders/           受注、ライフサイクル、クロスドック直送、テンプレートとインポート
  inbound/          在庫、入荷、引当、保留、返品、シリアル、キット
  outbound/         出荷、ピッキング/梱包、出荷と受渡
  transport/        送り状、運送会社の割当、配送時間枠
  tracking/         追跡イベント、POD、例外、クレーム、公開追跡
  billing/          運賃、料率カード、明細、請求書、売掛
  reporting/        イベント駆動の読み取りモデル、レポート、出力、保存済み定義
apps/
  api/              コンポジションルート、HTTP 層
  worker/           outbox コンシューマー
  admin-web/        社内オペレーションコンソール（MUI）
  customer-web/     顧客ポータルと公開追跡（MUI）
  driver-web/       ドライバー PWA（MUI）
packages/
  api-client/       型付き HTTP クライアント
  ui-kit/           MUI テーマ、レイアウト、共通コンポーネント
  i18n/             国際化コアと共通ロケール
e2e/                Playwright E2E と視覚テスト
docs/               アーキテクチャ、ADR、モジュール仕様、運用・テスト文書
scripts/            マイグレーション、シード、境界/多言語/ASCII/秘密情報/ルート/予算検査と演習
```

## Docker デモ

デモアカウントとシードデータを最短で確認する方法:

```sh
docker compose up --build
```

- 管理画面: http://localhost:18080
- 顧客ポータル: http://localhost:18081
- ドライバー PWA: http://localhost:18083
- API: http://localhost:18082
- `docker compose down -v` でデータベースとアップロード用ボリュームを削除

`migrate` サービスがすべての `modules/*/db/migrations/*.sql` を適用し、
[`db/demo.sql`](db/demo.sql) のデモデータを投入します。`npm run db:seed` も同じデータを使います。

ブラウザのスモークテスト（`npm run test:e2e`）は初期化直後のシードデータを前提とし、最初のページにあるシード受注番号と送り状番号を検索します。クリーンなデータベースで実行してください。

```sh
docker compose down -v
docker compose up -d --build
nix develop -c npm run test:e2e
```

## クイックスタート

```sh
nix develop            # ツールチェーンは flake.nix で宣言
npm install
npm run db:migrate     # modules/*/db/migrations/*.sql を適用
npm run db:seed        # デモテナント、ユーザー、マスタ、在庫

npm run dev:api        # http://127.0.0.1:18082
npm run dev:worker     # outbox コンシューマー
npm run dev:admin      # http://127.0.0.1:18080
npm run dev:customer   # http://127.0.0.1:18081
npm run dev:driver     # http://127.0.0.1:18083
```

`npm run check` は型検査、モジュール境界検査、多言語キー一致、ASCII 検査、秘密情報スキャン、ルート一覧検査、Vitest テストを実行します。CI ではさらにフロントエンドのビルドサイズ予算とマイグレーション/シードのスモークテストを実行します。E2E、視覚回帰、負荷、アクセシビリティ、バックアップ演習のコマンドは[テスト](docs/testing.md)を参照してください。

## デモアカウント

| アカウント | パスワード | ロール |
| --- | --- | --- |
| `admin` | `Admin#2026` | 管理者 |
| `staff` | `Staff#2026` | オペレーション |
| `warehouse` | `Warehouse#2026` | 倉庫 |
| `finance` | `Finance#2026` | 経理 |
| `customer` | `Customer#2026` | 顧客（Aurora Retail に紐付け） |
| `driver` | `Driver#2026` | ドライバー（`WB-2026-000001` に割当） |

顧客ポータルはセルフ登録に対応しています。新規アカウントは `pending` 状態で、スタッフが顧客情報に紐付けるまで
業務データは表示されません。

## ウォーキングスケルトン

シードデータで一連の流れを確認できます。

1. 管理コンソールで受注を作成（または受注 API 経由）；
2. 在庫を引当（入庫モジュール）；
3. 出荷（shipment と送り状を生成）、またはクロスドック直送で一致する入荷在庫の受入と出荷を 1 回の呼び出しで実行；
4. `DELIVERED` まで追跡イベントを追加（管理画面、ドライバー PWA、運送会社連携）；
5. outbox worker が受注を配達完了にし、請求モジュールが運賃を生成、レポートモジュールがファクトを更新；
6. 送り状番号は `/track/<waybillNo>` でログインせずに追跡できます。

## メンテナンス

- `main` をグリーンに保つ: `TMPDIR=/var/tmp/nix-shell nix develop -c npm run check`。
- 修正はフィーチャーブランチと PR で行い、アーキテクトが squash マージします。ルート README と `docs/` はアーキテクトが管理します。
- サードパーティ/外部連携は blocked/保留のままです。社内バックログはありません。
- 自動化は日常メンテナンスのみ残しています（CI コンテナ整理、nix 一時ディレクトリ整理、GitHub ミラー）。開発用 dispatcher と idle pump は削除済みです。

## ドキュメント

- [アーキテクチャ](docs/architecture.md)
- [メンテナンス](docs/maintenance.md)
- [リリース](docs/releases.md)
- [開発ワークフロー](docs/workflow.md)
- [テスト](docs/testing.md)
- [オンコール手順](docs/ops/on-call.md)
- [ページネーション規約](docs/pagination.md)
- [HTTP ルート一覧](docs/route-inventory.md)
- [ADR](docs/adr/)
- [モジュール仕様](docs/modules/)
