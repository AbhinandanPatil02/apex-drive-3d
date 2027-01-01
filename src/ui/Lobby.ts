import { ROUTE_NAMES, TRACKS } from '../config/tracks.ts';
import { CARS, CAR_ORDER } from '../config/cars.ts';
import { NetClient, NetError, type NetStatus } from '../net/NetClient.ts';
import {
  cleanNickname, normalizeCode, isValidCode, isCarId, ERROR_TEXT, LAPS_MIN, LAPS_MAX, MAX_PLAYERS, CODE_LENGTH, ROOM_TRACKS,
  type CarId, type PlayerInfo, type RoomInfo,
} from '../../shared/protocol.ts';
import { CarSelect, SWATCHES, paintFromColor, paintToColor } from './CarSelect.ts';
import type { PaintSpec } from '../vehicles/CarModel.ts';

export interface LobbyPick {
  carId: CarId;
  /** undefined = the car's default paint */
  paint?: PaintSpec;
}
export interface LobbyResult {
  client: NetClient;
  pick: LobbyPick;
}
export interface LobbyOptions {
  /** prefill the Join code (e.g. from a ?room=CODE link) */
  code?: string;
  /** with `code`: connect straight away with the saved nickname / car (back from results, or a reload) */
  rejoin?: boolean;
  carId?: string;
  paint?: PaintSpec;
}

const NAME_KEY = 'apex-drive-3d.nickname';
const CAR_KEY = 'apex-drive-3d.mpCar';

const css = `
.lb{position:fixed;inset:0;z-index:30;display:grid;grid-template-rows:auto 1fr auto;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef1f5;background:radial-gradient(ellipse at 50% 30%,#16202d 0%,#0b0d10 70%);overflow:auto}
.lb header{display:flex;align-items:baseline;gap:14px;padding:22px 28px 6px;flex-wrap:wrap}
.lb h1{margin:0;font-size:22px;font-weight:650;letter-spacing:.04em}
.lb header span{color:#9aa4b1;font-size:14px}
.lb main{padding:12px 28px;display:grid;gap:16px;align-content:start;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));max-width:1100px;width:100%;box-sizing:border-box;margin:0 auto}
.lb .panel{background:rgba(18,22,29,.88);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:16px 18px;display:flex;flex-direction:column;gap:10px}
.lb .panel h2{margin:0;font-size:15px;font-weight:650;letter-spacing:.03em}
.lb .panel p{margin:0;color:#9aa4b1;font-size:13px;line-height:1.4}
.lb label{color:#9aa4b1;font-size:12px;letter-spacing:.06em;text-transform:uppercase}
.lb input{background:#0f1319;border:1px solid #2b3442;border-radius:10px;color:#eef1f5;font:inherit;font-size:16px;padding:10px 12px;min-height:44px;box-sizing:border-box;width:100%}
.lb input:focus{outline:none;border-color:#5aa9ff}
.lb input.code{font-size:22px;letter-spacing:.3em;text-transform:uppercase;font-variant-numeric:tabular-nums;text-align:center}
.lb button{font:inherit;font-size:14px;color:#eef1f5;background:#1a1f27;border:1px solid #2b3442;border-radius:10px;padding:10px 16px;min-height:44px;cursor:pointer}
.lb button:hover:not(:disabled){border-color:#5aa9ff}
.lb button:disabled{opacity:.45;cursor:default}
.lb button.primary{background:#2f7fe0;border-color:#5aa9ff;font-weight:650}
.lb button.on{background:#1d4d2e;border-color:#4cc27a}
.lb .row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.lb .row > input{flex:1;min-width:120px}
.lb .car{display:flex;align-items:center;gap:10px;font-size:15px}
.lb .dot{width:16px;height:16px;border-radius:50%;border:1px solid rgba(255,255,255,.35);flex:none}
.lb .err{color:#ff8a80;font-size:14px;min-height:1.3em;padding:0 28px;max-width:1100px;margin:0 auto;width:100%;box-sizing:border-box}
.lb footer{display:flex;gap:10px;padding:14px 28px 22px;justify-content:space-between;flex-wrap:wrap}
.lb .bigcode{font-size:44px;font-weight:750;letter-spacing:.22em;font-variant-numeric:tabular-nums;color:#5aa9ff;line-height:1.1}
.lb .banner{display:none;margin:0 28px;padding:10px 14px;border-radius:10px;background:rgba(224,160,40,.16);border:1px solid #e0a028;color:#ffd27a;font-size:14px}
.lb .banner.on{display:block}
.lb ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.lb li{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:10px;background:#12161d;font-size:14px}
.lb li.me{outline:1px solid #5aa9ff}
.lb li.off{opacity:.55}
.lb li .nm{font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lb li .cn{color:#9aa4b1;font-size:13px}
.lb .badge{font-size:11px;font-weight:700;letter-spacing:.06em;padding:2px 7px;border-radius:6px;background:#2b3442;color:#cfd6df}
.lb .badge.host{background:#5aa9ff;color:#0b0d10}
.lb .badge.ready{background:#1d4d2e;color:#8ff0b2}
.lb .badge.wait{background:#3a2f1a;color:#ffd27a}
.lb .badge.recon{background:#4a1f1c;color:#ff8a80}
.lb .laps{display:flex;gap:6px}
.lb .laps button{min-width:44px;padding:8px 0}
.lb .hint{color:#9aa4b1;font-size:13px}
@media (max-width:600px){.lb header,.lb main,.lb footer{padding-left:14px;padding-right:14px}.lb .bigcode{font-size:34px}}
`;

