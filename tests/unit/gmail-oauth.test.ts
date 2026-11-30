import { afterEach, describe, expect, it } from "vitest";
import {
  compareHistoryId,
  gmailCodeChallenge,
  verifyGmailState,
} from "@/lib/gmail";
import { createGmailStateToken } from "@/lib/tokens";

const originalStateSecret = process.env.GMAIL_STATE_SECRET;

afterEach(() => {
  if (originalStateSecret === undefined) delete process.env.GMAIL_STATE_SECRET;
  else process.env.GMAIL_STATE_SECRET = originalStateSecret;
});

describe("BUG-012 / BUG-017 Gmail OAuth state", () => {
  it("uses the RFC 7636 S256 challenge derivation", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(gmailCodeChallenge(verifier)).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("accepts a state only with its matching signed cookie and jti", async () => {
    process.env.GMAIL_STATE_SECRET = "test-gmail-state-secret";
    const { token, jti } = await createGmailStateToken("user-1");
    const cookie = JSON.stringify({ state: token, jti, verifier: "pkce-verifier" });

    await expect(verifyGmailState(token, cookie)).resolves.toMatchObject({
      userId: "user-1",
      jti,
      codeVerifier: "pkce-verifier",
    });
    await expect(
      verifyGmailState(token, JSON.stringify({ state: token, jti: "other", verifier: "v" })),
    ).resolves.toBeNull();
    await expect(verifyGmailState(token, "not-json")).resolves.toBeNull();
  });
});

describe("BUG-014 history monotonicity helpers", () => {
  it("compares numeric history IDs and invalid values safely", () => {
    expect(compareHistoryId("100", "99")).toBe(1);
    expect(compareHistoryId("99", "100")).toBe(-1);
    expect(compareHistoryId("100", "100")).toBe(0);
    expect(compareHistoryId(null, "100")).toBe(-1);
    expect(compareHistoryId("abc", "def")).toBeLessThanOrEqual(1);
  });
});
