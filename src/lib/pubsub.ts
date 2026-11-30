import { timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

const GOOGLE_CERTS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

function requiredEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

export async function verifyPubSubRequest(request: Request) {
  const verificationToken = process.env.PUBSUB_VERIFICATION_TOKEN;
  if (verificationToken) {
    const provided = Buffer.from(new URL(request.url).searchParams.get("token") ?? "");
    const expected = Buffer.from(verificationToken);
    if (provided.length !== expected.length || !timingSafeEqual(expected, provided)) {
      throw new Error("Invalid Pub/Sub verification token");
    }
  }

  const audience = requiredEnv("GMAIL_PUBSUB_AUDIENCE");
  const serviceAccountEmail = requiredEnv("GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL");
  const authorization = request.headers.get("authorization");
  const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) throw new Error("Missing Pub/Sub bearer token");

  const { payload } = await jwtVerify(bearer, GOOGLE_CERTS, {
    algorithms: ["RS256"],
    audience,
    issuer: ISSUERS,
  });

  const emailMatches =
    typeof payload.email === "string" &&
    payload.email.toLowerCase() === serviceAccountEmail.toLowerCase();
  const emailVerified = payload.email_verified === true || payload.email_verified === "true";
  if (!emailMatches || !emailVerified) {
    throw new Error("Unexpected Pub/Sub token identity");
  }

  return payload;
}
