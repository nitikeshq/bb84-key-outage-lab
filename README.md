---
title: BB84 Key Outage Lab
emoji: 🔬
colorFrom: blue
colorTo: green
sdk: static
app_file: index.html
pinned: false
short_description: Four-qubit model with a provable false-alarm bound
---

# BB84 Key Outage Lab

**Nitikesh Pattanayak**  
Qwegle Technologies Private Limited

A browser simulation of one-block-ahead warnings for a BB84-inspired quantum key distribution link. It compares a four-qubit circuit with drift-adjusted and unadjusted thresholds against a classical logistic-regression baseline. [Open the public demo](https://qwegle-bb84-key-outage-lab.singleinlet16.chatgpt.site/) · [Read the research paper](bb84-research-paper.pdf)

## Get the source

```bash
git clone https://github.com/nitikeshq/bb84-key-outage-lab.git
cd bb84-key-outage-lab
```

## Run the demo offline

Open `index.html` in a browser with JavaScript enabled. Set the false-alarm budget and readout drift, then select **Run experiment**. Open **Advanced settings** to change the number of measurements used per forecast or the random seed. Use **Export JSON** to save the results from that run.

The browser trains both models from the selected seed, then freezes them before calibration and testing. It runs the quantum circuit in a 16-amplitude statevector simulator. The simulation runs entirely in the browser.

## Reproduce the benchmark

From this folder, use Node.js 18 or later. The runner uses only built-in Node.js modules and fixed benchmark settings.

```bash
node benchmark.js > benchmark-results.json
```

The JSON includes the browser's default run, all 60 benchmark runs, aggregate results for 0, 4, and 8 percentage points of drift, and paired differences across 20 seeds. Rates are fractions. The output also records the settings and SHA-256 hashes of the experiment source files.

## Read the results

- **False alarms** report the share of nominal runs with at least one alert over 24 forecasts.
- **First outages caught** count stress runs that start healthy, later cross the outage threshold, and receive an alert immediately before their first zero-key block. The denominator is all stress runs that start healthy and later fail.
- **Any-failure recall** in the JSON can count an alert immediately before any failed block, including a later block in an outage. The JSON also includes first-observed-failure recall, which can include runs that were already failing at entry.

The simulator generates synthetic signal and decoy counts and uses a proxy for key availability. A block is labeled as an outage when that proxy is nonpositive. Readout drift changes how the quantum classifier's measurements are recorded. The simulated BB84 link conditions vary separately. The paper's false-alarm guarantee assumes a fixed trained model, exchangeable nominal runs, and known bounds on readout drift. The simulation evaluates the forecasting method under those assumptions. [Decoy-state BB84 finite-key analysis](https://quantum-journal.org/papers/q-2026-03-23-2037/)

## Project files

| File | Purpose |
| --- | --- |
| `index.html`, `styles.css` | Browser demo |
| `model.js` | Synthetic telemetry, four-qubit circuit, and classical baseline |
| `experiment.js` | Calibration, simulated readout, alerts, and metrics |
| `benchmark.js` | Reproducible benchmark runner |
| `benchmark-results.json` | Default run, seeded replications, and paired results |
| `bb84-research-paper.pdf` | Theorem, assumptions, and research results |
| `paper/` | Editable LaTeX and the benchmark figure |

To rebuild the preprint with Tectonic, run `cd paper && tectonic bb84-research-paper.tex`.

For an optional hybrid TLS check, run `python3 pq-https-check.py HOSTNAME` against a server you manage. The checker accepts a hostname or IP and needs an OpenSSL build that supports certificate-verified TLS 1.3 with `X25519MLKEM768`. [OpenSSL 3.5 release notes](https://openssl-library.org/news/openssl-3.5-notes/)
