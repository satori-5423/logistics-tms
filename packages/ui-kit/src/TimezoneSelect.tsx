import { useMemo } from "react";
import { Autocomplete, TextField } from "@mui/material";
import { useTranslation } from "react-i18next";

const FALLBACK_TIME_ZONES = [
  "UTC",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Australia/Sydney",
];

type IntlWithSupportedValues = typeof Intl & {
  supportedValuesOf?: (key: "timeZone") => string[];
};

/** Sorted, deduplicated IANA time zones with UTC always available. */
export function getTimezoneOptions(): string[] {
  const intl = Intl as IntlWithSupportedValues;
  let supported: string[] = [];
  try {
    supported = intl.supportedValuesOf?.("timeZone") ?? [];
  } catch {
    supported = [];
  }
  const values = supported.length > 0 ? supported : FALLBACK_TIME_ZONES;
  return [...new Set(["UTC", ...values])].sort();
}

/** Keeps Autocomplete's null clearing from calling the controlled onChange. */
export function createTimezoneChangeHandler(
  onChange: (value: string) => void,
): (value: string | null) => void {
  return (value) => {
    if (value) onChange(value);
  };
}

/**
 * Keeps a persisted/alias time zone visible even when the runtime's
 * `Intl.supportedValuesOf` list does not contain it. The current value becomes
 * the first option; the base list keeps its sorted contract.
 */
export function ensureTimezoneOption(options: readonly string[], value: string): string[] {
  if (!value || options.includes(value)) return [...options];
  return [value, ...options];
}

export interface TimezoneSelectProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  fullWidth?: boolean;
  size?: "small" | "medium";
}

export default function TimezoneSelect({
  value,
  onChange,
  label,
  placeholder,
  ariaLabel,
  disabled = false,
  fullWidth = true,
  size = "medium",
}: TimezoneSelectProps) {
  const { t } = useTranslation();
  const baseOptions = useMemo(() => getTimezoneOptions(), []);
  const options = useMemo(() => ensureTimezoneOption(baseOptions, value), [baseOptions, value]);
  const handleChange = useMemo(() => createTimezoneChangeHandler(onChange), [onChange]);
  const resolvedLabel = label ?? t("timeZone.label");

  return (
    <Autocomplete
      options={options}
      value={value || null}
      onChange={(_event, next) => handleChange(next)}
      getOptionLabel={(option) => option}
      isOptionEqualToValue={(option, current) => option === current}
      disabled={disabled}
      fullWidth={fullWidth}
      size={size}
      noOptionsText={t("timeZone.noOptions")}
      renderInput={(params) => (
        <TextField
          {...params}
          label={resolvedLabel}
          placeholder={placeholder ?? t("timeZone.placeholder")}
          inputProps={{
            ...params.inputProps,
            "aria-label": ariaLabel ?? resolvedLabel,
          }}
        />
      )}
    />
  );
}
