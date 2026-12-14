import {
  Button,
  Card,
  Chip,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { ReportingDefinition } from "@logistics/contracts";
import { GROUP_BY_LABEL_KEYS, SOURCE_LABEL_KEYS } from "./report-definitions.ts";

export interface ReportDefinitionsTableProps {
  rows: readonly ReportingDefinition[];
  canWrite: boolean;
  onEdit: (definition: ReportingDefinition) => void;
  onDelete: (definition: ReportingDefinition) => void;
}

export default function ReportDefinitionsTable({
  rows,
  canWrite,
  onEdit,
  onDelete,
}: ReportDefinitionsTableProps) {
  const { t } = useTranslation();

  return (
    <Card sx={{ minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <TableContainer sx={{ width: "100%", maxWidth: "100%", overflowX: "auto", overflowY: "auto" }}>
        <Table size="small" sx={{ minWidth: canWrite ? 820 : 680 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("reporting.definitionName")}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.definitionDescription")}
              </TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>
                {t("reporting.definitionSourceLabel")}
              </TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{t("reporting.groupBy")}</TableCell>
              {canWrite ? <TableCell align="right" /> : null}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((definition) => (
              <TableRow key={definition.id}>
                <TableCell>
                  <Typography variant="body2">{definition.name}</Typography>
                </TableCell>
                <TableCell sx={{ maxWidth: 260 }}>
                  <Typography
                    variant="body2"
                    noWrap
                    title={definition.description ?? undefined}
                  >
                    {definition.description ?? "-"}
                  </Typography>
                </TableCell>
                <TableCell>
                  <Chip
                    size="small"
                    variant="outlined"
                    label={t(SOURCE_LABEL_KEYS[definition.source])}
                  />
                </TableCell>
                <TableCell>{t(GROUP_BY_LABEL_KEYS[definition.groupBy])}</TableCell>
                {canWrite ? (
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    <Stack direction="row" spacing={1} justifyContent="flex-end">
                      <Button size="small" onClick={() => onEdit(definition)}>
                        {t("reporting.editDefinition")}
                      </Button>
                      <Button size="small" color="error" onClick={() => onDelete(definition)}>
                        {t("reporting.deleteDefinition")}
                      </Button>
                    </Stack>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}
