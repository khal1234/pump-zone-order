"""Run the existing mobile check and bind its observed results to the tested dist."""
from pathlib import Path
from hashlib import sha256
from tempfile import NamedTemporaryFile, TemporaryDirectory
import json
import os
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
RUNNER = ROOT / 'scripts/test-mobile-ux55.py'
ORACLE = ROOT / 'scripts/rise-observed29.json'
DIST = ROOT / 'dist'
RECEIPT = ROOT / '.position-ux-receipt.json'
EXPECTED = [
    'mobile.320x560', 'mobile.390x640', 'mobile.390x844',
    'offline.atomic-pair', 'offline.partial-shell', 'offline.cold',
    'rise.catalog.ids', 'rise.home.normal4', 'rise.search.title',
    'rise.detail.position', 'rise.category.sequence', 'rise.category.mark',
    'rise.neighbor.detail',
]


def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError('duplicate JSON keys')
    return result


def decode(value):
    return json.loads(value, object_pairs_hook=unique_object)


def digest(path):
    if not path.is_file() or path.is_symlink():
        raise ValueError(f'expected regular file: {path.name}')
    return sha256(path.read_bytes()).hexdigest()


def fingerprints(runner, oracle_path, dist):
    if not dist.is_dir() or dist.is_symlink():
        raise ValueError('dist missing or linked')
    files = []
    for path in sorted(dist.rglob('*')):
        if path.is_symlink():
            raise ValueError('linked dist entry')
        if path.is_file():
            files.append([path.relative_to(dist).as_posix(), digest(path)])
    if not files:
        raise ValueError('empty dist')
    bundle = sha256(json.dumps(files, separators=(',', ':')).encode()).hexdigest()
    return {'runner': digest(runner), 'verifier': digest(Path(__file__)),
            'oracle': digest(oracle_path), 'bundle': bundle}


def validate_cases(rows, actual_exit, expected):
    if not isinstance(rows, list) or not all(isinstance(row, dict) and
            set(row) == {'id', 'status'} and isinstance(row['id'], str) and
            row['status'] in ('pass', 'fail', 'skip') for row in rows):
        raise ValueError('invalid case records')
    ids = [row['id'] for row in rows]
    failed = [row['id'] for row in rows if row['status'] == 'fail']
    skipped = [row['id'] for row in rows if row['status'] == 'skip']
    missing = [case for case in expected if case not in ids]
    duplicate = sorted({case for case in ids if ids.count(case) > 1})
    if type(actual_exit) is not int or actual_exit != 0 or ids != expected or failed or skipped:
        raise ValueError(f'child exit={actual_exit}, executed={len(ids)}, missing={missing}, '
                         f'failed={failed}, skipped={skipped}, duplicate={duplicate}, order={ids == expected}')


def frame(stdout, prefix):
    lines = [line[len(prefix):] for line in stdout.splitlines() if line.startswith(prefix)]
    if len(lines) != 1:
        raise ValueError(f'expected one {prefix} record')
    return decode(lines[0])


def validate_positions(details, oracle_path):
    source = decode(oracle_path.read_text(encoding='utf-8'))
    rows = source['rows']; target, neighbor = rows[8:10]; total = len(rows)
    expected = {
        'rise.catalog.ids': {'count': total, 'target': target['id'], 'neighbor': neighbor['id']},
        'rise.home.normal4': {'mode': 'normal', 'hearts': '4/4'},
        'rise.search.title': target['title'],
        'rise.detail.position': [target['position'], total],
        'rise.category.sequence': [[row['position'], row['title']] for row in rows],
        'rise.category.mark': [target['position'], target['title']],
        'rise.neighbor.detail': {'title': neighbor['title'], 'position': [neighbor['position'], total]},
    }
    if details != expected:
        raise ValueError('observed position details differ from the cabinet fixture')


def run_verified(runner, oracle_path, dist, cwd, expected, *, args=(), position_check=False, echo=False):
    before = fingerprints(runner, oracle_path, dist)
    result = subprocess.run([sys.executable, '-B', str(runner), *args], cwd=cwd,
                            stdin=subprocess.DEVNULL, capture_output=True, text=True,
                            encoding='utf-8', env={**os.environ, 'PYTHONIOENCODING': 'utf-8'}, timeout=240)
    if echo:
        print(result.stdout, end='')
        if result.stderr:
            print(result.stderr, end='', file=sys.stderr)
    after = fingerprints(runner, oracle_path, dist)
    if before != after:
        raise ValueError('test runner, oracle or dist changed during verification')
    try:
        rows = frame(result.stdout, 'PUMP_CASES=')
    except ValueError as error:
        raise ValueError(f'child exit={result.returncode}: {error}') from error
    validate_cases(rows, result.returncode, expected)
    details = frame(result.stdout, 'PUMP_POSITION_DETAILS=') if position_check else {}
    if position_check:
        validate_positions(details, oracle_path)
    return {'schemaVersion': 1, 'inputs': before, 'childExit': result.returncode,
            'cases': rows, 'positionDetails': details}


