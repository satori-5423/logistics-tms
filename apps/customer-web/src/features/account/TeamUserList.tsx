import { Box, Button, Chip, Stack, Tooltip, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { CustomerTeamUser } from "@logistics/api-client";
import { EmptyState } from "@logistics/ui-kit";
import { teamUserActions } from "./team-actions.ts";

export interface TeamUserListProps {
  items: CustomerTeamUser[];
  busyId: string | null;
  currentUserId: string;
  onToggleAdmin: (user: CustomerTeamUser, value: boolean) => void;
  onToggleActive: (user: CustomerTeamUser, value: boolean) => void;
}

export default function TeamUserList({
  items,
  busyId,
  currentUserId,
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
        const actions = teamUserActions(user, items, currentUserId);
        const adminDisabled = busy || (user.customerAdmin ? !actions.removeAdmin : !actions.makeAdmin);
        const activeDisabled = busy || (user.active ? !actions.deactivate : !actions.activate);
        const adminHint =
          actions.removeAdminBlocked === "lastAdmin" ? t("account.team.lastAdminHint") : "";
        const activeHint =
          actions.deactivateBlocked === "lastAdmin"
            ? t("account.team.lastAdminHint")
            : actions.deactivateBlocked === "self"
              ? t("account.team.selfDeactivateHint")
              : "";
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
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <Tooltip title={adminHint}>
                  <span>
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={adminDisabled}
                      aria-label={
                        user.customerAdmin
                          ? t("account.team.removeAdminAria", { username: user.username })
                          : t("account.team.makeAdminAria", { username: user.username })
                      }
                      onClick={() => onToggleAdmin(user, !user.customerAdmin)}
                    >
                      {user.customerAdmin
                        ? t("account.team.removeAdmin")
                        : t("account.team.makeAdmin")}
                    </Button>
                  </span>
                </Tooltip>
                <Tooltip title={activeHint}>
                  <span>
                    <Button
                      size="small"
                      variant="outlined"
                      color={user.active ? "error" : "primary"}
                      disabled={activeDisabled}
                      aria-label={
                        user.active
                          ? t("account.team.deactivateAria", { username: user.username })
                          : t("account.team.activateAria", { username: user.username })
                      }
                      onClick={() => onToggleActive(user, !user.active)}
                    >
                      {user.active ? t("account.team.deactivate") : t("account.team.activate")}
                    </Button>
                  </span>
                </Tooltip>
              </Stack>
            </Stack>
          </Box>
        );
      })}
    </Stack>
  );
}
