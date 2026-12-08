(function attachModel(root) {
  'use strict';

  const QUBITS = 4;
  const STATES = 1 << QUBITS;
  const FIXED_BLOCK = 220000;
  const SIGNAL_FRACTION = 0.75;
  const SIGNAL_INTENSITY = 0.55;
  const DECOY_INTENSITY = 0.12;

  function randomSource(seed) {
    let state = seed >>> 0;
    return function next() {
      state = (state + 0x6D2B79F5) >>> 0;
      let sample = Math.imul(state ^ (state >>> 15), state | 1);
      sample ^= sample + Math.imul(sample ^ (sample >>> 7), sample | 61);
      return ((sample ^ (sample >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(value, lower, upper) {
    return Math.max(lower, Math.min(upper, value));
  }

  function normal(random) {
    return Math.sqrt(-2 * Math.log(Math.max(1e-12, random()))) * Math.cos(2 * Math.PI * random());
  }

  function approximateCount(trials, probability, random) {
    const expected = trials * probability;
    const deviation = Math.sqrt(expected * (1 - probability));
    return clamp(Math.round(expected + deviation * normal(random)), 0, trials);
  }

  function binaryEntropy(p) {
    if (p <= 0 || p >= 1) return 0;
    return -p * Math.log2(p) - (1 - p) * Math.log2(1 - p);
  }

  function makeBlock(lossDb, opticalError, random) {
    const transmittance = 10 ** (-lossDb / 10);
    const dark = 0.000025;
    const signalPulses = Math.round(FIXED_BLOCK * SIGNAL_FRACTION);
    const decoyPulses = FIXED_BLOCK - signalPulses;
    const signalGain = 1 - Math.exp(-SIGNAL_INTENSITY * transmittance);
    const decoyGain = 1 - Math.exp(-DECOY_INTENSITY * transmittance);
    const signal = approximateCount(signalPulses, signalGain + dark, random);
    const decoy = approximateCount(decoyPulses, decoyGain + dark, random);
    const signalError = (opticalError * signalGain + 0.5 * dark) / (signalGain + dark);
    const decoyError = (opticalError * decoyGain + 0.5 * dark) / (decoyGain + dark);
    const signalErrors = approximateCount(signal, signalError, random);
    const decoyErrors = approximateCount(decoy, decoyError, random);
    const qber = (signalErrors + decoyErrors + 0.5) / (signal + decoy + 1);
    // Illustrative key-availability margin, not a finite-key security formula.
    // The entropy term penalizes errors, and fixed/sqrt(n) terms model block overhead.
    const signedProxy = (signal + 0.5 * decoy) * (1 - 2.2 * binaryEntropy(qber)) - 415 - 6.5 * Math.sqrt(signal);
    return { counts: { signal, decoy, signalErrors, decoyErrors }, qber, margin: signedProxy };
  }

  function makeRun(horizon, stressed, random) {
    const baseLoss = 13.2 + 6.6 * random();
    const baseError = 0.019 + 0.023 * random();
    const onset = Math.floor(horizon * (0.28 + 0.28 * random()));
    const shape = Math.floor(3 * random());
    const lossRate = [0.39 + 0.24 * random(), 0.015 + 0.11 * random(), 0.2 + 0.21 * random()][shape];
    const errorRate = [0.0003 + 0.0011 * random(), 0.0034 + 0.0027 * random(), 0.0015 + 0.002 * random()][shape];
    const drift = 0.043 * (random() - 0.5);
    const phase = 2 * Math.PI * random();
    const blocks = [];
    let shortTerm = 0;
    for (let i = -1; i <= horizon; i++) {
      shortTerm = 0.60 * shortTerm + 0.09 * normal(random);
      const progression = stressed ? Math.max(0, i - onset + 1) : 0;
      const lossDb = baseLoss + drift * i + 0.22 * Math.sin(0.43 * i + phase) + shortTerm + progression * lossRate;
      const opticalError = clamp(baseError + 0.0017 * Math.sin(0.34 * i + phase) + 0.00125 * normal(random) + progression * errorRate, 0.003, 0.22);
      blocks.push(makeBlock(lossDb, opticalError, random));
    }

    const run = [];
    for (let i = 1; i <= horizon; i++) {
      const previous = blocks[i - 1];
      const current = blocks[i];
      const next = blocks[i + 1];
      const features = [
        clamp(-current.margin / 850, -1, 1),
        clamp((current.qber - 0.041) / 0.072, -1, 1),
        clamp((previous.margin - current.margin) / 340, -1, 1),
        clamp(Math.log((previous.counts.signal + 1) / (current.counts.signal + 1)) / 0.48, -1, 1),
      ];
      run.push({
        block: i,
        features,
        failure: next.margin <= 0,
        nextMargin: next.margin,
        qber: current.qber,
        margin: current.margin,
        counts: current.counts,
      });
    }
    return run;
  }

  function runs({ seed, count, horizon, mode = 'normal' }) {
    if (!['normal', 'stress'].includes(mode)) throw new RangeError('Unknown run mode.');
    if (!Number.isInteger(count) || count < 0 || !Number.isInteger(horizon) || horizon < 1) {
      throw new RangeError('Run count must be non-negative and horizon must be positive.');
    }
    const random = randomSource(seed);
    const result = [];
    while (result.length < count) {
      const run = makeRun(horizon, mode === 'stress', random);
      if (mode === 'stress' || run.every((point) => !point.failure && point.margin > 0)) result.push(run);
    }
    return result;
  }

  function rotateY(state, qubit, angle) {
    const mask = 1 << qubit;
    const cos = Math.cos(angle / 2);
    const sin = Math.sin(angle / 2);
    for (let index = 0; index < STATES; index++) {
      if (index & mask) continue;
      const pair = index | mask;
      const a = state[index];
      const b = state[pair];
      state[index] = cos * a - sin * b;
      state[pair] = sin * a + cos * b;
    }
  }

  function controlledX(state, control, target) {
    const controlMask = 1 << control;
    const targetMask = 1 << target;
    for (let index = 0; index < STATES; index++) {
      if (!(index & controlMask) || (index & targetMask)) continue;
      const pair = index | targetMask;
      const amplitude = state[index];
      state[index] = state[pair];
      state[pair] = amplitude;
    }
  }

  function readoutProbability(features, weights) {
    const state = new Float64Array(STATES);
    state[0] = 1;
    for (let qubit = 0; qubit < QUBITS; qubit++) {
      const bias = qubit === 0 ? Math.PI / 2 : 0;
      const scale = qubit === 0 ? 1.20 : 0.78;
      rotateY(state, qubit, bias + scale * features[qubit] + weights[qubit]);
    }
    controlledX(state, 0, 1);
    controlledX(state, 2, 3);
    controlledX(state, 3, 0);
    for (let qubit = 0; qubit < QUBITS; qubit++) {
      rotateY(state, qubit, 0.20 * features[qubit] + weights[QUBITS + qubit]);
    }
    controlledX(state, 1, 2);
    controlledX(state, 2, 0);
    let probability = 0;
    for (let index = 1; index < STATES; index += 2) probability += state[index] ** 2;
    return clamp(probability, 0, 1);
  }

  function logistic(features, weights) {
    let logit = weights[0];
    for (let i = 0; i < QUBITS; i++) logit += features[i] * weights[i + 1];
    return 1 / (1 + Math.exp(-logit));
  }

  function prepare(seed = 2401) {
    const normalRuns = runs({ seed: seed ^ 0x4d9c10f1, count: 22, horizon: 24 });
    const stressRuns = runs({ seed: seed ^ 0x8f73ab2e, count: 50, horizon: 24, mode: 'stress' });
    const random = randomSource(seed ^ 0xdf26c308);
    const allPoints = normalRuns.concat(stressRuns).flat();
    const healthy = allPoints.filter((point) => !point.failure);
    const failing = allPoints.filter((point) => point.failure);
    const quantumWeights = new Float64Array(2 * QUBITS);
    const classicalWeights = new Float64Array(QUBITS + 1);
    const firstMoment = new Float64Array(quantumWeights.length);
    const secondMoment = new Float64Array(quantumWeights.length);
    for (let i = 0; i < quantumWeights.length; i++) quantumWeights[i] = 0.24 * (random() - 0.5);
    const iterations = 95;
    const batchSize = 30;
    for (let iteration = 1; iteration <= iterations; iteration++) {
      const quantumGradient = new Float64Array(quantumWeights.length);
      const classicalGradient = new Float64Array(classicalWeights.length);
      for (let example = 0; example < batchSize; example++) {
        const target = example % 2;
        const pool = target ? failing : healthy;
        const { features } = pool[Math.floor(random() * pool.length)];
        const p = readoutProbability(features, quantumWeights);
        for (let weight = 0; weight < quantumWeights.length; weight++) {
          const base = quantumWeights[weight];
          quantumWeights[weight] = base + Math.PI / 2;
          const plus = readoutProbability(features, quantumWeights);
          quantumWeights[weight] = base - Math.PI / 2;
          const minus = readoutProbability(features, quantumWeights);
          quantumWeights[weight] = base;
          quantumGradient[weight] += (p - target) * (plus - minus);
        }
        const residual = logistic(features, classicalWeights) - target;
        classicalGradient[0] += residual;
        for (let feature = 0; feature < QUBITS; feature++) classicalGradient[feature + 1] += residual * features[feature];
      }
      for (let weight = 0; weight < quantumWeights.length; weight++) {
        const gradient = quantumGradient[weight] / batchSize;
        firstMoment[weight] = 0.90 * firstMoment[weight] + 0.10 * gradient;
        secondMoment[weight] = 0.999 * secondMoment[weight] + 0.001 * gradient * gradient;
        const mean = firstMoment[weight] / (1 - 0.90 ** iteration);
        const square = secondMoment[weight] / (1 - 0.999 ** iteration);
        quantumWeights[weight] -= 0.044 * mean / (Math.sqrt(square) + 1e-8);
      }
      for (let weight = 0; weight < classicalWeights.length; weight++) {
        classicalWeights[weight] -= 0.32 * classicalGradient[weight] / batchSize;
      }
    }
    return {
      quantum: (features) => readoutProbability(features, quantumWeights),
      classical: (features) => logistic(features, classicalWeights),
      runs,
      model: {
        qubits: QUBITS,
        features: ['Key margin', 'Bit error rate', 'Margin change', 'Detection change'],
        parameterizedGates: quantumWeights.length,
        quantumWeights: [...quantumWeights],
        classicalWeights: [...classicalWeights],
        trainingExamples: allPoints.length,
        trainingFailureExamples: failing.length,
        seed,
      },
    };
  }

  const QKDModel = { prepare, runs, readoutProbability, randomSource };
  if (typeof module !== 'undefined' && module.exports) module.exports = QKDModel;
  if (root) root.QKDModel = QKDModel;
}(typeof globalThis === 'undefined' ? this : globalThis));
