# CareerOS Job Capture extension

Chrome Manifest V3 extension that records jobs you apply to on job portals into CareerOS.

Supported portals: LinkedIn, Naukri, Indeed, Instahyre, Cutshort, Hirist, and Wellfound.

## Install

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked**.
4. Select this `extensions/careeros-capture` folder.

## Configure

1. Open CareerOS and go to **Job Radar**.
2. Copy the **Capture token**.
3. Open the extension’s **Settings** and paste:
   - **CareerOS URL** — for local desktop use `http://localhost:3000`; if you use the HTTPS tunnel, paste that exact URL.
   - **Capture token** — from Job Radar.
4. Click **Save settings** and allow the extension to access that CareerOS URL when Chrome asks.
5. Click **Test connection**.

## How capture works

- The content script reads job details from `JobPosting` JSON-LD first, then portal-specific DOM selectors, then the page title.
- It arms itself when you click an apply/submit control.
- It saves the job only after the page shows a confirmation such as “Application submitted”, “Your application was submitted”, or “Applied successfully”.
- The background service worker posts to `POST /api/jobs/ingest` with `kind: "APPLIED"` using your capture token.
- CareerOS deduplicates by external job ID and normalized posting URL, so repeating the flow will update the existing application instead of creating a duplicate.

If a portal does not show a clear confirmation message, use the extension popup’s **Capture current job** button after applying.

## Notes

- The token is stored in Chrome’s extension sync storage for this browser profile. Treat it like a password.
- Regenerating the token in CareerOS invalidates the extension until you paste the new one.
- The career site must be reachable from your desktop browser. If CareerOS is only running on another machine, use the HTTPS URL.
- This extension does not read LinkedIn/Naukri applied-job history. It captures the specific job page you apply to.
