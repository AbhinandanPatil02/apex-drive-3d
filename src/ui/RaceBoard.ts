import { addStyle, el, fmtGap, fmtTime, paintCss, type RacePlayer, type RaceRoom } from './raceFormat.ts';

const css = `
.rb{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef1f5;background:rgba(11,13,16,.62);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);border:1px solid rgba(255,255,255,.08);border-radius:12px;padding:6px;min-width:200px;max-width:260px;pointer-events:none;user-select:none}
.rb ol{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.rb li{display:grid;grid-template-columns:22px 10px 1fr auto;align-items:center;gap:7px;padding:4px 6px;border-radius:8px;font-size:13px;line-height:1.2}
.rb li.me{background:rgba(90,169,255,.22);outline:1px solid rgba(90,169,255,.6)}
.rb li.off{opacity:.5}
.rb .p{font-weight:750;text-align:right;font-variant-numeric:tabular-nums}
.rb .d{width:10px;height:10px;border-radius:50%;border:1px solid rgba(255,255,255,.4)}
.rb .n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.rb .s{color:#9aa4b1;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}
.rb .s.fin{color:#8ff0b2}
.rb .s.dnf{color:#ff8a80}
.rb .hd{display:flex;justify-content:space-between;color:#9aa4b1;font-size:11px;letter-spacing:.08em;text-transform:uppercase;padding:2px 6px 4px}
@media (max-width:700px){.rb{min-width:150px;max-width:190px}.rb li{font-size:12px;padding:3px 5px}.rb .hd{display:none}}
`;

/**
 * Compact live positions board for the HUD: sorted by live position, your row highlighted, lap counter,
 * FIN time / DNF marks, gap to the winner for finishers. Cheap to call every frame (rebuilds only on change).
 */
export class RaceBoard {
  readonly el = el('div', 'rb');
  private head = el('div', 'hd');
  private list = el('ol');
  private sig = '';

  constructor(parent: HTMLElement) {
    addStyle('rb-style', css);
    this.el.dataset.ui = 'race-board';
    this.list.setAttribute('aria-label', 'Race positions');
    this.el.append(this.head, this.list);
    parent.appendChild(this.el);
  }

  update(room: RaceRoom, you: string) {
    const rows = [...room.players].sort((a, b) => pos(a) - pos(b));
    const leaderTotal = rows.find((p) => p.race?.finished && p.race.totalMs != null)?.race?.totalMs ?? null;
    const me = room.players.find((p) => p.id === you);
    const myLap = Math.min(room.laps, (me?.race?.lap ?? 0) + (me?.race?.finished ? 0 : 1));
    const sig = JSON.stringify([room.laps, room.phase, you, myLap, rows.map((p) => [p.id, p.name, p.car, p.paint, p.connected, p.race])]);
    if (sig === this.sig) return;
    this.sig = sig;

    this.head.replaceChildren(el('span', undefined, 'Pos'), el('span', undefined, me?.race?.finished ? 'Finished' : `Lap ${myLap}/${room.laps}`));
    this.list.replaceChildren(
      ...rows.map((p, i) => {
        const r = p.race;
        const li = el('li', [p.id === you ? 'me' : '', p.connected === false ? 'off' : ''].filter(Boolean).join(' '));
        li.dataset.player = p.id;
        const dot = el('span', 'd');
        dot.style.background = paintCss(p.car, p.paint);
        let status: HTMLElement;
        if (r?.finished && r.totalMs != null) {
          const gap = leaderTotal != null && r.totalMs > leaderTotal ? fmtGap(r.totalMs - leaderTotal) : fmtTime(r.totalMs);
          status = el('span', 's fin', gap);
        } else if (r?.finished || (room.phase === 'results' && !r?.finished)) {
          status = el('span', 's dnf', 'DNF');
        } else {
          status = el('span', 's', `L${Math.min(room.laps, (r?.lap ?? 0) + 1)}`);
        }
        li.append(el('span', 'p', String(r?.position ?? i + 1)), dot, el('span', 'n', p.name), status);
        return li;
      }),
    );
  }

  show(on: boolean) {
    this.el.hidden = !on;
  }

  dispose() {
    this.el.remove();
  }
}

function pos(p: RacePlayer) {
  return p.race?.position ?? 99;
}
