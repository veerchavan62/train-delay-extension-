/**
 * RailFlow Advisor — Content Script
 * Injects delay risk badges into IRCTC train search results.
 */

(function () {
  "use strict";

  const BADGE_CLASS = "railflow-badge";
  const PROCESSED_ATTR = "data-railflow-done";
  const RISK_CONFIG = {
    low: { emoji: "🟢", label: "Low Delay Risk", color: "#10B981" },
    medium: { emoji: "🟡", label: "Medium Risk", color: "#F59E0B" },
    high: { emoji: "🔴", label: "High Risk", color: "#EF4444" },
    unknown: { emoji: "⚪", label: "No Data", color: "#9CA3AF" }
  };

  function scanPage() {
    const body = document.body;
    if (!body) return;

    // IRCTC format: "TRAIN NAME (12345)" or plain 5-digit train numbers
    const allEls = body.querySelectorAll("*");
    let foundCount = 0;

    allEls.forEach(el => {
      if (el.hasAttribute(PROCESSED_ATTR)) return;
      if (el.closest(`.${BADGE_CLASS}`)) return;
      if (el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.tagName === "LINK") return;

      const text = el.textContent || "";
      // Rejection threshold increased to 1000 to prevent missing train headers
      if (text.length > 1000) return;

      let trainNo = null;
      const parenMatch = text.match(/\((\d{5})\)/);
      if (parenMatch) {
        trainNo = parenMatch[1];
      } else {
        // Fallback: 5-digit train number starting with standard Indian train digits
        const plainMatch = text.match(/\b([01259]\d{4})\b/);
        if (plainMatch) {
          // Avoid matching common price tags (e.g. ₹ 12000)
          const index = text.indexOf(plainMatch[1]);
          const before = text.substring(Math.max(0, index - 5), index);
          if (!before.includes("₹") && !before.toLowerCase().includes("rs") && !before.includes("inr")) {
            trainNo = plainMatch[1];
          }
        }
      }
      if (!trainNo) return;

      // Make sure this element is the SMALLEST one containing the number
      const children = el.querySelectorAll("*");
      let childHasIt = false;
      for (const child of children) {
        if (child.textContent && (child.textContent.includes(`(${trainNo})`) || child.textContent.includes(trainNo))) {
          childHasIt = true;
          break;
        }
      }
      if (childHasIt) return; // A child element has it — skip, we'll process the child

      // Check if this element already has a badge injected right after it
      if (el.nextElementSibling && el.nextElementSibling.classList.contains(BADGE_CLASS)) {
        el.setAttribute(PROCESSED_ATTR, "1");
        return;
      }

      el.setAttribute(PROCESSED_ATTR, "1");
      injectBadge(el, trainNo);
      foundCount++;
    });

    if (foundCount > 0) {
      console.log(`🚂 RailFlow: Injected ${foundCount} new badges in this scan`);
    }
  }

  function injectBadge(targetEl, trainNumber) {
    const host = document.createElement("span");
    host.className = BADGE_CLASS;
    host.style.cssText = "display:inline-flex;align-items:center;margin-left:6px;position:relative;z-index:9999;vertical-align:middle;cursor:pointer;";

    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = getStyles();
    shadow.appendChild(style);

    const badge = document.createElement("button");
    badge.className = "rf-badge rf-loading";
    badge.innerHTML = `<span class="e">⏳</span><span class="t">Loading...</span>`;
    shadow.appendChild(badge);

    const panel = document.createElement("div");
    panel.className = "rf-panel rf-hidden";
    shadow.appendChild(panel);

    badge.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); panel.classList.toggle("rf-hidden"); });
    document.addEventListener("click", () => panel.classList.add("rf-hidden"));

    targetEl.after(host);
    fetchAndUpdate(trainNumber, badge, panel);
  }

  async function fetchAndUpdate(trainNumber, badge, panel) {
    try {
      const response = await chrome.runtime.sendMessage({ action: "getTrainDelay", trainNumber });

      if (response && response.success && response.data) {
        const d = response.data;
        const risk = RISK_CONFIG[d.riskLevel] || RISK_CONFIG.unknown;

        badge.className = `rf-badge rf-${d.riskLevel}`;
        badge.title = `${d.trainName}: ${risk.label}`;

        // Show route avg delay or peak delay
        let delayText = "";
        if (d.routeAvgDelay > 0) {
          delayText = `${d.routeAvgDelay}m avg`;
        } else if (d.maxStationDelay > 0) {
          delayText = `Up to ${d.maxStationDelay}m late`;
        } else if (d.avgDelay > 0) {
          delayText = `${d.avgDelay}m delay`;
        } else {
          delayText = "On Time";
        }

        badge.innerHTML = `<span class="e">${risk.emoji}</span><span class="t">${delayText}</span>`;

        panel.innerHTML = `
          <div class="hd">
            <div><div class="nm">${d.trainName}</div><div class="no">#${d.trainNumber}</div></div>
            <div class="rp rp-${d.riskLevel}">${risk.label}</div>
          </div>
          <div class="gr">
            <div class="cl" title="Realistic On-Time Percentage across all stations on the route.">
              <div class="vl" style="color:#10B981">${d.onTimePercent}% <span style="font-size:10px;vertical-align:super;color:#9ca3af;cursor:help">ⓘ</span></div>
              <div class="lb">Route On-Time</div>
            </div>
            <div class="cl"><div class="vl" style="color:#F59E0B">${d.routeAvgDelay || d.avgDelay}m</div><div class="lb">Route Avg</div></div>
            <div class="cl"><div class="vl" style="color:#EF4444">${d.maxStationDelay || d.avgDelay}m</div><div class="lb">Peak Delay</div></div>
            <div class="cl"><div class="vl" style="color:#0EA5E9">${d.totalRuns}</div><div class="lb">Runs</div></div>
          </div>
          ${d.stationDelays && d.stationDelays.length > 0 ? `
          <div class="sd">
            <div class="sd-title">Station-wise Delay</div>
            ${d.stationDelays.slice(0, 5).map(s => `
              <div class="sr">
                <span class="sn">${s.name}</span>
                <span class="sv" style="color:${s.delay > 15 ? '#EF4444' : s.delay > 5 ? '#F59E0B' : '#10B981'}">${s.delay > 0 ? '+' + s.delay + 'm' : 'On time'}</span>
              </div>
            `).join("")}
          </div>` : ""}
          <div class="br"><div class="brb"><div class="brf" style="width:${d.reliabilityScore}%;background:${risk.color}"></div></div><span class="brl">Reliability: ${d.reliabilityScore}%</span></div>
          <div class="ft"><span>runningstatus.in</span><span>${response.fromCache ? "📦 cached" : "🔄 fresh"}</span></div>
        `;
      } else {
        // Show "No Data" badge for trains without history
        badge.className = "rf-badge rf-unknown";
        badge.title = "No delay history available";
        badge.innerHTML = `<span class="e">⚪</span><span class="t">No data</span>`;
        panel.innerHTML = `
          <div class="hd"><div class="nm">No History Available</div></div>
          <div class="err">${response?.error || "This train may be a special/seasonal service with no tracking data."}</div>
          <div class="ft"><span>Try runningstatus.in</span></div>
        `;
      }
    } catch (err) {
      badge.className = "rf-badge rf-unknown";
      badge.innerHTML = `<span class="e">⚪</span><span class="t">No data</span>`;
    }
  }

  function getStyles() {
    return `
      *{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
      .rf-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:12px;font-size:11px;font-weight:600;cursor:pointer;border:1px solid #e5e7eb;transition:all .2s;line-height:1.4;white-space:nowrap;vertical-align:middle;outline:none}
      .rf-badge:hover{transform:translateY(-1px);box-shadow:0 2px 6px rgba(0,0,0,.1)}
      .e{font-size:11px}.t{letter-spacing:.2px}
      .rf-low{background:#ecfdf5;border-color:#a7f3d0;color:#047857}
      .rf-medium{background:#fffbeb;border-color:#fde68a;color:#b45309}
      .rf-high{background:#fef2f2;border-color:#fecaca;color:#dc2626}
      .rf-loading{background:#f3f4f6;border-color:#e5e7eb;color:#6b7280}
      .rf-unknown{background:#f9fafb;border-color:#e5e7eb;color:#9ca3af}
      .rf-panel{position:absolute;top:calc(100% + 6px);left:0;width:280px;background:#0f172a;border:1px solid rgba(255,255,255,.1);border-radius:12px;color:#f3f4f6;z-index:99999;box-shadow:0 16px 48px rgba(0,0,0,.4);overflow:hidden;animation:rfIn .2s ease-out}
      .rf-hidden{display:none!important}
      .hd{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-bottom:1px solid rgba(255,255,255,.06);gap:8px}
      .nm{font-size:12px;font-weight:700;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .no{font-size:10px;color:#0ea5e9;font-weight:600}
      .rp{font-size:9px;font-weight:700;padding:3px 8px;border-radius:10px;text-transform:uppercase;letter-spacing:.5px;white-space:nowrap}
      .rp-low{background:rgba(16,185,129,.15);color:#34d399}
      .rp-medium{background:rgba(245,158,11,.15);color:#fbbf24}
      .rp-high{background:rgba(239,68,68,.15);color:#fca5a5}
      .rp-unknown{background:rgba(156,163,175,.15);color:#9ca3af}
      .gr{display:grid;grid-template-columns:1fr 1fr;gap:1px;background:rgba(255,255,255,.04)}
      .cl{background:rgba(15,23,42,.6);padding:8px;text-align:center}
      .vl{font-size:16px;font-weight:800;line-height:1.2}
      .lb{font-size:8px;font-weight:600;text-transform:uppercase;letter-spacing:.5px;color:#9ca3af;margin-top:2px}
      .sd{padding:8px 12px;border-top:1px solid rgba(255,255,255,.04)}
      .sd-title{font-size:8px;font-weight:700;text-transform:uppercase;letter-spacing:.8px;color:#6b7280;margin-bottom:4px}
      .sr{display:flex;justify-content:space-between;padding:2px 0;font-size:10px}
      .sn{color:#9ca3af}.sv{font-weight:700}
      .br{padding:8px 12px;display:flex;flex-direction:column;gap:3px}
      .brb{height:4px;background:rgba(255,255,255,.06);border-radius:2px;overflow:hidden}
      .brf{height:100%;border-radius:2px;transition:width .6s ease}
      .brl{font-size:9px;font-weight:600;color:#6b7280}
      .ft{display:flex;justify-content:space-between;padding:6px 12px;font-size:8px;color:rgba(156,163,175,.4);border-top:1px solid rgba(255,255,255,.04)}
      .err{padding:12px;text-align:center;color:#9ca3af;font-size:10px;line-height:1.4}
      @keyframes rfIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:translateY(0)}}
    `;
  }

  function start() {
    setTimeout(scanPage, 2500);
    const observer = new MutationObserver((muts) => {
      let ok = false;
      for (const m of muts) { for (const n of m.addedNodes) { if (n.nodeType === 1 && !n.classList?.contains(BADGE_CLASS)) { ok = true; break; } } if (ok) break; }
      if (ok) { clearTimeout(window._rfT); window._rfT = setTimeout(scanPage, 2000); }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    console.log("🚂 RailFlow Advisor active on IRCTC");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(start, 1000));
  else setTimeout(start, 1000);
})();
