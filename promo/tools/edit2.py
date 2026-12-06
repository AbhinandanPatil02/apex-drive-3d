"""Reel v2 edit: promo/clips2/*.mp4 (+ .engine.wav Doppler tracks) + beat2.wav + transition SFX
-> promo/out/apex_drive_reel_v2.mp4 (1080x1920, 30 fps, H.264 + AAC). 128 BPM grid, 1 bar = 1.875 s, 32 bars = 60 s.
Run: python promo/tools/edit2.py"""
import json, math, os, subprocess, sys

BAR = 1.875
B = BAR / 4
FPS = 30
URL = 'apex-drive-3d.mrsinchan002.workers.dev'
C = 'promo/clips2/'
A = 'promo/audio/'
FONT = 'promo/fonts/impact.ttf'
FONT2 = 'promo/fonts/bahnschrift.ttf'


def passes(shot):
    """closest-approach times (s) of each car to the camera in a shot's mix log"""
    m = json.load(open(C + shot + '.mix.json'))
    out = {}
    for k, f in enumerate(m['frames']):
        for cid, c in f['cars'].items():
            d = math.hypot(c['p'][0] - f['cam'][0], c['p'][2] - f['cam'][2])
            if cid not in out or d < out[cid][0]:
                out[cid] = (d, k / m['fps'])
    return sorted(t for d, t in out.values() if d < 40)


# ---- segments: (clip, source start, output duration, speed, transition INTO this segment, transition length)
def build_segments():
    pa = passes('A_crowd_open') or [2.5]
    a0 = max(0.0, pa[0] - 4.25)  # single hero pass lands at reel 4.25 s
    pf = passes('F_night_crowd') or [2.0]
    pi = passes('I_finale') or [4.0]
    i0 = max(0.0, pi[0] - BAR * 0.75)
    return [
        ('A_crowd_open', a0, 4 * BAR, 1.0, None, 0),
        ('B_front_track', 0.3, 2 * BAR, 1.0, 'whip', 0.16),
        ('C_morph_0_van', 0.2, B * 2, 1.0, 'sweep', 0.16),
        ('C_morph_1_sedan', 0.2, B * 2, 1.0, 'sweep', 0.16),
        ('C_morph_2_muscle', 0.2, B * 2, 1.0, 'sweep', 0.16),
        ('C_morph_3_sports', 0.2, B * 2, 1.0, 'sweep', 0.16),
        ('C_lineup', 0.3, 2 * BAR, 1.0, 'whip', 0.16),
        ('D_colours', 0.3, 2 * BAR, 1.0, 'flash', 0.1),
        ('E_roof', 0.2, 2 * BAR, 1.0, 'whip', 0.16),
        ('F_night_crowd', max(0.0, pf[0] - 0.95), 2 * BAR, 0.5, 'dip', 0.3),
        ('G1_city_front', 0.3, 2 * BAR, 1.0, 'flash', 0.1),
        ('G2_city_side', 0.3, 2 * BAR, 1.0, 'whip', 0.16),
        ('G3_city_crane', 0.3, 2 * BAR, 1.0, 'whip', 0.16),
        ('H1_beach_pier', 0.3, 2 * BAR, 1.0, 'sweep', 0.2),
        ('H2_lighthouse', 0.3, 2 * BAR, 1.0, 'whip', 0.16),
        ('I_finale', i0, 3 * BAR, 1.0, 'flash', 0.1),
        ('J_logo_bg', 0.3, 3 * BAR, 0.6, 'zoom', 0.25),
    ]


XF = {'whip': 'smoothleft', 'sweep': 'fadewhite', 'flash': 'fadewhite', 'dip': 'fadeblack', 'zoom': 'zoomin'}

