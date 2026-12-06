"""Cut the 60 s Instagram Reel from promo/clips/*.mp4 + promo/audio/beat.wav.
Run: python promo/tools/edit.py   ->  promo/out/apex_drive_reel.mp4 (1080x1920, 30 fps, H.264 + AAC)
Timeline is on the beat grid: 128 BPM, 1 bar = 1.875 s (beat.py sections: intro 0-2, build 2, drop A 3-14,
break 15-16, drop B 17-28, end card 29-31)."""
import subprocess, os, sys

BAR = 1.875
B = BAR / 4
FPS = 30
URL = 'apex-drive-3d.mrsinchan002.workers.dev'
C = 'promo/clips/'
FONT = 'promo/fonts/impact.ttf'
FONT2 = 'promo/fonts/bahnschrift.ttf'

# (clip, source start s, output duration s, speed)   speed < 1 = slow motion
SEGMENTS = [
    # intro: slow, dark, moody
    ('valley_night_hood', 1.0, BAR, 0.5),
    ('city_night_chase', 2.0, BAR, 0.5),
    # build: four quick cuts on the snare roll, speeding up
    ('valley_night_chase', 1.0, B, 1.0),
    ('city_night_far', 1.0, B, 1.0),
    ('beach_day_chase', 1.0, B, 1.3),
    ('city_day_chase', 1.0, B, 1.6),
    # drop A (bars 3-14): day
    ('valley_day_boost', 1.0, 2 * BAR, 1.0),
    ('valley_day_far', 0.5, BAR, 1.0),
    ('city_day_chase', 2.5, BAR, 1.0),
    ('beach_day_chase', 3.0, BAR, 1.0),
    ('city_day_far', 1.0, BAR, 1.0),
    ('valley_day_chase', 1.5, 2 * B, 1.0),
    ('city_day_far', 4.0, 2 * B, 1.0),
    ('beach_day_far', 1.0, BAR, 1.0),
    ('valley_day_boost', 4.0, BAR, 1.0),
    ('beach_day_pier', 0.5, 2 * B, 1.0),
    ('city_day_chase', 5.5, 2 * B, 1.0),
    ('valley_day_chase', 4.0, BAR, 1.0),
    ('valley_day_boost', 6.0, BAR, 1.0),
    # break (bars 15-16): slow motion night
    ('beach_day_pier', 4.0, BAR, 0.5),
    ('beach_night_chase', 2.0, BAR, 0.5),
    # drop B (bars 17-28): night, faster cuts
    ('city_night_chase', 0.5, BAR, 1.0),
    ('beach_night_lighthouse', 4.0, BAR, 1.0),
    ('city_night_far', 3.0, 2 * B, 1.0),
    ('valley_night_chase', 5.0, 2 * B, 1.0),
    ('city_night_far', 5.5, BAR, 1.0),
    ('valley_night_hood', 3.5, BAR, 1.0),
    ('city_night_chase', 5.0, 2 * B, 1.0),
    ('valley_night_far', 5.0, 2 * B, 1.0),
    ('beach_day_chase', 6.0, 2 * B, 1.0),
    ('valley_day_chase', 7.0, 2 * B, 1.0),
    ('city_day_far', 6.5, BAR, 1.0),
    ('city_night_far', 7.0, BAR, 1.0),
    ('valley_night_chase', 7.5, B, 1.0),
    ('city_night_chase', 8.0, B, 1.0),
    ('beach_night_chase', 6.5, B, 1.0),
    ('valley_day_boost', 7.5, B, 1.0),
    ('valley_day_far', 7.0, BAR, 1.0),
    ('city_night_chase', 3.0, BAR, 0.75),
    # end card background (3 bars)
    ('valley_night_far', 3.0, 3 * BAR, 0.4),
]

