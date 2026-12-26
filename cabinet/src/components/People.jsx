import { visitOf } from '../lib/names.js';
import { Icon } from './ui.jsx';

export const personIndex = (cards, id) => (Math.max(0, cards.findIndex((c) => c.id === id)) % 4) + 1;

const years = (n) => {
  const [d10, d100] = [n % 10, n % 100];
  return `${n} ${d10 === 1 && d100 !== 11 ? 'рік' : d10 >= 2 && d10 <= 4 && (d100 < 12 || d100 > 14) ? 'роки' : 'років'}`;
};
export function cardNote(c) {
  if (c.closed) return c.reason !== 'clinic' && c.age ? years(c.age) : 'Доступ закрито';
  if (c.child) return c.age === null ? 'Дитина' : `Дитина · ${years(c.age)}`;
  return c.code ? `Ваша картка · ${c.code}` : 'Ваша картка';
}

// Чий візит, коли він не з відкритої картки: «Візит Софії», «Ваш візит»
export function PersonTag({ cards, id }) {
  const c = cards.find((x) => x.id === id);
  return c ? <span className="person-tag" data-person={personIndex(cards, id)}>{c.child ? visitOf(c.first) : 'Ваш візит'}</span> : null;
}

export function PersonList({ cards, current, onPick, label }) {
  return (
    <div className="person-list" role={label ? 'group' : undefined} aria-label={label}>
      {cards.map((c) => (
        <button
          key={c.id} type="button" className="person-row" aria-current={c.id === current ? 'true' : undefined} aria-disabled={c.closed || undefined}
          onClick={() => { if (!c.closed) onPick(c.id); }}
        >
          <span className="person-dot" data-person={personIndex(cards, c.id)} aria-hidden="true">{c.initials}</span>
          <span><span className="person-name">{c.name}</span><span className="person-note">{cardNote(c)}</span></span>
          {c.closed ? <span className="status status-done"><Icon name="lock" className="" />Закрито</span> : <Icon name="check" className="person-check h-5 w-5 text-pink-600" />}
        </button>
      ))}
    </div>
  );
}