# (start, end, text, font, size, y, style)
TEXTS = [
    (0.6, BAR * 1.9, 'FEEL IT.', FONT, 150, 'h*0.72', 'hit'),
    (BAR * 2, BAR * 3.9, 'HEAR IT.', FONT, 150, 'h*0.72', 'hit'),
    (4 * BAR, 6 * BAR - 0.1, 'APEX DRIVE 3D', FONT, 160, 'h*0.15', 'title'),
    (6 * BAR, 8 * BAR - 0.1, '4 CARS', FONT, 170, 'h*0.14', 'hit'),
    (8 * BAR, 10 * BAR - 0.1, 'PICK YOUR RIDE', FONT, 130, 'h*0.14', 'hit'),
    (10 * BAR, 12 * BAR - 0.1, 'YOUR COLOUR', FONT, 150, 'h*0.14', 'hit'),
    (12 * BAR, 14 * BAR - 0.1, 'TOP DOWN', FONT, 170, 'h*0.14', 'hit'),
    (14 * BAR + 0.3, 15 * BAR, 'DAY', FONT, 170, 'h*0.40', 'hit'),
    (15 * BAR, 16 * BAR - 0.1, 'OR NIGHT', FONT, 170, 'h*0.40', 'hit'),
    (16 * BAR, 18 * BAR - 0.1, 'RACE YOUR FRIENDS', FONT, 120, 'h*0.14', 'hit'),
    (18 * BAR, 20 * BAR - 0.1, 'ONLINE', FONT, 180, 'h*0.14', 'hit'),
    (20 * BAR, 22 * BAR - 0.1, 'CITY NIGHTS', FONT, 150, 'h*0.14', 'hit'),
    (22 * BAR, 24 * BAR - 0.1, '3 WORLDS', FONT, 160, 'h*0.14', 'hit'),
    (24 * BAR, 26 * BAR - 0.1, 'NO DOWNLOAD', FONT, 150, 'h*0.14', 'hit'),
    (27 * BAR, 29 * BAR - 0.05, 'READY?', FONT, 180, 'h*0.40', 'hit'),
    (29 * BAR, 32 * BAR, 'APEX DRIVE 3D', FONT, 170, 'h*0.36', 'title'),
    (29 * BAR + 0.5, 32 * BAR, 'PLAY FREE NOW', FONT2, 76, 'h*0.36+190', 'sub'),
    (29 * BAR + 0.9, 32 * BAR, URL, FONT2, 44, 'h*0.36+300', 'sub'),
    (29 * BAR + 1.3, 32 * BAR, 'LINK IN BIO', FONT2, 56, 'h*0.36+390', 'sub'),
]
FLASHES = [4 * BAR, 16 * BAR, 29 * BAR]


def esc(s):
    return s.replace('\\', '\\\\').replace(':', '\\:').replace("'", "\\'").replace(',', '\\,')