# (start, end, text, font, size, y, style)   style: 'hit' = punch-in fade, 'sub' = small caps line
TEXTS = [
    (0.15, BAR - 0.1, 'FEEL IT.', FONT, 150, 'h*0.42', 'hit'),
    (BAR + 0.1, 2 * BAR - 0.1, 'HEAR IT.', FONT, 150, 'h*0.42', 'hit'),
    (2 * BAR + 2 * B, 3 * BAR, 'DRIVE IT.', FONT, 150, 'h*0.42', 'hit'),
    (3 * BAR, 5 * BAR - 0.1, 'APEX DRIVE 3D', FONT, 160, 'h*0.18', 'title'),
    (5 * BAR, 7 * BAR, '5 CARS', FONT, 140, 'h*0.16', 'hit'),
    (7 * BAR, 9 * BAR, '3 WORLDS', FONT, 140, 'h*0.16', 'hit'),
    (9 * BAR, 9 * BAR + 2 * B, 'HILLS', FONT, 160, 'h*0.16', 'hit'),
    (9 * BAR + 2 * B, 10 * BAR, 'CITY', FONT, 160, 'h*0.16', 'hit'),
    (10 * BAR, 11 * BAR, 'BEACH', FONT, 160, 'h*0.16', 'hit'),
    (11 * BAR, 13 * BAR, 'NITRO', FONT, 170, 'h*0.16', 'hit'),
    (13 * BAR, 15 * BAR, 'FULL SEND', FONT, 150, 'h*0.16', 'hit'),
    (15 * BAR + 0.1, 16 * BAR, 'DAY', FONT, 170, 'h*0.42', 'hit'),
    (16 * BAR, 17 * BAR, 'OR NIGHT', FONT, 170, 'h*0.42', 'hit'),
    (17 * BAR, 19 * BAR, 'RACE YOUR FRIENDS', FONT, 120, 'h*0.16', 'hit'),
    (19 * BAR, 21 * BAR, 'ONLINE', FONT, 170, 'h*0.16', 'hit'),
    (21 * BAR, 23 * BAR, 'NO DOWNLOAD', FONT, 140, 'h*0.16', 'hit'),
    (23 * BAR, 25 * BAR, 'PLAYS IN YOUR BROWSER', FONT, 104, 'h*0.16', 'hit'),
    (25 * BAR, 27 * BAR, 'PHONE OR PC', FONT, 140, 'h*0.16', 'hit'),
    (27 * BAR, 29 * BAR, 'READY?', FONT, 170, 'h*0.42', 'hit'),
    (29 * BAR, 32 * BAR, 'APEX DRIVE 3D', FONT, 170, 'h*0.36', 'title'),
    (29 * BAR + 0.5, 32 * BAR, 'PLAY FREE NOW', FONT2, 76, 'h*0.36+190', 'sub'),
    (29 * BAR + 0.9, 32 * BAR, URL, FONT2, 44, 'h*0.36+300', 'sub'),
    (29 * BAR + 1.3, 32 * BAR, 'LINK IN BIO', FONT2, 56, 'h*0.36+390', 'sub'),
]
# white flashes on the drops / section changes
FLASHES = [3 * BAR, 15 * BAR, 17 * BAR, 29 * BAR]


def esc(s):
    return s.replace('\\', '\\\\').replace(':', '\\:').replace("'", "\\'").replace(',', '\\,').replace('.', '.')


