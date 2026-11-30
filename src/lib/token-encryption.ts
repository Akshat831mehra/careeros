import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const V1 = "v1";
const V2 = "v2";
const ALGORITHM = "aes-256-gcm";
const DEFAULT_CONTEXT = "careeros:default";

function keyFromEnv(name: string) {
  const encoded = process.env[name];
  if (!encoded) return null;
  const key = Buffer.from(encoded, "base64");
  return key.length === 32 ? key : null;
}

function getCurrentKey() {
  const key = keyFromEnv("TOKEN_ENCRYPTION_KEY");
  if (!key) throw new Error("TOKEN_ENCRYPTION_KEY is not configured as a base64-encoded 32-byte key");
  return key;
}

export function isTokenEncryptionConfigured() {
  return keyFromEnv("TOKEN_ENCRYPTION_KEY") !== null;
}

/** New tokens are bound to a context so a ciphertext cannot be moved between records. */
export function encryptSecret(value: string, context = DEFAULT_CONTEXT) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, getCurrentKey(), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [
    V2,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

function decryptWithKey(
  version: string,
  ivPart: string,
  tagPart: string,
  dataPart: string,
  context: string,
  key: Uint8Array,
) {
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivPart, "base64url"));
  if (version === V2) decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataPart, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

/** Accepts legacy v1 ciphertext and supports one previous key during rotation. */
export function decryptSecret(value: string, context = DEFAULT_CONTEXT) {
  const [version, ivPart, tagPart, dataPart] = value.split(".");
  if ((version !== V1 && version !== V2) || !ivPart || !tagPart || !dataPart) {
    throw new Error("Invalid encrypted token format");
  }

  const keys: Uint8Array[] = [getCurrentKey()];
  const previousKey = keyFromEnv("TOKEN_ENCRYPTION_KEY_PREVIOUS");
  if (previousKey) keys.push(previousKey);

  for (const key of keys) {
    try {
      return decryptWithKey(version, ivPart, tagPart, dataPart, context, key);
    } catch {
      // Try the previous key before failing.
    }
  }
  throw new Error("Could not decrypt token with available keys");
}
