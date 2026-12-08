(function (root) {
  'use strict';

  const calibrationRuns = 299;
  const testRuns = 600;
  const stressRuns = 200;
  const horizon = 24;
  const referenceReadout = [0.02, 0.94];
  let cachedSeed;
  let cachedModel;

  function randomSource(seed) {
    let state = seed >>> 0 || 1;
    return function next() {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967296;
    };
  }

  function outcomeProbability(ideal, readout) {
    return (1 - ideal) * readout[0] + ideal * readout[1];
  }

  function minimumAdjustment(lower, upper) {
    return Math.max(0, ...lower.map((probability, bit) => (
      probability === 1 ? 0 : (upper[bit] - probability) / (1 - probability)
    )));
  }

  function threshold(maxima, alpha) {
    const total = maxima.length + 1;
    const rank = total - Math.floor(alpha * total);
    if (rank > maxima.length) return Infinity;
    return [...maxima].sort((a, b) => a - b)[rank - 1];
  }

  function highestScore(run, method) {
    return Math.max(...run.map((window) => window[method]));
  }

  function sampleCalibration(run, model, shots, adjustment, next) {
    return run.map((window) => {
      const probability = outcomeProbability(model.quantum(window.features), referenceReadout);
      let originalOnes = 0;
      let adjustedOnes = 0;
      for (let shot = 0; shot < shots; shot += 1) {
        const recordedOne = next() < probability;
        const relabeledOne = next() < adjustment;
        originalOnes += Number(recordedOne);
        adjustedOnes += Number(recordedOne || relabeledOne);
      }
      return {
        robust: adjustedOnes / shots,
        naive: originalOnes / shots,
        classical: model.classical(window.features),
      };
    });
  }

  function sampleDeployment(run, model, shots, drift, next) {
    // Readout bias can vary across runs and blocks, within fixed upper bounds.
    const initialDrift = next() * 0.25;
    const phase = next() * 2 * Math.PI;
    return run.map((window, index) => {
      const progress = (index + 1) / run.length;
      const change = drift * Math.min(1, initialDrift + 0.75 * progress + 0.12 * (1 + Math.sin(phase + index / 3)));
      const readout = [referenceReadout[0] + change, referenceReadout[1] + 0.04 * change];
      const probability = outcomeProbability(model.quantum(window.features), readout);
      let ones = 0;
      for (let shot = 0; shot < shots; shot += 1) ones += Number(next() < probability);
      return {
        block: index + 1,
        robust: ones / shots,
        naive: ones / shots,
        classical: model.classical(window.features),
        positiveProxy: window.margin > 0,
        failure: Boolean(window.failure),
      };
    });
  }

  function interval(successes, total) {
    if (!total) return null;
    const z = 1.96;
    const observed = successes / total;
    const denominator = 1 + (z * z) / total;
    const distance = z * Math.sqrt((observed * (1 - observed) + (z * z) / (4 * total)) / total);
    const center = observed + (z * z) / (2 * total);
    return [Math.max(0, (center - distance) / denominator), Math.min(1, (center + distance) / denominator)];
  }

  function assess(method, name, cutoff, nominal, failing, eligibleOnsets) {
    const falseAlarms = nominal.filter((run) => highestScore(run, method) > cutoff).length;
    const missed = failing.filter((run) => !run.some((window) => window.failure && window[method] > cutoff)).length;
    const caught = failing.length - missed;
    const detectsFirstFailure = (run) => run.find((window) => window.failure)[method] > cutoff;
    const firstFailuresCaught = failing.filter(detectsFirstFailure).length;
    const detectedOnsets = eligibleOnsets.filter(detectsFirstFailure).length;
    return {
      id: method,
      name,
      threshold: Number.isFinite(cutoff) ? cutoff : null,
      falseAlarmRate: falseAlarms / nominal.length,
      falseAlarmInterval: interval(falseAlarms, nominal.length),
      detectionRate: failing.length ? caught / failing.length : null,
      detectedRuns: caught,
      detectionInterval: interval(caught, failing.length),
      firstFailureDetectionRate: failing.length ? firstFailuresCaught / failing.length : null,
      detectedFirstFailures: firstFailuresCaught,
      firstFailureDetectionInterval: interval(firstFailuresCaught, failing.length),
      onsetDetectionRate: eligibleOnsets.length ? detectedOnsets / eligibleOnsets.length : null,
      detectedOnsets,
      onsetDetectionInterval: interval(detectedOnsets, eligibleOnsets.length),
      medianLead: caught ? 1 : null,
    };
  }

  function run({ alpha = 0.05, drift = 0.04, shots = 256, seed = 42 } = {}) {
    if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) throw new RangeError('Choose a false-alarm budget between 0 and 100%.');
    if (!Number.isFinite(drift) || drift < 0 || drift > 0.08) throw new RangeError('Choose a readout drift between 0 and 8 percentage points.');
    if (!Number.isInteger(shots) || shots < 1 || shots > 2048) throw new RangeError('Choose between 1 and 2,048 shots.');
    if (!Number.isInteger(seed)) throw new RangeError('Use an integer seed.');

    const modelSource = root.QKDModel || (typeof require === 'function' && require('./model.js'));
    if (!modelSource) throw new Error('The quantum model failed to load.');
    if (cachedSeed !== seed) {
      cachedModel = modelSource.prepare((seed + 10103) >>> 0);
      cachedSeed = seed;
    }
    const model = cachedModel;
    const upper = [referenceReadout[0] + drift, referenceReadout[1] + drift * 0.04];
    const adjustment = minimumAdjustment(referenceReadout, upper);
    const makeRuns = (offset, count, mode) => model.runs({ seed: (seed + offset) >>> 0, count, horizon, mode });
    const calibrationNoise = randomSource(seed + 98344861);
    const testNoise = randomSource(seed + 46193923);
    const stressNoise = randomSource(seed + 71297359);
    const calibration = makeRuns(98127, calibrationRuns, 'normal').map((history) => sampleCalibration(history, model, shots, adjustment, calibrationNoise));
    const nominal = makeRuns(54136, testRuns, 'normal').map((history) => sampleDeployment(history, model, shots, drift, testNoise));
    const stress = makeRuns(81231, stressRuns, 'stress').map((history) => sampleDeployment(history, model, shots, drift, stressNoise));
    const failing = stress.filter((history) => history.some((window) => window.failure));
    const eligibleOnsets = failing.filter((history) => history[0].positiveProxy);
    const methods = [['robust', 'Quantum · drift-adjusted'], ['naive', 'Quantum · unadjusted'], ['classical', 'Classical · logistic regression']];
    const rows = methods.map(([id, name]) => assess(id, name, threshold(calibration.map((history) => highestScore(history, id)), alpha), nominal, failing, eligibleOnsets));
    const cutoff = rows[0].threshold ?? Infinity;
    const caughtExamples = failing.map((history) => ({ history, first: history.find((window) => window.failure) }))
      .filter(({ first }) => first.robust > cutoff)
      .sort((a, b) => Math.abs(a.first.block - horizon / 2) - Math.abs(b.first.block - horizon / 2));
    const exampleRun = caughtExamples[0]?.history || failing[0] || stress[0];
    const firstFailure = exampleRun.find((window) => window.failure);
    return {
      alpha, drift, shots, seed, adjustment, calibrationRuns, testRuns, stressRuns, horizon,
      failingRuns: failing.length,
      eligibleOnsetRuns: eligibleOnsets.length,
      theoremBound: Math.floor((calibrationRuns + 1) * alpha) / (calibrationRuns + 1),
      model: model.model,
      rows,
      example: exampleRun.map((window) => ({ block: window.block, score: window.robust, failure: window.failure, alert: window.robust > cutoff })),
      exampleFailureBlock: firstFailure ? firstFailure.block + 1 : null,
    };
  }

  const api = { run, minimumAdjustment, threshold };
  root.QKDExperiment = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
}(typeof globalThis === 'object' ? globalThis : this));
