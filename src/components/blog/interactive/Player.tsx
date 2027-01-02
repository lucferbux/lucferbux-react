import { useTranslation } from "../../../i18n/LanguageContext";

interface PlayerProps {
  index: number;
  count: number;
  playing: boolean;
  onIndex: (index: number) => void;
  onPlaying: (playing: boolean) => void;
}

/** Previous, play or pause, next, and how far along. */
export default function Player({
  index,
  count,
  playing,
  onIndex,
  onPlaying,
}: PlayerProps) {
  const { m } = useTranslation();
  const t = m.blog.player;
  const last = count - 1;
  const go = (next: number) => {
    onPlaying(false);
    onIndex(next);
  };
  return (
    <div className="ix-player">
      <button
        type="button"
        className="ix-button"
        onClick={() => go(index - 1)}
        disabled={index === 0}
        aria-label={t.previous}
      >
        <span aria-hidden="true">‹</span>
      </button>
      <button
        type="button"
        className="ix-button ix-button-main"
        onClick={() => {
          if (!playing && index === last) onIndex(0);
          onPlaying(!playing);
        }}
      >
        {playing ? t.pause : index === last ? t.replay : t.play}
      </button>
      <button
        type="button"
        className="ix-button"
        onClick={() => go(index + 1)}
        disabled={index === last}
        aria-label={t.next}
      >
        <span aria-hidden="true">›</span>
      </button>
      <span className="ix-progress" aria-hidden="true">
        <i style={{ width: `${((index + 1) / count) * 100}%` }} />
      </span>
      <span className="ix-count">
        {index + 1} / {count}
      </span>
    </div>
  );
}
