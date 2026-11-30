import { createHash, randomBytes } from "node:crypto";
import type { GmailConnection } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret } from "@/lib/token-encryption";
import { createGmailStateToken, verifyGmailStateToken } from "@/lib/tokens";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GMAIL_API_URL = "https://gmail.googleapis.com/gmail/v1/users/me";

export const GMAIL_STATE_COOKIE = "careeros_gmail_state";
export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.readonly"] as const;

export function gmailTokenContext(userId: string) {
  return `gmail:${userId}`;
}

type GoogleOAuthConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

type GmailWebhookConfig = {
  topicName: string;
  audience: string;
  serviceAccountEmail: string;
};

export type GmailHeader = { name?: string; value?: string };
export type GmailPayload = {
  mimeType?: string;
  body?: { data?: string };
  headers?: GmailHeader[];
  parts?: GmailPayload[];
};
export type GmailMessageResponse = {
  id: string;
  threadId?: string;
  historyId?: string;
  snippet?: string;
  internalDate?: string;
  labelIds?: string[];
  payload?: GmailPayload;
};
export type GmailHistoryRecord = {
  id?: string;
  messages?: Array<{ id?: string }>;
  messagesAdded?: Array<{ message?: { id?: string } }>;
};
export type GmailHistoryResponse = {
  history?: GmailHistoryRecord[];
  historyId?: string;
  nextPageToken?: string;
};
type GoogleTokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
};

function requiredEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

export function getGoogleOAuthConfig(): GoogleOAuthConfig {
  return {
    clientId: requiredEnv("GOOGLE_CLIENT_ID"),
    clientSecret: requiredEnv("GOOGLE_CLIENT_SECRET"),
    redirectUri: requiredEnv("GOOGLE_REDIRECT_URI"),
  };
}

export function getGmailWebhookConfig(): GmailWebhookConfig {
  return {
    topicName: requiredEnv("GMAIL_PUBSUB_TOPIC"),
    audience: requiredEnv("GMAIL_PUBSUB_AUDIENCE"),
    serviceAccountEmail: requiredEnv("GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL"),
  };
}

export function gmailConfigFlags() {
  return {
    oauth: Boolean(
      process.env.GOOGLE_CLIENT_ID &&
        process.env.GOOGLE_CLIENT_SECRET &&
        process.env.GOOGLE_REDIRECT_URI,
    ),
    encryption: Boolean(
      process.env.TOKEN_ENCRYPTION_KEY &&
        Buffer.from(process.env.TOKEN_ENCRYPTION_KEY, "base64").length === 32,
    ),
    pubsub: Boolean(
      process.env.GMAIL_PUBSUB_TOPIC &&
        process.env.GMAIL_PUBSUB_AUDIENCE &&
        process.env.GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL,
    ),
  };
}

type GmailStateCookie = {
  state: string;
  jti: string;
  verifier: string;
};

export async function createGmailState(userId: string) {
  const { token, jti } = await createGmailStateToken(userId);
  const verifier = randomBytes(32).toString("base64url");
  return { token, jti, verifier };
}

export async function verifyGmailState(state: string | null, cookieValue: string | null) {
  if (!state || !cookieValue) return null;

  let stored: GmailStateCookie;
  try {
    stored = JSON.parse(cookieValue) as GmailStateCookie;
  } catch {
    return null;
  }
  if (
    !stored?.state ||
    stored.state !== state ||
    !stored.jti ||
    typeof stored.verifier !== "string" ||
    !stored.verifier
  ) {
    return null;
  }

  const claims = await verifyGmailStateToken(stored.state);
  if (!claims || claims.jti !== stored.jti) return null;
  return { userId: claims.userId, jti: claims.jti, codeVerifier: stored.verifier };
}

