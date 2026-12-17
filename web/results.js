/* Pure result helpers are shared by the UI and the Node regression checks. */
(() => {
  const fields = {
    overall_grade: "Overall grade",
    idle_p50_ms: "Idle p50 (ms)",
    download_mbps: "Download (Mbps)", upload_mbps: "Upload (Mbps)",
    download_inc_ms: "Download increase (ms)", upload_inc_ms: "Upload increase (ms)",
    bidir_inc_ms: "Both increase (ms)",
    bidir_download_mbps: "Both: download (Mbps)", bidir_upload_mbps: "Both: upload (Mbps)",
    download_loss_pct: "Download probe loss (%)", upload_loss_pct: "Upload probe loss (%)",
    bidir_loss_pct: "Both probe loss (%)", recovery_ms: "Recovery (ms)",
    download_udp_loss_pct: "Download UDP loss (%)", download_udp_jitter_ms: "Download UDP jitter (ms)",
    download_udp_rtt_p50_ms: "Download UDP rtt p50 (ms)", download_udp_rtt_p90_ms: "Download UDP rtt p90 (ms)",
    upload_udp_loss_pct: "Upload UDP loss (%)", upload_udp_jitter_ms: "Upload UDP jitter (ms)",
    upload_udp_rtt_p50_ms: "Upload UDP rtt p50 (ms)", upload_udp_rtt_p90_ms: "Upload UDP rtt p90 (ms)",
    bidir_udp_loss_pct: "Both UDP loss (%)", bidir_udp_jitter_ms: "Both UDP jitter (ms)",
    bidir_udp_rtt_p50_ms: "Both UDP rtt p50 (ms)", bidir_udp_rtt_p90_ms: "Both UDP rtt p90 (ms)",
  };
  // Hold the last complete interval until another fresh counter sample is available.
  function liveRate(startTime) {
    let previousTime = startTime, previousBytes = 0, mbps = NaN;
    return (bytes, now) => {
      if (!Number.isFinite(bytes) || !Number.isFinite(now) || now <= previousTime) return mbps;
      if (bytes < previousBytes) {
        previousBytes = bytes; previousTime = now; mbps = NaN;
      } else if (now - previousTime >= 1000) {
        mbps = (bytes - previousBytes) * 8 / (now - previousTime) / 1000;
        previousBytes = bytes; previousTime = now;
      }
      return mbps;
    };
  }
  // RFC 3550 smoothing applied to RTT differences, not RTP transit-time differences.
  function jitterMs(samples) {
    if (samples.length < 2) return NaN;
    let jitter = 0;
    for (let i = 1; i < samples.length; i++) {
      jitter += (Math.abs(samples[i] - samples[i - 1]) - jitter) / 16;
    }
    return jitter;
  }
  function quality(idle, loaded, down, up) {
    const reasons = [];
    if (idle.samples.length < 5 || loaded.samples.length < 5) reasons.push("fewer than 5 latency samples");
    if (loaded.loadErrors) reasons.push("load requests or byte accounting failed");
    if (down && !(loaded.downBytes > 0)) reasons.push("no download data received");
    if (up && !(loaded.upBytes > 0)) reasons.push("no upload data received");
    return reasons;
  }
  function recovery(stats, baseline, slack, need) {
    if (!Number.isFinite(baseline)) return NaN;
    let streak = 0;
    for (let i = 0; i < stats.recoverySamples.length; i++) {
      const value = stats.recoverySamples[i];
      streak = Number.isFinite(value) && value <= baseline + slack ? streak + 1 : 0;
      if (streak >= need) return stats.sampleTimes[i];
    }
    return NaN;
  }
  function csv(result) {
    const keys = Object.keys(result);
    const cell = value => {
      let s = value == null ? "" : Array.isArray(value) ? value.join("; ") : String(value);
      // Spreadsheet labels must remain text, even when they start with a formula.
      if (/^[=+@\-\t\r]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    return keys.map(cell).join(",") + "\r\n" + keys.map(k => cell(result[k])).join(",") + "\r\n";
  }
  function readHistory(text) {
    try {
      const rows = JSON.parse(text);
      if (!Array.isArray(rows)) return [];
      return rows.filter(r => r && r.version === 1 && typeof r.timestamp === "string" &&
        typeof r.label === "string" && r.label.length <= 80 &&
        typeof r.overall_grade === "string" &&
        Object.entries(r).every(([key, value]) => key === "quality_warnings"
          ? Array.isArray(value) && value.every(v => typeof v === "string")
          : value === null || typeof value === "string" || (typeof value === "number" && Number.isFinite(value))))
        .slice(-20);
    } catch (_) { return []; }
  }
  function calibrationStatus(speeds) {
    if (speeds.length < 2 || speeds.some(s => !Number.isFinite(s) || s <= 0)) return "unconfirmed";
    const previous = speeds[speeds.length - 2], last = speeds[speeds.length - 1];
    if (last > previous * 1.05) return "rising";
    if (last < previous * 0.8) return "unstable";
    return "plateau";
  }
  function saturationWarnings(status, measured, expected) {
    const warnings = [];
    if (status === "rising") warnings.push("Speed was still increasing during calibration.");
    else if (status === "unstable") warnings.push("Speed varied during calibration.");
    else if (status !== "plateau") warnings.push("Calibration did not reach a steady speed.");
    if (expected > 0 && measured < expected * 0.8) warnings.push("Measured speed was below 80% of your expected speed.");
    return warnings;
  }
  function summarize(runs) {
    const summary = {};
    const valid = runs.filter(r => ["A+", "A", "B", "C", "D", "F"].includes(r.overall_grade));
    for (const key of Object.keys(fields)) {
      if (key === "overall_grade") continue;
      const values = valid.map(r => r[key]).filter(Number.isFinite).sort((a, b) => a - b);
      if (!values.length) continue;
      const mid = Math.floor(values.length / 2);
      const median = values.length % 2 ? values[mid] : values[mid - 1] / 2 + values[mid] / 2;
      summary[key] = { count: values.length, median, min: values[0], max: values[values.length - 1], spread: values[values.length - 1] - values[0] };
    }
    return summary;
  }
  const GRADE_COLORS = { "A+": "#2ee6c5", "A": "#4ade80", "B": "#5b9dff", "C": "#fbbf24", "D": "#fb923c", "F": "#f87171", "—": "#334155" };
  function gradeColor(grade) { return GRADE_COLORS[grade] || GRADE_COLORS["—"]; }
  const GRADE_THRESHOLDS = [
    { grade: "A+", max: 5 },
    { grade: "A", max: 30 },
    { grade: "B", max: 60 },
    { grade: "C", max: 200 },
    { grade: "D", max: 400 },
    { grade: "F", max: Infinity },
  ];
  function gradeForIncrease(ms) {
    if (!(ms >= 0) || Number.isNaN(ms)) return "—";
    let idx = GRADE_THRESHOLDS.findIndex(t => ms < t.max);
    if (idx === -1) idx = GRADE_THRESHOLDS.length - 1;
    return GRADE_THRESHOLDS[idx].grade;
  }
  function ringPercent(increases) {
    const worst = increases.filter(v => Number.isFinite(v) && v >= 0).reduce((a, b) => Math.max(a, b), 0);
    return Math.min(100, (worst / 400) * 100);
  }
  function gradeInfo(increaseMs) {
    if (!Number.isFinite(increaseMs) || increaseMs < 0) {
      return { grade: "—", color: GRADE_COLORS["—"], nextGrade: null, marginMs: null, label: "—" };
    }
    let idx = GRADE_THRESHOLDS.findIndex(t => increaseMs < t.max);
    if (idx === -1) idx = GRADE_THRESHOLDS.length - 1;
    const cur = GRADE_THRESHOLDS[idx];
    if (cur.grade === "F") {
      const margin = increaseMs - 400;
      return { grade: "F", color: GRADE_COLORS["F"], nextGrade: null, marginMs: margin, label: margin.toFixed(1) + " ms over D" };
    }
    const next = GRADE_THRESHOLDS[idx + 1];
    const margin = cur.max - increaseMs;
    return { grade: cur.grade, color: GRADE_COLORS[cur.grade], nextGrade: next.grade, marginMs: margin, label: margin.toFixed(1) + " ms before " + next.grade };
  }
  const api = { jitterMs, liveRate, fields, quality, recovery, csv, readHistory, calibrationStatus, saturationWarnings, summarize, GRADE_COLORS, gradeColor, gradeForIncrease, ringPercent, gradeInfo };
  if (typeof module !== "undefined") module.exports = api;
  else globalThis.TestResults = api;
})();
