import type * as THREE from 'three';

const css = `
.ld{position:fixed;inset:0;z-index:40;display:grid;place-items:center;background:radial-gradient(ellipse at 50% 60%,#16202d 0%,#0b0d10 70%);color:#eef1f5;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;transition:opacity .35s ease;opacity:1}
.ld.out{opacity:0;pointer-events:none}
.ld .box{width:min(440px,82vw);text-align:center}
.ld h1{margin:0 0 4px;font-size:26px;font-weight:700;letter-spacing:.12em;text-transform:uppercase}
.ld h1 b{color:#5aa9ff;font-weight:700}
.ld .label{margin:18px 0 10px;color:#9aa4b1;font-size:14px;min-height:1.3em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ld .bar{height:6px;border-radius:3px;background:rgba(255,255,255,.08);overflow:hidden}
.ld .fill{height:100%;width:0;background:linear-gradient(90deg,#2f7fe0,#5aa9ff);border-radius:3px;transition:width .2s ease}
.ld .pct{margin-top:8px;color:#6f7a87;font-size:12px;font-variant-numeric:tabular-nums}
.ld:not([aria-valuenow]) .pct,.ld.err .bar{display:none}
.ld:not([aria-valuenow]) .fill{width:35%;animation:ld-slide 1.1s ease-in-out infinite alternate}
@keyframes ld-slide{to{transform:translateX(186%)}}
@media (prefers-reduced-motion:reduce){.ld:not([aria-valuenow]) .fill{animation:none}}
.ld.err .fill{background:#e0453a}
.ld.err .label{color:#ff8a80;white-space:normal}
.ld button{margin-top:18px;padding:10px 22px;border-radius:10px;border:1px solid #5aa9ff;background:rgba(90,169,255,.15);color:#eef1f5;font:inherit;font-size:14px;cursor:pointer}
`;

export interface LoadingHandle {
  readonly el: HTMLElement;
  /** progress 0..1 (clamped, never goes backwards); optional label replaces the current one */
  set(progress: number, label?: string): void;
  /** fill to 100 %, fade out and remove */
  done(): Promise<void>;
  /** show an error with a Reload button (the screen stays up) */
  fail(message: string): void;
}

/**
 * Loading screen with a progress bar, shown while GLBs / textures / the world load.
 *   const l = Loading.show(document.body, 'Loading car');
 *   trackLoads(THREE.DefaultLoadingManager, l);   // or l.set(0.5, 'Building track')
 *   ... await world ready ...
 *   await l.done();
 */
export const Loading = {
  show(container: HTMLElement, label = 'Loading'): LoadingHandle {
    if (!document.getElementById('ld-style')) {
      const st = document.createElement('style');
      st.id = 'ld-style';
      st.textContent = css;
      document.head.appendChild(st);
    }
    const el = document.createElement('div');
    el.className = 'ld';
    el.dataset.screen = 'loading';
    el.setAttribute('role', 'progressbar');
    el.setAttribute('aria-valuemin', '0');
    el.setAttribute('aria-valuemax', '100');
    el.innerHTML = `<div class="box"><h1>Apex <b>Drive</b></h1><div class="label"></div>
      <div class="bar"><div class="fill"></div></div><div class="pct">0 %</div></div>`;
    const lab = el.querySelector('.label') as HTMLElement;
    const fill = el.querySelector('.fill') as HTMLElement;
    const pct = el.querySelector('.pct') as HTMLElement;
    lab.textContent = label;
    el.setAttribute('aria-label', label);
    container.appendChild(el);
    let p = 0;
    let closed = false;

    const set = (progress: number, text?: string) => {
      if (closed) return;
      const v = Math.max(p, Math.min(1, Number.isFinite(progress) ? progress : 0));
      p = v;
      fill.style.width = `${(v * 100).toFixed(1)}%`;
      pct.textContent = `${Math.round(v * 100)} %`;
      el.setAttribute('aria-valuenow', String(Math.round(v * 100)));
      el.dataset.progress = v.toFixed(3);
      if (text !== undefined) {
        lab.textContent = text;
        el.setAttribute('aria-label', text);
      }
    };

    return {
      el,
      set,
      done() {
        if (closed) return Promise.resolve();
        set(1);
        closed = true;
        return new Promise<void>((resolve) => {
          requestAnimationFrame(() => el.classList.add('out'));
          const finish = () => {
            el.remove();
            resolve();
          };
          el.addEventListener('transitionend', finish, { once: true });
          setTimeout(finish, 600); // in case transitions are disabled
        });
      },
      fail(message: string) {
        if (closed) return;
        closed = true;
        el.setAttribute('role', 'alert');
        for (const name of ['aria-label', 'aria-valuenow', 'aria-valuemin', 'aria-valuemax']) el.removeAttribute(name);
        el.classList.add('err');
        lab.textContent = message;
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = 'Reload';
        b.addEventListener('click', () => location.reload());
        el.querySelector('.box')!.appendChild(b);
        b.focus();
      },
    };
  },
};

/**
 * Report a three.js LoadingManager's progress on a loading screen, mapped into [from, to] of the bar so several
 * phases can share it (e.g. assets 0..0.8, then world building 0.8..1). Chains any handlers already set.
 * Returns a function that restores the manager's previous handlers.
 */
export function trackLoads(manager: THREE.LoadingManager, l: LoadingHandle, from = 0, to = 0.9) {
  const prev = { onStart: manager.onStart, onProgress: manager.onProgress, onError: manager.onError };
  const name = (url: string) => decodeURIComponent(url.split('/').pop() ?? url).replace(/\?.*$/, '');
  manager.onStart = (url, loaded, total) => {
    prev.onStart?.(url, loaded, total);
    l.set(from + (to - from) * (total ? loaded / total : 0));
  };
  manager.onProgress = (url, loaded, total) => {
    prev.onProgress?.(url, loaded, total);
    l.set(from + (to - from) * (total ? loaded / total : 0), `Loading ${name(url)}`);
  };
  manager.onError = (url) => {
    prev.onError?.(url);
    l.set(from, `Could not load ${name(url)}, retrying…`);
  };
  return () => {
    manager.onStart = prev.onStart;
    manager.onProgress = prev.onProgress;
    manager.onError = prev.onError;
  };
}
