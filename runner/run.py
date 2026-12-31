# Runs main(data) of a Python script and keeps what it returns.
import json, runpy, sys, traceback

line = None
try:
    with open('input.json', encoding='utf-8') as f:
        data = json.load(f)
    space = runpy.run_path('script.py')
    if 'main' not in space:
        raise NameError('main(data) is not defined')
    kept = json.dumps({'value': space['main'](data)}, ensure_ascii=False, default=str, allow_nan=False)
except BaseException as err:
    frames = [f.lineno for f in traceback.extract_tb(err.__traceback__) if f.filename == 'script.py']
    line = err.lineno if isinstance(err, SyntaxError) else frames[-1] if frames else None
    kept = json.dumps({'error': f'{type(err).__name__}: {err}', 'line': line}, ensure_ascii=False)
with open('result.json', 'w', encoding='utf-8') as f:
    f.write(kept)
