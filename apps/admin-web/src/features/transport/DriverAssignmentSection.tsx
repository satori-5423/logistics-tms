import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Divider,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Waybill } from "@logistics/contracts";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { driverUserLabel, toDriverUserId } from "./driver.ts";
import { isForbidden } from "./errors.ts";

export interface DriverAssignmentSectionProps {
  waybill: Waybill;
}

export default function DriverAssignmentSection({ waybill }: DriverAssignmentSectionProps) {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const canAssign = hasPermission(principal, "transport:write");
  const [selected, setSelected] = useState("");
  const [saved, setSaved] = useState(false);

  const current = useQuery({
    queryKey: ["transport", "driver", waybill.waybillNo],
    queryFn: () => api.waybills.getDriver(waybill.waybillNo),
    enabled: canAssign,
  });
  const users = useQuery({
    queryKey: ["driverUsers"],
    queryFn: () => api.driverUsers(),
    enabled: canAssign,
  });
  const assign = useMutation({
    mutationFn: (driverUserId: string | null) =>
      api.waybills.assignDriver(waybill.id, driverUserId),
    onSuccess: async (_data, driverUserId) => {
      setSelected(driverUserId ?? "");
      setSaved(true);
      await queryClient.invalidateQueries({
        queryKey: ["transport", "driver", waybill.waybillNo],
      });
    },
  });

  const currentId = current.data?.driverUserId ?? null;

  useEffect(() => {
    setSelected(currentId ?? "");
  }, [currentId, waybill.id]);

  useEffect(() => {
    setSaved(false);
  }, [waybill.id]);

  if (!canAssign) return null;

  const driverUsers = users.data?.items ?? [];
  const currentUser = driverUsers.find((user) => user.id === currentId) ?? null;
  const busy = assign.isPending;

  return (
    <>
      <Divider sx={{ my: 2.5 }} />
      <Stack spacing={1.5}>
        <Typography variant="subtitle2">{t("transport.driverTitle")}</Typography>

        {current.isError ? (
          isForbidden(current.error) ? (
            <Alert severity="warning">{t("common.noPermission")}</Alert>
          ) : (
            <ErrorBlock error={current.error} />
          )
        ) : users.isError ? (
          isForbidden(users.error) ? (
            <Alert severity="warning">{t("common.noPermission")}</Alert>
          ) : (
            <ErrorBlock error={users.error} />
          )
        ) : current.isLoading || users.isLoading ? (
          <LoadingBlock height={80} />
        ) : (
          <>
            <Stack spacing={0.25}>
              <Typography variant="caption" color="text.secondary">
                {t("transport.driverCurrent")}
              </Typography>
              {currentUser ? (
                <>
                  <Typography variant="body2">{currentUser.username}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {currentUser.email}
                  </Typography>
                </>
              ) : (
                <Typography variant="body2">
                  {currentId ?? t("transport.driverUnassigned")}
                </Typography>
              )}
            </Stack>

            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1.5}
              alignItems={{ xs: "stretch", sm: "center" }}
            >
              <TextField
                select
                size="small"
                label={t("transport.driverSelect")}
                value={selected}
                onChange={(event) => {
                  setSelected(event.target.value);
                  setSaved(false);
                }}
                disabled={busy || driverUsers.length === 0}
                sx={{ minWidth: 220, flexGrow: 1 }}
              >
                <MenuItem value="">{t("transport.driverUnassigned")}</MenuItem>
                {currentId && !currentUser ? (
                  <MenuItem value={currentId}>{currentId}</MenuItem>
                ) : null}
                {driverUsers.map((user) => (
                  <MenuItem key={user.id} value={user.id}>
                    {driverUserLabel(user)}
                  </MenuItem>
                ))}
              </TextField>
              <Button
                variant="contained"
                disabled={busy || driverUsers.length === 0 || selected === (currentId ?? "")}
                onClick={() => assign.mutate(toDriverUserId(selected))}
              >
                {t("actions.save")}
              </Button>
              <Button
                variant="outlined"
                disabled={busy || currentId === null}
                onClick={() => assign.mutate(null)}
              >
                {t("transport.driverClear")}
              </Button>
            </Stack>

            {driverUsers.length === 0 ? (
              <Alert severity="info">{t("transport.driverNoUsers")}</Alert>
            ) : null}
            {saved ? <Alert severity="success">{t("transport.driverSaved")}</Alert> : null}
            {assign.isError ? (
              isForbidden(assign.error) ? (
                <Alert severity="warning">{t("common.noPermission")}</Alert>
              ) : (
                <ErrorBlock error={assign.error} />
              )
            ) : null}
          </>
        )}
      </Stack>
    </>
  );
}
