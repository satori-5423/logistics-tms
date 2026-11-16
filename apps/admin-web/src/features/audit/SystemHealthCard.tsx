import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@logistics/api-client";
import { useAuth } from "../../auth.tsx";

import SystemHealthView, { SystemHealthError, SystemHealthLoading } from "./SystemHealthView.tsx";

export default function SystemHealthCard() {
  const { api } = useAuth();
  const health = useQuery({
    queryKey: ["platform", "health"],
    queryFn: () => api.platform.health(),
    refetchInterval: 60_000,
  });

  if (health.isLoading) return <SystemHealthLoading />;
  if (health.isError) {
    return (
      <SystemHealthError
        status={health.error instanceof ApiError ? health.error.status : null}
      />
    );
  }
  return health.data ? <SystemHealthView health={health.data} /> : <SystemHealthLoading />;
}
