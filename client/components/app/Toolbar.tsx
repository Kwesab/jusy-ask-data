import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RefreshCw, Search } from "lucide-react";

/**
 * List toolbar from docs/DESIGN_STANDARD.md §3.6/§3.8.
 *
 * Search + filters + refresh behave identically on every admin screen, and `/`
 * focuses search from anywhere on the page (muscle memory for anyone working a queue).
 */

export interface FilterOption {
  value: string;
  label: string;
}

export function Toolbar({
  search,
  onSearchChange,
  onSubmit,
  searchPlaceholder = "Search…",
  filters = [],
  extra,
  onRefresh,
  refreshing,
  className,
  children,
}: {
  search?: string;
  onSearchChange?: (value: string) => void;
  /** Called on submit — lets pages apply a typed term on Enter. */
  onSubmit?: () => void;
  searchPlaceholder?: string;
  filters?: {
    value: string;
    onChange: (value: string) => void;
    options: FilterOption[];
    label?: string;
    className?: string;
  }[];
  extra?: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const searchRef = useRef<HTMLInputElement>(null);

  // "/" focuses search — ignored while typing in another field.
  useEffect(() => {
    if (!onSearchChange) return;
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target ? ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) : false;
      if (event.key === "/" && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onSearchChange]);

  return (
    <div className={cn("flex flex-wrap items-center gap-3", className)}>
      {onSearchChange && (
        <form
          className="flex min-w-[15rem] flex-1 gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit?.();
          }}
        >
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
            <Input
              ref={searchRef}
              value={search ?? ""}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder={`${searchPlaceholder}  (press /)`}
              className="h-11 pl-9"
            />
          </div>
          {onSubmit && (
            <Button type="submit" variant="outline" className="h-11">
              Search
            </Button>
          )}
        </form>
      )}

      {filters.map((filter, index) => (
        <Select key={index} value={filter.value} onValueChange={filter.onChange}>
          <SelectTrigger className={cn("h-11 w-44", filter.className)}>
            <SelectValue placeholder={filter.label} />
          </SelectTrigger>
          <SelectContent>
            {filter.options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ))}

      {extra}

      {onRefresh && (
        <Button variant="outline" className="h-11" onClick={onRefresh} disabled={refreshing}>
          <RefreshCw className={cn("mr-2 h-4 w-4", refreshing && "animate-spin")} />
          Refresh
        </Button>
      )}

      {children}
    </div>
  );
}

/** Row of tappable count chips that double as status filters. */
export function FilterChips<T extends string>({
  chips,
  value,
  onChange,
  className,
}: {
  chips: { key: T; label: string; count?: number; hint?: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      {chips.map((chip) => {
        const active = chip.key === value;
        return (
          <button
            key={chip.key}
            type="button"
            title={chip.hint}
            onClick={() => onChange(chip.key)}
            className={cn(
              "flex items-baseline gap-1.5 rounded-full border px-3 py-1.5 transition-colors",
              active
                ? "border-neutral-900 bg-neutral-900 text-white"
                : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50",
            )}
          >
            {chip.count !== undefined && <span className="text-sm font-bold">{chip.count}</span>}
            <span className={cn("text-xs", active ? "text-white/80" : "text-neutral-500")}>
              {chip.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}