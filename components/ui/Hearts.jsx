// Статичний декор рожевих блоків: сердечка й іскри
const HEART = 'M12 20S4 15 4 9a4 4 0 0 1 8-1.5A4 4 0 0 1 20 9c0 6-8 11-8 11Z';
const SPARK = 'M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2 2-7Z';

export default function Hearts({ className = '' }) {
  return (
    <svg viewBox="0 0 200 120" aria-hidden="true" fill="currentColor" className={`pointer-events-none text-pink-300 ${className}`}>
      <path d={HEART} transform="translate(6 10) rotate(-12 12 12) scale(1.4)" opacity=".7" />
      <path d={SPARK} transform="translate(150 4)" />
      <path d={HEART} transform="translate(166 78) rotate(14 12 12)" opacity=".8" />
      <path d={SPARK} transform="translate(22 92) scale(.7)" opacity=".8" />
    </svg>
  );
}
