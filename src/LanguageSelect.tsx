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

export function LanguageSelect() {
  const { t, i18n } = useTranslation();
  return (
    <Select
      value={i18n.language}
      items={languages}
      onValueChange={(value) => {
        if (value === "en" || value === "zh-CN") selectLanguage(value);
      }}
    >
      <SelectTrigger size="sm" aria-label={t("app.language")}>
        <Languages aria-hidden="true" />
        <SelectValue />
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
