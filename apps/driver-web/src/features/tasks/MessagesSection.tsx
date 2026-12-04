import { useState, type FormEvent } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Divider,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { useOfflineQueue } from "../offline/OfflineQueueContext.tsx";
import MessageThread from "./MessageThread.tsx";
import { messageProblem, normalizeMessage, sortMessages } from "./message-form.ts";

export default function MessagesSection({ waybillNo }: { waybillNo: string }) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const { offline } = useOfflineQueue();
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<unknown>(null);

  const messages = useQuery({
    queryKey: ["driver", "waybill", waybillNo, "messages"],
    queryFn: () => api.driver.messages(waybillNo),
  });

  async function send(event: FormEvent) {
    event.preventDefault();
    if (offline) return;
    const issue = messageProblem(text);
    if (issue === "required") {
      setProblem(t("tasks.messageRequired"));
      return;
    }
    if (issue === "tooLong") {
      setProblem(t("tasks.messageTooLong"));
      return;
    }
    setProblem(null);
    setSending(true);
    setSendError(null);
    try {
      await api.driver.sendMessage(waybillNo, normalizeMessage(text));
      setText("");
      await queryClient.invalidateQueries({
        queryKey: ["driver", "waybill", waybillNo, "messages"],
      });
    } catch (value) {
      setSendError(value);
    } finally {
      setSending(false);
    }
  }

  return (
    <Card>
      <CardContent>
        <Typography variant="subtitle2" gutterBottom>
          {t("tasks.messages")}
        </Typography>
        <Divider sx={{ mb: 2 }} />

        {offline ? (
          <Alert
            severity="warning"
            sx={{ mb: 2 }}
            action={
              <Button
                size="small"
                color="inherit"
                onClick={() => void messages.refetch()}
                disabled={messages.isFetching}
              >
                {t("tasks.messagesRetry")}
              </Button>
            }
          >
            {t("tasks.messagesOffline")}
          </Alert>
        ) : null}

        {messages.isLoading ? (
          <LoadingBlock height={120} />
        ) : messages.isError ? (
          <Stack spacing={1} alignItems="flex-start">
            <ErrorBlock error={messages.error} />
            <Button size="small" variant="outlined" onClick={() => void messages.refetch()}>
              {t("tasks.messagesRetry")}
            </Button>
          </Stack>
        ) : (
          <MessageThread items={sortMessages(messages.data?.items ?? [])} />
        )}

        <Box component="form" onSubmit={send} noValidate sx={{ mt: 2 }}>
          <Stack spacing={1}>
            <TextField
              label={t("tasks.messagePlaceholder")}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setProblem(null);
              }}
              multiline
              minRows={2}
              fullWidth
              disabled={sending}
            />
            {problem ? <Alert severity="error">{problem}</Alert> : null}
            {sendError ? <ErrorBlock error={sendError} /> : null}
            <Button
              type="submit"
              variant="contained"
              disabled={sending || offline}
              sx={{ alignSelf: "flex-end" }}
            >
              {sending ? t("tasks.messageSending") : t("tasks.messageSend")}
            </Button>
          </Stack>
        </Box>
      </CardContent>
    </Card>
  );
}
