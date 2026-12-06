/**
 * Phones: go fullscreen and lock the screen to landscape, so the game turns sideways even when the phone's
 * auto-rotate is off. Browsers only allow this from a tap, and only in fullscreen. Android Chrome supports it;
 * iOS Safari does not (there the "turn your device" prompt stays and the player rotates the phone).
 */
type LockableOrientation = ScreenOrientation & { lock?: (o: string) => Promise<void> };

export const isPhone = () => matchMedia('(pointer: coarse)').matches;

export async function goLandscape(): Promise<boolean> {
  try {
    const de = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
    if (!document.fullscreenElement) {
      if (de.requestFullscreen) await de.requestFullscreen({ navigationUI: 'hide' });
      else if (de.webkitRequestFullscreen) await de.webkitRequestFullscreen();
    }
    const o = screen.orientation as LockableOrientation | undefined;
    if (o?.lock) await o.lock('landscape');
    return true;
  } catch {
    return false; // not supported (iOS) or refused: the rotate prompt stays as the fallback
  }
}

/** On phones, switch to landscape on the first tap anywhere (main menu included). */
export function landscapeOnFirstTap() {
  if (!isPhone()) return;
  const once = () => {
    removeEventListener('pointerup', once, true);
    void goLandscape();
  };
  addEventListener('pointerup', once, true);
}
