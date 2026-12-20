"""Build the browser subset from Accurate-Salamander 6.3 FLAC (Python 3 + FFmpeg)."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import json
import re
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'src/assets/piano'
LAYERS = tuple(range(1, 17))
SFZ = 'sfz_daw/Accurate-SalamanderGrandPiano_flat.Recommended.sfz'


def convert(item):
    name, root, layer = item
    with zipfile.ZipFile(sys.argv[1]) as bank:
        audio = bank.read(name)
    target = OUT / (f'{root}-{layer}.mp3' if layer else f'fx/{root}.mp3')
    seconds = 3 if not layer else 10 if root < 48 else 8 if root < 84 else 6
    subprocess.run([
        'ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-i', 'pipe:0',
        '-af', f'atrim=end={seconds},afade=t=out:st={seconds-1.5}:d=1.5:curve=qsin',
        '-map_metadata', '-1', '-c:a', 'libmp3lame', '-q:a', '2', '-ar', '48000',
        '-metadata', 'artist=Alexander Holm / Chisato Yamauchi',
        '-metadata', 'copyright=Accurate-Salamander 6.3 - CC BY 3.0 - trimmed web edit',
        str(target)
    ], input=audio, check=True)


def build(mapping_only=False):
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT/'fx').mkdir(exist_ok=True)
    with zipfile.ZipFile(sys.argv[1]) as bank:
        sfz = bank.read(SFZ).decode()
        selected = []
        for name in bank.namelist():
            m = re.fullmatch(r'48khz24bit/(\d{3})_[A-G]#?\dv(\d\d)\.flac', name)
            if m and int(m[2]) in LAYERS:
                selected.append((name, int(m[1]), int(m[2])))
            elif name.startswith('48khz24bit/') and name.endswith('.flac'):
                selected.append((name, Path(name).stem.replace('#','s'), None))
    assert len(selected) == 30 * len(LAYERS) + 161
    # Keep per-key stretch tuning, onset offsets and gain corrections.
    keys = []
    limits = []
    for line in sfz.splitlines():
        if 'Pseudo Pedal Resonance' in line:
            break
        fields = dict(re.findall(r'(\w+)=([^\s]+)', line.split('//')[0]))
        if line.startswith('<group> tune='):
            group = fields
        layer = re.search(r'v(\d\d)\.flac ', line)
        if layer and int(layer[1]) in LAYERS:
            key = int(fields['lokey'])
            if int(layer[1]) == LAYERS[0]:
                assert key == len(keys)+21 == int(group['group'])
                keys.append([int(fields['pitch_keycenter']), int(group['tune']),
                             int(group['offset']), float(group.get('ampeg_attack', .001))])
            assert key == len(keys)+20 and int(fields['pitch_keycenter']) == keys[-1][0]
            assert int(layer[1]) == LAYERS[len(keys[-1])-4]
            limit = int(fields.get('hivel',127))
            if key == 21:
                limits.append(limit)
            assert limits[int(layer[1])-1] == limit
            keys[-1].append(float(fields['volume']))
    assert len(keys) == 88 and all(len(row) == 4+len(LAYERS) for row in keys)
    (OUT/'velocity.json').write_text(json.dumps(limits))
    (OUT/'keys.json').write_text(json.dumps(keys, separators=(',', ':')))
    if mapping_only:
        return
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(convert, selected))


if __name__ == '__main__':
    build()
