import { Box, Chip, FormControlLabel, Stack, Switch, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { CustomerTeamUser } from "@logistics/api-client";
import { EmptyState } from "@logistics/ui-kit";

export interface TeamUserListProps {
  items: CustomerTeamUser[];
  busyId: string | null;
  onToggleAdmin: (user: CustomerTeamUser, value: boolean) => void;
  onToggleActive: (user: CustomerTeamUser, value: boolean) => void;
}

export default function TeamUserList({
  items,
  busyId,
  onToggleAdmin,
  onToggleActive,
}: TeamUserListProps) {
  const { t } = useTranslation();

  if (items.length === 0) {
    return <EmptyState title={t("account.team.empty")} minHeight={120} />;
  }

  return (
    <Stack spacing={1}>
      {items.map((user) => {
        const busy = busyId === user.id;
        return (
          <Box key={user.id} sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1}
              alignItems={{ xs: "flex-start", sm: "center" }}
              flexWrap="wrap"
              useFlexGap
            >
              <Box sx={{ flexGrow: 1, minWidth: 200 }}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="subtitle2">{user.username}</Typography>
                  <Chip
                    size="small"
                    variant="outlined"
                    color={user.customerAdmin ? "secondary" : "default"}
                    label={user.customerAdmin ? t("account.team.roleAdmin") : t("account.team.roleMember")}
                  />
                  <Chip
                    size="small"
                    variant="outlined"
                    color={user.active ? "success" : "default"}
                    label={user.active ? t("account.team.statusActive") : t("account.team.statusInactive")}
                  />
                </Stack>
                <Typography variant="caption" color="text.secondary" display="block">
                  {user.email}
                </Typography>
              </Box>
              <FormControlLabel
                control={
                  <Switch
                    size="small"
                    checked={user.customerAdmin}
                    disabled={busy}
                    onChange={(event) => onToggleAdmin(user, event.target.checked)}
                    slotProps={{
                      input: {
                        "aria-label": t("account.team.toggleAdmin", { username: user.username }),
                      },
                    }}
                  />
                }
                label={t("account.team.admin")}
              />
              <FormControlLabel
                control={
                  <Switch
                    size="small"
                    checked={user.active}
                    disabled={busy}
                    onChange={(event) => onToggleActive(user, event.target.checked)}
                    slotProps={{
                      input: {
                        "aria-label": t("account.team.toggleActive", { username: user.username }),
                      },
                    }}
                  />
                }
                label={t("account.team.active")}
              />
            </Stack>
          </Box>
        );
      })}
    </Stack>
  );
}
