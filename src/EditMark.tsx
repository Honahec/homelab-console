import { Check, Pencil } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function editState(original: unknown, staged: unknown, input: unknown) {
  if (JSON.stringify(input) !== JSON.stringify(staged)) return "未暂存";
  if (JSON.stringify(staged) !== JSON.stringify(original)) return "已暂存";
}

export function EditMark({ state }: { state?: ReturnType<typeof editState> }) {
  if (!state) return null;
  const Icon = state === "未暂存" ? Pencil : Check;
  return (
    <Popover>
      <PopoverTrigger
        type="button"
        aria-label={state}
        title={state}
        className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted focus-visible:ring-2"
      >
        <Icon className="size-3.5" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent className="w-auto px-3 py-1.5 text-sm">{state}</PopoverContent>
    </Popover>
  );
}
