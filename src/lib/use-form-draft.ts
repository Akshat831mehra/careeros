"use client";

import * as React from "react";
import { DRAFT_KEEPALIVE_LIMIT_BYTES, utf8ByteLength } from "@/lib/draft-limits";

type FormValues = Record<string, string | string[] | boolean>;

type DraftPayload = { draft?: { data?: unknown } | null };

const SKIP_NAMES = /(password|secret|token|api[-_]?key|authorization|cookie)/i;

function serializableControls(form: HTMLFormElement) {
  return Array.from(
    form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      "input[name],textarea[name],select[name]",
    ),
  ).filter((control) => {
    if (control.closest('[data-draft-restore="skip"]')) return false;
    if (control instanceof HTMLInputElement) {
      if (control.type === "password" || control.type === "file" || control.type === "hidden") {
        return false;
      }
    }
    return !SKIP_NAMES.test(control.name);
  });
}

function serializeForm(form: HTMLFormElement): FormValues {
  const controls = serializableControls(form);
  const values: FormValues = {};
  const checkboxCounts = new Map<string, number>();

  for (const control of controls) {
    if (control instanceof HTMLInputElement && control.type === "checkbox") {
      checkboxCounts.set(control.name, (checkboxCounts.get(control.name) ?? 0) + 1);
    }
  }

  for (const control of controls) {
    const name = control.name;
    if (control instanceof HTMLInputElement && control.type === "checkbox") {
      if ((checkboxCounts.get(name) ?? 0) > 1) {
        const group = Array.isArray(values[name]) ? (values[name] as string[]) : [];
        if (control.checked) group.push(control.value);
        values[name] = group;
      } else {
        values[name] = control.checked;
      }
      continue;
    }

    if (control instanceof HTMLInputElement && control.type === "radio") {
      if (control.checked) values[name] = control.value;
      continue;
    }

    if (control instanceof HTMLSelectElement && control.multiple) {
      values[name] = Array.from(control.selectedOptions).map((option) => option.value);
      continue;
    }

    values[name] = control.value;
  }

  return values;
}

/**
 * Restores native form state through the DOM property setter. This avoids
 * `click()` and synthetic events, so custom widgets cannot observe draft
 * restoration as user interaction. Persistent forms in this app are
 * uncontrolled and read values through FormData on submit.
 */
function setNativeProperty(
  control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  property: "value" | "checked",
  value: string | boolean,
) {
  const prototype =
    control instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : control instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, property);
  descriptor?.set?.call(control, value);
}

function applyFormValues(form: HTMLFormElement, data: FormValues) {
  for (const control of serializableControls(form)) {
    const value = data[control.name];
    if (typeof value === "undefined") continue;

    if (control instanceof HTMLInputElement && control.type === "checkbox") {
      const desired = Array.isArray(value) ? value.includes(control.value) : Boolean(value);
      if (control.checked === desired) continue;
      setNativeProperty(control, "checked", desired);
      continue;
    }

    if (control instanceof HTMLInputElement && control.type === "radio") {
      if (value !== control.value || control.checked) continue;
      setNativeProperty(control, "checked", true);
      continue;
    }

    if (control instanceof HTMLSelectElement) {
      if (control.multiple && Array.isArray(value)) {
        const desired = new Set(value);
        const options = Array.from(control.options);
        if (options.every((option) => option.selected === desired.has(option.value))) continue;
        for (const option of options) option.selected = desired.has(option.value);
        continue;
      }
      const desiredValue = Array.isArray(value) ? value.join(",") : String(value);
      if (control.value !== desiredValue) setNativeProperty(control, "value", desiredValue);
      continue;
    }

    const desiredValue = Array.isArray(value) ? value.join(",") : String(value);
    if (control.value === desiredValue) continue;
    setNativeProperty(control, "value", desiredValue);
  }
}

async function saveDraft(key: string, values: FormValues) {
  try {
    const body = JSON.stringify({ key, data: values });
    const useKeepalive = utf8ByteLength(body) <= DRAFT_KEEPALIVE_LIMIT_BYTES;
    await fetch(`/api/drafts?key=${encodeURIComponent(key)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: useKeepalive,
    });
  } catch {
    // Draft persistence is best-effort.
  }
}

async function deleteDraft(key: string) {
  try {
    await fetch(`/api/drafts?key=${encodeURIComponent(key)}`, { method: "DELETE" });
  } catch {
    // Draft persistence is best-effort.
  }
}

export function useFormDraft(
  draftKey: string,
  formRef: React.RefObject<HTMLFormElement | null>,
  options: { debounceMs?: number } = {},
) {
  const [revision, setRevision] = React.useState(0);
  const dirtyRef = React.useRef(false);
  const timerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    let active = true;
    const activeKey = draftKey;
    dirtyRef.current = false;

    fetch(`/api/drafts?key=${encodeURIComponent(activeKey)}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: DraftPayload | null) => {
        if (!active || dirtyRef.current) return;
        const data = payload?.draft?.data;
        const form = formRef.current;
        if (!form || !data || typeof data !== "object" || Array.isArray(data)) return;
        applyFormValues(form, data as FormValues);
      })
      .catch(() => {
        // Drafts are best-effort.
      });

    const handleChange = () => {
      // Restoration now writes native properties only and dispatches no events.
      dirtyRef.current = true;
      setRevision((value) => value + 1);
    };

    const handleReset = () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      dirtyRef.current = false;
    };

    const handlePageHide = () => {
      if (dirtyRef.current && formRef.current) {
        void saveDraft(activeKey, serializeForm(formRef.current));
      }
    };

    const form = formRef.current;
    form?.addEventListener("input", handleChange, true);
    form?.addEventListener("change", handleChange, true);
    form?.addEventListener("reset", handleReset, true);
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      active = false;
      form?.removeEventListener("input", handleChange, true);
      form?.removeEventListener("change", handleChange, true);
      form?.removeEventListener("reset", handleReset, true);
      window.removeEventListener("pagehide", handlePageHide);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (dirtyRef.current && form) void saveDraft(activeKey, serializeForm(form));
    };
  }, [draftKey, formRef]);

  React.useEffect(() => {
    if (!dirtyRef.current) return;
    const form = formRef.current;
    if (!form) return;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void saveDraft(draftKey, serializeForm(form));
    }, options.debounceMs ?? 300);

    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [revision, draftKey, formRef, options.debounceMs]);

  const clearDraft = React.useCallback(async () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    dirtyRef.current = false;
    await deleteDraft(draftKey);
  }, [draftKey]);

  return { clearDraft };
}
