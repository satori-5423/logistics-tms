import { MenuItem, Select, Stack } from "@mui/material";
import TranslateIcon from "@mui/icons-material/Translate";
import { useTranslation } from "react-i18next";
import { SUPPORTED_LANGUAGES, setLanguage, type LanguageCode } from "@logistics/i18n";

export default function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  const current = SUPPORTED_LANGUAGES.find((item) => item.code === i18n.language)?.code ?? "en";
  return (
    <Stack direction="row" spacing={0.5} alignItems="center">
      <TranslateIcon fontSize="small" color="action" />
      <Select
        size="small"
        variant="standard"
        value={current}
        onChange={(event) => setLanguage(i18n, event.target.value as LanguageCode)}
        inputProps={{ "aria-label": t("common.language") }}
        sx={{ fontSize: 14 }}
      >
        {SUPPORTED_LANGUAGES.map((item) => (
          <MenuItem key={item.code} value={item.code} sx={{ fontSize: 14 }}>
            {item.label}
          </MenuItem>
        ))}
      </Select>
    </Stack>
  );
}
