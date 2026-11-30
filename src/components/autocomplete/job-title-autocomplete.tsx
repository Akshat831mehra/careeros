"use client";

import * as React from "react";
import { AlertCircle, BriefcaseBusiness, Loader2, Plus, X } from "lucide-react";
import { sanitizeJobTitle, type JobTitleOption } from "@/lib/job-title-utils";
import { cn } from "@/lib/utils";

type CustomOption = {
  id: string;
  label: string;
  title: string;
  category: string;
  kind: "Custom";
};

type RoleOption = JobTitleOption | CustomOption;
type LookupStatus = "idle" | "loading" | "ready" | "empty" | "error";

type JobTitleAutocompleteProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "value" | "defaultValue" | "size"
> & {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Comma-separated fields autocomplete only the token after the last comma. */
  multiple?: boolean;
};

function sanitize(value: string, maxLength: number | undefined) {
  return sanitizeJobTitle(value, maxLength ?? Number.MAX_SAFE_INTEGER);
}

function activeTerm(rawValue: string, multiple: boolean, maxLength?: number) {
  if (!multiple) return sanitize(rawValue, maxLength);
  const parts = rawValue.split(",");
  return sanitize(parts[parts.length - 1] ?? "", maxLength);
}

function replaceActiveTerm(
  rawValue: string,
  nextTerm: string,
  multiple: boolean,
  maxLength?: number,
) {
  const clean = sanitize(nextTerm, maxLength);
  if (!multiple) return clean;

  const lastComma = rawValue.lastIndexOf(",");
  if (lastComma === -1) return clean;
  const prefix = rawValue.slice(0, lastComma).trim();
  return prefix ? `${prefix}, ${clean}` : clean;
}

function removeActiveTerm(rawValue: string, multiple: boolean) {
  if (!multiple) return "";
  const lastComma = rawValue.lastIndexOf(",");
  if (lastComma === -1) return "";
  const prefix = rawValue.slice(0, lastComma).trim();
  return prefix ? `${prefix}, ` : "";
}

function setNativeInputValue(input: HTMLInputElement | null, value: string) {
  if (!input) return;
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  descriptor?.set?.call(input, value);
}

