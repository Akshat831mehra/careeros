const DEFAULTS = {
  careerosUrl: "http://localhost:3000",
  token: "",
  autoCapture: true,
};

const SUPPORTED_HOSTS = [
  "linkedin.com",
  "naukri.com",
  "indeed.com",
  "indeed.co.in",
  "instahyre.com",
  "cutshort.io",
  "hirist.com",
  "hirist.tech",
  "wellfound.com",
  "angellist.com",
];

function getConfig() {
  return new Promise((resolve) => chrome.storage.sync.get(DEFAULTS, resolve));
}

function hasPermission(origin) {
  return new Promise((resolve) => chrome.permissions.contains({ origins: [origin] }, (granted) => resolve(Boolean(granted))));
}

function notify(title, message) {
  try {
    chrome.notifications.create({
      type: "basic",
      iconUrl: chrome.runtime.getURL("icon-128.png"),
      title,
      message,
    });
  } catch {
    // Notifications are best-effort.
  }
}

function normalizeBase(value) {
  const url = new URL(String(value || "").trim());
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Use an http or https CareerOS URL.");
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}`;
}

async function configForRequest() {
  const config = await getConfig();
  if (!config.token?.trim()) throw new Error("Add your CareerOS capture token in the extension options.");
  let base;
  try {
    base = normalizeBase(config.careerosUrl);
  } catch (error) {
    throw new Error(error?.message || "Enter a valid CareerOS URL.");
  }
  const origin = new URL(base).origin;
  if (!(await hasPermission(origin))) {
    throw new Error(`Allow this extension to access ${origin} in the options page.`);
  }
  return { base, token: config.token.trim(), config };
}

async function parseResponse(response) {
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return data;
}

async function ingestJob({ job, auto }) {
  try {
    const { base, token } = await configForRequest();
    const payload = {
      source: job.source || "OTHER",
      kind: "APPLIED",
      jobs: [
        {
          ...job,
          appliedAt: job.appliedAt || new Date().toISOString(),
        },
      ],
    };
    const response = await fetch(`${base}/api/jobs/ingest`, {
      method: "POST",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await parseResponse(response);
    if (!response.ok) {
      const error = data?.error || `CareerOS returned ${response.status}.`;
      if (auto) notify("CareerOS capture failed", error);
      return { ok: false, error };
    }

    const result = {
      ok: true,
      created: data?.created ?? 0,
      updated: data?.updated ?? 0,
      message: `Saved ${data?.created ?? 0} new and ${data?.updated ?? 0} updated application(s).`,
    };
    await chrome.storage.local.set({ lastCapture: result });
    if (auto) notify("CareerOS capture saved", `${job.title} — ${result.message}`);
    return result;
  } catch (error) {
    const message = error?.message || "Could not save the job.";
    if (auto) notify("CareerOS capture failed", message);
    return { ok: false, error: message };
  }
}

async function status() {
  const config = await getConfig();
  let configured = false;
  let origin = "";
  let permission = false;
  try {
    origin = new URL(normalizeBase(config.careerosUrl)).origin;
    configured = Boolean(config.token?.trim());
    permission = configured && (await hasPermission(origin));
  } catch {
    configured = false;
  }
  return {
    ok: true,
    configured,
    permission,
    autoCapture: config.autoCapture !== false,
    baseUrl: config.careerosUrl,
    origin,
    tokenPreview: config.token ? `${config.token.slice(0, 6)}…${config.token.slice(-4)}` : "",
  };
}

async function testConnection() {
  try {
    const { base, token } = await configForRequest();
    const response = await fetch(`${base}/api/jobs/ingest`, {
      method: "POST",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: "{}",
    });
    const data = await parseResponse(response);
    if (response.status === 401) return { ok: false, error: "The capture token is invalid or expired. Copy a fresh one from Job Radar." };
    if (response.ok || response.status === 400) return { ok: true, message: `Connected to ${base}. Token accepted.` };
    return { ok: false, error: data?.error || `CareerOS returned ${response.status}.` };
  } catch (error) {
    return { ok: false, error: error?.message || "Could not reach CareerOS." };
  }
}

function supportedUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    return SUPPORTED_HOSTS.some((supported) => host === supported || host.endsWith(`.${supported}`));
  } catch {
    return false;
  }
}

async function captureCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !supportedUrl(tab.url || "")) {
    return { ok: false, error: "Open a LinkedIn, Naukri, Indeed, Instahyre, Cutshort, Hirist or Wellfound job page first." };
  }

  let response = null;
  try {
    response = await chrome.tabs.sendMessage(tab.id, { type: "careeros:get-job" });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    try {
      response = await chrome.tabs.sendMessage(tab.id, { type: "careeros:get-job" });
    } catch (error) {
      return { ok: false, error: error?.message || "Could not read this job page." };
    }
  }

  if (!response?.ok) return response || { ok: false, error: "Could not read this job page." };
  return ingestJob({ job: response.job, auto: false });
}

chrome.runtime.onInstalled.addListener(() => {
  getConfig().then((config) => {
    if (!config.token) chrome.runtime.openOptionsPage();
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handler = async () => {
    switch (message?.type) {
      case "careeros:ingest-job":
        return ingestJob(message);
      case "careeros:capture-current":
        return captureCurrentTab();
      case "careeros:test":
        return testConnection();
      case "careeros:status":
        return status();
      default:
        return { ok: false, error: "Unknown CareerOS extension message." };
    }
  };

  handler().then(sendResponse).catch((error) => {
    sendResponse({ ok: false, error: error?.message || "Unexpected extension error." });
  });
  return true;
});
