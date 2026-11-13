import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../auth.tsx";
import { ErrorBlock, LoadingBlock } from "../../components.tsx";
import SystemHealthView from "./SystemHealthView.tsx";

export default function SystemHealthCard() {
  const { api } = useAuth();
  const health = useQuery({
    queryKey: ["platform", "health"],
    queryFn: () => api.platform.health(),
    refetchInterval: 60_000,
  });

  if (health.isLoading) return <LoadingBlock height={100} />;
  if (health.isError) return <ErrorBlock error={health.error} />;
  return health.data ? <SystemHealthView health={health.data} /> : null;
}