def main():
    segs = build_segments()
    for s in segs:
        if not os.path.exists(C + s[0] + '.mp4'):
            sys.exit('missing ' + s[0])
    inputs, parts, alabels = [], [], []
    # video: each segment extended by the NEXT transition's length (xfade overlaps)
    starts = []
    t = 0.0
    for i, (clip, ss, dur, sp, tr, tl) in enumerate(segs):
        nxt = segs[i + 1][5] if i + 1 < len(segs) else 0
        vlen = dur + nxt
        inputs += ['-i', C + clip + '.mp4']
        night = 'night' in clip or clip[0] in 'GIJF' and 'H1' not in clip
        grade = 'eq=contrast=1.15:saturation=1.3:brightness=-0.01' if night else 'eq=contrast=1.1:saturation=1.22:gamma=0.97'
        parts.append(f'[{i}:v]trim=start={ss:.3f}:duration={vlen * sp:.3f},setpts=(PTS-STARTPTS)/{sp},fps={FPS},{grade},'
                     f'scale=1080:1920,setsar=1,trim=duration={vlen:.4f},format=yuv420p[v{i}]')
        starts.append(t)
        t += dur
    total = t
    # chain the xfades
    cur = '[v0]'
    acc = segs[0][2]
    for i in range(1, len(segs)):
        tr, tl = segs[i][4], segs[i][5]
        out = f'[x{i}]'
        off = acc - 0  # transition starts at the cut point, overlapping into the extended previous segment
        parts.append(f'{cur}[v{i}]xfade=transition={XF[tr]}:duration={tl}:offset={off:.4f}{out}')
        cur = out
        acc += segs[i][2]
    # end card: darken + blur the logo background
    e0 = 29 * BAR
    parts.append(f"{cur}split[ea][eb];[eb]trim=start={e0},setpts=PTS-STARTPTS,boxblur=14:2,eq=brightness=-0.2:saturation=1.1[ebb];"
                 f"[ea]trim=end={e0},setpts=PTS-STARTPTS[eaa];[eaa][ebb]concat=n=2:v=1:a=0[ec]")
    filters = ['vignette=PI/5']
    for f in FLASHES:
        filters.append(f"drawbox=x=0:y=0:w=iw:h=ih:color=white@0.8:t=fill:enable='between(t,{f:.3f},{f + 0.07:.3f})'")
    for (a, b, txt, font, size, y, style) in TEXTS:
        fi = 0.12 if style != 'sub' else 0.35
        alpha = f"if(lt(t,{a + fi:.3f}),(t-{a:.3f})/{fi},if(gt(t,{b - 0.12:.3f}),({b:.3f}-t)/0.12,1))"
        drift = f"+(1-min(1,(t-{a:.3f})/0.25))*40" if style == 'hit' else ''
        common = f"fontfile='{font}':text='{esc(txt)}':fontsize={size}:x=(w-text_w)/2:enable='between(t,{a:.3f},{b:.3f})':alpha='{alpha}'"
        if style in ('hit', 'title'):
            filters.append(f"drawtext={common}:y='{y}{drift}+8':fontcolor=0xE10600")
            filters.append(f"drawtext={common}:y='{y}{drift}':fontcolor=white:borderw=3:bordercolor=black@0.6")
        else:
            filters.append(f"drawtext={common}:y='{y}':fontcolor=white:borderw=2:bordercolor=black@0.5")
    filters.append(f"drawbox=x=(iw-520)/2:y=ih*0.36+165:w=520:h=8:color=0xE10600@1:t=fill:enable='gte(t,{e0 + 0.3:.3f})'")
    parts.append(f"[ec]{','.join(filters)},format=yuv420p[vout]")

    # audio: music + per-segment Doppler engine slices + crowd beds + transition SFX
    n = len(segs)
    ai = n
    inputs += ['-i', A + 'beat2.wav']
    # cold open: music ducked to 0.25 so the single pass carries it, back up 7.2-7.5 s into the drop
    alabels.append(f"[{ai}:a]volume='if(lt(t,7.2),0.25,if(lt(t,7.5),0.25+(t-7.2)/0.3*0.6,0.85))':eval=frame[mus]")
    k = ai + 1
    mixins = ['[mus]']
    for i, (clip, ss, dur, sp, tr, tl) in enumerate(segs):
        ew = C + clip + '.engine.wav'
        if not os.path.exists(ew):
            continue
        inputs += ['-i', ew]
        slow = f',asetrate={int(48000 * sp)},aresample=48000' if sp != 1.0 else ''
        quiet = 3.5 if clip[0] == 'A' else 2.6 if clip[0] in 'FI' else 0.7  # the crowd/Doppler shots carry the sound; elsewhere under the music
        fade = min(0.08, dur / 4)
        parts.append(f'[{k}:a]atrim=start={ss:.3f}:duration={dur * sp:.3f},asetpts=PTS-STARTPTS{slow},atrim=duration={dur:.3f},'
                     f'afade=t=in:d={fade}:curve=tri,afade=t=out:st={dur - fade:.3f}:d={fade},volume={quiet},'
                     f'adelay={int(starts[i] * 1000)}|{int(starts[i] * 1000)}[e{i}]')
        mixins.append(f'[e{i}]')
        k += 1
    # crowd: the offline WorldAudio crowd swell under the crowd shots
    crowd = A + 'world_crowd_pass.wav'
    if os.path.exists(crowd):
        for i, (clip, ss, dur, sp, tr, tl) in enumerate(segs):
            if clip[0] not in 'FI':
                continue
            inputs += ['-i', crowd]
            parts.append(f'[{k}:a]atrim=start=1.5:duration={min(6.5, dur):.3f},asetpts=PTS-STARTPTS,volume=0.9,'
                         f'afade=t=in:d=0.4,afade=t=out:st={max(0.1, min(6.5, dur) - 0.6):.3f}:d=0.6,'
                         f'adelay={int(starts[i] * 1000)}|{int(starts[i] * 1000)}[cr{i}]')
            mixins.append(f'[cr{i}]')
            k += 1
    # cold open: whoosh peaking at the pass (4.25 s) + a cheer swell right after it
    inputs += ['-i', A + 'whoosh.wav']
    parts.append(f'[{k}:a]volume=0.8,adelay=3950|3950[pw]')
    mixins.append('[pw]')
    k += 1
    if os.path.exists(crowd):
        inputs += ['-i', crowd]
        parts.append(f'[{k}:a]atrim=start=2.0:duration=4.0,asetpts=PTS-STARTPTS,volume=0.6,afade=t=in:d=0.3,afade=t=out:st=3.0:d=1.0,adelay=3000|3000[pc]')
        mixins.append('[pc]')
        k += 1
    # transition SFX
    sfx = {'whip': 'whoosh', 'sweep': 'shimmer', 'zoom': 'whoosh', 'flash': 'impact'}
    for i, s in enumerate(segs):
        name = sfx.get(s[4])
        if not name:
            continue
        inputs += ['-i', A + name + '.wav']
        lead = 0.3 if name == 'whoosh' else (0.4 if name == 'shimmer' else 0)
        at = max(0, starts[i] - lead)
        vol = {'whoosh': 0.5, 'shimmer': 0.25, 'impact': 0.45}[name]
        parts.append(f'[{k}:a]volume={vol},adelay={int(at * 1000)}|{int(at * 1000)}[sf{i}]')
        mixins.append(f'[sf{i}]')
        k += 1
    parts.append(f"{''.join(mixins)}amix=inputs={len(mixins)}:normalize=0:duration=longest,atrim=duration={total:.3f},"
                 f"afade=t=out:st={total - 1.2:.3f}:d=1.2,alimiter=limit=0.95[aout]")
    parts = alabels + parts
    os.makedirs('promo/out', exist_ok=True)
    out = sys.argv[1] if len(sys.argv) > 1 else 'promo/out/apex_drive_reel_v2.mp4'
    cmd = ['ffmpeg', '-v', 'error', '-y', *inputs, '-filter_complex', ';'.join(parts), '-map', '[vout]', '-map', '[aout]',
           '-t', f'{total:.3f}', '-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-maxrate', '20M', '-bufsize', '40M',
           '-profile:v', 'high', '-r', str(FPS), '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-movflags', '+faststart', out]
    print(f'total {total:.3f} s, {n} segments, {len(mixins)} audio layers')
    subprocess.run(cmd, check=True)
    print(out)


if __name__ == '__main__':
    main()
