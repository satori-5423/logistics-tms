import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { DriverWaybill } from "@logistics/api-client";
import {
  cameraFailure,
  createBarcodeDetector,
  firstBarcode,
  lookupWaybill,
  normalizeWaybill,
  scannerSupported,
  stopStream,
  type BarcodeDetectorLike,
  type CameraFailure,
} from "./scan.ts";

export interface ScanTaskDialogProps {
  open: boolean;
  tasks: readonly DriverWaybill[];
  onClose: () => void;
  onOpenTask: (task: DriverWaybill) => void;
}

type CameraState = "idle" | "starting" | "scanning";
type CameraNotice = "unsupported" | CameraFailure;

const CAMERA_NOTICE_KEYS: Record<CameraNotice, string> = {
  unsupported: "tasks.scanCameraUnsupported",
  denied: "tasks.scanCameraDenied",
  unavailable: "tasks.scanCameraUnavailable",
  failed: "tasks.scanCameraFailed",
};

const SCAN_INTERVAL_MS = 400;

export default function ScanTaskDialog({
  open,
  tasks,
  onClose,
  onOpenTask,
}: ScanTaskDialogProps) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<BarcodeDetectorLike | null>(null);
  const timerRef = useRef<number | null>(null);
  const generationRef = useRef(0);
  const submitRef = useRef<(raw: string) => boolean>(() => false);

  const [input, setInput] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [camera, setCamera] = useState<CameraState>("idle");
  const [notice, setNotice] = useState<CameraNotice | null>(null);

  function releaseCamera() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    stopStream(streamRef.current);
    streamRef.current = null;
    detectorRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }

  function cancelScan() {
    generationRef.current += 1;
    releaseCamera();
  }

  function handleValue(raw: string): boolean {
    const result = lookupWaybill(tasks, raw);
    if (result.status === "invalid") {
      setProblem(
        t(
          result.problem === "required"
            ? "tasks.scanWaybillRequired"
            : "tasks.scanWaybillTooLong",
        ),
      );
      setNotFound(false);
      return false;
    }
    if (result.status === "notFound") {
      setProblem(null);
      setNotFound(true);
      setInput(normalizeWaybill(raw));
      return false;
    }
    setProblem(null);
    setNotFound(false);
    cancelScan();
    onOpenTask(result.task);
    return true;
  }

  async function scanLoop(generation: number) {
    if (generationRef.current !== generation) return;
    const detector = detectorRef.current;
    const video = videoRef.current;
    if (!detector || !video) return;
    try {
      const value = await firstBarcode(detector, video);
      if (generationRef.current !== generation) return;
      if (value) {
        const opened = submitRef.current(value);
        if (opened) return;
        cancelScan();
        setCamera("idle");
        return;
      }
    } catch {
      if (generationRef.current === generation) {
        cancelScan();
        setCamera("idle");
        setNotice("failed");
      }
      return;
    }
    if (generationRef.current !== generation) return;
    timerRef.current = window.setTimeout(() => {
      void scanLoop(generation);
    }, SCAN_INTERVAL_MS);
  }

  async function startCamera() {
    cancelScan();
    setNotice(null);
    setCamera("idle");
    if (!scannerSupported()) {
      setNotice("unsupported");
      return;
    }
    const detector = createBarcodeDetector();
    if (!detector) {
      setNotice("unsupported");
      return;
    }
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    setCamera("starting");
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" } },
      });
    } catch (error) {
      if (generationRef.current !== generation) return;
      setCamera("idle");
      setNotice(cameraFailure(error));
      return;
    }
    if (generationRef.current !== generation) {
      stopStream(stream);
      return;
    }
    streamRef.current = stream;
    detectorRef.current = detector;
    const video = videoRef.current;
    if (video) {
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        // Autoplay can be rejected; detection still runs against the stream.
      }
    }
    if (generationRef.current !== generation) return;
    setCamera("scanning");
    void scanLoop(generation);
  }

  useEffect(() => {
    submitRef.current = handleValue;
  });

  useEffect(() => {
    if (!open) {
      cancelScan();
      return;
    }
    setInput("");
    setProblem(null);
    setNotFound(false);
    setCamera("idle");
    setNotice(null);
    void startCamera();
    return () => {
      cancelScan();
    };
    // Restart only when the dialog opens or closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function submit(event: FormEvent) {
    event.preventDefault();
    handleValue(input);
  }

  const visible = camera === "starting" || camera === "scanning";

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t("tasks.scanTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {t("tasks.scanHint")}
            </Typography>
            {notice ? <Alert severity="warning">{t(CAMERA_NOTICE_KEYS[notice])}</Alert> : null}
            <Box sx={{ display: visible ? "block" : "none" }}>
              <video
                ref={videoRef}
                muted
                playsInline
                autoPlay
                style={{
                  display: "block",
                  width: "100%",
                  maxHeight: 220,
                  objectFit: "cover",
                  borderRadius: 8,
                  background: "#000",
                }}
              />
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                {camera === "starting" ? t("tasks.scanStarting") : t("tasks.scanScanning")}
              </Typography>
            </Box>
            <Button
              variant="outlined"
              onClick={() => void startCamera()}
              disabled={camera === "starting"}
            >
              {notice ? t("tasks.scanRetryCamera") : t("tasks.scanStart")}
            </Button>
            <TextField
              label={t("tasks.scanInputLabel")}
              value={input}
              onChange={(event) => {
                setInput(event.target.value);
                setProblem(null);
                setNotFound(false);
              }}
              fullWidth
              slotProps={{
                htmlInput: { autoCapitalize: "characters", autoCorrect: "off", spellCheck: false },
              }}
            />
            {problem ? <Alert severity="error">{problem}</Alert> : null}
            {notFound ? <Alert severity="error">{t("tasks.scanNotFound")}</Alert> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t("actions.cancel")}</Button>
          <Button type="submit" variant="contained">
            {t("tasks.scanOpen")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
