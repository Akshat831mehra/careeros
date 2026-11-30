"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { consumeRouterTransition } from "@/lib/router-navigation";

function scrollToTop() {
  const root = document.documentElement;
  const previous = root.style.scrollBehavior;
  root.style.scrollBehavior = "auto";
  try {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    root.scrollTop = 0;
    document.body.scrollTop = 0;
  } finally {
    root.style.scrollBehavior = previous;
  }
}

/**
 * Handles only App Router pathname transitions. Initial loads, reloads, deep
 * links, bfcache restores and back/forward traversals are left to the browser
 * so this component cannot override native scroll restoration (BUG-059).
 */
export function ScrollRestoration() {
  const pathname = usePathname();
  const previousPathname = useRef(pathname);
  const popstateRef = useRef(false);

  useEffect(() => {
    const handlePopState = () => {
      popstateRef.current = true;
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;

    const transition = consumeRouterTransition();
    const isTraversal = popstateRef.current || transition === "traverse";
    popstateRef.current = false;
    if (isTraversal && transition !== "push" && transition !== "replace") return;

    scrollToTop();
  }, [pathname]);

  return null;
}
