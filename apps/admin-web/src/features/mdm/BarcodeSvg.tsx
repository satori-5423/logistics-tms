import { Box } from "@mui/material";

export interface BarcodeSvgProps {
  /** Module string from `encodeCode128`: "1" is a bar, "0" is a space. */
  modules: string;
  height?: number;
}

/** Renders a Code 128 module string as a scalable SVG barcode. */
export default function BarcodeSvg({ modules, height = 88 }: BarcodeSvgProps) {
  if (!modules) return null;
  const quietZone = 10;
  const width = modules.length + quietZone * 2;
  return (
    <Box
      component="svg"
      role="img"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      sx={{
        display: "block",
        width: "100%",
        maxWidth: 480,
        height,
        mx: "auto",
        bgcolor: "#fff",
        shapeRendering: "crispEdges",
      }}
    >
      <rect x={0} y={0} width={width} height={height} fill="#fff" />
      {[...modules].map((module, index) =>
        module === "1" ? (
          <rect key={index} x={quietZone + index} y={0} width={1} height={height} fill="#000" />
        ) : null,
      )}
    </Box>
  );
}
