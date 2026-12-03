# Hash-CoC reference comparison

Study-specific comparator for hash integrity, package binding, actor binding,
and registration-trace consistency. It checks the supplied material records and
their declared blobs. It does not reconstruct required dependency closure or
mandatory review and challenge disclosure.

The recorded comparison comprises 24 paired inputs from ten scenario families.
Scenarios were selected retrospectively and purposively. These results characterize
this comparator under the tested conditions; they do not characterize every
system that uses hashes or chain-of-custody records. Shared ledger parsers and
utilities limit implementation independence.

Package-context omissions and disclosure omissions require separate interpretation.
Disclosure checks outside the comparator's scope are N/E in the derived reporting.
An empty material-result list after an earlier failure means byte verification
was not performed, rather than that every hash matched.

## Offline execution

From this directory, with the extracted campaign available:

```bash
npm ci --ignore-scripts --prefix vendor/disclosure
node bin/compare.js --campaign /path/to/campaign --out /path/to/new-output
```

The output directory must not exist. The runner verifies the 86 vendor source
files against `source-origin.json`, locks campaign inputs, checks paired inputs,
and writes per-trial results and an implementation inventory. Recorded source
archives and full replay requirements are listed in
[the repository reproducibility guide](../../docs/reproducibility.md).

The input campaign supplies raw blocks and creator evidence. Reference-peer
validity decisions and identity evidence are trusted inputs. Offline checks do
not independently establish endorsement validity, MSP membership, or consensus
fault tolerance. Private identities and enrollment credentials are not included.

## Files

| Path | Purpose |
|---|---|
| `lib/baseline.js` | Hash-CoC assessment logic |
| `lib/campaign.js` | Campaign inventory and paired input loading |
| `bin/compare.js` | Paired comparison runner |
| `baseline-spec.json` | Baseline scope and checks |
| `comparison-plan.json` | Recorded trial plan |
| `source-origin.json` | Frozen vendor source checksums |
| `results/` | Recorded comparison results |
| `vendor/` | Source dependencies, including files required by integrity checks |
