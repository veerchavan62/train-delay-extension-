/**
 * RailFlow Advisor — Background Service Worker
 * Fetches train delay history from runningstatus.in, parses with regex, caches results.
 * NOTE: Service workers have NO DOM APIs (no DOMParser), so we use regex parsing.
 */

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const RATE_LIMIT_MS = 1200; // 1.2s between requests
let lastFetchTime = 0;

// Listen for messages from content script or popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "getTrainDelay") {
    handleGetTrainDelay(request.trainNumber).then(sendResponse);
    return true; // keep channel open for async response
  }

  if (request.action === "clearCache") {
    chrome.storage.local.clear(() => {
      sendResponse({ success: true });
    });
    return true;
  }
});

let nextAvailableFetchTime = 0;

/**
 * Main handler: checks cache first, then fetches from runningstatus.in
 */
async function handleGetTrainDelay(trainNumber) {
  const cacheKey = `train_${trainNumber}`;

  // Check cache
  try {
    const cached = await chromeStorageGet(cacheKey);
    if (cached && cached.timestamp && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
      return { success: true, data: cached.data, fromCache: true };
    }
  } catch (e) {
    // Cache miss or error — proceed to fetch
  }

  // Rate limiting (concurrency-safe)
  const now = Date.now();
  let waitTime = 0;
  if (nextAvailableFetchTime < now) {
    nextAvailableFetchTime = now;
  }
  waitTime = nextAvailableFetchTime - now;
  nextAvailableFetchTime += RATE_LIMIT_MS;

  if (waitTime > 0) {
    await sleep(waitTime);
  }

  // Fetch from runningstatus.in — try lastmonth first, then thisyear as fallback
  try {
    // URLs to try in order
    const urls = [
      `https://runningstatus.in/history/${trainNumber}`,
      `https://runningstatus.in/history/${trainNumber}/thisyear`
    ];

    for (const url of urls) {
      const response = await fetch(url, {
        headers: {
          "Accept": "text/html,application/xhtml+xml",
          "Accept-Language": "en-US,en;q=0.9"
        }
      });

      if (!response.ok) continue;

      const html = await response.text();

      // Check if page says "No history data found" or rate limited
      if (html.includes("No history data found") || html.includes("403 Forbidden") || html.includes("Access Denied")) {
        console.log(`RailFlow: No data at ${url}, trying next...`);
        // We do not need extra manual rate limits here since we enforce it at the top of the function
        continue;
      }

      const data = parseTrainHistoryRegex(html, trainNumber);
      if (data) {
        await chromeStorageSet(cacheKey, { data, timestamp: Date.now() });
        return { success: true, data, fromCache: false };
      }
    }

    return { success: false, error: "No delay history found for this train" };
  } catch (err) {
    console.error("RailFlow fetch error:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Parse the runningstatus.in HTML using REGEX only (no DOM APIs in service workers).
 *
 * Target HTML structure (from the page):
 *
 * Header card h1:  "12301 — Rajdhani Express"
 *
 * 3-column stats in header:
 *   <div class="col-4 ...">  On Time  →  100%  →  26 runs  </div>
 *   <div class="col-4 ...">  Avg Delay  →  0 min  →  Max: 0 min  </div>
 *   <div class="col-4 ...">  Late  →  0%  →  0 runs  </div>
 *
 * Stat cards:
 *   On Time: 100%
 *   Late Runs: 0%
 *   Avg Delay: 0 min
 *   Total Runs: 26 runs
 *
 * Reliability circle:
 *   <span style="...">100%</span>
 */
function parseTrainHistoryRegex(html, trainNumber) {
  try {
    // Check if we got a valid page (not a 404 or error page)
    if (!html || html.length < 1000) return null;
    if (html.includes("Page Not Found") || html.includes("404")) return null;

    // --- Extract train name ---
    // Pattern: <h1...> 12301 — Rajdhani Express </h1>
    let trainName = "Unknown Train";
    const h1Match = html.match(/<h1[^>]*>\s*([\s\S]*?)\s*<\/h1>/i);
    if (h1Match) {
      // Clean HTML tags and entities from h1 content
      let h1Text = h1Match[1].replace(/<[^>]+>/g, "").replace(/&mdash;|&ndash;/g, "—").replace(/&amp;/g, "&").trim();
      const nameMatch = h1Text.match(/\d+\s*[—–\-]\s*(.+)/);
      if (nameMatch) {
        trainName = nameMatch[1].trim();
      }
    }

    // --- Extract stats from the 3-column header row ---
    // These are inside: <div class="row text-center g-0 bg-white bg-opacity-10 ...">
    //   Each col-4 has: label, fw-bold value, badge
    let onTimePercent = null;
    let avgDelay = null;
    let latePercent = null;

    // Find the header stats section
    const headerStatsMatch = html.match(/bg-white\s+bg-opacity-10\s+rounded-3[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/i);
    if (headerStatsMatch) {
      const statsBlock = headerStatsMatch[0];

      // Find all col-4 blocks
      const colBlocks = statsBlock.match(/<div\s+class="col-4[^"]*"[\s\S]*?<\/div>\s*<\/div>/gi);
      if (colBlocks && colBlocks.length >= 3) {
        // Column 0: On Time
        const onTimeMatch = colBlocks[0].match(/fw-bold[^>]*>\s*(\d+)%?\s*</i);
        if (onTimeMatch) onTimePercent = parseInt(onTimeMatch[1]);

        // Column 1: Avg Delay
        const avgMatch = colBlocks[1].match(/fw-bold[^>]*>\s*(\d+)\s*/i);
        if (avgMatch) avgDelay = parseInt(avgMatch[1]);

        // Column 2: Late
        const lateMatch = colBlocks[2].match(/fw-bold[^>]*>\s*(\d+)%?\s*</i);
        if (lateMatch) latePercent = parseInt(lateMatch[1]);
      }
    }

    // --- Fallback: Extract from stat cards ---
    // Pattern: "On Time" → h4 with number
    if (onTimePercent === null) {
      const onTimeFallback = html.match(/On\s*Time[\s\S]{0,200}?<h4[^>]*>\s*(\d+)/i);
      if (onTimeFallback) onTimePercent = parseInt(onTimeFallback[1]);
    }

    if (avgDelay === null) {
      const avgFallback = html.match(/Avg\s*Delay[\s\S]{0,200}?<h4[^>]*>\s*(\d+)/i);
      if (avgFallback) avgDelay = parseInt(avgFallback[1]);
    }

    if (latePercent === null) {
      const lateFallback = html.match(/Late\s*(?:Runs)?[\s\S]{0,200}?<h4[^>]*>\s*(\d+)/i);
      if (lateFallback) latePercent = parseInt(lateFallback[1]);
    }

    // --- Extract total runs ---
    let totalRuns = null;
    const runsMatch = html.match(/Total\s*Runs[\s\S]{0,200}?<h4[^>]*>\s*(\d+)/i);
    if (runsMatch) totalRuns = parseInt(runsMatch[1]);

    // Fallback: from badge "26 records" or "26 runs"
    if (totalRuns === null) {
      const runsBadge = html.match(/(\d+)\s*<small[^>]*>\s*runs/i);
      if (runsBadge) totalRuns = parseInt(runsBadge[1]);
    }

    // --- Extract reliability score ---
    let reliabilityScore = null;
    // From the reliability circle: <span style="...font-weight:800...">100%</span>
    const reliMatch = html.match(/font-weight:\s*800[^>]*>\s*(\d+)%/i);
    if (reliMatch) reliabilityScore = parseInt(reliMatch[1]);

    // --- Parse Station-wise Delay Table (Table 0) ---
    let stationDelays = [];
    let routeAvgDelay = null;
    let maxStationDelay = null;

    const tableMatch = html.match(/<table[^>]*class="[^"]*table-hover[^"]*"[\s\S]*?<\/table>/i);
    if (tableMatch) {
      const tableHtml = tableMatch[0];
      const rowRegex = /<tr>[\s\S]*?<\/tr>/gi;
      const rows = tableHtml.match(rowRegex);
      if (rows) {
        let totalDelay = 0;
        let delayCount = 0;
        let maxDelay = 0;
        let onTimeCount = 0;
        let lateCount = 0;

        for (const row of rows) {
          if (row.includes("<th")) continue; // skip header

          // Extract station code (e.g. MMCT)
          const codeMatch = row.match(/\/history\/station\/([A-Z0-9]+)/i);
          if (!codeMatch) continue;
          const code = codeMatch[1].trim();

          // Extract station name
          const nameMatch = row.match(/<small class="text-muted">\s*([^<]+)\s*<\/small>/i);
          const name = nameMatch ? nameMatch[1].trim() : code;

          // Extract delay value
          const badgeMatch = row.match(/<span[^>]*badge[^>]*>\s*([^<]+)\s*<\/span>/i);
          if (badgeMatch) {
            const delayText = badgeMatch[1].trim();
            let delayMins = 0;
            if (delayText.toLowerCase() !== "on time") {
              const minMatch = delayText.match(/\+(\d+)/);
              if (minMatch) {
                delayMins = parseInt(minMatch[1]);
              }
            }

            if (delayMins > 0) {
              lateCount++;
            } else {
              onTimeCount++;
            }

            stationDelays.push({
              code,
              name: `${code} - ${name}`,
              delay: delayMins
            });

            totalDelay += delayMins;
            delayCount++;
            if (delayMins > maxDelay) {
              maxDelay = delayMins;
            }
          }
        }

        if (delayCount > 0) {
          routeAvgDelay = Math.round(totalDelay / delayCount);
          maxStationDelay = maxDelay;
          // compute a realistic on-time percent based on stations
          const realisticOnTime = Math.round((onTimeCount / delayCount) * 100);
          // if realistic is much lower than the official onTimePercent, override it
          if (onTimePercent === null || (realisticOnTime < onTimePercent)) {
            onTimePercent = realisticOnTime;
          }
        }
      }
    }

    // --- Determine risk level ---
    let riskLevel = "unknown";
    const riskAvg = routeAvgDelay ?? avgDelay;
    if (riskAvg !== null) {
      if (riskAvg <= 10) riskLevel = "low";
      else if (riskAvg <= 30) riskLevel = "medium";
      else riskLevel = "high";
    } else if (onTimePercent !== null) {
      if (onTimePercent >= 80) riskLevel = "low";
      else if (onTimePercent >= 50) riskLevel = "medium";
      else riskLevel = "high";
    }

    // If we couldn't extract ANY meaningful data, return null
    if (onTimePercent === null && avgDelay === null && latePercent === null && stationDelays.length === 0) {
      return null;
    }

    return {
      trainNumber,
      trainName,
      onTimePercent: onTimePercent ?? 0,
      avgDelay: avgDelay ?? 0,
      latePercent: latePercent ?? 0,
      totalRuns: totalRuns ?? 0,
      reliabilityScore: reliabilityScore ?? onTimePercent ?? 0,
      routeAvgDelay: routeAvgDelay ?? avgDelay ?? 0,
      maxStationDelay: maxStationDelay ?? avgDelay ?? 0,
      stationDelays,
      riskLevel
    };
  } catch (e) {
    console.error("RailFlow: Regex parse error", e);
    return null;
  }
}

// --- Utility helpers ---

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function chromeStorageGet(key) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get([key], result => {
      if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
      else resolve(result[key]);
    });
  });
}

function chromeStorageSet(key, value) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set({ [key]: value }, () => {
      if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
      else resolve();
    });
  });
}