def verify_receipt(receipt, runner, oracle_path, dist, expected, *, position_check=False):
    if not isinstance(receipt, dict) or receipt.get('schemaVersion') != 1:
        raise ValueError('missing or unsupported evidence receipt')
    validate_cases(receipt.get('cases'), receipt.get('childExit'), expected)
    if receipt.get('inputs') != fingerprints(runner, oracle_path, dist):
        raise ValueError('dist, runner or oracle changed after verification; rerun check')
    if position_check:
        validate_positions(receipt.get('positionDetails'), oracle_path)


def selftest():
    with TemporaryDirectory(prefix='pump-ux-evidence-') as folder:
        root = Path(folder); dist = root / 'dist'; dist.mkdir(); (dist / 'index.html').write_text('original', encoding='utf-8')
        oracle = root / 'fixture.json'; oracle.write_text('{}', encoding='utf-8')
        runner = root / 'fixture.py'
        runner.write_text('''import json,sys
scenario=sys.argv[1]
rows=[{'id':'A','status':'pass'},{'id':'B','status':'pass'}]
if scenario=='plain':print('PASS 2/2')
else:
    if scenario=='missing':rows.pop()
    if scenario=='duplicate':rows[1]['id']='A'
    if scenario in ('fail','skip'):rows[1]['status']=scenario
    print('PUMP_CASES='+json.dumps(rows))
if scenario=='exit1':sys.exit(1)
''', encoding='utf-8')
        expected = ['A', 'B']
        for scenario in ('plain', 'missing', 'duplicate', 'fail', 'skip', 'exit1'):
            try:
                run_verified(runner, oracle, dist, root, expected, args=(scenario,))
            except ValueError:
                print(f'PASS rejected {scenario}')
            else:
                raise AssertionError(f'accepted {scenario}')
        for invalid in ({}, {'schemaVersion': 1, 'cases': [], 'childExit': None}):
            try:
                verify_receipt(invalid, runner, oracle, dist, expected)
            except ValueError:
                pass
            else:
                raise AssertionError('accepted missing execution evidence')
        print('PASS rejected absent execution receipt')
        # A dishonest, approved program can print plausible IDs. The structural
        # check is not proof of factual correctness; the separate oracle and UI
        # mutation test cover that failure mode for this position contract.
        receipt = run_verified(runner, oracle, dist, root, expected, args=('lie',))
        verify_receipt(receipt, runner, oracle, dist, expected)
        try:
            validate_positions({}, ORACLE)
        except ValueError:
            print('PASS rejected correct-looking IDs without independent position details')
        else:
            raise AssertionError('accepted missing position details')
        (dist / 'index.html').write_text('changed afterwards', encoding='utf-8')
        try:
            verify_receipt(receipt, runner, oracle, dist, expected)
        except ValueError:
            print('PASS rejected post-verification bundle change')
        else:
            raise AssertionError('accepted changed bundle')
    print('Evidence self-test passed; approved fabricated pass IDs remain a known limitation.')


def main():
    args = sys.argv[1:]
    if args == ['--selftest']:
        selftest()
        return
    if args == ['--verify']:
        verify_receipt(decode(RECEIPT.read_text(encoding='utf-8')), RUNNER, ORACLE, DIST,
                       EXPECTED, position_check=True)
        print('OK verified UX receipt matches current bundle')
        return
    if args:
        raise ValueError('unknown evidence option')
    RECEIPT.unlink(missing_ok=True)
    receipt = run_verified(RUNNER, ORACLE, DIST, ROOT, EXPECTED, position_check=True, echo=True)
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=ROOT, prefix='.position-ux-receipt-', suffix='.tmp', delete=False) as handle:
        temporary = Path(handle.name)
        json.dump(receipt, handle, ensure_ascii=False, indent=2)
    try:
        temporary.replace(RECEIPT)
    finally:
        temporary.unlink(missing_ok=True)
    print(f'OK {len(EXPECTED)} UI cases; child exit 0, verified bundle {receipt["inputs"]["bundle"][:16]}')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        print(f'FAIL UX evidence: {error}', file=sys.stderr)
        sys.exit(1)
