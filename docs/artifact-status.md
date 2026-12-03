# Reproducing the reported results

The table follows the numbering of the manuscript. Commands and runtime requirements are in [the reproducibility guide](reproducibility.md).

| Result | Inputs and checks |
|---|---|
| Table 4, scenario outcomes | The [scenario registry](../evaluation/config/rows.json) maps each of the 37 assessments to one of 18 families. The [expected outcomes](../evaluation/config/expected_outcomes.json) and [validation record](../results/provenance/validation.json) document the controlled checks. Full offline execution uses the external campaign and kit specified in the guide. |
| Table 5, paired findings | [Profile results](../results/comparison/profile_table.csv) and the [class summary](../results/comparison/class_summary.json) provide assessment-level results and group counts. The scope summary reports the two context omissions within the six package manipulations and treats the five disclosure omissions separately. |
| Table 6, verifier timing | The timing check recomputes four summaries from [recorded samples](../results/timing/bench_raw.csv). The guide defines the timer boundaries. |
| Table 7, published systems | LWFA measurements are available in the timing and Caliper results. The other systems are characterized from their publications. Feature labels require references to the relevant passages in those publications. |
| Figure 3 | The plotting script reads four pinned inputs. The English SVG and the two plot tables match the [reference outputs](../results/figure3/reference/). |
| Figures 4 and 5 | The Caliper plotting script generates both English SVGs from [recorded runs](../results/caliper/per_run_caliper_final.csv). Both SVGs match the [archive references](../results/caliper/reference/). The [figure verification record](../reproducibility/figure-verification.json) describes the comparison with the manuscript PDFs. |
| Storm-0558 | Local execution checks 74 expected outcomes. The archived Fabric export supports a separate report and commitment audit. Native replay of the recorded run requires the original block files and package inputs, which the export omits. |

The [repository inventory](../reproducibility/file-manifest.json) lists file checksums. The [external input registry](../reproducibility/external-inputs.json) identifies historical archives and records which archive digests are available.
