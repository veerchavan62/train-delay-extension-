# RailFlow Advisor 🚂

RailFlow Advisor is a premium, lightweight, and performant Google Chrome extension designed to bring train punctuality insights directly onto the **IRCTC booking interface**. Instead of switching tabs and searching elsewhere, see delay risks and historical statistics inline as you plan your journey.

---

## 🌟 Features

- **Inline Badges on IRCTC:** Automatically scans the IRCTC booking results page and inserts clear delay indicators (`🟢 Low Risk`, `🟡 Medium Risk`, `🔴 High Risk`, or `⚪ No Data`) right next to train names.
- **Detailed Popup Stats:** Clicking on any badge reveals an interactive, dark-mode styling card detailing:
  - **Route On-Time %**: The realistic punctuality rate across all intermediate stations on the route.
  - **Route Average & Peak Delay**: The typical and maximum delays you can expect.
  - **Station-wise Delay Breakdown**: Live delay profiles for the top 5 key route stations.
  - **Reliability Bar**: An overall health score for the train.
- **Quick Lookup Popup**: Access a search console from your browser's toolbar to lookup any 5-digit Indian Railways train number instantly.
- **Optimized Caching**: Stores historical delay data locally for 24 hours to reduce network requests, bypass limits, and ensure instantaneous page loads.

---

## 🛠️ How It Works

1. **Content Script Injection (`content.js`)**:
   - Injected into all `https://www.irctc.co.in/*` pages.
   - Utilizes a `MutationObserver` to dynamically scan search results. It extracts 5-digit train numbers (e.g., `12301`, `12951`) using refined regular expressions that filter out price tags and noise.
   - Injects a shadow DOM element containing the badge button and popover panel to isolate extension styles from IRCTC styles.

2. **Background Worker Processing (`background.js`)**:
   - Handles network requests to bypass CORS restrictions.
   - Queries `runningstatus.in/history/{trainNumber}` to retrieve HTML raw history data.
   - **Regex Parsing**: Since Chrome Extension manifest v3 service workers do not support DOM APIs (like `DOMParser` or document selectors), `background.js` parses the raw HTML using highly optimized regular expression patterns.
   - Calculates the average, peak, and station-wise delays, and assigns a risk level:
     - **Low Risk**: Avg delay $\le$ 10 mins.
     - **Medium Risk**: Avg delay $\le$ 30 mins.
     - **High Risk**: Avg delay > 30 mins.

3. **Storage & Rate Limiting**:
   - Implements local cache via `chrome.storage.local` with a Time-To-Live (TTL) of 24 hours.
   - Protects target services with a concurrency-safe rate limiter (minimum 1.2s delay between consecutive non-cached fetches).

---

## 📥 How to Install

Follow these steps to load RailFlow Advisor into Google Chrome:

1. **Download/Clone the Files**:
   - Download this `extension` directory to your local machine.

2. **Open Extensions Management Page**:
   - In Google Chrome, navigate to `chrome://extensions/` by typing it into your address bar and pressing Enter.

3. **Enable Developer Mode**:
   - Toggle the **Developer mode** switch in the top-right corner of the page to **ON**.

4. **Load the Unpacked Extension**:
   - Click the **Load unpacked** button in the top-left corner of the screen.
   - Select the `extension` folder (the one containing `manifest.json`, `background.js`, `content.js`, etc.) from your files.

5. **Pin the Extension (Optional)**:
   - Click the jigsaw puzzle icon 🧩 in your Chrome toolbar, find **RailFlow Advisor**, and click the pin icon to keep it visible.

---

## 📁 File Structure

```yaml
extension/
├── manifest.json       # Extension configuration & MV3 permissions
├── background.js       # Background service worker (API fetches, caching, regex parser)
├── content.js          # IRCTC page scraper & inline badge injector
├── content.css         # Styling for the inline elements
├── popup.html          # Quick lookup toolbar view
├── popup.js            # Lookup form logic
├── popup.css           # Premium styling for the toolbar popup
├── README.md           # This document
└── icons/              # Extension assets
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

---

## 🔒 Permissions & Privacy

RailFlow Advisor respects your privacy:
- `storage`: Required only to cache train delay histories on your local machine.
- `activeTab`: Used to query if the current tab is an IRCTC page to reflect status inside the quick lookup.
- `host_permissions` for `https://runningstatus.in/*`: Used exclusively to fetch historical train delay tables. No personal data or credentials are read, stored, or transmitted.
