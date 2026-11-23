import { Button } from "@mui/material";
import { useTranslation } from "react-i18next";

export default function RateCardRulesButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <Button
      size="small"
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
    >
      {t("billing.openRules")}
    </Button>
  );
}
