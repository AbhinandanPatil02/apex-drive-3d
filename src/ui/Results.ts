import { addStyle, carName, el, fmtGap, fmtTime, ordinal, paintCss, type RaceResult, type RaceRoom } from './raceFormat.ts';

export interface ResultsOptions {
  room: RaceRoom;
  /** your player id */
  you: string;
  isHost: boolean;
  /** host: same grid, straight into a new countdown */
  onRestart?: () => void;
  /** host: everyone back to the lobby */
  onLobby?: () => void;
  /** leave the room */
  onLeave?: () => void;
}

export interface ResultsHandle {
  readonly el: HTMLElement;
  /** feed every room update (results arrive / host changes / phase moves on) */
  update(room: RaceRoom, isHost?: boolean): void;
  close(): void;
}

const css = `
.rs{position:fixed;inset:0;z-index:35;display:grid;grid-template-rows:auto 1fr auto;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef1f5;background:radial-gradient(ellipse at 50% 30%,rgba(22,32,45,.94) 0%,rgba(11,13,16,.97) 70%);overflow:auto;animation:rs-in .35s ease}
@keyframes rs-in{from{opacity:0;transform:scale(1.02)}to{opacity:1;transform:none}}
.rs header{padding:22px 28px 4px;display:flex;align-items:baseline;gap:14px;flex-wrap:wrap}
.rs h1{margin:0;font-size:24px;font-weight:700;letter-spacing:.06em}
.rs header span{color:#9aa4b1;font-size:14px}
.rs main{padding:8px 28px;max-width:980px;width:100%;box-sizing:border-box;margin:0 auto;display:flex;flex-direction:column;gap:18px}
.rs .you{font-size:18px;font-weight:650}
.rs .you b{color:#5aa9ff}
.rs .podium{display:grid;grid-template-columns:1fr 1fr 1fr;align-items:end;gap:12px;max-width:640px;width:100%;margin:6px auto 0}
.rs .step{display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;min-width:0}
.rs .step .who{font-weight:650;font-size:15px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rs .step .car{color:#9aa4b1;font-size:12px;display:flex;align-items:center;gap:6px}
.rs .step .t{font-variant-numeric:tabular-nums;font-size:13px;color:#cfd6df}
.rs .block{width:100%;border-radius:10px 10px 4px 4px;display:grid;place-items:center;font-size:30px;font-weight:800;color:#0b0d10}
.rs .p1 .block{height:120px;background:linear-gradient(#ffd86b,#d9a520)}
.rs .p2 .block{height:88px;background:linear-gradient(#e3e7ec,#a9b2bc)}
.rs .p3 .block{height:64px;background:linear-gradient(#e7a878,#b06a3a)}
.rs .step.me .who{color:#5aa9ff}
.rs .empty .block{background:rgba(255,255,255,.05);color:#3a414b}
.rs table{width:100%;border-collapse:collapse;font-size:14px}
.rs th{color:#9aa4b1;font-weight:500;font-size:12px;letter-spacing:.06em;text-transform:uppercase;text-align:left;padding:6px 8px;border-bottom:1px solid rgba(255,255,255,.08)}
.rs td{padding:8px;border-bottom:1px solid rgba(255,255,255,.05);font-variant-numeric:tabular-nums}
.rs td.num,.rs th.num{text-align:right}
.rs tr.me td{background:rgba(90,169,255,.14)}
.rs tr.me td:first-child{box-shadow:inset 3px 0 0 #5aa9ff}
.rs .dot{display:inline-block;width:10px;height:10px;border-radius:50%;border:1px solid rgba(255,255,255,.4);vertical-align:-1px;margin-right:6px}
.rs .dnf{color:#ff8a80;font-weight:600}
.rs .best{color:#c79bff}
.rs footer{display:flex;gap:10px;padding:14px 28px 22px;justify-content:space-between;flex-wrap:wrap;align-items:center}
.rs footer .host{display:flex;gap:10px;flex-wrap:wrap}
.rs button{font:inherit;font-size:14px;color:#eef1f5;background:#1a1f27;border:1px solid #2b3442;border-radius:10px;padding:10px 18px;min-height:44px;cursor:pointer}
.rs button:hover{border-color:#5aa9ff}
.rs button.primary{background:#2f7fe0;border-color:#5aa9ff;font-weight:650}
.rs .wait{color:#9aa4b1;font-size:14px}
@media (max-height:500px){.rs header{padding-top:12px}.rs main{gap:10px}.rs .podium{max-width:520px}.rs .p1 .block{height:56px;font-size:22px}.rs .p2 .block{height:42px;font-size:22px}.rs .p3 .block{height:32px;font-size:22px}.rs .step .car{display:none}.rs td{padding:5px 8px}.rs footer{padding-top:8px;padding-bottom:12px}}
@media (max-width:600px){.rs header,.rs main,.rs footer{padding-left:14px;padding-right:14px}.rs .p1 .block{height:84px}.rs .p2 .block{height:62px}.rs .p3 .block{height:46px}.rs td,.rs th{padding:6px 4px}.rs .hide-s{display:none}}
`;

