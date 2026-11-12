import { useRef, useState, type KeyboardEvent } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Menu,
  MenuItem,
  Snackbar,
  Stack,
  Typography,
} from "@mui/material";
import UploadIcon from "@mui/icons-material/UploadFile";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { hasPermission, useAuth } from "../../auth.tsx";
import { errorCodeOf } from "./errors.ts";
import { menuTabTarget } from "./menu.ts";
import {
  importErrorKey,
  importOutcome,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  parseCsv,
  planImport,
  type CustomerImportInput,
  type ImportFileError,
  type ImportKind,
  type ItemImportInput,
} from "./import.ts";

interface RowFailure {
  line: number;
  message: string;
}

interface ImportResult {
  succeeded: number;
  failed: number;
  failures: RowFailure[];
}

interface FileProblem {
  error: ImportFileError | "parse" | "tooLarge";
  missing?: string[];
}

interface ImportNotice {
  key: string;
  severity: "success" | "warning" | "error";
  failed: number;
}

export default function MdmImportMenu() {
  const { t } = useTranslation();
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingKind = useRef<ImportKind | null>(null);
  const processing = useRef(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [problem, setProblem] = useState<FileProblem | null>(null);
  const [notice, setNotice] = useState<ImportNotice | null>(null);

  function handleItemKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Tab") return;
    const list = event.currentTarget.closest('[role="menu"]');
    if (!list) return;
    const items = Array.from(
      list.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])'),
    );
    if (items.length === 0) return;
    const active = list.ownerDocument.activeElement as HTMLElement | null;
    const target = menuTabTarget(event.key, event.shiftKey, items.indexOf(active as HTMLElement), items.length);
    if (target === null) return;
    // MUI's Menu closes on Tab (handleListKeyDown); stop the event here so Tab
    // cycles inside the menu instead, keeping Tab+Enter usable.
    event.preventDefault();
    event.stopPropagation();
    items[target]?.focus();
  }

  function startImport(kind: ImportKind) {
    setAnchor(null);
    setResult(null);
    setProblem(null);
    pendingKind.current = kind;
    if (inputRef.current) {
      inputRef.current.value = "";
      inputRef.current.click();
    }
  }

  async function handleFile(file: File): Promise<void> {
    const kind = pendingKind.current;
    // A single file selection can emit more than one change event; import once.
    if (!kind || processing.current) return;
    processing.current = true;
    setRunning(true);
    setResult(null);
    setProblem(null);
    try {
      if (file.size > MAX_IMPORT_BYTES) {
        setProblem({ error: "tooLarge" });
        return;
      }
      let table;
      try {
        table = parseCsv(await file.text());
      } catch {
        setProblem({ error: "parse" });
        return;
      }
      const plan = planImport(kind, table);
      if (!plan.ok) {
        setProblem({ error: plan.error, missing: plan.missing });
        return;
      }

      const failures: RowFailure[] = plan.failures.map((failure) => ({
        line: failure.line,
        message: t(`mdm.import.invalid.${failure.reason}`),
      }));
      let succeeded = 0;
      for (const row of plan.rows) {
        try {
          if (kind === "customers") {
            await api.mdm.createCustomer(row.input as CustomerImportInput);
          } else {
            await api.mdm.createItem(row.input as ItemImportInput);
          }
          succeeded += 1;
        } catch (error) {
          failures.push({ line: row.line, message: t(importErrorKey(errorCodeOf(error))) });
        }
      }
      failures.sort((left, right) => left.line - right.line);
      setResult({ succeeded, failed: failures.length, failures: failures.slice(0, 5) });
      const outcome = importOutcome(succeeded, failures.length);
      setNotice({
        key:
          outcome === "success"
            ? "mdm.import.done"
            : outcome === "partial"
              ? "mdm.import.donePartial"
              : "mdm.import.doneFailed",
        severity: outcome === "success" ? "success" : outcome === "partial" ? "warning" : "error",
        failed: failures.length,
      });
      await queryClient.invalidateQueries({ queryKey: ["customers"] });
      await queryClient.invalidateQueries({ queryKey: ["items"] });
    } finally {
      processing.current = false;
      setRunning(false);
      pendingKind.current = null;
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  // Importing writes master data; read-only staff must not see the entry at all.
  if (!hasPermission(principal, "mdm:write")) return null;

  const problemMessage = problem
    ? problem.error === "missingHeaders"
      ? t("mdm.import.error.missingHeaders", { columns: (problem.missing ?? []).join(", ") })
      : problem.error === "tooManyRows"
        ? t("mdm.import.error.tooManyRows", { limit: MAX_IMPORT_ROWS })
        : t(`mdm.import.error.${problem.error}`)
    : null;

  return (
    <>
      <Button
        startIcon={<UploadIcon />}
        disabled={running}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        {running ? t("mdm.import.running") : t("mdm.import.button")}
      </Button>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        <MenuItem disabled sx={{ whiteSpace: "normal", maxWidth: 320 }}>
          {t("mdm.import.note")}
        </MenuItem>
        <MenuItem onKeyDown={handleItemKeyDown} onClick={() => startImport("customers")}>
          {t("mdm.import.customers")}
        </MenuItem>
        <MenuItem onKeyDown={handleItemKeyDown} onClick={() => startImport("items")}>
          {t("mdm.import.items")}
        </MenuItem>
      </Menu>
      <input
        ref={inputRef}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleFile(file);
        }}
      />

      <Dialog open={result !== null || problem !== null} onClose={() => { setResult(null); setProblem(null); }} fullWidth maxWidth="sm">
        <DialogTitle>{t("mdm.import.resultTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            {problemMessage ? <Alert severity="error">{problemMessage}</Alert> : null}
            {result ? (
              <>
                <Typography>
                  {t("mdm.import.summary", { succeeded: result.succeeded, failed: result.failed })}
                </Typography>
                {result.failures.length > 0 ? (
                  <Stack spacing={0.5}>
                    <Typography variant="subtitle2">{t("mdm.import.failures")}</Typography>
                    {result.failures.map((failure) => (
                      <Typography key={`${failure.line}-${failure.message}`} variant="body2">
                        {t("mdm.import.rowFailure", { line: failure.line, message: failure.message })}
                      </Typography>
                    ))}
                  </Stack>
                ) : null}
              </>
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setResult(null);
              setProblem(null);
            }}
          >
            {t("actions.cancel")}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar open={notice !== null} autoHideDuration={4000} onClose={() => setNotice(null)}>
        <Alert severity={notice?.severity ?? "info"} onClose={() => setNotice(null)}>
          {notice ? t(notice.key, { failed: notice.failed }) : ""}
        </Alert>
      </Snackbar>
    </>
  );
}