def build():
    inputs, parts = [], []
    names = sorted({s[0] for s in SEGMENTS})
    for n in names:
        p = C + n + '.mp4'
        if not os.path.exists(p):
            sys.exit(f'missing clip {p}')
        inputs += ['-i', p]
    idx = {n: i for i, n in enumerate(names)}
    t = 0.0
    for k, (n, ss, dur, sp) in enumerate(SEGMENTS):
        src = dur * sp
        # graded per section: night cooler/contrasty, day punchy
        grade = 'eq=contrast=1.12:saturation=1.25:gamma=0.97' if 'day' in n else 'eq=contrast=1.18:saturation=1.3:brightness=-0.02'
        parts.append(f'[{idx[n]}:v]trim=start={ss:.3f}:duration={src:.3f},setpts=(PTS-STARTPTS)/{sp},fps={FPS},{grade},'
                     f'scale=1080:1920,setsar=1,trim=duration={dur:.4f}[s{k}]')
        t += dur
    total = t
    chain = ''.join(f'[s{k}]' for k in range(len(SEGMENTS))) + f'concat=n={len(SEGMENTS)}:v=1:a=0[cat]'
    parts.append(chain)
    v = '[cat]'
    # end card: darken + blur background
    e0 = 29 * BAR
    parts.append(f"{v}split[a][b];[b]trim=start={e0},setpts=PTS-STARTPTS,boxblur=18:2,eq=brightness=-0.18:saturation=1.1[bb];"
                 f"[a]trim=end={e0},setpts=PTS-STARTPTS[aa];[aa][bb]concat=n=2:v=1:a=0[ec]")
    v = '[ec]'
    # vignette + subtle grain
    parts.append(f'{v}vignette=PI/5[vg]')
    v = '[vg]'
    filters = []
    for f in FLASHES:
        filters.append(f"drawbox=x=0:y=0:w=iw:h=ih:color=white@0.85:t=fill:enable='between(t,{f:.3f},{f + 0.07:.3f})'")
        filters.append(f"drawbox=x=0:y=0:w=iw:h=ih:color=white@0.4:t=fill:enable='between(t,{f + 0.07:.3f},{f + 0.14:.3f})'")
    for (a, b, txt, font, size, y, style) in TEXTS:
        fade_in = 0.12 if style != 'sub' else 0.35
        alpha = f"if(lt(t,{a + fade_in:.3f}),(t-{a:.3f})/{fade_in},if(gt(t,{b - 0.12:.3f}),({b:.3f}-t)/0.12,1))"
        drift = f"+(1-min(1,(t-{a:.3f})/0.25))*40" if style == 'hit' else ''
        common = f"fontfile='{font}':text='{esc(txt)}':fontsize={size}:x=(w-text_w)/2:enable='between(t,{a:.3f},{b:.3f})':alpha='{alpha}'"
        if style in ('hit', 'title'):
            # glow-ish shadow + red accent shadow + white text
            filters.append(f"drawtext={common}:y='{y}{drift}+8':fontcolor=0xE10600:shadowx=0:shadowy=0")
            filters.append(f"drawtext={common}:y='{y}{drift}':fontcolor=white:borderw=3:bordercolor=black@0.6")
        else:
            filters.append(f"drawtext={common}:y='{y}':fontcolor=white:borderw=2:bordercolor=black@0.5")
    # red accent bar under the title on the end card
    filters.append(f"drawbox=x=(iw-520)/2:y=ih*0.36+165:w=520:h=8:color=0xE10600@1:t=fill:enable='gte(t,{e0 + 0.3:.3f})'")
    parts.append(f"{v}{','.join(filters)},format=yuv420p[vout]")

    # audio: beat + engine bed (ducked) under it
    ai = len(names)
    inputs += ['-i', 'promo/audio/beat.wav']
    eng = 'promo/clips/audio_valley.webm'
    have_eng = os.path.exists(eng)
    if have_eng:
        inputs += ['-i', eng]
        parts.append(f"[{ai + 1}:a]atrim=start=3,asetpts=PTS-STARTPTS,highpass=f=60,volume=0.55,afade=t=in:d=1.5,"
                     f"afade=t=out:st={e0 - 0.5:.2f}:d=1.5,apad,atrim=duration={total:.3f}[eng];"
                     f"[{ai}:a][eng]amix=inputs=2:weights='1 0.6':normalize=0,alimiter=limit=0.95[aout]")
    else:
        parts.append(f'[{ai}:a]anull[aout]')
    os.makedirs('promo/out', exist_ok=True)
    out = 'promo/out/apex_drive_reel.mp4'
    cmd = ['ffmpeg', '-v', 'error', '-y', *inputs, '-filter_complex', ';'.join(parts), '-map', '[vout]', '-map', '[aout]',
           '-t', f'{total:.3f}', '-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-maxrate', '20M', '-bufsize', '40M', '-profile:v', 'high', '-r', str(FPS),
           '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-movflags', '+faststart', out]
    print(f'total {total:.3f} s, {len(SEGMENTS)} cuts')
    subprocess.run(cmd, check=True)
    print(out)


if __name__ == '__main__':
    build()
