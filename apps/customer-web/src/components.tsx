import { useTranslation } from "react-i18next";
import { ErrorBlock as SharedErrorBlock, LoadingBlock } from "@logistics/ui-kit";
import { formatApiError, type ErrorKeyOverrides } from "./features/errors/messages.ts";

export { LoadingBlock };

/**
 * Localizes API error codes before rendering the shared feedback component, so
 * the customer portal never shows raw server messages.
 */
export function ErrorBlock({ error, overrides }: { error: unknown; overrides?: ErrorKeyOverrides }) {
  const { t } = useTranslation();
  const message = formatApiError(error, (key) => t(key), overrides);
  return <SharedErrorBlock error={new Error(message)} />;
}
