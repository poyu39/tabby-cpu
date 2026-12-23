# /// script
# dependencies = ['duckdb']
# ///
import json
import subprocess
from pathlib import Path

import duckdb

# 固定快照，用兩個累積值相減，避免重複計算滾動 30 天下載量。
revision = 'f46b3441e10dbad97a0bbc93057c36d7ccaf574e'
cache = Path('.runtime/bench')
cache.mkdir(parents=True, exist_ok=True)
for month in ['2025-12', '2026-12']:
    path = cache / f'{month}.parquet'
    if not path.exists():
        url = f'https://huggingface.co/datasets/modelpulse/model-pulse-data/resolve/{revision}/series/{path.name}'
        subprocess.run(['curl.exe', '-fsSL', '--retry', '2', '-o', f'{path}.part', url], check=True)
        Path(f'{path}.part').replace(path)

models = json.loads(Path('bench/models.json').read_text())
candidates = list(dict.fromkeys(m['model'] for m in models if m.get('report')))
result = duckdb.sql('''
    WITH start AS (
        SELECT id, dl_all FROM '.runtime/bench/2025-12.parquet' WHERE day = '2025-12-31'
    ), finish AS (
        SELECT id, dl_all, dl30 FROM '.runtime/bench/2026-12.parquet' WHERE day = '2026-12-22'
    )
    SELECT id, start.dl_all AS end_2025, finish.dl_all AS dec22_2026,
        finish.dl_all - coalesce(start.dl_all, 0) AS ytd, dl30
    FROM finish LEFT JOIN start USING (id)
    WHERE id IN (SELECT unnest(?))
    ORDER BY ytd DESC
''', params=[candidates])
assert len(result.fetchall()) == len(candidates)
result.write_csv('bench/popularity.csv', header=True)
