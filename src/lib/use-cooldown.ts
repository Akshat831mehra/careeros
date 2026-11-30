"use client";

import { useEffect, useState } from "react";

type Deadline = { key: string; at: number };

/** Countdown for a server-provided retry window, without auto-retrying. */
export function useCooldown(retryAfter: number | undefined, resetToken?: string): number {
  const [now, setNow] = useState(() => Date.now());
  const [deadline, setDeadline] = useState<Deadline | null>(null);
  const key = `${retryAfter ?? 0}|${resetToken ?? ""}`;

  useEffect(() => {
    if (!retryAfter || retryAfter <= 0) return;

    const timer = window.setInterval(() => {
      const currentTime = Date.now();
      setDeadline((current) =>
        current?.key === key ? current : { key, at: currentTime + retryAfter * 1000 },
      );
      setNow(currentTime);
    }, 100);

    return () => window.clearInterval(timer);
  }, [retryAfter, resetToken, key]);

  if (!retryAfter || retryAfter <= 0 || deadline?.key !== key) return 0;
  return Math.min(retryAfter, Math.max(0, Math.ceil((deadline.at - now) / 1000)));
}
