import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Page } from "@logistics/ui-kit";
import { useAuth } from "../auth.tsx";
import InventoryList from "../features/inventory/InventoryList.tsx";

export default function InventoryPage() {
  const { t } = useTranslation();
  const { api } = useAuth();

  const inventory = useQuery({
    queryKey: ["customer", "stock"],
    queryFn: () => api.customer.stock(),
    retry: false,
  });

  return (
    <Page title={t("inventory.title")} subtitle={t("inventory.subtitle")}>
      <InventoryList
        items={inventory.data?.items ?? []}
        loading={inventory.isLoading}
        error={inventory.isError ? inventory.error : null}
      />
    </Page>
  );
}
