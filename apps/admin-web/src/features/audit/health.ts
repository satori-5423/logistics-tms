export interface ByteParts {
  value: number;
  unit: string;
}

export function splitBytes(bytes: number): ByteParts {
  if (!Number.isFinite(bytes) || bytes <= 0) return { value: 0, unit: "B" };
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return { value, unit: units[index]! };
}

export interface DurationParts {
  days: number;
  hours: number;
  minutes: number;
}

export function durationParts(seconds: number): DurationParts {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
  };
}
