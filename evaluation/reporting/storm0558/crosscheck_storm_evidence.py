#!/usr/bin/env python3
"""Independent assertion and commitment cross-check of exported research evidence."""
import hashlib
import json
from pathlib import Path
import sys

runtime, root, output = (Path(x).resolve() for x in sys.argv[1:4])
if output == root or root in output.parents or output == runtime or runtime in output.parents:
    raise ValueError('OUTPUT_OVERLAPS_INPUT')
read = lambda p: json.loads(p.read_text())
canonical = lambda x: json.dumps(x, sort_keys=True, separators=(',', ':'), ensure_ascii=False)
equal = lambda a, b: canonical(a) == canonical(b)
MISSING = object()


def lookup(obj, selector):
    parts = selector.split('.')
    def walk(value, index):
        if index == len(parts):
            return value
        key = parts[index]
        if not isinstance(value, dict):
            return MISSING
        if key.endswith('[]'):
            values = value.get(key[:-2], MISSING)
            return [walk(item, index + 1) for item in values] if isinstance(values, list) else MISSING
        return walk(value.get(key, MISSING), index + 1)
    return walk(obj, 0)


def same_set(a, b):
    if not isinstance(a, list) or not isinstance(b, list):
        return False
    left, right = [canonical(x) for x in a], [canonical(x) for x in b]
    return len(set(left)) == len(left) and len(set(right)) == len(right) and sorted(left) == sorted(right)


def commitment(domain, value):
    return hashlib.sha256(('LWFA\0v1\0' + domain + '\0' + canonical(value)).encode()).hexdigest()


binding = read(root / 'binding.json')
expectations = read(runtime / 'freeze/protocol/expected-results.json')['instances']
assertion_count = material_sets = record_count = receipt_count = mutation_count = 0
for expected in expectations:
    raw = read(root / 'evaluation/raw' / (expected['instanceID'] + '.json'))
    bound = binding['branches'][expected['branch']]['records']
    assert raw['execution'] == expected['expectedExecution']
    if expected['expectedExecution'] == 'INPUT_UNAVAILABLE':
        assert equal(raw['operationalError'], expected['expectedOperationalError'])
        continue
    for profile in ('HB', 'T2', 'T3'):
        actual = raw['profiles'][profile]
        assert actual['execution'] == 'REPORT_RETURNED'
        for rule in expected['rawAssertions'][profile]:
            value = lookup(actual['raw'], rule['path'])
            assert value is not MISSING, (expected['instanceID'], profile, rule['path'])
            if rule['operator'] == 'RESOLVED_RECORD_ID_SET':
                wanted = [bound[alias]['recordRef']['recordID'] for alias in rule['aliases']]
                ok = same_set(value, wanted)
            elif rule['operator'] == 'SET_EQUAL':
                ok = same_set(value, rule['value'])
            else:
                assert rule['operator'] == 'EQUAL'
                ok = equal(value, rule['value'])
            assert ok, (expected['instanceID'], profile, rule['path'], value)
            assertion_count += 1
        material = lookup(actual['raw'], 'packageAssessment.materialResults' if profile == 'T3' else 'materialResults')
        observed = []
        for item in material:
            matches = [alias for alias, record in bound.items() if record['materialRef'] is not None and
                       equal(record['materialRef'], item['blobRef']['ownerVersionRef'])]
            assert len(matches) == 1
            observed.append([matches[0], item['blobRef']['slotID'], item['status']])
        wanted = [[alias, 'document', status] for alias, status in expected['materialResultsByArtifact'][profile].items()]
        assert same_set(observed, wanted), expected['instanceID']
        material_sets += 1
    if expected['mutation']['type'] == 'REMOVE_ONE_REQUIRED_RECORD':
        base = read(root / f"evaluation/presentations/{expected['branch']}-{expected['view']}.json")
        altered = read(root / f"evaluation/variants/{expected['instanceID']}/presented.json")
        target = bound[expected['mutation']['alias']]['recordRef']['recordID']
        original_count = len(base['requiredRecords'])
        base['requiredRecords'] = [x for x in base['requiredRecords'] if x['record']['recordID'] != target]
        assert len(base['requiredRecords']) == original_count - 1
        assert equal(base, altered)
        mutation_count += 1
for branch, data in binding['branches'].items():
    for alias, position in data['records'].items():
        envelope = read(root / f'branches/{branch}/records/{alias}.json')
        payload = read(root / f'branches/{branch}/outbox/{alias}.payload.json')
        receipt = read(root / f'branches/{branch}/outbox/{alias}.receipt.json')
        preimage = {k: v for k, v in envelope.items() if k != 'commitment'}
        assert commitment('RECORD', preimage) == envelope['commitment']
        business = {k: v for k, v in payload.items() if k not in ('schemaVersion', 'caseID', 'operationID')}
        operation = {'operationName': receipt['operationName'], 'schemaVersion': payload['schemaVersion'],
                     'caseID': payload['caseID'], 'actor': receipt['actor'], 'businessPayload': business}
        assert commitment('OPERATION', operation) == receipt['inputHash']
        record_count += 1
        receipt_count += 1
result = {'status': 'CROSSCHECK_MATCH', 'runID': binding['runID'], 'inputCount': len(expectations),
          'rawAssertionsChecked': assertion_count, 'materialSetsChecked': material_sets,
          'disclosureMutationsChecked': mutation_count, 'recordCommitmentsChecked': record_count,
          'operationInputHashesChecked': receipt_count,
          'meaning': 'Separate audit implementation against the same authored oracle; not independent scenario validation.'}
output.parent.mkdir(parents=True, exist_ok=True)
output.write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result, indent=2))