/** One shared job-title/role input backed by /api/job-titles/autocomplete. */
export function JobTitleAutocomplete({
  value,
  defaultValue,
  onChange,
  onValueChange,
  multiple = false,
  placeholder = "Search a role or keyword...",
  id,
  name = "title",
  required = false,
  autoFocus = false,
  maxLength,
  className,
  "aria-label": ariaLabel = "Role or job title",
  ...inputProps
}: JobTitleAutocompleteProps) {
  const generatedId = React.useId();
  const inputId = id ?? `${generatedId}-input`;
  const listboxId = `${inputId}-options`;
  const inputRef = React.useRef<HTMLInputElement>(null);
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const requestIdRef = React.useRef(0);

  const isControlled = value !== undefined;
  const [uncontrolledValue, setUncontrolledValue] = React.useState(defaultValue ?? "");
  const [draftTerm, setDraftTerm] = React.useState(() => activeTerm(defaultValue ?? "", multiple, maxLength));
  const rawValue = isControlled ? value : uncontrolledValue;
  const term = isControlled ? activeTerm(value, multiple, maxLength) : draftTerm;

  const [open, setOpen] = React.useState(false);
  const [suggestions, setSuggestions] = React.useState<JobTitleOption[]>([]);
  const [status, setStatus] = React.useState<LookupStatus>("idle");
  const [activeIndex, setActiveIndex] = React.useState(-1);

  const showPanel = open && term.length >= 1;

  React.useEffect(() => {
    if (!showPanel) return;

    const requestId = ++requestIdRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSuggestions([]);
      setStatus("loading");
      setActiveIndex(-1);

      try {
        const response = await fetch(
          `/api/job-titles/autocomplete?q=${encodeURIComponent(term)}`,
          {
            headers: { Accept: "application/json" },
            cache: "no-store",
            signal: controller.signal,
          },
        );
        const payload = (await response.json().catch(() => ({}))) as {
          suggestions?: JobTitleOption[];
          error?: string;
        };

        if (requestId !== requestIdRef.current || controller.signal.aborted) return;
        if (!response.ok) throw new Error(payload.error ?? "Role lookup failed");

        const next = Array.isArray(payload.suggestions) ? payload.suggestions : [];
        setSuggestions(next);
        setStatus(next.length > 0 ? "ready" : "empty");
        // Enter should pick the first real suggestion instead of committing
        // the partial text the user is still typing.
        setActiveIndex(next.length > 0 ? 0 : -1);
      } catch {
        if (requestId !== requestIdRef.current || controller.signal.aborted) return;
        setSuggestions([]);
        setStatus("error");
      }
    }, 120);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [term, showPanel]);

  React.useEffect(() => {
    if (isControlled) return;
    const form = inputRef.current?.form;
    if (!form) return;

    const handleReset = () => {
      requestIdRef.current += 1;
      window.requestAnimationFrame(() => {
        setDraftTerm(activeTerm(inputRef.current?.value ?? "", multiple, maxLength));
        setOpen(false);
        setSuggestions([]);
        setStatus("idle");
        setActiveIndex(-1);
      });
    };

    form.addEventListener("reset", handleReset);
    return () => form.removeEventListener("reset", handleReset);
  }, [isControlled, multiple, maxLength]);

  const displayStatus = status === "ready" && suggestions.length === 0 ? "empty" : status;
  const lookupSettled = displayStatus === "ready" || displayStatus === "empty" || displayStatus === "error";
  // The custom row is a fallback, never an alternative to a valid match. It
  // appears only after a lookup finishes with no results (or fails).
  const showCustomOption =
    lookupSettled && suggestions.length === 0 && term.length >= 1;

  const options: RoleOption[] = React.useMemo(() => {
    if (!showPanel || !lookupSettled) return [];

    const next: RoleOption[] = [...suggestions];
    if (showCustomOption) {
      next.push({
        id: "custom",
        label: term,
        title: term,
        category: "Custom role",
        kind: "Custom",
      });
    }
    return next;
  }, [showPanel, lookupSettled, suggestions, term, showCustomOption]);

  const activeOption =
    activeIndex >= 0 && activeIndex < options.length ? options[activeIndex] : null;
  const activeOptionId = showPanel && activeOption ? `${listboxId}-${activeIndex}` : undefined;

  function closePanel() {
    requestIdRef.current += 1;
    setOpen(false);
    setSuggestions([]);
    setStatus("idle");
    setActiveIndex(-1);
  }

  // Dialogs handle Escape in the document capture phase. Intercept it there
  // first so Escape closes only the suggestion panel, not the surrounding form.
  React.useEffect(() => {
    if (!open) return;

    const handleEscapeCapture = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!wrapperRef.current?.contains(event.target as Node | null)) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      closePanel();
    };

    document.addEventListener("keydown", handleEscapeCapture, true);
    return () => document.removeEventListener("keydown", handleEscapeCapture, true);
  }, [open]);

  function commit(nextTerm: string) {
    const nextValue = sanitize(replaceActiveTerm(rawValue, nextTerm, multiple, maxLength), maxLength);
    setNativeInputValue(inputRef.current, nextValue);
    if (!isControlled) setUncontrolledValue(nextValue);
    setDraftTerm(activeTerm(nextValue, multiple, maxLength));
    onValueChange?.(nextValue);
    closePanel();
    inputRef.current?.focus();
  }

  function clearValue() {
    const nextValue = removeActiveTerm(rawValue, multiple);
    setNativeInputValue(inputRef.current, nextValue);
    if (!isControlled) setUncontrolledValue(nextValue);
    setDraftTerm(activeTerm(nextValue, multiple, maxLength));
    onValueChange?.(nextValue);
    closePanel();
    inputRef.current?.focus();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      if (!open) setOpen(true);
      if (options.length > 0) {
        event.preventDefault();
        setActiveIndex((current) => (current + 1) % options.length);
      }
      return;
    }

    if (event.key === "ArrowUp") {
      if (options.length > 0) {
        event.preventDefault();
        setActiveIndex((current) => (current <= 0 ? options.length - 1 : current - 1));
      }
      return;
    }

    if (event.key === "Enter" && showPanel && term) {
      event.preventDefault();
      // Wait for the lookup instead of treating partial input as a custom title.
      if (!lookupSettled) return;

      const next = activeOption ?? options[0];
      if (next) commit(next.title);
      return;
    }

    if (event.key === "Escape" && open) {
      event.preventDefault();
      // Escape closes suggestions only; it must not dismiss the parent dialog.
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation();
      closePanel();
    }
  }

  return (
    <div
      ref={wrapperRef}
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) closePanel();
      }}
    >
      <div
        onClick={() => {
          inputRef.current?.focus();
          setOpen(true);
        }}
        className={cn(
          "flex h-9 w-full items-center gap-2 rounded-lg border border-border bg-surface px-3 py-1 text-[13px] text-foreground shadow-sm transition-colors",
          "focus-within:border-brand/50 focus-within:ring-2 focus-within:ring-brand/10",
        )}
      >
        <BriefcaseBusiness className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
        <input
          {...inputProps}
          ref={inputRef}
          id={inputId}
          name={name}
          required={required}
          autoFocus={autoFocus}
          maxLength={maxLength}
          value={isControlled ? value : undefined}
          defaultValue={isControlled ? undefined : defaultValue}
          onChange={(event) => {
            const next = event.target.value;
            if (!isControlled) setUncontrolledValue(next);
            setDraftTerm(activeTerm(next, multiple, maxLength));
            setSuggestions([]);
            setStatus("loading");
            setActiveIndex(-1);
            setOpen(true);
            onChange?.(event);
            onValueChange?.(next);
          }}
          onFocus={(event) => {
            const next = inputRef.current?.value ?? rawValue;
            if (!isControlled && next !== rawValue) setUncontrolledValue(next);
            setDraftTerm(activeTerm(next, multiple, maxLength));
            setOpen(true);
            if (activeTerm(next, multiple, maxLength) && status === "idle") setStatus("loading");
            inputProps.onFocus?.(event);
          }}
          onKeyDown={(event) => {
            handleKeyDown(event);
            inputProps.onKeyDown?.(event);
          }}
          placeholder={placeholder}
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showPanel}
          aria-controls={showPanel ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          aria-label={ariaLabel}
          className={cn(
            "h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[13px] text-foreground outline-none placeholder:text-muted/70 focus-visible:outline-none!",
            className,
          )}
        />

        {showPanel && displayStatus === "loading" && (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted" aria-hidden="true" />
        )}

        {rawValue && (
          <button
            type="button"
            aria-label="Clear role"
            title="Clear role"
            onClick={(event) => {
              event.stopPropagation();
              clearValue();
            }}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand/30"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {showPanel && (
        <div className="absolute left-0 right-0 top-[calc(100%+0.35rem)] z-50 overflow-hidden rounded-lg border border-border bg-surface shadow-lg">
          <div
            id={listboxId}
            role="listbox"
            aria-label="Role suggestions"
            className="max-h-64 overflow-y-auto py-1"
          >
            {displayStatus === "loading" && (
              <div role="status" aria-live="polite" className="flex items-center gap-2 px-3 py-2.5 text-[11px] text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Finding roles…
              </div>
            )}

            {displayStatus === "empty" && (
              <div role="status" aria-live="polite" className="px-3 py-2.5 text-[11px] text-muted">
                No matching roles yet. You can still use “{term}” as a custom title.
              </div>
            )}

            {displayStatus === "error" && (
              <div role="alert" className="flex items-start gap-2 px-3 py-2.5 text-[11px] text-danger">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Couldn’t load role suggestions. “{term}” can still be saved as a custom title.
                </span>
              </div>
            )}

            {options.map((option, index) => (
              <button
                key={option.kind === "Custom" ? "custom" : option.id}
                id={`${listboxId}-${index}`}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={(event) => {
                  event.stopPropagation();
                  commit(option.title);
                }}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-2 text-left transition-colors",
                  index === activeIndex ? "bg-brand-soft" : "hover:bg-surface-muted",
                )}
              >
                {option.kind === "Custom" ? (
                  <Plus className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
                ) : (
                  <BriefcaseBusiness className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-foreground">
                  {option.kind === "Custom" ? `Use “${option.title}” as a custom title` : option.title}
                </span>
                {option.category && (
                  <span className="shrink-0 text-[9px] text-muted">{option.category}</span>
                )}
              </button>
            ))}
          </div>
          <div className="border-t border-border px-3 py-1.5 text-[9px] text-muted">
            Roles come from saved job titles. Custom titles are always allowed.
          </div>
        </div>
      )}
    </div>
  );
}
