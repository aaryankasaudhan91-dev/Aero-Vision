import { useEffect, useState } from 'react';
import logo from '../assets/app-logo-large.webp';

const SEEN_KEY = 'aerovision-intro-seen';
const LENGTH_MS = 3200;

function shouldPlay(): boolean {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  try {
    return !sessionStorage.getItem(SEEN_KEY);
  } catch {
    return true;
  }
}

/** Opening shown once per visit: the logo grows, then the view flies through its eye. Any tap or key skips it. */
export default function SplashScreen() {
  const [playing, setPlaying] = useState(shouldPlay);

  useEffect(() => {
    if (!playing) return;
    const end = () => {
      try {
        sessionStorage.setItem(SEEN_KEY, '1');
      } catch {
        // Storage is blocked: the opening plays again next time
      }
      setPlaying(false);
    };
    const timer = setTimeout(end, LENGTH_MS);
    window.addEventListener('keydown', end);
    window.addEventListener('pointerdown', end);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', end);
      window.removeEventListener('pointerdown', end);
    };
  }, [playing]);

  if (!playing) return null;
  return (
    <div className="splash" aria-hidden="true">
      <div className="splash-stage">
        <span className="splash-ring" />
        <span className="splash-ring" />
        <span className="splash-ring" />
        <img src={logo} alt="" width="336" height="270" />
      </div>
    </div>
  );
}