function hex(c: number) {
  return `#${c.toString(16).padStart(6, '0')}`;
}

function carColor(car: string, paint: number | null) {
  if (paint != null) return hex(paint);
  return hex(CARS[car]?.paint?.color ?? 0x141416);
}

function paintName(p?: PaintSpec) {
  if (!p) return 'Default paint';
  return SWATCHES.find((s) => s.paint?.color === p.color)?.name ?? 'Custom paint';
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * Multiplayer lobby (M6): nickname + car, create a room or join one by code, then the room screen (code, copy
 * link, players with ready / host / connection state, laps and Start for the host). Resolves when the room leaves
 * the 'lobby' phase (the host pressed Start) with the live client, or null on Back.
 */
export const Lobby = {
  open(container: HTMLElement, opts: LobbyOptions = {}): Promise<LobbyResult | null> {
    return new Promise((resolve) => {
      new LobbyScreen(container, opts, resolve);
    });
  },
};

class LobbyScreen {
  private root = el('div', 'lb');
  private err = el('div', 'err');
  private banner = el('div', 'banner');
  private client: NetClient | null = null;
  private offs: (() => void)[] = [];
  private pick: LobbyPick;
  private busy = false;
  private finished = false;
  private picking = false;

  constructor(
    private container: HTMLElement,
    private opts: LobbyOptions,
    private resolve: (r: LobbyResult | null) => void,
  ) {
    if (!document.getElementById('lb-style')) {
      const st = document.createElement('style');
      st.id = 'lb-style';
      st.textContent = css;
      document.head.appendChild(st);
    }
    this.root.dataset.screen = 'lobby';
    this.err.setAttribute('role', 'alert');
    this.banner.setAttribute('role', 'status');
    this.pick = this.initialPick();
    container.appendChild(this.root);
    addEventListener('keydown', this.onKey);
    this.showHome();
    if (opts.rejoin) void this.autoJoin();
  }

  /** rejoin the room in opts.code without clicks; on failure stay on the home view with the code prefilled */
  private async autoJoin() {
    const code = normalizeCode(this.opts.code ?? '');
    const name = cleanNickname(localStorage.getItem(NAME_KEY));
    if (!isValidCode(code) || !name) return; // nothing to rejoin with: the normal Join form is already showing
    this.root.dataset.view = 'rejoining';
    this.busy = true;
    for (const b of this.root.querySelectorAll('button')) b.disabled = true;
    this.setError(`Rejoining room ${code}…`);
    try {
      await this.enter(code, name);
    } catch (e) {
      this.busy = false;
      this.showHome(e instanceof Error ? e.message : String(e));
    }
  }

  private initialPick(): LobbyPick {
    if (this.opts.carId && isCarId(this.opts.carId) && CARS[this.opts.carId]) {
      return { carId: this.opts.carId, paint: this.opts.paint };
    }
    try {
      const saved = JSON.parse(localStorage.getItem(CAR_KEY) ?? 'null') as { carId: string; paint: number | null } | null;
      if (saved && isCarId(saved.carId) && CARS[saved.carId]) return { carId: saved.carId, paint: paintFromColor(saved.paint) };
    } catch {
      /* ignore a corrupt entry */
    }
    return { carId: CAR_ORDER[0] as CarId };
  }

  private savePick() {
    localStorage.setItem(CAR_KEY, JSON.stringify({ carId: this.pick.carId, paint: paintToColor(this.pick.paint) }));
  }

  private setError(msg = '') {
    this.err.textContent = msg;
  }

  private onKey = (e: KeyboardEvent) => {
    if (this.picking || e.code !== 'Escape') return;
    if (this.root.dataset.view === 'home' && !this.busy) this.finish(null);
  };

  // ------------------------------------------------------------------ home: nickname, car, create / join
  private showHome(message = '') {
    this.root.dataset.view = 'home';
    delete this.root.dataset.code;
    this.root.replaceChildren();
    const header = el('header');
    header.append(el('h1', undefined, 'Multiplayer'), el('span', undefined, `Race up to ${MAX_PLAYERS} friends on the same track`));

    const main = el('main');
    // you
    const you = el('section', 'panel');
    you.append(el('h2', undefined, 'You'));
    const nameLab = el('label', undefined, 'Nickname');
    const name = el('input');
    name.id = 'lb-name';
    nameLab.htmlFor = name.id;
    name.maxLength = 16;
    name.setAttribute('autocomplete', 'nickname');
    name.placeholder = 'Your name';
    name.value = localStorage.getItem(NAME_KEY) ?? '';
    const carRow = el('div', 'row');
    const car = el('div', 'car');
    const dot = el('span', 'dot');
    dot.style.background = carColor(this.pick.carId, paintToColor(this.pick.paint));
    car.append(dot, el('span', undefined, `${CARS[this.pick.carId].name} · ${paintName(this.pick.paint)}`));
    const change = el('button', undefined, 'Change car');
    change.type = 'button';
    change.addEventListener('click', () => void this.changeCar(() => this.showHome()));
    carRow.append(car, change);
    you.append(nameLab, name, carRow);

    // create
    const create = el('section', 'panel');
    create.append(el('h2', undefined, 'Create a room'), el('p', undefined, 'Get a code to share. You are the host: you choose the laps and start the race.'));
    const createBtn = el('button', 'primary', 'Create room');
    createBtn.type = 'button';
    create.append(createBtn);

    // join
    const join = el('section', 'panel');
    join.append(el('h2', undefined, 'Join a room'), el('p', undefined, 'Enter the code a friend shared with you.'));
    const codeRow = el('div', 'row');
    const code = el('input', 'code');
    code.id = 'lb-code';
    code.setAttribute('aria-label', 'Room code');
    code.maxLength = CODE_LENGTH;
    code.autocomplete = 'off';
    code.spellcheck = false;
    code.placeholder = '······';
    code.value = normalizeCode(this.opts.code ?? '');
    const joinBtn = el('button', 'primary', 'Join');
    joinBtn.type = 'button';
    codeRow.append(code, joinBtn);
    join.append(codeRow);
    main.append(you, create, join);

    const footer = el('footer');
    const back = el('button', undefined, 'Back');
    back.type = 'button';
    back.addEventListener('click', () => this.finish(null));
    footer.append(back);

    this.root.append(header, main, this.err, footer);
    this.setError(message);

    const nickname = () => {
      const n = cleanNickname(name.value);
      if (!n) {
        this.setError(ERROR_TEXT.bad_name);
        name.focus();
        return null;
      }
      localStorage.setItem(NAME_KEY, n);
      return n;
    };
    const lock = (on: boolean) => {
      this.busy = on;
      for (const b of [createBtn, joinBtn, change, back]) b.disabled = on;
    };
    createBtn.addEventListener('click', async () => {
      const n = nickname();
      if (!n || this.busy) return;
      this.setError();
      lock(true);
      createBtn.textContent = 'Creating…';
      try {
        const c = await NetClient.createRoom();
        await this.enter(c, n);
      } catch (e) {
        lock(false);
        createBtn.textContent = 'Create room';
        this.setError(e instanceof Error ? e.message : String(e));
      }
    });
    const doJoin = async () => {
      const n = nickname();
      if (!n || this.busy) return;
      const c = normalizeCode(code.value);
      code.value = c;
      if (!isValidCode(c)) {
        this.setError(`A room code is ${CODE_LENGTH} letters and numbers.`);
        code.focus();
        return;
      }
      this.setError();
      lock(true);
      joinBtn.textContent = 'Joining…';
      try {
        const info = await NetClient.lookup(c);
        if (!info.exists) throw new NetError('room_not_found');
        if (info.full) throw new NetError('room_full');
        if (info.phase !== 'lobby') throw new NetError('race_in_progress');
        await this.enter(c, n);
      } catch (e) {
        lock(false);
        joinBtn.textContent = 'Join';
        this.setError(e instanceof Error ? e.message : String(e));
      }
    };
    joinBtn.addEventListener('click', () => void doJoin());
    code.addEventListener('input', () => {
      const v = normalizeCode(code.value).slice(0, CODE_LENGTH);
      if (v !== code.value) code.value = v;
    });
    code.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void doJoin();
    });
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') (code.value ? joinBtn : createBtn).click();
    });
    (this.opts.code ? (name.value ? joinBtn : name) : name).focus();
  }

  private async changeCar(after: () => void) {
    this.picking = true;
    const p = await CarSelect.open(this.container, { carId: this.pick.carId, paint: this.pick.paint }, { back: true, confirm: 'Choose', noTime: true });
    this.picking = false;
    if (p && isCarId(p.carId)) {
      this.pick = { carId: p.carId, paint: p.paint };
      this.savePick();
      this.client?.setCar(p.carId, paintToColor(p.paint));
    }
    after();
  }

  /** connect to a room and switch to the room view (throws NetError) */
  private async enter(code: string, name: string) {
    const client = new NetClient(code);
    await client.connect({ name, car: this.pick.carId, paint: paintToColor(this.pick.paint) });
    this.busy = false;
    this.client = client;
    this.offs.push(
      client.on('room', (r) => this.onRoom(r)),
      client.on('status', (s) => this.onStatus(s)),
      client.on('error', (e, fatal) => {
        if (fatal) {
          this.dropClient();
          this.showHome(e.message);
        } else {
          this.setError(e.message);
        }
      }),
    );
    this.showRoom();
  }

  private dropClient() {
    for (const off of this.offs) off();
    this.offs = [];
    this.client = null;
  }

  // ------------------------------------------------------------------ room view
  private roomEls?: {
    list: HTMLUListElement;
    lapsBox: HTMLElement;
    mapBox: HTMLElement;
    mapLab: HTMLElement;
    ready: HTMLButtonElement;
    start: HTMLButtonElement;
    hint: HTMLElement;
    car: HTMLElement;
  };

  private showRoom() {
    const c = this.client!;
    this.root.dataset.view = 'room';
    this.root.dataset.code = c.code;
    this.root.replaceChildren();
    this.setError();
    const header = el('header');
    header.append(el('h1', undefined, 'Room'), el('span', undefined, 'Share the code; everyone presses Ready, then the host starts.'));

    const main = el('main');
    const codeP = el('section', 'panel');
    codeP.append(el('label', undefined, 'Room code'));
    const big = el('div', 'bigcode', c.code);
    big.setAttribute('aria-label', `Room code ${[...c.code].join(' ')}`);
    const copyRow = el('div', 'row');
    const copyCode = el('button', undefined, 'Copy code');
    const copyLink = el('button', undefined, 'Copy link');
    copyCode.type = copyLink.type = 'button';
    const copy = (b: HTMLButtonElement, text: string, label: string) => {
      void this.copyText(text).then((ok) => {
        b.textContent = ok ? 'Copied ✓' : 'Copy failed';
        setTimeout(() => (b.textContent = label), 1500);
      });
    };
    copyCode.addEventListener('click', () => copy(copyCode, c.code, 'Copy code'));
    copyLink.addEventListener('click', () => copy(copyLink, `${location.origin}/?room=${c.code}`, 'Copy link'));
    copyRow.append(copyCode, copyLink);
    codeP.append(big, copyRow);

    const lapsLab = el('label', undefined, 'Laps');
    const lapsBox = el('div', 'laps');
    const mapLab = el('label', undefined, 'Map');
    const mapBox = el('div', 'laps');
    mapBox.dataset.testid = 'map';
    codeP.append(lapsLab, lapsBox, mapLab, mapBox);

    const playersP = el('section', 'panel');
    playersP.append(el('h2', undefined, 'Players'));
    const list = el('ul');
    list.setAttribute('aria-label', 'Players');
    playersP.append(list);

    const youP = el('section', 'panel');
    youP.append(el('h2', undefined, 'Your car'));
    const carRow = el('div', 'row');
    const car = el('div', 'car');
    const change = el('button', undefined, 'Change car');
    change.type = 'button';
    change.addEventListener('click', () => void this.changeCar(() => this.renderRoom()));
    carRow.append(car, change);
    const ready = el('button', undefined, 'Ready');
    ready.type = 'button';
    ready.addEventListener('click', () => {
      const me = this.client?.me;
      if (me) this.client!.setReady(!me.ready);
    });
    const start = el('button', 'primary', 'Start race');
    start.type = 'button';
    start.addEventListener('click', () => this.client?.start());
    const hint = el('div', 'hint');
    youP.append(carRow, ready, start, hint);
    main.append(codeP, playersP, youP);

    const footer = el('footer');
    const leave = el('button', undefined, 'Leave room');
    leave.type = 'button';
    leave.addEventListener('click', () => {
      this.client?.leave();
      this.dropClient();
      this.showHome();
    });
    footer.append(leave);

    this.root.append(header, this.banner, main, this.err, footer);
    this.roomEls = { list, lapsBox, mapBox, mapLab, ready, start, hint, car };
    this.renderRoom();
  }

  private onRoom(r: RoomInfo) {
    if (this.finished) return;
    if (r.phase !== 'lobby') {
      this.finish({ client: this.client!, pick: { ...this.pick } });
      return;
    }
    if (this.root.dataset.view === 'room') this.renderRoom();
  }

  private onStatus(s: NetStatus) {
    this.banner.textContent = s === 'reconnecting' ? 'Connection lost, reconnecting…' : '';
    this.banner.classList.toggle('on', s === 'reconnecting');
    this.root.dataset.net = s;
  }

  private renderRoom() {
    const c = this.client;
    const els = this.roomEls;
    if (!c || !els || !c.room) return;
    const room = c.room;
    const me = c.me;
    const host = c.isHost;

    els.car.replaceChildren();
    const dot = el('span', 'dot');
    dot.style.background = carColor(this.pick.carId, paintToColor(this.pick.paint));
    els.car.append(dot, el('span', undefined, `${CARS[this.pick.carId].name} · ${paintName(this.pick.paint)}`));

    els.list.replaceChildren();
    for (const p of room.players) els.list.append(this.playerRow(p, p.id === c.you));

    els.lapsBox.replaceChildren();
    for (let n = LAPS_MIN; n <= LAPS_MAX; n++) {
      const b = el('button', n === room.laps ? 'on' : undefined, String(n));
      b.type = 'button';
      b.setAttribute('aria-label', `${n} lap${n > 1 ? 's' : ''}`);
      b.setAttribute('aria-pressed', String(n === room.laps));
      b.disabled = !host;
      b.addEventListener('click', () => c.setLaps(n));
      els.lapsBox.append(b);
    }
    els.mapBox.replaceChildren();
    const track = room.track ?? 'valley';
    const route = room.route ?? 0;
    els.mapLab.textContent = `Map · ${ROUTE_NAMES[track][route]} · Route ${route + 1}`;
    for (const id of ROOM_TRACKS) {
      const b = el('button', id === track ? 'on' : undefined, id === 'city' ? 'City' : id === 'beach' ? 'Beach' : 'Hills');
      b.type = 'button';
      b.style.minWidth = '64px';
      b.title = TRACKS[id].name + (host && id === track ? ' · Click again for the next route' : '');
      b.dataset.track = id;
      b.setAttribute('aria-pressed', String(id === track));
      b.disabled = !host;
      b.addEventListener('click', () => c.setTrack(id));
      els.mapBox.append(b);
    }

    els.ready.hidden = host;
    els.ready.textContent = me?.ready ? 'Ready ✓' : 'Ready';
    els.ready.classList.toggle('on', !!me?.ready);
    els.ready.setAttribute('aria-pressed', String(!!me?.ready));
    els.start.hidden = !host;
    const others = room.players.filter((p) => p.id !== c.you && p.connected);
    const waiting = others.filter((p) => !p.ready);
    els.start.disabled = waiting.length > 0;
    els.hint.textContent = host
      ? others.length === 0
        ? 'You are alone: share the code, or start a solo race.'
        : waiting.length
          ? `Waiting for ${waiting.map((p) => p.name).join(', ')} to get ready.`
          : 'Everyone is ready.'
      : 'Waiting for the host to start the race.';
    this.root.dataset.players = String(room.players.length);
  }

  private playerRow(p: PlayerInfo, isMe: boolean) {
    const li = el('li', [isMe ? 'me' : '', p.connected ? '' : 'off'].filter(Boolean).join(' '));
    li.dataset.player = p.id;
    const dot = el('span', 'dot');
    dot.style.background = carColor(p.car, p.paint);
    const nm = el('span', 'nm', isMe ? `${p.name} (you)` : p.name);
    const cn = el('span', 'cn', CARS[p.car]?.name ?? p.car);
    li.append(dot, nm, cn);
    if (p.host) li.append(el('span', 'badge host', 'HOST'));
    if (!p.connected) li.append(el('span', 'badge recon', 'RECONNECTING'));
    else if (!p.host) li.append(el('span', p.ready ? 'badge ready' : 'badge wait', p.ready ? 'READY' : 'NOT READY'));
    return li;
  }

  private async copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = el('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      ta.remove();
      return ok;
    }
  }

  private finish(r: LobbyResult | null) {
    if (this.finished) return;
    this.finished = true;
    for (const off of this.offs) off();
    this.offs = [];
    removeEventListener('keydown', this.onKey);
    this.root.remove();
    this.resolve(r);
  }
}
