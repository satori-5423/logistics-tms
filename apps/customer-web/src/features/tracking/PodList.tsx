import { useMutation, useQuery } from "@tanstack/react-query";
import type { Pod } from "@logistics/contracts";
import { useAuth } from "../../auth.tsx";
import { downloadBlob } from "@logistics/ui-kit";
import { podDownloadFilename } from "./pod.ts";
import PodListCard from "./PodListCard.tsx";

export default function PodList({ waybillNo }: { waybillNo: string }) {
  const { api } = useAuth();

  const pods = useQuery({
    queryKey: ["tracking", waybillNo, "pods"],
    queryFn: () => api.tracking.listPods(waybillNo),
  });

  const download = useMutation({
    mutationFn: async (pod: Pod) => ({
      pod,
      blob: await api.tracking.downloadPod(waybillNo, pod.fileId),
    }),
    onSuccess: ({ pod, blob }) => downloadBlob(podDownloadFilename(pod, blob.type), blob),
  });

  return (
    <PodListCard
      items={pods.data?.items ?? []}
      loading={pods.isLoading}
      error={pods.isError ? pods.error : null}
      downloadError={download.isError ? download.error : null}
      downloading={download.isPending}
      onDownload={(pod) => download.mutate(pod)}
    />
  );
}
