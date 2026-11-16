import { useId, type ReactNode } from "react";
import {
  Box,
  Divider,
  GlobalStyles,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";

export interface PrintInvoiceMeta {
  label: string;
  value: ReactNode;
}

export interface PrintInvoiceLine {
  id: string | number;
  waybillNo?: ReactNode;
  description: ReactNode;
  amount: ReactNode;
}

export interface PrintInvoiceLayoutProps {
  title: string;
  subtitle?: string;
  meta: PrintInvoiceMeta[];
  columns: { waybill: string; description: string; amount: string };
  lines: PrintInvoiceLine[];
  totalLabel: string;
  total: ReactNode;
  footer?: ReactNode;
  /** Extra content rendered above the footer. */
  children?: ReactNode;
  /** Stable DOM id, useful for print CSS and tests. */
  id?: string;
  printStyles?: boolean;
}

export interface PrintParty {
  label: string;
  name: ReactNode;
  address?: ReactNode;
  contact?: ReactNode;
}

export interface PrintLabelLayoutProps {
  title: string;
  waybillNo: string;
  waybillLabel: string;
  /** Barcode or QR placeholder supplied by the caller. */
  barcode?: ReactNode;
  sender: PrintParty;
  receiver: PrintParty;
  meta?: PrintInvoiceMeta[];
  footer?: ReactNode;
  children?: ReactNode;
  id?: string;
  printStyles?: boolean;
}

function PrintStyles({
  id,
  pageSize,
  margin,
}: {
  id: string;
  pageSize: string;
  margin: string;
}) {
  return (
    <GlobalStyles
      styles={{
        "@page": { size: pageSize, margin },
        "@media print": {
          "body *": { visibility: "hidden" },
          [`#${id}, #${id} *`]: { visibility: "visible" },
          [`#${id}`]: {
            position: "absolute",
            left: 0,
            top: 0,
            width: "100%",
            maxWidth: "none",
            minHeight: 0,
            margin: 0,
            padding: 0,
            border: 0,
            borderRadius: 0,
            boxShadow: "none",
          },
        },
      }}
    />
  );
}

function usePrintId(prefix: string, id?: string): string {
  const generated = useId().replace(/:/g, "");
  return id ?? `${prefix}-${generated}`;
}

function MetaRow({ meta }: { meta: PrintInvoiceMeta[] }) {
  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: { xs: "1fr", sm: "repeat(3, minmax(0, 1fr))" },
        gap: 1.5,
      }}
    >
      {meta.map((item) => (
        <Stack key={item.label} spacing={0.25}>
          <Typography variant="caption">{item.label}</Typography>
          <Typography variant="body2">{item.value}</Typography>
        </Stack>
      ))}
    </Box>
  );
}

function PartyBlock({ party }: { party: PrintParty }) {
  return (
    <Stack spacing={0.5}>
      <Typography variant="caption">{party.label}</Typography>
      <Typography variant="subtitle2">{party.name}</Typography>
      {party.address ? <Typography variant="body2">{party.address}</Typography> : null}
      {party.contact ? <Typography variant="body2">{party.contact}</Typography> : null}
    </Stack>
  );
}

export function PrintInvoiceLayout({
  title,
  subtitle,
  meta,
  columns,
  lines,
  totalLabel,
  total,
  footer,
  children,
  id,
  printStyles = true,
}: PrintInvoiceLayoutProps) {
  const printId = usePrintId("print-invoice", id);
  return (
    <>
      {printStyles ? <PrintStyles id={printId} pageSize="A4" margin="12mm" /> : null}
      <Box
        id={printId}
        sx={{
          width: "100%",
          maxWidth: "210mm",
          minHeight: "297mm",
          boxSizing: "border-box",
          p: "12mm",
          bgcolor: "#fff",
          color: "#000",
          "& .MuiTypography-root": { color: "#000" },
          "& .MuiDivider-root": { borderColor: "#000" },
          "& .MuiTableCell-root": { borderColor: "#000" },
        }}
      >
        <Stack spacing={0.5} alignItems="center" sx={{ mb: 2 }}>
          <Typography variant="h5" component="h1">
            {title}
          </Typography>
          {subtitle ? <Typography variant="body2">{subtitle}</Typography> : null}
        </Stack>
        <Divider sx={{ mb: 2 }} />
        <MetaRow meta={meta} />
        <Divider sx={{ my: 2 }} />
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>{columns.waybill}</TableCell>
              <TableCell>{columns.description}</TableCell>
              <TableCell align="right">{columns.amount}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {lines.map((line) => (
              <TableRow key={line.id}>
                <TableCell>{line.waybillNo ?? "-"}</TableCell>
                <TableCell>{line.description}</TableCell>
                <TableCell align="right">{line.amount}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Divider sx={{ my: 2 }} />
        <Stack direction="row" justifyContent="flex-end" spacing={2}>
          <Typography variant="body2">{totalLabel}</Typography>
          <Typography variant="subtitle2">{total}</Typography>
        </Stack>
        {children}
        {footer ? (
          <>
            <Divider sx={{ my: 2 }} />
            {footer}
          </>
        ) : null}
      </Box>
    </>
  );
}

export function PrintLabelLayout({
  title,
  waybillNo,
  waybillLabel,
  barcode,
  sender,
  receiver,
  meta = [],
  footer,
  children,
  id,
  printStyles = true,
}: PrintLabelLayoutProps) {
  const printId = usePrintId("print-label", id);
  return (
    <>
      {printStyles ? <PrintStyles id={printId} pageSize="100mm 150mm" margin="0" /> : null}
      <Box
        id={printId}
        sx={{
          width: "100mm",
          minHeight: "150mm",
          maxWidth: "100%",
          boxSizing: "border-box",
          p: "4mm",
          bgcolor: "#fff",
          color: "#000",
          "& .MuiTypography-root": { color: "#000" },
          "& .MuiDivider-root": { borderColor: "#000" },
        }}
      >
        <Stack spacing={0.5} alignItems="center">
          <Typography variant="subtitle2">{title}</Typography>
          <Typography variant="caption">{waybillLabel}</Typography>
          <Typography variant="h6" component="p">
            {waybillNo}
          </Typography>
        </Stack>
        <Box
          sx={{
            mt: 1.5,
            mb: 1.5,
            minHeight: "28mm",
            display: "grid",
            placeItems: "center",
            border: "1px dashed #000",
            "& svg, & img": { maxWidth: "100%", maxHeight: "28mm" },
          }}
        >
          {barcode}
        </Box>
        <Divider sx={{ mb: 1.5 }} />
        <Stack spacing={1.5}>
          <PartyBlock party={receiver} />
          <Divider />
          <PartyBlock party={sender} />
        </Stack>
        {meta.length > 0 ? (
          <>
            <Divider sx={{ my: 1.5 }} />
            <MetaRow meta={meta} />
          </>
        ) : null}
        {children}
        {footer ? (
          <>
            <Divider sx={{ my: 1.5 }} />
            {footer}
          </>
        ) : null}
      </Box>
    </>
  );
}
