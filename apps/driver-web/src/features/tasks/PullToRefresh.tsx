import { useState, type ReactNode, type TouchEvent } from "react";
import { Box, LinearProgress } from "@mui/material";
import { shouldRefresh } from "./pull.ts";

export interface PullToRefreshProps {
  onRefresh: () => void;
  children: ReactNode;
}

export default function PullToRefresh({ onRefresh, children }: PullToRefreshProps) {
  const [startY, setStartY] = useState<number | null>(null);
  const [pulling, setPulling] = useState(false);

  function touchStart(event: TouchEvent) {
    if (window.scrollY > 0) return;
    setStartY(event.touches[0]?.clientY ?? null);
  }

  function touchMove(event: TouchEvent) {
    if (startY === null) return;
    const current = event.touches[0]?.clientY ?? startY;
    setPulling(shouldRefresh(window.scrollY, startY, current));
  }

  function touchEnd() {
    if (pulling) onRefresh();
    setStartY(null);
    setPulling(false);
  }

  return (
    <Box onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd}>
      {pulling ? <LinearProgress sx={{ mb: 1 }} /> : null}
      {children}
    </Box>
  );
}
