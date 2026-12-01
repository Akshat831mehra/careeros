"use strict";

const baseInput = document.getElementById("base-url");
const tokenInput = document.getElementById("token");
const autoInput = document.getElementById("auto-capture");
const statusBox = document.getElementById("status");
const saveButton = document.getElementById("save");
const testButton = document.getElementById("test");

function setStatus(message, error = false) {
  statusBox.textContent = message;
  statusBox.classList.toggle("error", error);
}

function normalizeBase(value) {
  const url = new URL(String(value || "").trim());
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Use an http or https CareerOS URL.");
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}`;
}

function sendMessage(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => resolve(response || { ok: false, error: "No extension response." }));
  });
}

async function load() {
  const config = await new Promise((resolve) =>
    chrome.storage.sync.get(
      { careerosUrl: "http://localhost:3000", token: "", autoCapture: true },
      resolve,
    ),
  );
  baseInput.value = config.careerosUrl;
  tokenInput.value = config.token;
  autoInput.checked = config.autoCapture !== false;

  const status = await sendMessage({ type: "careeros:status" });
  if (!status.ok) {
    setStatus("Could not load extension status.", true);
  } else if (!status.configured) {
    setStatus("Add your capture token to begin.");
  } else if (!status.permission) {
    setStatus(`Save again to allow access to ${status.origin}.`, true);
  } else {
    setStatus(`Ready: ${status.baseUrl} (token ${status.tokenPreview}).`);
  }
}

async function save({ requestPermission = true } = {}) {
  let base;
  try {
    base = normalizeBase(baseInput.value);
  } catch (error) {
    setStatus(error?.message || "Enter a valid CareerOS URL.", true);
    throw error;
  }

  const token = tokenInput.value.trim();
  if (!token) {
    setStatus("Paste the capture token from Job Radar.", true);
    throw new Error("Missing token");
  }

  if (requestPermission) {
    const granted = await new Promise((resolve) => chrome.permissions.request({ origins: [new URL(base).origin] }, resolve));
    if (!granted) {
      setStatus(`Chrome blocked access to ${new URL(base).origin}. Allow it and save again.`, true);
      throw new Error("Permission denied");
    }
  }

  await new Promise((resolve) =>
    chrome.storage.sync.set({ careerosUrl: base, token, autoCapture: autoInput.checked }, resolve),
  );
  setStatus(`Saved. CareerOS: ${base}`);
  return base;
}

saveButton.addEventListener("click", async () => {
  try {
    await save();
  } catch {
    // setStatus already explains the problem.
  }
});

testButton.addEventListener("click", async () => {
  try {
    await save();
    setStatus("Testing connection…");
    const result = await sendMessage({ type: "careeros:test" });
    setStatus(result.ok ? result.message : result.error, !result.ok);
  } catch {
    // setStatus already explains the problem.
  }
});

load();
