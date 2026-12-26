import { useEffect, useRef, useState } from 'react';
import { useCab } from '../lib/cab.js';
import { tel } from '../lib/clinic.js';
import { useRoute } from '../lib/hooks.js';
import { PersonList, cardNote, personIndex } from './People.jsx';
import { Icon, Sheet } from './ui.jsx';

// «Лікування» є, лише коли його ввімкнено на сервері (PLANS_ENABLED)
const NAV = [['home', 'home', 'Головна'], ['visits', 'calendar', 'Візити'], ['care', 'clipboard-list', 'Лікування'], ['messages', 'message-circle', 'Повідомлення'], ['profile', 'user', 'Профіль']];

function Links({ section, unread, care }) {
  return NAV.filter(([path]) => path !== 'care' || care).map(([path, icon, label]) => (
    <a key={path} href={`#/${path}`} aria-current={section === path ? 'page' : undefined}>
      <Icon name={icon} className="h-6 w-6" /><span>{label}</span>
      {path === 'messages' && unread > 0 && <span className="counter"><span aria-hidden="true">{unread > 99 ? '99+' : unread}</span><span className="sr-only">нових: {unread}</span></span>}
    </a>
  ));
}

export function Shell({ children, onLogout }) {
  const { data, card, setCard } = useCab();
  const [first = 'home', ...rest] = useRoute();
  const section = first;
  const path = [first, ...rest].join('/');
  const [choosing, setChoosing] = useState(false);
  const page = useRef(null);
  const before = useRef(path);

  // Новий екран: зверху й з фокусом на заголовку, щоб програма читання з екрана його назвала
  useEffect(() => {
    if (before.current === path) return;
    before.current = path;
    if (section !== 'messages') window.scrollTo(0, 0);
    const h1 = page.current.querySelector('h1');
    if (h1) { h1.tabIndex = -1; h1.focus({ preventScroll: true }); }
  }, [path, section]);

  const { cards, unread, clinic } = data;
  const many = cards.length > 1;
  const Person = many ? 'button' : 'div';
  return (
    <div className="cab">
      <div className="cab-shell">
        <div className="cab-page" ref={page}>
          <header className="cab-head">
            <Person className="person-btn" {...(many && { type: 'button', onClick: () => setChoosing(true), 'aria-label': `${card.name}. Змінити картку` })}>
              <span className="person-dot" data-person={personIndex(cards, card.id)} aria-hidden="true">{card.initials}</span>
              <span className="min-w-0"><span className="person-name">{card.name}</span><span className="person-note">{cardNote(card)}</span></span>
              {many && <Icon name="chevrons-up-down" className="h-5 w-5 text-ink-muted" />}
            </Person>
            <a className="btn-icon" href={tel(clinic.phone)} aria-label="Подзвонити в клініку"><Icon name="phone" /></a>
          </header>
          {children}
        </div>
        <nav className="cab-side" aria-label="Розділи">
          <span className="logo-img mx-auto mb-4 h-9 w-20 shrink-0" role="img" aria-label="Bright Dentistry" />
          <Links section={section} unread={unread} care={card.care} />
          <a href="#/home" className="mt-auto" onClick={(e) => { e.preventDefault(); onLogout(); }}><Icon name="log-out" className="h-6 w-6" /><span>Вийти</span></a>
        </nav>
        <nav className="cab-nav" aria-label="Розділи"><Links section={section} unread={unread} care={card.care} /></nav>
      </div>
      {choosing && (
        <Sheet title="Чию картку відкрити" onClose={() => setChoosing(false)}>
          <PersonList cards={cards} current={card.id} onPick={(id) => { setCard(id); setChoosing(false); window.location.hash = '/home'; }} />
        </Sheet>
      )}
    </div>
  );
}
