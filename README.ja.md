# ロジスティクス管理システム

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

モジュール型のロジスティクス管理システムです。受注、倉庫作業、輸送、追跡、請求に加え、社内オペレーションコンソールと
顧客ポータルを提供します。アーキテクチャは Linux カーネルに似た進め方で、一人のアーキテクトが契約と統合を担当し、
各ビジネスモジュールは専任エージェントが自分のモジュール内のファイルだけを変更して実装します。

## 技術スタック

| レイヤー | 採用技術 |
| --- | --- |
| ランタイム | Node.js 24（`flake.nix` で宣言） |
| バックエンド | TypeScript、Fastify 5、zod、Postgres 18 |
| フロントエンド | React 19、MUI 7（Material Design）、TanStack Router/Query、Vite |
| 国際化 | react-i18next、英語 / 簡体字中国語 / 日本語 |
| テスト | Vitest（単体）、E2E は Playwright を予定 |
| CI | Forgejo Actions（`forgejo-runner`） |

## ディレクトリ

```
contracts/          共有 DTO、イベント、ポート、権限（アーキテクト所有）
modules/
  platform/         テナント、ユーザー、認証、監査、outbox、採番
  mdm/              顧客、倉庫、運送会社、商品
  orders/           受注とステータス機械
  inbound/          在庫、入荷、引当
  outbound/         出荷
  transport/        送り状と運送会社の割当
  tracking/         追跡イベント、公開追跡
  billing/          運賃（デモは固定料金）
apps/
  api/              コンポジションルート、HTTP 層
  worker/           outbox コンシューマー
  admin-web/        社内オペレーションコンソール（MUI）
  customer-web/     顧客ポータルと公開追跡（MUI）
packages/
  api-client/       型付き HTTP クライアント
  ui-kit/           MUI テーマ、レイアウト、共通コンポーネント
  i18n/             国際化カーネルと共通ロケール
docs/               アーキテクチャ、ワークフロー、ADR、モジュール仕様、エージェント説明
scripts/            マイグレーション、シード、境界/多言語/ドキュメント検査
```

各モジュールは Postgres スキーマ（`platform`、`mdm`、`orders`、`inbound`、`outbound`、`transport`、`tracking`、
`billing`）を独占します。モジュール同士は互いのコードを import せず、テーブルも読みません。連携は `contracts/` で
宣言されたポートとドメインイベントだけを通します。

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
```

`npm run check` は型検査、モジュール境界検査、多言語キー一致、単体テストを実行します。

## デモアカウント

| アカウント | パスワード | ロール |
| --- | --- | --- |
| `admin` | `Admin#2026` | 管理者 |
| `staff` | `Staff#2026` | オペレーション |
| `warehouse` | `Warehouse#2026` | 倉庫 |
| `finance` | `Finance#2026` | 経理 |
| `customer1` | `Customer#2026` | 顧客（Aurora Retail に紐付け） |

顧客ポータルはセルフ登録に対応しています。新規アカウントは `pending` 状態で、スタッフが顧客情報に紐付けるまで
業務データは表示されません。

## ウォーキングスケルトン

シードデータで一連の流れを確認できます。

1. 管理コンソールで受注を作成；
2. 在庫を引当（入庫モジュール）；
3. 出荷（shipment と送り状を生成）；
4. `DELIVERED` まで追跡イベントを追加；
5. outbox worker が受注を配達完了にし、請求モジュールが運賃を生成；
6. 送り状番号は `/track/<waybillNo>` でログインせずに追跡できます。

## ドキュメント

- [アーキテクチャ](docs/architecture.md)
- [開発ワークフロー](docs/workflow.md)
- [モジュール所有](docs/ownership.json)
- [ADR](docs/adr/)
- [モジュール仕様](docs/modules/)
- [エージェント説明](docs/agents/)

中国語ドキュメントのミラー：`/var/tmp/GitHub/logistics-tms/docs-zh`。翻訳はリポジトリ外にあり、
`npm run docs:mirror` が不足・古いミラーを報告します。リポジトリ本体は英語のままです。
