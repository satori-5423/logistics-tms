import { Box, Button, Chip, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@logistics/i18n";
import { isApiKeyActive, type CustomerApiKey } from "./api-keys.ts";

export interface ApiKeyListProps {
  items: CustomerApiKey[];
  busy: boolean;
  onRotate: (key: CustomerApiKey) => void;
  onRevoke: (key: CustomerApiKey) => void;
}

export default function ApiKeyList({ items, busy, onRotate, onRevoke }: ApiKeyListProps) {
  const { t, i18n } = useTranslation();

  return (
    <Stack spacing={1}>
      {items.map((key) => {
        const active = isApiKeyActive(key);
        return (
          <Box key={key.id} sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1}
              alignItems={{ xs: "flex-start", sm: "center" }}
              flexWrap="wrap"
              useFlexGap
            >
              <Box sx={{ flexGrow: 1, minWidth: 200 }}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="subtitle2">{key.name}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "monospace" }}>
                    {key.prefix}...
                  </Typography>
                  {active ? null : (
                    <Chip size="small" color="default" label={t("account.apiKeyRevoked")} />
                  )}
                </Stack>
                <Typography variant="caption" color="text.secondary" display="block">
                  {t("account.apiKeyCreatedAt")}: {formatDateTime(key.createdAt, { locale: i18n.language })}
                </Typography>
                <Typography variant="caption" color="text.secondary" display="block">
                  {t("account.apiKeyLastUsed")}:{" "}
                  {key.lastUsedAt
                    ? formatDateTime(key.lastUsedAt, { locale: i18n.language })
                    : t("account.apiKeyNeverUsed")}
                </Typography>
              </Box>
              {active ? (
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={busy}
                    aria-label={t("account.rotateAria", { name: key.name })}
                    onClick={() => onRotate(key)}
                  >
                    {t("account.rotateApiKey")}
                  </Button>
                  <Button
                    color="error"
                    size="small"
                    disabled={busy}
                    aria-label={t("account.revokeAria", { name: key.name })}
                    onClick={() => onRevoke(key)}
                  >
                    {t("account.revokeApiKey")}
                  </Button>
                </Stack>
              ) : null}
            </Stack>
          </Box>
        );
      })}
    </Stack>
  );
}
