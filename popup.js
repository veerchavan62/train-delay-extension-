/**
 * RailFlow Advisor — Popup Script
 * Handles manual train lookup and cache management.
 */

document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("lookup-form");
  const input = document.getElementById("train-input");
  const searchBtn = document.getElementById("search-btn");
  const loader = document.getElementById("loader");
  const errorBox = document.getElementById("error-box");
  const errorMsg = document.getElementById("error-msg");
  const result = document.getElementById("result");
  const clearCacheBtn = document.getElementById("clear-cache-btn");
  const statusText = document.getElementById("status-text");
  const statusDot = document.querySelector(".status-dot");

  // Check if we're on IRCTC
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const url = tabs[0]?.url || "";
    if (url.includes("irctc.co.in")) {
      statusText.textContent = "Active on IRCTC";
      statusDot.className = "status-dot active";
    } else {
      statusText.textContent = "Not on IRCTC — use Quick Lookup";
      statusDot.className = "status-dot inactive";
    }
  });

  // Form submit
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const trainNumber = input.value.trim();

    if (!trainNumber || !/^\d{5}$/.test(trainNumber)) {
      showError("Please enter a valid 5-digit train number.");
      return;
    }

    hideError();
    hideResult();
    showLoader();

    try {
      const response = await chrome.runtime.sendMessage({
        action: "getTrainDelay",
        trainNumber: trainNumber
      });

      if (response && response.success) {
        showResult(response.data, response.fromCache);
      } else {
        showError(response?.error || "Could not fetch data for this train.");
      }
    } catch (err) {
      showError("Failed to communicate with extension: " + err.message);
    } finally {
      hideLoader();
    }
  });

  // Clear cache
  clearCacheBtn.addEventListener("click", async () => {
    try {
      await chrome.runtime.sendMessage({ action: "clearCache" });
      clearCacheBtn.textContent = "✓ Cache Cleared";
      clearCacheBtn.style.color = "#10B981";
      setTimeout(() => {
        clearCacheBtn.innerHTML = `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="23 4 23 10 17 10"></polyline>
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
          </svg>
          Clear Cache
        `;
        clearCacheBtn.style.color = "";
      }, 2000);
    } catch (err) {
      showError("Failed to clear cache.");
    }
  });

  // UI helpers
  function showLoader() {
    loader.classList.remove("hidden");
    searchBtn.disabled = true;
  }

  function hideLoader() {
    loader.classList.add("hidden");
    searchBtn.disabled = false;
  }

  function showError(msg) {
    errorMsg.textContent = msg;
    errorBox.classList.remove("hidden");
  }

  function hideError() {
    errorBox.classList.add("hidden");
  }

  function hideResult() {
    result.classList.add("hidden");
  }

  function showResult(data) {
    // Train name and number
    document.getElementById("result-name").textContent = data.trainName;
    document.getElementById("result-trainno").textContent = `#${data.trainNumber}`;

    // Risk badge
    const badge = document.getElementById("result-risk-badge");
    const riskLabels = {
      low: "🟢 Low Risk",
      medium: "🟡 Medium",
      high: "🔴 High Risk",
      unknown: "⚪ Unknown"
    };
    badge.textContent = riskLabels[data.riskLevel] || riskLabels.unknown;
    badge.className = `risk-badge risk-${data.riskLevel}`;

    // Stats
    document.getElementById("stat-ontime").textContent = `${data.onTimePercent}%`;
    document.getElementById("stat-avgdelay").textContent = `${data.routeAvgDelay || data.avgDelay}m`;
    document.getElementById("stat-late").textContent = `${data.maxStationDelay || data.avgDelay}m`;
    document.getElementById("stat-runs").textContent = data.totalRuns;

    // Reliability bar
    const fill = document.getElementById("reliability-fill");
    const label = document.getElementById("reliability-label");
    const riskColors = { low: "#10B981", medium: "#F59E0B", high: "#EF4444", unknown: "#9CA3AF" };
    
    fill.style.width = `${data.reliabilityScore}%`;
    fill.style.background = riskColors[data.riskLevel] || riskColors.unknown;
    label.textContent = `Reliability: ${data.reliabilityScore}%`;

    result.classList.remove("hidden");
  }
});
