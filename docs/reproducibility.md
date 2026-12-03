# Reproducibility

Commands below run from the repository root on Linux or macOS. Each new output
directory must be absent before execution. Python 3.11 and Node.js 22 are the
reference command environments.
The recorded Storm Fabric run used Node.js 22.23.5 and Fabric peer 3.1.4 with the
research deployment patch. Runtime versions are experiment metadata, not evidence
of portability to every deployment. Dependency versions are locked with npm lockfiles.

## Recorded comparison and timing

```bash
python3 evaluation/reporting/summarize_comparison.py \
  --input results/comparison/profile_table.csv --out out/comparison-scope
python3 evaluation/reporting/check_timing.py results/timing
```

The derived table separates six package manipulations, their two context-omission
members, and five disclosure omissions. The two omissions are a subset, not an
additional denominator. N/E means outside the evaluated scope. Raw historical
tables and raw checker reports are unchanged.

Timing recomputation checks all four archived summary files against the raw
samples and validation bindings. Package file reads performed by the checker are
inside the verifier timer; block fetching, block-file loading, report writing,
network transactions, and tool re-execution are excluded. Replay and identity
extraction have separate measurements. Combined estimates are not observed
end-to-end latency. This command does not collect new timings.

## Plot and Caliper summary regeneration

```bash
python3 evaluation/reporting/figure3/plot_gambar3.py \
  results/figure3/input out/figure3
cmp out/figure3/gambar3_en.svg results/figure3/reference/gambar3_en.svg
cmp out/figure3/angka_gambar3a.csv results/figure3/reference/angka_gambar3a.csv
cmp out/figure3/angka_gambar3b.csv results/figure3/reference/angka_gambar3b.csv
python3 evaluation/reporting/caliper/tabel_s1.py \
  results/caliper/per_run_caliper_final.csv out/caliper-table
python3 evaluation/reporting/caliper/gambar5_final_en.py \
  results/caliper/per_run_caliper_final.csv out/caliper-figures
cmp out/caliper-table/tabel_s1_caliper_final.csv results/caliper/tabel_s1_caliper_final.csv
cmp out/caliper-figures/Fig4_final_EN.svg results/caliper/reference/Fig4_final_EN.svg
cmp out/caliper-figures/Fig5_final_EN.svg results/caliper/reference/Fig5_final_EN.svg
```

Figure 3 uses the Python standard library. Its inputs contain 24 replay snapshots,
37 assessments, and a 400-row block inventory; the plot selects the 374 campaign
transactions by `casePrefix`. The English SVG and both plot tables have exact
reference outputs. OLS JSON may differ in the last floating-point digits across
Python environments; the script checks the fitted coefficients and confidence
intervals against the pinned fit with numerical tolerances.

Figures 4 and 5 use the Python standard library and Liberation Sans font metrics.
`FIGKIT_FONT_DIR` can specify a directory containing the regular, bold, italic,
and bold-italic Liberation Sans font files. SVG and editable PPTX files are
produced together; the SVG files are the deterministic figure references.
Figure 4 shows mean latency and p95 per run for twelve profiles at 25 TPS.
Figure 5 shows four profiles at 30, 40, and 45 TPS, with the three-run mean
completion throughput. Font substitution or PDF conversion can alter appearance
without changing the measurements.

The Caliper dataset contains 75 runs: 36 writes at 25 TPS, 36 writes at higher
loads, and three reads. Summary cells use the arithmetic mean of three run-level
statistics, with their minimum and maximum. A mean of run-level p95 values is
not a pooled transaction p95. Client-side latency components use connector
`timeCreate` and `timeFinal`; they do not measure orderer or consensus phases.
Host utilization uses the dispatch window. `FIG1` and `FIG2` in the recorded
CSVs identify the 25-TPS and higher-load campaigns, respectively, rather than
manuscript figure numbers.

`olah_caliper_final.py --help` describes recomputation from the historical
Caliper campaign archives. The commands above regenerate displays from recorded
CSV data; they do not repeat transaction measurements or reconstruct the raw
transaction records. Source archive references and hashes are recorded in
`reproducibility/external-inputs.json`; figure mappings are in
`reproducibility/figure-sources.json`.

## Storm local conformance execution

