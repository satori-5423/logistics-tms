import { Box, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { DispatchMessage } from "@logistics/api-client";
import { formatDateTime } from "@logistics/i18n";
import { EmptyBlock } from "../../components.tsx";

export default function MessageThread({ items }: { items: DispatchMessage[] }) {
  const { t, i18n } = useTranslation();

  if (items.length === 0) {
    return <EmptyBlock title={t("tasks.messagesEmpty")} />;
  }

  return (
    <Stack spacing={1.5}>
      {items.map((message) => {
        const fromDriver = message.fromDriver;
        return (
          <Box
            key={message.id}
            data-from={fromDriver ? "driver" : "dispatch"}
            sx={{
              display: "flex",
              flexDirection: "column",
              alignItems: fromDriver ? "flex-end" : "flex-start",
            }}
          >
            <Stack direction="row" spacing={1} sx={{ mb: 0.5 }}>
              <Typography variant="caption" color="text.secondary">
                {fromDriver ? t("tasks.messageDriver") : t("tasks.messageDispatch")}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {formatDateTime(message.createdAt, { locale: i18n.language })}
              </Typography>
            </Stack>
            <Box
              sx={{
                px: 1.5,
                py: 1,
                borderRadius: 2,
                maxWidth: "85%",
                overflowWrap: "anywhere",
                whiteSpace: "pre-wrap",
                bgcolor: fromDriver ? "primary.main" : "action.hover",
                color: fromDriver ? "primary.contrastText" : "text.primary",
              }}
            >
              <Typography variant="body2">{message.body}</Typography>
            </Box>
          </Box>
        );
      })}
    </Stack>
  );
}
