import { useState } from "react";
import {
  Alert,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { PlatformUser } from "@logistics/api-client";
import { hasPermission, useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import { isForbidden } from "../orders/lib.ts";
import {
  canBindCustomer,
  editableRolesOf,
  EDITABLE_ROLES,
  isCustomerBindValid,
  isEditableRole,
  isSelfUser,
  mergeUserRoles,
  roleLabelKey,
  toUserListQuery,
  type UserStatusFilter,
} from "./users.ts";

const USER_STATUSES: readonly UserStatusFilter[] = ["all", "active", "pending"];

/** Tenant users, their roles and customer binding; platform admins only. */
export default function UserRolesPanel() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin = hasPermission(principal, "platform:admin");

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<UserStatusFilter>("all");
  const [rolesUser, setRolesUser] = useState<PlatformUser | null>(null);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [bindUser, setBindUser] = useState<PlatformUser | null>(null);
  const [bindCustomerId, setBindCustomerId] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const users = useQuery({
    queryKey: ["platform-users", { status, q: search }],
    queryFn: () => api.platform.listUsers(toUserListQuery({ status, q: search })),
    enabled: isAdmin,
  });
  const customers = useQuery({
    queryKey: ["customers", "platform-users"],
    queryFn: () => api.mdm.listCustomers({ pageSize: 200 }),
    enabled: isAdmin,
  });

  const roles = useMutation({
    mutationFn: (input: { userId: string; roles: string[] }) =>
      api.platform.setUserRoles(input.userId, input.roles),
    onSuccess: async () => {
      setRolesUser(null);
      setNotice("settings.users.rolesSaved");
      await queryClient.invalidateQueries({ queryKey: ["platform-users"] });
    },
  });

  const bind = useMutation({
    mutationFn: (input: { userId: string; customerId: string }) =>
      api.platform.bindCustomer(input.userId, { customerId: input.customerId }),
    onSuccess: async () => {
      setBindUser(null);
      setNotice("settings.users.customerBound");
      await queryClient.invalidateQueries({ queryKey: ["platform-users"] });
    },
  });

  if (!isAdmin) return null;

  const rows = users.data?.items ?? [];
  const customersById = new Map((customers.data?.items ?? []).map((customer) => [customer.id, customer.name]));
  const preservedRoles = rolesUser?.roles.filter((role) => !isEditableRole(role)) ?? [];
  const rolePayload = mergeUserRoles(selectedRoles, rolesUser?.roles ?? []);

  function openRoles(user: PlatformUser) {
    roles.reset();
    setRolesUser(user);
    setSelectedRoles(editableRolesOf(user));
  }

  function openBind(user: PlatformUser) {
    bind.reset();
    setBindUser(user);
    setBindCustomerId(user.customerId ?? "");
  }

  function toggleRole(role: string) {
    setSelectedRoles((current) =>
      current.includes(role) ? current.filter((value) => value !== role) : [...current, role],
    );
  }

  return (
    <>
      <Card>
        <CardContent>
          <Stack spacing={2}>
            <Stack>
              <Typography variant="h6">{t("settings.users.title")}</Typography>
              <Typography variant="body2" color="text.secondary">
                {t("settings.users.subtitle")}
              </Typography>
            </Stack>

            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
              <TextField
                size="small"
                label={t("settings.users.searchPlaceholder")}
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") setSearch(searchInput.trim());
                }}
                sx={{ minWidth: 240 }}
              />
              <Button
                size="small"
                onClick={() => setSearch(searchInput.trim())}
                disabled={search === searchInput.trim()}
              >
                {t("settings.users.search")}
              </Button>
              <TextField
                select
                size="small"
                label={t("settings.users.filterStatus")}
                value={status}
                onChange={(event) => setStatus(event.target.value as UserStatusFilter)}
                sx={{ minWidth: 180 }}
              >
                {USER_STATUSES.map((value) => (
                  <MenuItem key={value} value={value}>
                    {t(`settings.users.statusFilter.${value}`)}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>

            {users.isError ? (
              isForbidden(users.error) ? (
                <Alert severity="warning">{t("common.noPermission")}</Alert>
              ) : (
                <ErrorBlock error={users.error} />
              )
            ) : users.isLoading ? (
              <LoadingBlock height={120} />
            ) : rows.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("settings.users.empty")}
              </Typography>
            ) : (
              <Stack divider={<Divider />} spacing={1.5}>
                {rows.map((user) => {
                  const isSelf = isSelfUser(user, principal?.userId);
                  return (
                  <Stack
                    key={user.id}
                    direction={{ xs: "column", md: "row" }}
                    spacing={1}
                    justifyContent="space-between"
                    alignItems={{ xs: "flex-start", md: "center" }}
                  >
                    <Stack spacing={0.5} sx={{ minWidth: 0 }}>
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {user.username}
                        </Typography>
                        <Chip
                          size="small"
                          color={user.active ? "success" : "default"}
                          label={
                            user.active ? t("settings.users.active") : t("settings.users.inactive")
                          }
                        />
                        {user.roles.length === 0 ? (
                          <Typography variant="caption" color="text.secondary">
                            {t("settings.users.noRoles")}
                          </Typography>
                        ) : (
                          user.roles.map((role) => (
                            <Chip
                              key={role}
                              size="small"
                              variant="outlined"
                              label={t(roleLabelKey(role), { defaultValue: role })}
                            />
                          ))
                        )}
                      </Stack>
                      <Typography variant="caption" color="text.secondary">
                        {user.email}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t("settings.users.customer")}:{" "}
                        {user.customerId
                          ? (customersById.get(user.customerId) ?? user.customerId)
                          : t("settings.users.notBound")}
                      </Typography>
                      {user.customerId ? (
                        <Typography variant="caption" color="text.secondary">
                          {t("settings.users.customerStatusLabel")}:{" "}
                          {t(`settings.users.customerStatus.${user.customerStatus}`, {
                            defaultValue: user.customerStatus,
                          })}
                        </Typography>
                      ) : null}
                    </Stack>
                    <Stack direction="row" spacing={1}>
                      <Button
                        size="small"
                        disabled={isSelf}
                        title={isSelf ? t("settings.users.selfRolesHint") : undefined}
                        onClick={() => openRoles(user)}
                      >
                        {t("settings.users.editRoles")}
                      </Button>
                      {canBindCustomer(user) ? (
                        <Button size="small" onClick={() => openBind(user)}>
                          {user.customerId
                            ? t("settings.users.changeCustomer")
                            : t("settings.users.bindCustomer")}
                        </Button>
                      ) : null}
                    </Stack>
                  </Stack>
                  );
                })}
              </Stack>
            )}
          </Stack>
        </CardContent>
      </Card>

      <Dialog open={rolesUser !== null} onClose={() => setRolesUser(null)} fullWidth maxWidth="xs">
        <DialogTitle>
          {t("settings.users.roleDialogTitle", { username: rolesUser?.username ?? "" })}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={1} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {t("settings.users.roleHint")}
            </Typography>
            {EDITABLE_ROLES.map((role) => (
              <FormControlLabel
                key={role}
                control={
                  <Checkbox
                    checked={selectedRoles.includes(role)}
                    onChange={() => toggleRole(role)}
                  />
                }
                label={t(roleLabelKey(role), { defaultValue: role })}
              />
            ))}
            {preservedRoles.length > 0 ? (
              <Typography variant="caption" color="text.secondary">
                {t("settings.users.keepRoles", {
                  roles: preservedRoles
                    .map((role) => t(roleLabelKey(role), { defaultValue: role }))
                    .join(", "),
                })}
              </Typography>
            ) : null}
            {roles.isError ? <ErrorBlock error={roles.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRolesUser(null)} disabled={roles.isPending}>
            {t("actions.cancel")}
          </Button>
          <Button
            variant="contained"
            disabled={rolePayload.length === 0 || roles.isPending}
            onClick={() => {
              if (rolesUser) roles.mutate({ userId: rolesUser.id, roles: rolePayload });
            }}
          >
            {t("actions.save")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={bindUser !== null} onClose={() => setBindUser(null)} fullWidth maxWidth="xs">
        <DialogTitle>
          {t("settings.users.bindDialogTitle", { username: bindUser?.username ?? "" })}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={1} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {t("settings.users.bindHint")}
            </Typography>
            <TextField
              select
              label={t("settings.users.customer")}
              value={bindCustomerId}
              onChange={(event) => setBindCustomerId(event.target.value)}
              fullWidth
            >
              {(customers.data?.items ?? []).map((customer) => (
                <MenuItem key={customer.id} value={customer.id}>
                  {customer.code} - {customer.name}
                </MenuItem>
              ))}
            </TextField>
            {bind.isError ? <ErrorBlock error={bind.error} /> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBindUser(null)} disabled={bind.isPending}>
            {t("actions.cancel")}
          </Button>
          <Button
            variant="contained"
            disabled={!isCustomerBindValid(bindCustomerId) || bind.isPending}
            onClick={() => {
              if (bindUser) {
                bind.mutate({ userId: bindUser.id, customerId: bindCustomerId });
              }
            }}
          >
            {t("actions.save")}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={notice !== null}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice ? t(notice) : ""}
      />
    </>
  );
}