export async function getGoogleAccountEmail(accessToken: string) {
  // gmail.readonly is sufficient for users.getProfile, unlike the userinfo
  // endpoint which needs a separate email/OpenID scope.
  const response = await fetch(`${GMAIL_API_URL}/profile`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  const data = (await response.json().catch(() => ({}))) as {
    emailAddress?: string;
    error?: string;
  };
  if (!response.ok || !data.emailAddress) {
    throw new Error(data.error ?? "Could not read the connected Google account");
  }
  return data.emailAddress;
}

export function buildGmailAuthorizationUrl(state: string, codeChallenge: string) {
  const config = getGoogleOAuthConfig();
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    include_granted_scopes: "true",
    prompt: "consent",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export function gmailCodeChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

async function postGoogleToken(params: Record<string, string>) {
  const config = getGoogleOAuthConfig();
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    ...params,
  });

  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });
  const data = (await response.json().catch(() => ({}))) as GoogleTokenResponse & {
    error?: string;
    error_description?: string;
  };
  if (!response.ok) {
    throw new Error(data.error_description ?? data.error ?? "Google token exchange failed");
  }
  return data;
}

export async function exchangeGmailCode(code: string, codeVerifier: string) {
  const config = getGoogleOAuthConfig();
  if (!codeVerifier) throw new Error("Missing OAuth PKCE verifier");
  const tokens = await postGoogleToken({
    code,
    grant_type: "authorization_code",
    redirect_uri: config.redirectUri,
    code_verifier: codeVerifier,
  });
  const granted = tokens.scope?.split(" ").filter(Boolean) ?? [];
  if (!GMAIL_SCOPES.every((scope) => granted.includes(scope))) {
    throw new Error("Gmail read-only access was not granted");
  }
  return tokens;
}

export async function revokeGoogleTokens(userId: string) {
  const connection = await prisma.gmailConnection.findUnique({
    where: { userId },
    select: { encryptedRefreshToken: true, encryptedAccessToken: true },
  });
  if (!connection) return;

  const encryptedTokens = [connection.encryptedRefreshToken, connection.encryptedAccessToken].filter(
    (value): value is string => Boolean(value),
  );
  for (const encrypted of encryptedTokens) {
    let token: string;
    try {
      token = decryptSecret(encrypted, gmailTokenContext(userId));
    } catch (error) {
      console.error("Could not decrypt Google token for revocation", {
        error: error instanceof Error ? error.message : "unknown error",
      });
      continue;
    }

    try {
      await fetch(GOOGLE_REVOKE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }),
        cache: "no-store",
      });
    } catch (error) {
      console.error("Google token revocation request failed", {
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
  }
}

async function refreshAndStoreAccessToken(connection: GmailConnection) {
  let tokens: GoogleTokenResponse;
  try {
    tokens = await postGoogleToken({
      grant_type: "refresh_token",
      refresh_token: decryptSecret(connection.encryptedRefreshToken, gmailTokenContext(connection.userId)),
    });
  } catch (error) {
    await prisma.gmailConnection.update({
      where: { id: connection.id },
      data: {
        status: "NEEDS_REAUTH",
        lastError: "Google rejected the Gmail refresh token; reconnect to continue syncing",
      },
    });
    throw error;
  }

  const updated = await prisma.gmailConnection.update({
    where: { id: connection.id },
    data: {
      encryptedAccessToken: encryptSecret(tokens.access_token, gmailTokenContext(connection.userId)),
      tokenExpiresAt: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000),
      status: "ACTIVE",
      lastError: null,
    },
  });
  return { accessToken: tokens.access_token, connection: updated };
}

async function getValidAccessToken(connection: GmailConnection, force = false) {
  if (
    !force &&
    connection.encryptedAccessToken &&
    connection.tokenExpiresAt &&
    connection.tokenExpiresAt.getTime() > Date.now() + 60_000
  ) {
    return decryptSecret(connection.encryptedAccessToken, gmailTokenContext(connection.userId));
  }
  return (await refreshAndStoreAccessToken(connection)).accessToken;
}

