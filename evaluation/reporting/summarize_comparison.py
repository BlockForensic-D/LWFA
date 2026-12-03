#!/usr/bin/env python3
"""Scope-separated counts derived from the frozen comparison table."""
import argparse
import csv
from pathlib import Path

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    with args.input.open(newline='') as stream:
        rows = list(csv.DictReader(stream))
    if len(rows) != 37 or len({r['rowID'] for r in rows}) != 37:
        raise ValueError('EXPECTED_37_UNIQUE_ASSESSMENTS')
    if any(r['operationalErrors'] for r in rows):
        raise ValueError('OPERATIONAL_ERRORS_PRESENT')
    package = [r for r in rows if r['defectClass'] == 'A_PACKAGE_MANIPULATION']
    omission_ids = {'SR-04/omitted-limitation', 'SR-05/omitted-challenge'}
    omissions = [r for r in package if r['rowID'] in omission_ids]
    disclosure = [r for r in rows if r['defectClass'] == 'B_DISCLOSURE_OMISSION']
    if (len(package), len(omissions), len(disclosure)) != (6, 2, 5):
        raise ValueError('SCOPE_GROUP_MEMBERSHIP_CHANGED')
    groups = [('package_manipulation', package, False),
              ('package_context_omission_subset', omissions, False),
              ('disclosure_omission', disclosure, True)]
    args.out.mkdir(parents=True, exist_ok=False)
    with (args.out / 'comparison_by_scope.csv').open('w', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=['scope', 'assessments', 'HB', 'T2', 'T3', 'rowIDs'])
        writer.writeheader()
        for label, subset, outside_scope in groups:
            result = {'scope': label, 'assessments': len(subset),
                      'rowIDs': ';'.join(r['rowID'] for r in subset)}
            for profile in ('HB', 'T2', 'T3'):
                result[profile] = 'N/E' if outside_scope and profile != 'T3' else str(sum(int(r[profile + '_hard']) for r in subset)) + '/' + str(len(subset))
            writer.writerow(result)
    print('REPORT:', args.out / 'comparison_by_scope.csv')

if __name__ == '__main__':
    main()
