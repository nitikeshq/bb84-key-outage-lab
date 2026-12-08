#!/usr/bin/env node
'use strict';

const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const experiment = require('./experiment.js');

const ALPHA = 0.05;
const SHOTS = 256;
const EXAMPLE_SEED = 42;
const SEEDS = Array.from({ length: 20 }, (_, index) => 101 + index);
const DRIFTS = [0, 0.04, 0.08];
const METHODS = ['robust', 'naive', 'classical'];
const COMPARISONS = [['robust', 'naive'], ['robust', 'classical'], ['naive', 'classical']];
const RATES = ['falseAlarmRate', 'onsetDetectionRate', 'firstFailureDetectionRate', 'detectionRate'];
const STUDENT_T_95_DF_19 = 2.093024054;

function sourceHash(filename) {
  return createHash('sha256').update(readFileSync(path.join(__dirname, filename))).digest('hex');
}

function evaluate(seed, drift) {
  const { example, exampleFailureBlock, ...result } = experiment.run({ seed, drift, alpha: ALPHA, shots: SHOTS });
  const { rows, ...metadata } = result;
  return {
    ...metadata,
    rows: rows.map((row) => ({
      ...row,
      falseAlarmRuns: Math.round(row.falseAlarmRate * result.testRuns),
      failureRuns: result.failingRuns,
      eligibleOnsetRuns: result.eligibleOnsetRuns,
    })),
  };
}

function describe(values, clampRateInterval = false) {
  const n = values.length;
  const mean = values.reduce((sum, value) => sum + value, 0) / n;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1);
  const sd = Math.sqrt(variance);
  const distance = STUDENT_T_95_DF_19 * sd / Math.sqrt(n);
  const limits = [mean - distance, mean + distance];
  return {
    n,
    mean,
    seedSD: sd,
    approxT95: clampRateInterval ? [Math.max(0, limits[0]), Math.min(1, limits[1])] : limits,
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

function metricsFor(replications, method) {
  return replications.map((replication) => replication.rows.find((row) => row.id === method));
}

function summarize(replications, drift) {
  const atDrift = replications.filter((replication) => replication.drift === drift);
  const byMethod = Object.fromEntries(METHODS.map((method) => [method, metricsFor(atDrift, method)]));
  const methods = Object.fromEntries(METHODS.map((method) => [method, {
    ...Object.fromEntries([...RATES, 'threshold'].map((key) => [key, describe(byMethod[method].map((row) => row[key]), true)])),
    falseAlarmRuns: byMethod[method].reduce((sum, row) => sum + row.falseAlarmRuns, 0),
    detectedOnsets: byMethod[method].reduce((sum, row) => sum + row.detectedOnsets, 0),
    detectedFirstFailures: byMethod[method].reduce((sum, row) => sum + row.detectedFirstFailures, 0),
    detectedRuns: byMethod[method].reduce((sum, row) => sum + row.detectedRuns, 0),
  }]));
  const pairedDifferences = Object.fromEntries(COMPARISONS.map(([first, second]) => [`${first}Minus${second[0].toUpperCase()}${second.slice(1)}`,
    Object.fromEntries(RATES.map((rate) => [rate, describe(byMethod[first].map((row, index) => row[rate] - byMethod[second][index][rate]))])),
  ]));
  return {
    drift,
    adjustment: atDrift[0].adjustment,
    nominalRuns: atDrift.reduce((sum, result) => sum + result.testRuns, 0),
    stressRuns: atDrift.reduce((sum, result) => sum + result.stressRuns, 0),
    failureRuns: atDrift.reduce((sum, result) => sum + result.failingRuns, 0),
    eligibleOnsetRuns: atDrift.reduce((sum, result) => sum + result.eligibleOnsetRuns, 0),
    methods,
    pairedDifferences,
  };
}

const defaultRun = evaluate(EXAMPLE_SEED, 0.04);
const replications = SEEDS.flatMap((seed) => DRIFTS.map((drift) => evaluate(seed, drift)));
const result = {
  settings: {
    alpha: ALPHA,
    shots: SHOTS,
    seeds: SEEDS,
    drifts: DRIFTS,
    horizon: defaultRun.horizon,
    calibrationRunsPerSeed: defaultRun.calibrationRuns,
    nominalTestRunsPerSeed: defaultRun.testRuns,
    stressRunsPerSeed: defaultRun.stressRuns,
    defaultSeedOutsideAggregate: EXAMPLE_SEED,
    errorBars: 'Approximate two-sided 95% Student t intervals over the 20 seed-level values or paired differences. Level intervals are bounded to the unit interval. Methods and drift levels share underlying simulations within each seed.',
    onsetDetection: 'Primary metric. Eligible stress runs start with a positive current proxy and contain a nonpositive next-block proxy. Count once if an alert at the decision window immediately precedes the first nonpositive target block.',
    firstFailureDetection: 'Secondary metric. A stressed run with at least one next-block nonpositive proxy is counted once if an alert at the corresponding decision window immediately precedes its first observed nonpositive target block, even if the run starts with a nonpositive current proxy.',
    anyFailureDetection: 'Secondary metric. A stressed run with at least one next-block nonpositive proxy is counted once if any alert immediately precedes a nonpositive block, including later blocks of a failure episode.',
    falseAlarm: 'A nominal run is counted once if any block exceeds the method threshold. Nominal runs are selected to have an entirely positive proxy.',
    outputUnit: 'Rates and rate differences are fractions. Multiply by 100 to obtain percentage points.',
  },
  sourceSHA256: Object.fromEntries(['model.js', 'experiment.js', 'benchmark.js'].map((name) => [name, sourceHash(name)])),
  defaultRun,
  aggregate: DRIFTS.map((drift) => summarize(replications, drift)),
  replications,
};
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
