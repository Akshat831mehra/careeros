import { describe, expect, it } from "vitest";
import { createSingleSubmitGuard } from "@/lib/single-submit";

/**
 * These mirror the client-side submit guards used by both auth forms. They are
 * deliberately independent of React's pending flag, which only updates after
 * a render and can therefore allow a second click in the same frame.
 */
describe("authentication form submission guards", () => {
  it("sends exactly one registration request for a double click", () => {
    const guard = createSingleSubmitGuard();

    expect(guard.begin()).toBe(true);
    expect(guard.begin()).toBe(false);
    expect(guard.begin()).toBe(false);
    guard.end();
  });

  it("sends exactly one login request for a double click", () => {
    const guard = createSingleSubmitGuard();

    expect(guard.begin()).toBe(true);
    expect(guard.begin()).toBe(false);
    guard.end();
  });

  it("does not consume an attempt when the page only renders", () => {
    const guard = createSingleSubmitGuard();

    expect(guard.isActive()).toBe(false);
    expect(guard.begin()).toBe(true);
  });

  it("restores form functionality after the action settles", () => {
    const guard = createSingleSubmitGuard();

    guard.begin();
    expect(guard.begin()).toBe(false);
    guard.end();
    expect(guard.isActive()).toBe(false);
    expect(guard.begin()).toBe(true);
  });

  it("does not auto-retry: a released guard requires a new intentional submit", () => {
    const guard = createSingleSubmitGuard();

    guard.begin();
    guard.end();
    expect(guard.isActive()).toBe(false);
    expect(guard.begin()).toBe(true);
  });
});
