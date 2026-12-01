"use strict";

const statusBox = document.getElementById("status");
const resultBox = document.getElementById("result");
const captureButton = document.getElementById("capture");
const radarButton = document.getElementById("radar");
const optionsButton = document.getElementById("options");

function sendMessage(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => resolve(response || { ok: false, error: "No extension response." }));
  });
}

function setResult(message, kind = "") {
  resultBox.textContent = message;
  resultBox.className = kind;
}

async function load() {
  const status = await sendMessage({ type: "careeros:status" });
  if (!status.ok) {
    statusBox.textContent = "Could not read extension settings.";
    return;
  }
  if (!status.configured) {
    statusBox.textContent = "Not configured. Add your CareerOS URL and token in settings.";
    captureButton.disabled = true;
  } else if (!status.permission) {
    statusBox.textContent = `Allow access to ${status.origin} in settings.`;
    captureButton.disabled = true;
  } else {
    statusBox.textContent = `Connected to ${status.baseUrl}${status.autoCapture ? " · auto capture on" : ""}.`;
  }
  radarButton.dataset.baseUrl = status.baseUrl || "http://localhost:3000";
}

captureButton.addEventListener("click", async () => {
  setResult("Capturing…");
  const result = await sendMessage({ type: "careeros:capture-current" });
  if (result.ok) {
    setResult(result.message, "success");
  } else {
    setResult(result.error || "Could not capture this job.", "error");
  }
});

radarButton.addEventListener("click", () => {
  const base = radarButton.dataset.baseUrl || "http://localhost:3000";
  chrome.tabs.create({ url: `${base.replace(/\/$/, "")}/jobs` });
});

optionsButton.addEventListener("click", () => chrome.runtime.openOptionsPage());

load();
