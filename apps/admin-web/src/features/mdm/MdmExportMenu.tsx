import { useState } from "react";
import { Button, Menu, MenuItem, Snackbar } from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { downloadCsv } from "@logistics/ui-kit";
import { useAuth } from "../../auth.tsx";
import {
  buildCsvFileName,
  collectAllPages,
  EXPORT_PAGE_SIZE,
  toCsv,
  type CsvCell,
} from "./export.ts";
import MdmErrorAlert from "./MdmErrorAlert.tsx";
import { formatAmountInput } from "./rates.ts";

type ExportKind = "customers" | "warehouses" | "items" | "carriers" | "rates";

const EXPORT_KINDS: readonly ExportKind[] = ["customers", "warehouses", "items", "carriers", "rates"];

interface ExportDataset {
  filePrefix: string;
  headers: readonly string[];
  rows: readonly (readonly CsvCell[])[];
}

export default function MdmExportMenu() {
  const { t } = useTranslation();
  const { api } = useAuth();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const yesNo = (value: boolean) => (value ? t("mdm.export.yes") : t("mdm.export.no"));

  async function buildDataset(kind: ExportKind): Promise<ExportDataset> {
    switch (kind) {
      case "customers": {
        // #385: walk every page so the CSV contains all customers, not just the first one.
        const customers = await collectAllPages((page) =>
          api.mdm.listCustomers({ page, pageSize: EXPORT_PAGE_SIZE }),
        );
        return {
          filePrefix: "customers",
          headers: [t("mdm.code"), t("mdm.name"), t("mdm.city"), t("mdm.contact"), t("mdm.phone"), t("auth.email")],
          rows: customers.map((row) => [
            row.code,
            row.name,
            row.city,
            row.contactName,
            row.contactPhone,
            row.email,
          ]),
        };
      }
      case "warehouses": {
        const result = await api.mdm.listWarehouses();
        return {
          filePrefix: "warehouses",
          headers: [t("mdm.code"), t("mdm.name"), t("mdm.city"), t("mdm.export.address"), t("mdm.export.status")],
          rows: result.items.map((row) => [row.code, row.name, row.city, row.address, yesNo(row.active)]),
        };
      }
      case "items": {
        // #385: walk every page so the CSV contains all items, not just the first one.
        const items = await collectAllPages((page) =>
          api.mdm.listItems({ page, pageSize: EXPORT_PAGE_SIZE }),
        );
        return {
          filePrefix: "items",
          headers: [
            t("mdm.export.sku"),
            t("mdm.name"),
            t("mdm.export.unit"),
            t("mdm.export.weightKg"),
            t("mdm.export.volumeM3"),
            t("mdm.export.batchTracked"),
            t("mdm.export.expiryTracked"),
          ],
          rows: items.map((row) => [
            row.sku,
            row.name,
            row.unit,
            row.weightKg,
            row.volumeM3,
            yesNo(row.batchTracked),
            yesNo(row.expiryTracked),
          ]),
        };
      }
      case "carriers": {
        const result = await api.mdm.listCarriers();
        return {
          filePrefix: "carriers",
          headers: [t("mdm.code"), t("mdm.name"), t("mdm.rates.serviceLevel"), t("mdm.export.status")],
          rows: result.items.map((row) => [row.code, row.name, row.serviceLevel, yesNo(row.active)]),
        };
      }
      case "rates": {
        const rates = await collectAllPages((page) =>
          api.mdm.listCarrierRates({ page, pageSize: EXPORT_PAGE_SIZE }),
        );
        return {
          filePrefix: "carrier-rates",
          headers: [
            t("mdm.rates.carrier"),
            t("mdm.rates.origin"),
            t("mdm.rates.destination"),
            t("mdm.rates.serviceLevel"),
            t("mdm.rates.transitDays"),
            t("mdm.rates.amount"),
            t("mdm.rates.currency"),
            t("mdm.rates.validFrom"),
            t("mdm.rates.validTo"),
            t("mdm.rates.status"),
          ],
          rows: rates.map((row) => [
            row.carrierName,
            row.originCity,
            row.destinationCity,
            row.serviceLevel,
            row.transitDays,
            formatAmountInput(row.amount.amount, row.amount.currency),
            row.amount.currency,
            row.validFrom,
            row.validTo,
            t(row.active ? "mdm.rates.active" : "mdm.rates.archived"),
          ]),
        };
      }
    }
  }

  const run = useMutation({
    mutationFn: async (kind: ExportKind) => {
      const dataset = await buildDataset(kind);
      downloadCsv(buildCsvFileName(dataset.filePrefix), toCsv(dataset.headers, dataset.rows), { bom: true });
      return kind;
    },
    onSuccess: () => setNotice("mdm.export.done"),
  });

  return (
    <>
      <Button
        startIcon={<DownloadIcon />}
        onClick={(event) => setAnchor(event.currentTarget)}
        disabled={run.isPending}
      >
        {t("mdm.export.button")}
      </Button>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        {EXPORT_KINDS.map((kind) => (
          <MenuItem
            key={kind}
            onClick={() => {
              setAnchor(null);
              run.mutate(kind);
            }}
          >
            {t(`mdm.export.${kind}`)}
          </MenuItem>
        ))}
      </Menu>

      <Snackbar
        open={run.isError}
        autoHideDuration={8000}
        onClose={() => run.reset()}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      >
        <MdmErrorAlert error={run.error} />
      </Snackbar>

      <Snackbar
        open={notice !== null}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice ? t(notice) : ""}
      />
    </>
  );
}
