// Single list of persisted motor measurement fields.
// Used by the motor page (form <-> record) and backup validation, so a new metric is added in one place.

// Non-negative numeric measurements.
const MEASURED_FIELDS = [
  "unloadedRpm", "unloadedPeakRpm", "loadedRpm", "loadedPeakRpm", "heavyRpm", "heavyPeakRpm",
  "current", "peakCurrent", "loadedCurrent", "loadedPeakCurrent", "heavyCurrent", "heavyPeakCurrent",
  // 10Hz sample stability (max deviation from local median) per stage
  "jitterRpm", "jitterCurrent", "loadedJitterRpm", "loadedJitterCurrent", "heavyJitterRpm", "heavyJitterCurrent",
  "testVoltage", "vibrationG", "coastSeconds",
  // Firmware-only physical exam metrics
  "pulseSpreadRpm", // max-min of 4 pulse peaks (⚡ pulse exam)
  "revJitterRpm",   // per-revolution RPM jitter (1us optical periods)
  "magnetKe",       // zero-current back-EMF constant, mV/kRPM
];

// Signed numeric measurements (12s warm-up drift).
const SIGNED_FIELDS = ["driftRpm", "driftCurrent"];

const ALL_FIELDS = MEASURED_FIELDS.concat(SIGNED_FIELDS);

function blankMeasurements() {
  return Object.fromEntries(ALL_FIELDS.map((key) => [key, ""]));
}

function measurementsToForm(motor = {}) {
  return Object.fromEntries(ALL_FIELDS.map((key) => [key, motor[key] == null ? "" : String(motor[key])]));
}

// Parse form strings -> { values: {field: number|null}, invalid: field|null }
function parseMeasurements(form = {}) {
  const values = {};
  for (const key of ALL_FIELDS) {
    const raw = form[key];
    if (raw === "" || raw == null) {
      values[key] = null;
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || (n < 0 && !SIGNED_FIELDS.includes(key))) return { values, invalid: key };
    values[key] = n;
  }
  return { values, invalid: null };
}

module.exports = { MEASURED_FIELDS, SIGNED_FIELDS, ALL_FIELDS, blankMeasurements, measurementsToForm, parseMeasurements };