export async function gmailFetch(
  connectionId: string,
  path: string,
  init: RequestInit = {},
) {
  const existing = await prisma.gmailConnection.findUnique({ where: { id: connectionId } });
  if (!existing || existing.status === "DISCONNECTED") {
    throw new Error("Gmail connection is unavailable");
  }

  let current = existing;
  let accessToken = await getValidAccessToken(current);
  const send = () =>
    fetch(`${GMAIL_API_URL}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
      cache: "no-store",
    });

  let response = await send();
  if (response.status === 401) {
    const refreshed = await refreshAndStoreAccessToken(current);
    current = refreshed.connection;
    accessToken = refreshed.accessToken;
    response = await send();
  }

  if (response.status === 401) {
    await prisma.gmailConnection.update({
      where: { id: current.id },
      data: { status: "NEEDS_REAUTH", lastError: "Google rejected the refresh token" },
    });
  }
  return response;
}

async function gmailJson<T>(connectionId: string, path: string, init?: RequestInit) {
  const response = await gmailFetch(connectionId, path, init);
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    const error = new Error(data.error ?? `Gmail API request failed (${response.status})`);
    return { response, data: null, error };
  }
  return { response, data, error: null };
}

export async function registerGmailWatch(connectionId: string) {
  const config = getGmailWebhookConfig();
  const { data, error } = await gmailJson<{ historyId?: string; expiration?: string }>(
    connectionId,
    "/watch",
    {
      method: "POST",
      body: JSON.stringify({ topicName: config.topicName, labelIds: ["INBOX"] }),
    },
  );
  if (error) throw error;

  await prisma.gmailConnection.update({
    where: { id: connectionId },
    data: {
      historyId: data?.historyId,
      watchExpiration: data?.expiration ? new Date(Number(data.expiration)) : null,
      watchTopic: config.topicName,
      lastSyncAt: new Date(),
    },
  });
  return data;
}

export async function listGmailHistory(
  connectionId: string,
  startHistoryId: string,
  pageToken?: string,
) {
  const params = new URLSearchParams({
    startHistoryId,
    historyTypes: "messageAdded",
    maxResults: "100",
  });
  if (pageToken) params.set("pageToken", pageToken);
  const { response, data, error } = await gmailJson<GmailHistoryResponse>(
    connectionId,
    `/history?${params.toString()}`,
  );
  return { response, data, error };
}

export async function listRecentGmailMessages(connectionId: string, pageToken?: string) {
  const params = new URLSearchParams({ maxResults: "100", q: "newer_than:30d" });
  if (pageToken) params.set("pageToken", pageToken);
  const { data, error } = await gmailJson<{
    messages?: Array<{ id: string }>;
    nextPageToken?: string;
    historyId?: string;
  }>(connectionId, `/messages?${params.toString()}`);
  if (error) throw error;
  return data;
}

export async function getGmailMessageMetadata(connectionId: string, messageId: string) {
  const params = new URLSearchParams({ format: "metadata" });
  params.append("metadataHeaders", "From");
  params.append("metadataHeaders", "Subject");
  params.append("metadataHeaders", "Date");
  const { data, error } = await gmailJson<GmailMessageResponse>(
    connectionId,
    `/messages/${encodeURIComponent(messageId)}?${params.toString()}`,
  );
  if (error) throw error;
  return data;
}

export async function getGmailMessageFull(connectionId: string, messageId: string) {
  const { data, error } = await gmailJson<GmailMessageResponse>(
    connectionId,
    `/messages/${encodeURIComponent(messageId)}?format=full`,
  );
  if (error) throw error;
  return data;
}

export function headerValue(headers: GmailHeader[] | undefined, name: string) {
  return headers?.find((header) => header.name?.toLowerCase() === name.toLowerCase())?.value ?? null;
}

function decodeBase64Url(value: string) {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

function stripHtml(value: string) {
  return value
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function extractMessageText(payload: GmailPayload | undefined) {
  if (!payload) return "";
  let htmlFallback = "";

  function walk(part: GmailPayload): string | null {
    const data = part.body?.data;
    if (part.mimeType === "text/plain" && data) return decodeBase64Url(data);
    if (part.mimeType === "text/html" && data) {
      htmlFallback = stripHtml(decodeBase64Url(data));
    }
    for (const child of part.parts ?? []) {
      const found = walk(child);
      if (found) return found;
    }
    return null;
  }

  return walk(payload) ?? htmlFallback;
}

export function compareHistoryId(a: string | null | undefined, b: string | null | undefined) {
  if (!a) return -1;
  if (!b) return 1;
  try {
    if (BigInt(a) > BigInt(b)) return 1;
    if (BigInt(a) < BigInt(b)) return -1;
    return 0;
  } catch {
    return a.localeCompare(b);
  }
}
