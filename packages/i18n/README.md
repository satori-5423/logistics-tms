# @logistics/i18n

Shared internationalization kernel for the admin console and the customer portal.

- i18next setup with English (`en`), Simplified Chinese (`zh-CN`) and Japanese (`ja`) resources.
- Runtime language detection and switching through `createI18n`, `detectLanguage` and `setLanguage`.
- The `<html lang>` attribute follows the active language (`en`, `zh-CN` or `ja`) for screen readers, browser
  translation and spell checkers.
- Feature catalog merging through `mergeLocaleBundles`; `npm run check:i18n` verifies key parity in CI.
- Locale-aware date, time, number and money formatting.

## Formatting

All user-visible values go through the helpers below instead of calling `toLocaleString` directly.

| Helper | Purpose |
| --- | --- |
| `formatDateTime(value, options)` | Date and time, `medium` styles by default |
| `formatDate(value, options)` | Calendar date |
| `formatNumber(value, options)` | Grouping and decimal separators |
| `formatMoney(value, options)` | Money stored in minor units |

Accepted date inputs are `Date`, an ISO-8601 string or epoch milliseconds. All helpers take a `locale` option.
The defaults are a UI locale of `en`, a time zone of `Asia/Shanghai` and a currency of `CNY`; pass `timeZone` or
`currency` explicitly when a business case needs another one.

```tsx
import { useTranslation } from "react-i18next";
import { formatDate, formatDateTime, formatMoney, formatNumber } from "@logistics/i18n";

function ChargeSummary({ charge }: { charge: Charge }) {
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? "en";

  return (
    <dl>
      <dt>Created</dt>
      <dd>{formatDateTime(charge.createdAt, { locale })}</dd>

      <dt>Due date</dt>
      <dd>{formatDate(charge.dueDate, { locale })}</dd>

      <dt>Quantity</dt>
      <dd>{formatNumber(charge.quantity, { locale })}</dd>

      <dt>Amount</dt>
      <dd>{formatMoney(charge.amount, { locale })}</dd>
    </dl>
  );
}
```

Money values follow the contract convention: `amount` is an integer in minor units and `currency` is an ISO 4217
code. `formatMoney` accepts the contract-shaped object directly, or a plain number plus an explicit currency.

```ts
formatMoney({ amount: 123456, currency: "CNY" }, { locale: "zh-CN" }); // ¥1,234.56
formatMoney(1234, { locale: "ja", currency: "JPY" }); // ￥1,234
formatMoney(5000, { locale: "en" }); // CN¥50.00 (default currency)
```

Fraction digits come from the currency (JPY has none, KWD has three). Date-only strings (`YYYY-MM-DD`) are calendar
values and keep the same day in every time zone; timestamps are converted to the requested time zone.

```ts
formatDateTime("2026-12-09T18:30:00Z", { locale: "en" }); // Dec 10, 2026, 2:30:00 AM (Asia/Shanghai)
formatDateTime("2026-12-09T18:30:00Z", { locale: "en", timeZone: "America/New_York" }); // Dec 9, 2026, 1:30:00 PM
formatDate("2026-12-09", { locale: "en", timeZone: "America/New_York" }); // Dec 9, 2026
```

Date and time styles can be narrowed with `dateStyle` and `timeStyle`; number and money helpers pass through the
remaining `Intl.NumberFormatOptions`.

## Locale catalogs

The shared bundles live in `src/locales/{en,zh-CN,ja}.json`. Feature catalogs live next to their feature and are merged
at startup:

```ts
const featureCatalogs = import.meta.glob("./features/*/i18n/*.json", { eager: true });
const i18n = createI18n(mergeLocaleBundles(featureCatalogs));
```

## Document language

`createI18n` applies the detected language to `document.documentElement.lang` and keeps it in sync on every
`languageChanged` event. `setLanguage` also updates it immediately, so the admin console and the customer portal expose
the correct `lang` value without app-specific code.

## Japanese terminology

Translations use polite です・ます prose and the following business terms consistently. Feature catalogs follow the same
glossary.

| English | Japanese | Notes |
| --- | --- | --- |
| Carrier | 運送会社 | Not キャリア |
| Charge | 費用 | Kept separate from invoice (請求) |
| Statement | 請求明細書 | Kept separate from line item (明細) |
| Invoice | 請求書 | |
| Waybill | 送り状 / 送り状番号 | Document / number |
| Item | 品目 | |
| Order (internal) | 受注 | Back-office screens |
| Order (customer portal) | ご注文 | Customer-facing screens |
| Proof of delivery | 配達証明 | |
