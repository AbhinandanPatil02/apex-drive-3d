export type Action =
  | 'accelerate' | 'brake' | 'left' | 'right' | 'handbrake' | 'boost'
  | 'headlights' | 'roof' | 'mute' | 'indicatorLeft' | 'indicatorRight' | 'hazards' | 'camera' | 'reset' | 'pause'
  | 'timeOfDay' | 'nextCar';

export const DEFAULT_BINDINGS: Record<Action, string[]> = {
  accelerate: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'],
  boost: ['ShiftLeft', 'ShiftRight'],
  headlights: ['KeyL'], // Shift+L = high beams
  roof: ['KeyB'], // open / close the convertible top
  mute: ['KeyM'],
  indicatorLeft: ['KeyQ'],
  indicatorRight: ['KeyE'],
  hazards: ['KeyH'],
  camera: ['KeyC'],
  reset: ['KeyR'],
  pause: ['Escape'],
  timeOfDay: ['KeyN'], // Day / Night
  nextCar: ['KeyV'], // switch car (sports -> supercar -> sedan)
};

/** Keyboard state + one-shot presses. Only swallows browser defaults for bound keys while the game has focus. */
export class Keyboard {
  private down = new Set<string>();
  private pressed: { action: Action; shift: boolean }[] = [];
  bindings: Record<Action, string[]> = structuredClone(DEFAULT_BINDINGS);
  enabled = true;

  constructor(private target: HTMLElement) {
    window.addEventListener('keydown', this.onDown);
    window.addEventListener('keyup', this.onUp);
    window.addEventListener('blur', () => this.down.clear());
  }

  private actionFor(code: string): Action | undefined {
    return (Object.keys(this.bindings) as Action[]).find((a) => this.bindings[a].includes(code));
  }

  private gameHasFocus() {
    const el = document.activeElement;
    return !el || el === document.body || el === this.target || this.target.contains(el);
  }

  private onDown = (e: KeyboardEvent) => {
    if (!this.enabled || !this.gameHasFocus()) return;
    const action = this.actionFor(e.code);
    if (!action) return;
    e.preventDefault();
    if (!e.repeat) this.pressed.push({ action, shift: e.shiftKey });
    this.down.add(e.code);
  };

  private onUp = (e: KeyboardEvent) => {
    this.down.delete(e.code);
  };

  isDown(action: Action) {
    return this.bindings[action].some((c) => this.down.has(c));
  }

  /** Drain one-shot presses since the last call. */
  takePresses() {
    const p = this.pressed;
    this.pressed = [];
    return p;
  }
}
