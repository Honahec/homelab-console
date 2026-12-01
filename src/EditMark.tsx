import { useTranslation } from "react-i18next";
import { Check, Pencil } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function editState(original: unknown, staged: unknown, input: unknown) {
  if (JSON.stringify(input) !== JSON.stringify(staged)) return "unstaged";
  if (JSON.stringify(staged) !== JSON.stringify(original)) return "staged";
}

export function EditMark({
  state,
  icon,
}: {
  state?: ReturnType<typeof editState>;
  icon?: typeof Pencil;
}) {
  const { t } = useTranslation();
  if (!state) return null;
  const Icon = icon ?? (state === "unstaged" ? Pencil : Check);
  const label = state === "unstaged" ? t("draft.unstaged") : t("draft.staged");
  return (
    <Popover>
      <PopoverTrigger
        type="button"
        aria-label={label}
        title={label}
        className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted focus-visible:ring-2"
      >
        <Icon className="size-3.5" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent className="w-auto px-3 py-1.5 text-sm">{label}</PopoverContent>
    </Popover>
  );
}
