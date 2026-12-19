import json
import subprocess
import sys
import shutil
from pathlib import Path
from types import SimpleNamespace

sys.dont_write_bytecode = True
if len(sys.argv) < 2:
    raise SystemExit("Usage: python3 docs/compare-fingering.py PATH_TO_PIANOPLAYER [NODE]")
node = str(Path(shutil.which(sys.argv[2] if len(sys.argv)>2 else "node")).resolve())
groups = {}
fork = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(fork))
from pianoplayer.hand import Hand
from pianoplayer.musicxml_io import parse_musicxml, noteseq_from_part
from pianoplayer.scorereader import reader_pretty_midi

# All inputs are (onset ms, MIDI key, duration ms, signed reference finger).
# Negative = left. A magnitude of 9 means only the hand is specified.
def vp(rows):
    js = """
    import {planHands} from './src/performance/plan.ts';
    import fs from 'node:fs';
    const notes=JSON.parse(fs.readFileSync(0,'utf8')).map(([TimeMs,Key,DurationMs])=>
      ({TimeMs,Key,DurationMs,Vel:90})).sort((a,b)=>a.TimeMs-b.TimeMs);
    const byKey=new Map();
    import * as T from 'three';
    import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
    import {createKeyboard} from './src/performance/keyboard.ts';
    import {createRig} from './src/performance/rig.ts';
    const scene=new T.Scene(),keyboard=createKeyboard(scene);
    const rig=createRig(scene,(await new GLTFLoader().parseAsync(new Uint8Array(fs.readFileSync('public/pianist.glb')).buffer,'')).scene);
    keyboard.prepare(notes);
    const plan=planHands(notes);
    if (process.env.BASE !== '1') {
      const {refinePlan} = await import('./src/performance/feedback.ts');
      refinePlan(plan,notes,rig,keyboard);
    }
    plan.forEach((path,h)=>path.forEach(p=>p.keys.forEach((k,i)=>{
      if(k!==null)byKey.set(p.t+'/'+k,(h?1:-1)*(i+1))
    })));
    console.log(JSON.stringify([...byKey]));
    """
    return dict(json.loads(subprocess.check_output([node, '--input-type=module', '-e', js],
                                                  input=json.dumps(rows).encode())))

def pp(rows, corrected=False, stagger=.05):
    result = {}
    for side, sign in [('left', -1), ('right', 1)]:
        notes = [SimpleNamespace(start=t/1000, end=(t+d)/1000, pitch=k)
                 for t,k,d,f in rows if f*sign>0]
        if not notes:
            continue
        notes.sort(key=lambda n:n.start)
        seq = reader_pretty_midi(SimpleNamespace(notes=notes), chord_note_stagger_s=stagger)
        assert len(seq)==len(notes)
        if corrected:
            for n in seq:
                n.x = (7*(n.pitch//12)+[0,.5,1,1.5,2,3,3.5,4,4.5,5,5.5,6][n.pitch%12])*16.5/7
        hand=Hand(seq,side)
        hand.verbose=False
        hand.generate()
        for note,n in zip(notes,seq):
            result[f'{round(note.start*1000)}/{note.pitch}']=sign*int(n.fingering)
    return result

def compare(label,rows):
    assert len({(t,k) for t,k,_,_ in rows})==len(rows)
    data = [vp(rows),pp(rows),pp(rows,True)]
    groups[label] = [[t,k,d,f,*[r[f'{t}/{k}'] for r in data]] for t,k,d,f in rows]

for root in [0,7,2,9,4]:
    for direction in [1,-1]:
        for dt in [150,400]:
            rows=[]
            for base,ref,sign in [(36,'54321321',-1),(60,'12312345',1)]:
                for i,(offset,f) in enumerate(list(zip([0,2,4,5,7,9,11,12],ref))[::direction]):
                    rows.append((500+i*dt,base+root+offset,dt-5,int(f)*sign))
            compare(f'scale-{root}-{direction}-{dt}',rows)

score=parse_musicxml(str(fork/'scores/mozart_fantasia.xml'))
parts=[noteseq_from_part(p,0) for p in score.parts]
for lo,hi in [(31,35),(47,49)]:
    rows=sorted((round(n.time*1000),int(n.pitch),round(n.duration*1000),sign*(int(n.fingering) or 9))
                for ns,sign in zip(parts,[1,-1]) for n in ns if lo<=n.measure<=hi)
    compare(f'mozart-{lo}',rows)
# Unravel excerpts with known part boundaries. Higher voice is given to PP.
js = """
import {MidiConverter} from './src/services/midiConverter.ts';
import fs from 'node:fs';
const b=new Uint8Array(fs.readFileSync('public/Unravel - Animenz.mid'));
console.log(JSON.stringify(await MidiConverter.parseMidiFile(b.buffer)));
"""
notes=json.loads(subprocess.check_output([node,'--input-type=module','-e',js]))
for start,end,cut in [(31136,32000,57),(108409,110114,81),(117500,118523,79)]:
    rows=sorted((n['TimeMs'],n['Key'],n['DurationMs'],9 if n['Key']>=cut else -9)
                for n in notes if start<=n['TimeMs']<end)
    compare(f'unravel-{start}',rows)
for keys in [[60,64,67],[60,64,67,72],[60,62,63,67,72],[60,72],[61,73]]:
    for rev in [False,True]:
        compare(f'chord-{keys}-{rev}',[(500,k,500,9) for k in (keys[::-1] if rev else keys)])
for root in [0,7,2,9,4]:
    rows=[]
    for base,sign in [(36,-1),(60,1)]:
        for j,o in enumerate([0,4,7,12,7,4,0]):
            rows.append((500+j*200,base+root+o,195,9*sign))
    compare(f'arp-{root}',rows)
for n in [1,2,3,4]:
    rows=[(500+300*i,k,240,9) for i in range(n) for k in [60,72]]
    compare(f'octave-{n}',rows)
for lo,hi in [(31,35),(47,49)]:
    for sign,part in zip([1,-1],score.parts):
        ns=[n for n in noteseq_from_part(part) if lo<=n.measure<=hi]
        refs=[n.fingering for n in ns]
        for n in ns:
            n.fingering=0
            n.is_anchor=False
        hand=Hand(ns,'right' if sign==1 else 'left')
        hand.verbose=False
        hand.generate()
        print('XML',lo,sign,len(ns),sum(bool(r) for r in refs),sum(n.fingering==r for r,n in zip(refs,ns) if r),flush=True)
print('Per-note results. Columns: time_ms, MIDI, duration_ms, reference, VP, PP, PP corrected')
for name,rows in groups.items():
    print(json.dumps([name,rows]))

for tag in ('scale','mozart','unravel','chord','arp'):
    subset=[g for label,g in groups.items() if label.startswith(tag)]
    for col,method in enumerate(('VP','PP','PP corrected'),4):
        marked=[r for g in subset for r in g if abs(r[3])<=5]
        exact=sum(r[3]==r[col] for r in marked)
        print(tag,method,'match',exact,len(marked))
        if tag=='scale':
            hands=[g[i:i+8] for g in subset for i in (0,8)]
            print('complete',sum(all(r[col]==r[3] for r in h) for h in hands),
                  'same finger',sum(a[col]==b[col] for h in hands for a,b in zip(h,h[1:])))
        chords=[sorted(r for r in g if r[0]==t and r[col]*s>0)
                for g in subset for t in {r[0] for r in g} for s in (-1,1)]
        chords=[c for c in chords if len(c)>1]
        print('nonmonotonic',sum(any(a[col]>=b[col] for a,b in zip(c,c[1:])) for c in chords),len(chords))
