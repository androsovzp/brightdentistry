import { Instagram, Phone } from 'lucide-react';
import { INSTAGRAM, PHONE } from '@/lib/site';
import Mascot from './ui/Mascot';

const INSTAGRAM_LINK = { href: INSTAGRAM.href, target: '_blank', rel: 'noopener noreferrer' };

// «Допоможемо обрати»: великий рожевий блок або компактний рядок (compact)
export default function HelpBlock({ compact = false }) {
  if (compact) {
    return (
      <aside className="space-y-3 rounded-card border border-pink-200 bg-pink-50 p-4 print:hidden">
        <p className="font-bold">Є питання про товар? Напишіть нам</p>
        <div className="flex flex-wrap gap-2">
          <a {...INSTAGRAM_LINK} className="btn-secondary btn-sm">
            <Instagram size={20} aria-hidden="true" /> Instagram
          </a>
          <a href={PHONE.href} className="btn-secondary btn-sm">
            <Phone size={20} aria-hidden="true" /> {PHONE.label}
          </a>
        </div>
      </aside>
    );
  }
  return (
    <section className="flex items-center justify-between gap-6 overflow-hidden rounded-tile bg-pink-600 p-6 text-white md:p-10 print:hidden">
      <div className="max-w-xl space-y-4">
        <h2 className="heading-2">Не знаєте, що обрати?</h2>
        <p>Напишіть нам в Instagram або зателефонуйте — допоможемо підібрати догляд для вас чи дитини.</p>
        <div className="flex flex-wrap gap-3">
          <a {...INSTAGRAM_LINK} className="btn-on-pink">
            <Instagram size={20} aria-hidden="true" /> Написати в Instagram
          </a>
          <a href={PHONE.href} className="btn-outline-on-pink">
            <Phone size={20} aria-hidden="true" /> {PHONE.label}
          </a>
        </div>
      </div>
      <Mascot name="extra" className="hidden w-44 md:flex" />
    </section>
  );
}