/** Results from the room: the server's final list once phase === 'results', else a provisional one from live race data */
function standings(room: RaceRoom): RaceResult[] {
  if (room.results && room.results.length) return [...room.results].sort((a, b) => a.position - b.position);
  return room.players
    .map((p) => ({
      id: p.id, name: p.name, car: p.car, paint: p.paint,
      position: p.race?.position ?? 99,
      totalMs: p.race?.finished ? (p.race.totalMs ?? null) : null,
      bestLapMs: p.race?.bestLapMs ?? null,
    }))
    .sort((a, b) => a.position - b.position);
}

/**
 * Race results: your place, a top-3 podium and the full classification (total, gap, best lap, DNF).
 * The host gets Race again / Back to lobby; others wait for the host. Everyone can Leave.
 */
export const Results = {
  open(container: HTMLElement, o: ResultsOptions): ResultsHandle {
    addStyle('rs-style', css);
    const root = el('div', 'rs');
    root.dataset.screen = 'results';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Race results');
    container.appendChild(root);
    let isHost = o.isHost;
    let room = o.room;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && isHost && room.phase === 'results') o.onRestart?.();
    };
    addEventListener('keydown', onKey);

    const render = () => {
      const list = standings(room);
      const final = room.phase === 'results';
      const me = list.find((r) => r.id === o.you);
      const winner = list.find((r) => r.totalMs != null);
      const fastest = list.reduce<RaceResult | null>((b, r) => (r.bestLapMs != null && (!b || r.bestLapMs < b.bestLapMs!) ? r : b), null);
      root.dataset.final = String(final);

      const header = el('header');
      header.append(el('h1', undefined, final ? 'Race results' : 'Finished!'), el('span', undefined, `${room.laps} lap${room.laps > 1 ? 's' : ''} · ${list.length} driver${list.length > 1 ? 's' : ''}`));

      const main = el('main');
      if (me) {
        const you = el('div', 'you');
        if (me.totalMs != null) you.append('You finished ', el('b', undefined, ordinal(me.position)), ` in ${fmtTime(me.totalMs)}`);
        else if (final) you.append('You did not finish');
        else you.append('Waiting for the others to finish…');
        main.append(you);
      }

      const podium = el('div', 'podium');
      podium.setAttribute('aria-label', 'Podium');
      for (const place of [2, 1, 3]) {
        const r = list.find((x) => x.position === place && x.totalMs != null);
        const step = el('div', `step p${place}${r ? '' : ' empty'}${r && r.id === o.you ? ' me' : ''}`);
        if (r) {
          const car = el('div', 'car');
          const dot = el('span', 'dot');
          dot.style.background = paintCss(r.car, r.paint);
          car.append(dot, carName(r.car));
          step.append(el('div', 'who', r.name), car, el('div', 't', fmtTime(r.totalMs)));
        }
        step.append(el('div', 'block', String(place)));
        podium.append(step);
      }
      main.append(podium);

      const table = el('table');
      const thead = el('thead');
      const hr = el('tr');
      for (const [t, c] of [['Pos', ''], ['Driver', ''], ['Car', 'hide-s'], ['Time', 'num'], ['Gap', 'num hide-s'], ['Best lap', 'num']] as const) hr.append(el('th', c || undefined, t));
      thead.append(hr);
      const tbody = el('tbody');
      for (const r of list) {
        const tr = el('tr', r.id === o.you ? 'me' : undefined);
        tr.dataset.player = r.id;
        const dot = el('span', 'dot');
        dot.style.background = paintCss(r.car, r.paint);
        const name = el('td');
        name.append(dot, r.id === o.you ? `${r.name} (you)` : r.name);
        const dnf = r.totalMs == null;
        const time = el('td', `num${dnf && final ? ' dnf' : ''}`, dnf ? (final ? 'DNF' : 'racing…') : fmtTime(r.totalMs));
        const gap = el('td', 'num hide-s', !dnf && winner && r.id !== winner.id ? fmtGap(r.totalMs! - winner.totalMs!) : '');
        const best = el('td', `num${fastest && fastest.id === r.id ? ' best' : ''}`, fmtTime(r.bestLapMs));
        if (fastest && fastest.id === r.id) best.title = 'Fastest lap';
        tr.append(el('td', undefined, dnf && final ? '—' : String(r.position)), name, el('td', 'hide-s', carName(r.car)), time, gap, best);
        tbody.append(tr);
      }
      table.append(thead, tbody);
      main.append(table);

      const footer = el('footer');
      const leave = el('button', undefined, 'Leave');
      leave.type = 'button';
      leave.addEventListener('click', () => o.onLeave?.());
      footer.append(leave);
      if (isHost && final) {
        const box = el('div', 'host');
        const lobby = el('button', undefined, 'Back to lobby');
        lobby.type = 'button';
        lobby.addEventListener('click', () => o.onLobby?.());
        const again = el('button', 'primary', 'Race again');
        again.type = 'button';
        again.addEventListener('click', () => o.onRestart?.());
        box.append(lobby, again);
        footer.append(box);
      } else {
        footer.append(el('span', 'wait', final ? 'Waiting for the host…' : 'Results are final when everyone finishes (or 60 s after the winner).'));
      }
      root.replaceChildren(header, main, footer);
    };
    render();

    return {
      el: root,
      update(r: RaceRoom, host?: boolean) {
        room = r;
        if (host !== undefined) isHost = host;
        render();
      },
      close() {
        removeEventListener('keydown', onKey);
        root.remove();
      },
    };
  },
};
