import { useState } from "react";
import { Alert, Box, Button, Chip, Divider, Stack, TextField, Typography } from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@logistics/ui-kit";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import {
  normalizeDispatchMessage,
  sortDispatchMessages,
  validateDispatchMessage,
  type DispatchMessageDraftError,
} from "./dispatch.ts";
import { isForbidden } from "./errors.ts";

export interface DispatchMessagesSectionProps {
  waybillNo: string;
}

export default function DispatchMessagesSection({ waybillNo }: DispatchMessagesSectionProps) {
  const { t, i18n } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canSend = hasPermission(principal, "transport:write");
  const [body, setBody] = useState("");
  const [draftError, setDraftError] = useState<DispatchMessageDraftError | null>(null);

  const messages = useQuery({
    queryKey: ["transport", "dispatchMessages", waybillNo],
    queryFn: () => api.waybills.listMessages(waybillNo),
  });
  const send = useMutation({
    mutationFn: (value: string) => api.waybills.sendMessage(waybillNo, value),
    onSuccess: async () => {
      setBody("");
      setDraftError(null);
      await queryClient.invalidateQueries({
        queryKey: ["transport", "dispatchMessages", waybillNo],
      });
    },
  });

  const rows = sortDispatchMessages(messages.data?.items ?? []);

  function submit(): void {
    const error = validateDispatchMessage(body);
    setDraftError(error);
    if (error !== null) return;
    send.mutate(normalizeDispatchMessage(body));
  }

  return (
    <>
      <Divider sx={{ my: 2.5 }} />
      <Stack spacing={1.5}>
        <Typography variant="subtitle2">{t("transport.dispatchMessages")}</Typography>

        {messages.isError ? (
          isForbidden(messages.error) ? (
            <Alert severity="warning">{t("common.noPermission")}</Alert>
          ) : (
            <ErrorBlock error={messages.error} />
          )
        ) : messages.isLoading ? (
          <LoadingBlock height={100} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={t("transport.dispatchMessageEmpty")}
            description={canSend ? t("transport.dispatchMessageEmptyHint") : undefined}
            minHeight={100}
          />
        ) : (
          <Stack spacing={1}>
            {rows.map((message) => (
              <Box
                key={message.id}
                sx={{
                  p: 1.5,
                  border: 1,
                  borderColor: "divider",
                  borderRadius: 1,
                  bgcolor: message.fromDriver ? "action.hover" : "background.paper",
                }}
              >
                <Stack
                  direction="row"
                  spacing={1}
                  alignItems="center"
                  flexWrap="wrap"
                  useFlexGap
                  sx={{ mb: 0.5 }}
                >
                  <Chip
                    size="small"
                    variant="outlined"
                    color={message.fromDriver ? "info" : "default"}
                    label={t(
                      message.fromDriver
                        ? "transport.dispatchMessageFromDriver"
                        : "transport.dispatchMessageFromOffice",
                    )}
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ flexGrow: 1 }}>
                    {message.senderUsername}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {new Date(message.createdAt).toLocaleString(i18n.language)}
                  </Typography>
                </Stack>
                <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {message.body}
                </Typography>
              </Box>
            ))}
          </Stack>
        )}

        {canSend ? (
          <Stack spacing={1}>
            <TextField
              multiline
              minRows={2}
              size="small"
              label={t("transport.dispatchMessagePlaceholder")}
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
                setDraftError(null);
              }}
              error={draftError !== null}
              helperText={
                draftError === "required"
                  ? t("transport.dispatchMessageRequired")
                  : draftError === "tooLong"
                    ? t("transport.dispatchMessageTooLong")
                    : undefined
              }
              slotProps={{ htmlInput: { maxLength: 1000 } }}
            />
            <Box>
              <Button
                variant="contained"
                size="small"
                disabled={send.isPending || normalizeDispatchMessage(body).length === 0}
                onClick={submit}
              >
                {t(
                  send.isPending
                    ? "transport.dispatchMessageSending"
                    : "transport.dispatchMessageSend",
                )}
              </Button>
            </Box>
            {send.isError ? (
              isForbidden(send.error) ? (
                <Alert severity="warning">{t("common.noPermission")}</Alert>
              ) : (
                <ErrorBlock error={send.error} />
              )
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </>
  );
}
