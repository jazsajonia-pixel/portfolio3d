'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import WelcomeIntro from '@/components/WelcomeIntro';

const ScrollRoomPortfolio = dynamic(() => import('@/components/ScrollRoomPortfolio'), {
  ssr: false,
  loading: () => (
    <div className="box-tour-loading" role="status" aria-live="polite">
      Preparing the 3D room…
    </div>
  ),
});

export default function Home() {
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (started) return undefined;
    const start = () => setStarted(true);
    const onKeyDown = (event) => {
      if (['ArrowDown', 'PageDown', ' '].includes(event.key) && !event.repeat) start();
    };

    window.addEventListener('wheel', start, { passive: true, once: true });
    window.addEventListener('touchstart', start, { passive: true, once: true });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('wheel', start);
      window.removeEventListener('touchstart', start);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [started]);

  return (
    <div className="box-tour-shell">
      <WelcomeIntro onStart={() => setStarted(true)} />
      {started && <ScrollRoomPortfolio startAt={1} />}
    </div>
  );
}
