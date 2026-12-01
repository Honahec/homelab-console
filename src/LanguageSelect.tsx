import { Languages } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { languages, selectLanguage } from "./i18n";

export function LanguageSelect({ compact = false }: { compact?: boolean }) {
  const { t, i18n } = useTranslation();
  return (
    <Select
      value={i18n.language}
      items={languages}
      onValueChange={(value) => {
        if (value === "en" || value === "zh-CN") selectLanguage(value);
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={t("app.language")}
        title={t("app.language")}
        className={compact ? "w-8 justify-center px-0 [&>svg:last-child]:hidden" : undefined}
      >
        <Languages aria-hidden="true" />
        {!compact && <SelectValue />}
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {Object.entries(languages).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              <span lang={value}>{label}</span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
