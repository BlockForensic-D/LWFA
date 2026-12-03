# Artifact status

| Operation | Included evidence and execution status |
|---|---|
| Scope-separated original comparison | Raw profile reports and table; derived 6/2/5 scope groups generated |
| Timing statistics | Raw samples, environment and validation records; four summaries recomputed identically |
| Figure 3 | Input CSV/JSON and plotting source; English SVG regenerated identically |
| Caliper summary and Figure 5 | Per-run inputs and analysis/plotting source; S1 regenerated identically; plots generated |
| Exact submitted Figure 4 | Stacked variant available; correspondence to submitted figure not established |
| Storm local checks | Frozen runtime and expectations; 74/74 checked locally |
| Storm exported-result audit | Archive and two audit implementations; 748 hashes and 2,069 assertions checked |
| Storm original native replay | Incomplete: raw snapshot blocks and package files absent from the export |
| Original 18-family native replay | Harness available; complete campaign and kit remain in referenced archives; not replayed during packaging |

Historical source manifests are preserved. The harness has been restored from its
complete archive, including helpers and source-lock dependencies. Its original
README and maintenance files are retained because its checksum validation covers
them. The comparator retains the vendor files covered by its original integrity
check. Frozen copies are not merged across versions.

The top-level upload manifest records the prepared file bytes. It is not a new
experimental evidence manifest. Recorded results remain separate from packaging
verification. The manuscript's final commit/release citation and license choice
are publication tasks not completed by this package.