```bash
npm ci --ignore-scripts --prefix evaluation/storm0558/runtime/kit/adapter/vendor/lwfa-v0.5.1/chaincode
npm ci --ignore-scripts --prefix evaluation/storm0558/runtime/kit/disclosure
node evaluation/storm0558/check.js
CORE_CHAINCODE_LOGGING_LEVEL=error CORE_CHAINCODE_LOGGING_SHIM=error \
node evaluation/storm0558/storm.js run-local --mode local \
  --out "$PWD/out/storm-local" --run-id local-reproduction
```

Expected: 74/74 expected-outcome matches. This local path is not a new Fabric
deployment and does not establish consensus or Byzantine-failure behavior.
The frozen source hashes are checked before execution. The runtime is pinned to
the implementation associated with the recorded Fabric run. Source checks verify
file integrity; they do not establish the validity of the experimental design.

## Audit of the recorded Storm Fabric export

After the two npm commands above:

```bash
mkdir -p out/storm-export
tar -xzf results/storm0558/evidence.tar.gz -C out/storm-export
node evaluation/reporting/storm0558/audit_storm_evidence.cjs \
  evaluation/storm0558 out/storm-export/evidence out/storm-audit
python3 evaluation/reporting/storm0558/crosscheck_storm_evidence.py \
  evaluation/storm0558 out/storm-export/evidence out/storm-crosscheck.json
```

The export archive SHA-256 is
`e885c8438c88e9b264c29535ba0c1b0bdb2956da7a70e081e639deb421f2dc78`.
Expected: 748 exported file hashes, 744 original manifest hashes, 74 matching
outcomes, and 2,069 assertions. Both audit implementations use the same authored
oracle. The export lacks raw block files and original package manifests/blobs;
therefore this audit does not rerun native verification on the original ledger.

## SSH-Miner 18-family offline execution

The complete SSH-Miner harness and its frozen checksum file are under `evaluation/`.
The public verifier subset alone is not the full input kit required by its
source-lock checks. The input archives and their hashes are recorded in
`reproducibility/external-inputs.json`.

After downloading `LWFA_PCC_Evaluation_v081.zip` and
`LWFA_HashCoC_Comparison_v010.zip` into `local-inputs/downloads/`:

```bash
mkdir -p local-inputs/extracted
unzip local-inputs/downloads/LWFA_PCC_Evaluation_v081.zip -d local-inputs/extracted
unzip local-inputs/downloads/LWFA_HashCoC_Comparison_v010.zip -d local-inputs/extracted
export LWFA_KIT="$PWD/local-inputs/extracted/LWFA_PCC_Evaluation_v081"
export LWFA_HC="$PWD/local-inputs/extracted/LWFA_HashCoC_Comparison_v010"
npm ci --ignore-scripts --prefix "$LWFA_KIT/disclosure"
npm ci --ignore-scripts --prefix "$LWFA_KIT/adapter/vendor/lwfa-v0.5.1/chaincode"
RUN_BENCH=0 bash evaluation/run_all.sh "$LWFA_KIT" "$LWFA_HC" \
  "$LWFA_KIT/results/pcc-full-pc20261002T014736" "$PWD/out/original-replay"
```

This route performs offline replay and checks existing scenarios; it does not
write new Fabric transactions. The source archive README records additional runner requirements and options.

## Evidence boundaries

The repository contains executable core sources, locked scenarios, selected raw
results, and derived reporting scripts. Large historical campaign archives remain
external. Fabric live deployment requires the original network configuration,
identities, and image; private enrollment materials are not published here.


## Core module loading

The standalone disclosure module resolves its core through an explicit path:

```bash
export LWFA_CORE_ROOT="$PWD/verifier/adapter/vendor/lwfa-v0.5.1"
node -e "require('./verifier/disclosure/lib/assurance'); require('./verifier/adapter/reference/verifier'); console.log('MODULES_READY')"
```

The comparator includes all 86 vendor files required by its original integrity
check. Some are documentation and fixtures; removing them breaks that check.
Its execution uses the external frozen campaign. These dependencies are kept
separate from the frozen Storm runtime to preserve historical source hashes.

## Repository integrity

```bash
python3 reproducibility/verify_repository.py
```

The checksum inventory covers the listed repository files and excludes itself.
Unlisted local outputs are not checked. The figure validation record is
`reproducibility/figure-verification.json`.
