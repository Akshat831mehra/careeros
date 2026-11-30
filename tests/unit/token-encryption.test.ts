import { createCipheriv, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/token-encryption";

const originalKey = process.env.TOKEN_ENCRYPTION_KEY;
const originalPreviousKey = process.env.TOKEN_ENCRYPTION_KEY_PREVIOUS;

afterEach(() => {
  if (originalKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
  else process.env.TOKEN_ENCRYPTION_KEY = originalKey;
  if (originalPreviousKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY_PREVIOUS;
  else process.env.TOKEN_ENCRYPTION_KEY_PREVIOUS = originalPreviousKey;
});

function randomKey() {
  return randomBytes(32).toString("base64");
}

describe("BUG-038 token encryption", () => {
  it("binds ciphertext to the user context with AAD", () => {
    process.env.TOKEN_ENCRYPTION_KEY = randomKey();
    const encrypted = encryptSecret("refresh-token", "gmail:user-a");

    expect(decryptSecret(encrypted, "gmail:user-a")).toBe("refresh-token");
    expect(() => decryptSecret(encrypted, "gmail:user-b")).toThrow();
  });

  it("still accepts legacy v1 ciphertext without AAD", () => {
    const key = Buffer.from(randomKey(), "base64");
    process.env.TOKEN_ENCRYPTION_KEY = key.toString("base64");
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update("legacy-token", "utf8"), cipher.final()]);
    const legacy = [
      "v1",
      iv.toString("base64url"),
      cipher.getAuthTag().toString("base64url"),
      encrypted.toString("base64url"),
    ].join(".");

    expect(decryptSecret(legacy, "gmail:user-a")).toBe("legacy-token");
  });

  it("accepts the previous key during rotation", () => {
    const previousKey = randomBytes(32);
    process.env.TOKEN_ENCRYPTION_KEY = randomKey();
    process.env.TOKEN_ENCRYPTION_KEY_PREVIOUS = previousKey.toString("base64");

    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", previousKey, iv);
    cipher.setAAD(Buffer.from("gmail:user-a", "utf8"));
    const encrypted = Buffer.concat([cipher.update("rotated-token", "utf8"), cipher.final()]);
    const value = [
      "v2",
      iv.toString("base64url"),
      cipher.getAuthTag().toString("base64url"),
      encrypted.toString("base64url"),
    ].join(".");

    expect(decryptSecret(value, "gmail:user-a")).toBe("rotated-token");
  });
});
