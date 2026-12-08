import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";

/** The question box. A plain GET form: it works without JavaScript and every answer has its own address. */
export function AskForm({ action, defaultValue, label, placeholder, submit, size = "lg" }: { action: string; defaultValue?: string; label: string; placeholder: string; submit: string; size?: "lg" | "md" }) {
  return (
    <form action={action} method="get" role="search" className="flex w-full flex-col gap-2 sm:flex-row">
      <label className="sr-only" htmlFor="ask-q">
        {label}
      </label>
      <input
        id="ask-q"
        name="q"
        type="search"
        required
        minLength={3}
        maxLength={300}
        defaultValue={defaultValue}
        placeholder={placeholder}
        autoComplete="off"
        enterKeyHint="search"
        className={`min-w-0 flex-1 rounded border border-input bg-background px-4 text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring ${size === "lg" ? "h-14 text-lg" : "h-11"}`}
      />
      <Button type="submit" className={size === "lg" ? "h-14 px-6 text-base" : "h-11 px-5"}>
        <Search className="size-4" aria-hidden />
        {submit}
      </Button>
    </form>
  );
}
