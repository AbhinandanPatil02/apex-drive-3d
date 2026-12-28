import { TouchControls } from '../controls/Touch.ts';
import { applyLayout, clamp, place, readLayout, saveLayout } from '../controls/TouchLayout.ts';

const css = `
.touch-editor{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;border:none;margin:0;padding:0;background:transparent;color:#fff;touch-action:none;user-select:none;overflow:hidden}
.touch-editor::backdrop{background:#040a14a6}
body:has(.touch-editor[open]) .pm.open{visibility:hidden}
.tc.editing{background-image:radial-gradient(#90b6d644 1px,transparent 1px);background-size:20px 20px}
.tc.editing .pad button{border:1px dashed #a2d5ff;background:#16283dea;cursor:grab}
.tc.editing .pad button.dragging{background:#265c9d;border:2px solid #fff;z-index:2}
.tc.editing .pad button.conflict{border:2px solid #ff816e}
.tc.editing .rotate{z-index:5}
.touch-editor .tools{position:absolute;z-index:16;top:50%;left:50%;transform:translate(-50%,-50%);background:#0c131ff5;border:1px solid #ffffff29;border-radius:16px;padding:8px 12px 12px;box-shadow:0 10px 32px #0006;display:grid;gap:8px;width:min(312px,82vw)}
.touch-editor .tools header{display:flex;justify-content:space-between;cursor:move;touch-action:none;padding:4px;font-weight:650;font-size:14px}
.touch-editor .tools header span{font-size:12px;color:#9db6d2}
.touch-editor .tools div{display:flex;gap:6px}
.touch-editor .tools button{flex:1;cursor:pointer;border:1px solid transparent;background:#222e40;border-radius:9px;color:#d9e7fa;min-height:38px;font:600 13px system-ui}
.touch-editor .tools button[aria-pressed=true]{color:#8ad9ff;border-color:#4fa5ff;background:#143453}
.touch-editor .tools button.save{background:#246fd9;color:white}
.touch-editor .tools p{font-size:12px;line-height:16px;margin:0;color:#b5c9df;text-align:center}
.touch-editor .tools p.warn{color:#ffab9d}
@media(orientation:portrait){.touch-editor .tools{display:none}}
`;

export function editTouchLayout() {
  const dialog = document.createElement('dialog');
  dialog.className = 'touch-editor';
  dialog.setAttribute('aria-label', 'Mobile layout');
  dialog.innerHTML = `<style>${css}</style><div class="tools">
    <header>Mobile layout <span>⠿ Drag panel</span></header>
    <div><button data-mode="buttons">Buttons</button><button data-mode="wheel">Wheel</button></div>
    <p role="status"></p>
    <div><button class="reset">Reset</button><button class="cancel">Cancel</button><button class="save">Save</button></div>
  </div>`;
  document.body.appendChild(dialog);
  const controls = new TouchControls(dialog, true);
  const pad = controls.pad;
  const tools = dialog.querySelector<HTMLElement>('.tools')!;
  const status = tools.querySelector('p')!;
  const save = tools.querySelector<HTMLButtonElement>('.save')!;
  const buttons = [...pad.querySelectorAll<HTMLButtonElement>('[data-control]')];
  let draft = readLayout();
  controls.show(true);
  dialog.showModal();

  function validate() {
    const visible = buttons.filter(b => !b.hidden);
    const boxes = visible.map(b => b.getBoundingClientRect());
    let conflict = false;
    visible.forEach((button, i) => {
      const a = boxes[i];
      const overlaps = boxes.some((b, j) => j !== i &&
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
        Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1);
      button.classList.toggle('conflict', overlaps);
      conflict ||= overlaps;
    });
    status.classList.toggle('warn', conflict);
    status.textContent = conflict ? 'Move the red controls apart before saving.' :
      draft.wheel ? 'Drag controls to move. Slide on the wheel to steer.' : 'Drag any control to move it. Nitro also gives gas.';
    save.disabled = conflict;
  }

  function refresh() {
    applyLayout(pad, draft);
    for (const b of tools.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
      b.setAttribute('aria-pressed', String(draft.wheel === (b.dataset.mode === 'wheel')));
    }
    validate();
  }
  for (const b of tools.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
    b.onclick = () => { draft.wheel = b.dataset.mode === 'wheel'; refresh(); };
  }
  tools.querySelector<HTMLButtonElement>('.reset')!.onclick = () => {
    draft = { wheel: false, positions: {} };
    tools.removeAttribute('style');
    refresh();
  };
  tools.querySelector<HTMLButtonElement>('.cancel')!.onclick = () => dialog.close();
  save.onclick = () => {
    if (!saveLayout(draft)) window.alert('Storage is unavailable. Your layout will last for this session.');
    dialog.close();
  };

  // Some mobile browsers suppress the synthesized click right after a drag.
  // Only accept taps that also end inside the original button.
  tools.addEventListener('touchend', event => {
    const button = (event.target as HTMLElement).closest('button');
    if (!button || event.changedTouches.length !== 1) return;
    event.preventDefault();
    const { clientX, clientY } = event.changedTouches[0];
    if (document.elementFromPoint(clientX, clientY) === button) button.click();
  }, { passive: false });

  // Capture before the preview buttons can trigger driving actions.
  function draggable(handle: HTMLElement, target: HTMLElement, area: HTMLElement) {
    handle.addEventListener('pointerdown', e => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.button !== 0 || target.classList.contains('dragging')) return;
      handle.setPointerCapture(e.pointerId);
      target.classList.add('dragging');
      const r = target.getBoundingClientRect(), bounds = area.getBoundingClientRect();
      const move = (event: PointerEvent) => {
        if (event.pointerId !== e.pointerId) return;
        const point = {
          x: clamp((r.left - bounds.left + event.clientX - e.clientX) / Math.max(1, bounds.width - r.width)),
          y: clamp((r.top - bounds.top + event.clientY - e.clientY) / Math.max(1, bounds.height - r.height)),
        };
        if (target.dataset.control) draft.positions[target.dataset.control] = point;
        place(target, point);
        validate();
      };
      const end = (event: PointerEvent) => {
        if (event.pointerId !== e.pointerId) return;
        target.classList.remove('dragging');
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('lostpointercapture', end);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('lostpointercapture', end);
    }, true);
  }
  draggable(tools.querySelector('header')!, tools, dialog);
  for (const button of buttons) draggable(button, button, pad);
  const resize = new ResizeObserver(validate);
  resize.observe(pad);
  refresh();
  dialog.addEventListener('close', () => {
    resize.disconnect();
    controls.dispose();
    dialog.remove();
  }, { once: true });
}
