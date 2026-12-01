(() => {
  if (window.__careerosCaptureLoaded) return;
  window.__careerosCaptureLoaded = true;

  const PENDING_KEY = "careeros:pending-applied-job";
  const MAX_ARM_AGE_MS = 10 * 60 * 1000;

  const APPLY_CONTROL_PATTERNS = [
    /^apply(?:\s+now)?$/i,
    /^easy\s+apply$/i,
    /^submit\s+application$/i,
    /^send\s+application$/i,
    /^continue\s+to\s+apply$/i,
    /^apply\s+with\s+linkedin$/i,
    /^apply\s+on\s+company\s+website$/i,
    /apply\s+now/i,
    /easy\s+apply/i,
    /submit\s+application/i,
    /send\s+application/i,
  ];

  const SUCCESS_PATTERNS = [
    /\bapplication\s+(?:has\s+been\s+|was\s+|is\s+)?submitted\b/i,
    /\byour\s+application\s+(?:has\s+been\s+|was\s+|is\s+)?(?:submitted|sent|received)\b/i,
    /\bapplication\s+submitted\s+successfully\b/i,
    /\bapplied\s+successfully\b/i,
    /\byou(?:'ve|\s+have)\s+applied\b/i,
    /\bwe(?:'ve|\s+have)\s+received\s+your\s+application\b/i,
    /\bsubmitted\s+your\s+application\b/i,
    /\bapplication\s+complete\b/i,
  ];

  const SITE_NAMES = [
    "linkedin",
    "naukri",
    "indeed",
    "instahyre",
    "cutshort",
    "hirist",
    "wellfound",
    "angellist",
  ];

  const SELECTORS = {
    LINKEDIN: {
      title: [
        ".jobs-unified-top-card__job-title",
        ".job-details-jobs-unified-top-card__job-title",
        ".top-card-layout__title",
        "h1",
      ],
      company: [
        ".jobs-unified-top-card__company-name",
        ".job-details-jobs-unified-top-card__company-name",
        ".top-card-layout__second-subline a",
        ".base-search-card__subtitle",
        ".salary-subline-container + div a",
      ],
      location: [
        ".jobs-unified-top-card__primary-description",
        ".job-details-jobs-unified-top-card__primary-description",
        ".base-search-card__metadata",
      ],
      description: [".show-more-less-html__markup", ".jobs-description__content"],
      employmentType: [".jobs-unified-top-card__workplace-type", ".job-details-jobs-unified-top-card__workplace-type"],
    },
    NAUKRI: {
      title: ["h1.job-title", "h1", ".job-title", ".title"],
      company: [".companyName", ".job-company-name", ".company-name", "a[href*='/company/']"],
      location: [".location", ".job-location", "[class*='location']"],
      description: [".job-desc", ".job-description", "#jobDescription"],
      employmentType: ["[class*='employment']", "[class*='job-type']"],
    },
    INDEED: {
      title: ["[data-testid='jobsearch-JobInfoHeader-title']", "h1"],
      company: ["[data-testid='inlineHeader-companyName']", "[data-testid='job-company-name']", ".jobsearch-CompanyInfoContainer a"],
      location: ["[data-testid='inlineHeader-companyLocation']", "[data-testid='job-location']"],
      description: ["#jobDescriptionText", "[data-testid='jobsearch-JobComponent-description']"],
      employmentType: ["[data-testid='job-type']"],
    },
    INSTAHYRE: {
      title: ["h1", ".job-title"],
      company: [".company-name", ".company", "[class*='company']"],
      location: [".location", ".job-location"],
      description: [".job-description", ".description"],
      employmentType: ["[class*='employment']"],
    },
    CUTSHORT: {
      title: ["h1", ".job-title"],
      company: [".company-name", ".org-name", "[class*='company']"],
      location: [".location", "[class*='location']"],
      description: [".job-description", "[class*='description']"],
      employmentType: ["[class*='employment']"],
    },
    HIRIST: {
      title: ["h1", ".job-title"],
      company: [".company-name", ".company"],
      location: [".location"],
      description: [".job-desc", ".description"],
      employmentType: ["[class*='employment']"],
    },
    WELLFOUND: {
      title: ["h1", "[data-test='job-title']"],
      company: ["[data-test='company-name']", ".company-name", "a[href*='/company/']"],
      location: ["[data-test='location']", ".location"],
      description: ["[data-test='job-description']", ".job-description", ".description"],
      employmentType: ["[data-test='employment-type']"],
    },
    OTHER: {
      title: ["h1", "[itemprop='title']"],
      company: ["[itemprop='hiringOrganization']", ".company-name", ".company"],
      location: ["[itemprop='jobLocation']", ".location"],
      description: ["[itemprop='description']", ".job-description", ".description"],
      employmentType: ["[itemprop='employmentType']"],
    },
  };

  let armedAt = 0;
  let scanTimer = null;
  let capturedThisPage = false;

  function clean(value) {
    if (value == null) return "";
    if (Array.isArray(value)) return clean(value.filter(Boolean).join(" "));
    if (typeof value === "object") return clean(value.textContent || value.name || value.value || "");
    return String(value).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  }

  function firstText(selectors) {
    for (const selector of selectors) {
      try {
        const element = document.querySelector(selector);
        const value = clean(element && (element.innerText || element.textContent || element.getAttribute("aria-label")));
        if (value) return value;
      } catch {
        // Ignore invalid selectors.
      }
    }
    return "";
  }

  function metaContent(names) {
    for (const name of names) {
      const element = document.querySelector(`meta[property="${name}"], meta[name="${name}"]`);
      const value = clean(element && element.getAttribute("content"));
      if (value) return value;
    }
    return "";
  }

  function absoluteUrl(value) {
    if (!clean(value)) return "";
    try {
      return new URL(String(value), location.href).href;
    } catch {
      return "";
    }
  }

  function canonicalUrl() {
    return absoluteUrl(metaContent(["og:url"]) || document.querySelector("link[rel='canonical']")?.getAttribute("href") || location.href);
  }

  function sourceForHost(hostname = location.hostname) {
    const host = clean(hostname).toLowerCase().replace(/^www\./, "");
    if (host.includes("linkedin")) return "LINKEDIN";
    if (host.includes("naukri")) return "NAUKRI";
    if (host.includes("indeed")) return "INDEED";
    if (host.includes("instahyre")) return "INSTAHYRE";
    if (host.includes("cutshort")) return "CUTSHORT";
    if (host.includes("hirist")) return "HIRIST";
    if (host.includes("wellfound") || host.includes("angellist")) return "WELLFOUND";
    return "OTHER";
  }

  function stripSiteName(value) {
    let result = clean(value);
    for (const name of SITE_NAMES) {
      result = result.replace(new RegExp(`\\s*[|–—-]\\s*${name}\\b.*$`, "i"), "");
    }
    return clean(result);
  }

  function splitTitleAndCompany(value) {
    const text = stripSiteName(value);
    let match = text.match(/^(.{2,}?)\s+at\s+(.{2,})$/i);
    if (match) return { title: clean(match[1]), company: stripSiteName(match[2]) };
    match = text.match(/^(.{2,}?)\s+[-–—]\s+(.{2,})$/);
    if (match) return { title: clean(match[1]), company: stripSiteName(match[2]) };
    match = text.match(/^(.{2,}?)\s*[|]\s*(.{2,})$/);
    if (match) return { title: clean(match[1]), company: stripSiteName(match[2]) };
    return { title: text, company: "" };
  }

  function findJobPostings(value) {
    if (!value || typeof value !== "object") return [];
    if (Array.isArray(value)) return value.flatMap(findJobPostings);
    const types = Array.isArray(value["@type"]) ? value["@type"] : [value["@type"]];
    const found = types.some((type) => clean(type).toLowerCase() === "jobposting") ? [value] : [];
    const nested = Object.values(value).flatMap(findJobPostings);
    return [...found, ...nested];
  }

  function jsonLdJob() {
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const script of scripts) {
      try {
        const parsed = JSON.parse(script.textContent || "{}");
        const job = findJobPostings(parsed)[0];
        if (job) return job;
      } catch {
        // Ignore malformed structured data.
      }
    }
    return null;
  }

  function plainText(value) {
    if (!value) return "";
    const doc = new DOMParser().parseFromString(String(value), "text/html");
    return clean(doc.body.textContent || "");
  }

  function isoDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString();
  }

  function locationFromJsonLd(value) {
    const candidates = Array.isArray(value) ? value : [value];
    for (const candidate of candidates) {
      if (!candidate || typeof candidate !== "object") continue;
      const address = candidate.address || {};
      const text = clean(
        [address.addressLocality, address.addressRegion, address.addressCountry, candidate.name].filter(Boolean).join(", "),
      );
      if (text) return text;
    }
    return "";
  }

  function salaryFromJsonLd(value) {
    if (!value || typeof value !== "object") return "";
    const salary = value.baseSalary || value.salary || "";
    if (typeof salary === "string") return clean(salary);
    const min = salary.minValue?.value ?? salary.minValue;
    const max = salary.maxValue?.value ?? salary.maxValue;
    const currency = clean(salary.currency || salary.currencyCode);
    const unit = clean(salary.unitText);
    if (min == null && max == null) return clean(salary.text || "");
    const range = min != null && max != null && min !== max ? `${min}–${max}` : String(max ?? min);
    return clean(`${currency} ${range}${unit ? ` ${unit}` : ""}`);
  }

  function externalIdFromUrl() {
    try {
      const url = new URL(location.href);
      for (const key of ["jobId", "id", "jobPostingId", "jk", "vid", "job_id"]) {
        const value = url.searchParams.get(key);
        if (value) return value.slice(0, 200);
      }
      const match = url.pathname.match(/\/(\d{6,})(?:\D|$)/);
      return match ? match[1] : "";
    } catch {
      return "";
    }
  }

  function extractJob() {
    const source = sourceForHost();
    const selectors = SELECTORS[source] || SELECTORS.OTHER;
    const jsonLd = jsonLdJob();
    const fallback = splitTitleAndCompany(document.title || metaContent(["og:title", "twitter:title"]));

    const title =
      clean(jsonLd?.title) ||
      firstText(selectors.title) ||
      clean(metaContent(["og:title", "twitter:title"]).split(/\s+at\s+|\s+[-–—|]\s+/)[0]) ||
      fallback.title;

    let company =
      clean(jsonLd?.hiringOrganization?.name) ||
      firstText(selectors.company) ||
      clean(metaContent(["author", "og:site_name"])) ||
      fallback.company;

    if (SITE_NAMES.includes(clean(company).toLowerCase())) company = "";

    const location =
      locationFromJsonLd(jsonLd?.jobLocation) ||
      firstText(selectors.location) ||
      clean(new URL(location.href).searchParams.get("location"));

    const description = plainText(jsonLd?.description || firstText(selectors.description)).slice(0, 50_000);
    const employmentType =
      clean(Array.isArray(jsonLd?.employmentType) ? jsonLd.employmentType[0] : jsonLd?.employmentType) ||
      firstText(selectors.employmentType);

    return {
      source,
      externalId: clean(jsonLd?.identifier || jsonLd?.["@id"] || externalIdFromUrl()).slice(0, 200),
      url: canonicalUrl(),
      companyUrl: absoluteUrl(jsonLd?.hiringOrganization?.sameAs || jsonLd?.hiringOrganization?.url),
      title: clean(title).slice(0, 160),
      company: clean(company).slice(0, 120),
      location: clean(location).slice(0, 200),
      employmentType: clean(employmentType).slice(0, 100),
      postedAt: jsonLd?.datePosted ? isoDate(jsonLd.datePosted) : "",
      description,
      salaryText: salaryFromJsonLd(jsonLd).slice(0, 500),
    };
  }

  function rememberPending(job) {
    try {
      sessionStorage.setItem(PENDING_KEY, JSON.stringify(job));
    } catch {
      // Storage can be unavailable in strict contexts.
    }
  }

  function readPending() {
    try {
      return JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
    } catch {
      return null;
    }
  }

  function clearPending() {
    try {
      sessionStorage.removeItem(PENDING_KEY);
    } catch {
      // Ignore storage failures.
    }
  }

  function sendMessage(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          resolve(response || { ok: false, error: "CareerOS extension did not respond." });
        });
      } catch (error) {
        resolve({ ok: false, error: error?.message || "Could not reach CareerOS extension." });
      }
    });
  }

  function toast(message, ok = true) {
    const existing = document.getElementById("careeros-capture-toast");
    if (existing) existing.remove();
    const node = document.createElement("div");
    node.id = "careeros-capture-toast";
    node.textContent = message;
    node.setAttribute("role", "status");
    node.style.cssText = [
      "position:fixed",
      "right:16px",
      "bottom:16px",
      "z-index:2147483647",
      "max-width:320px",
      "padding:10px 14px",
      "border-radius:10px",
      "box-shadow:0 8px 30px rgba(0,0,0,.25)",
      `background:${ok ? "#0f766e" : "#9f1239"}`,
      "color:white",
      "font:13px/1.4 system-ui,sans-serif",
    ].join(";");
    (document.body || document.documentElement).appendChild(node);
    setTimeout(() => node.remove(), 6000);
  }

  async function ingest(job, auto) {
    if (!job || !clean(job.title) || !clean(job.company)) {
      const message = "CareerOS could not read the job title and company. Use the extension popup to capture it manually.";
      if (!auto) toast(message, false);
      return { ok: false, error: message };
    }

    const response = await sendMessage({
      type: "careeros:ingest-job",
      job: { ...job, appliedAt: new Date().toISOString() },
      auto,
    });

    if (response?.ok) {
      clearPending();
      if (auto) {
        toast(`CareerOS saved: ${job.title}`);
      }
    } else if (auto) {
      toast(`CareerOS capture failed: ${response?.error || "Unknown error"}`, false);
    }

    return response;
  }

  function isApplyControl(element) {
    if (!(element instanceof Element)) return false;
    const value = clean(
      element.getAttribute("aria-label") || element.getAttribute("title") || element.value || element.innerText || element.textContent,
    );
    const testId = clean(element.getAttribute("data-testid") || element.getAttribute("data-test") || "");
    return APPLY_CONTROL_PATTERNS.some((pattern) => pattern.test(value)) || /apply/i.test(testId);
  }

  function armCapture() {
    armedAt = Date.now();
    capturedThisPage = false;
    rememberPending(extractJob());
  }

  function detectSuccess() {
    if (capturedThisPage || !armedAt || Date.now() - armedAt > MAX_ARM_AGE_MS) return;
    const text = clean(document.body?.innerText || document.body?.textContent || "");
    if (!SUCCESS_PATTERNS.some((pattern) => pattern.test(text))) return;
    capturedThisPage = true;
    armedAt = 0;
    const current = extractJob();
    const pending = readPending();
    const job =
      clean(current.title) && clean(current.company) && current.url
        ? current
        : pending?.title && pending?.company
          ? pending
          : current;
    void ingest(job, true);
  }

  function scheduleSuccessCheck() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(detectSuccess, 300);
  }

  document.addEventListener(
    "click",
    (event) => {
      if (isApplyControl(event.target) || event.target?.closest?.("button, a, [role='button'], input[type='submit']") && isApplyControl(event.target.closest("button, a, [role='button'], input[type='submit']"))) {
        armCapture();
      }
    },
    true,
  );

  document.addEventListener(
    "submit",
    (event) => {
      if (isApplyControl(event.target) || firstTextFromElement(event.target, APPLY_CONTROL_PATTERNS)) armCapture();
    },
    true,
  );

  function firstTextFromElement(element, patterns) {
    if (!(element instanceof Element)) return false;
    const value = clean(element.innerText || element.textContent || "");
    return patterns.some((pattern) => pattern.test(value));
  }

  const observer = new MutationObserver(scheduleSuccessCheck);
  observer.observe(document.documentElement || document, { childList: true, subtree: true, characterData: true });
  setInterval(detectSuccess, 2000);
  scheduleSuccessCheck();

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "careeros:get-job") return undefined;
    const current = extractJob();
    const pending = readPending();
    const job = clean(current.title) && clean(current.company) ? current : pending;
    if (!job || !clean(job.title) || !clean(job.company)) {
      sendResponse({ ok: false, error: "Open a job page so CareerOS can read the title and company." });
    } else {
      sendResponse({ ok: true, job });
    }
    return undefined;
  });
})();
