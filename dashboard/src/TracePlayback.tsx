import { useEffect, useState } from "react";

export function useTracePlayback(frame: number, count: number, setFrame: (frame: number) => void) {
  const [playing, setPlaying] = useState(false);
  const active = playing && frame < count;

  useEffect(() => {
    if (!active) return;
    const next = window.setTimeout(() => {
      setFrame(frame + 1);
      if (frame + 1 === count) setPlaying(false);
    }, 850);
    return () => window.clearTimeout(next);
  }, [active, count, frame, setFrame]);

  return {
    playing: active,
    stop: () => setPlaying(false),
    toggle: () => {
      if (active) {
        setPlaying(false);
      } else if (count > 0) {
        setFrame(0);
        setPlaying(true);
      }
    },
  };
}
