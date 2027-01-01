import { basisText, costOf, laterText, money, noSum, priceNote, stateText } from '../lib/plan.js';
import { date } from '../lib/time.js';

// А4 для друку й PDF. Шаблон — docs/design-system/plan-pdf.html. Стан етапу видно й без кольору.
export function PlanPrint({ plan, card, clinic }) {
  const priced = plan.stages.map((s, i) => [s, i + 1]).filter(([s]) => s.total !== null);
  const later = plan.stages.map((s, i) => [s, i + 1]).filter(([s]) => s.total === null);
  const cost = costOf(plan);
  const facts = [['Пацієнт', card.name], ['Дата народження', card.birthday], ['Лікар', plan.doctor], ['Куратор', plan.curator],
    ['Складено після', basisText(plan)], ['Версія', `${plan.version} від ${date(plan.at)}`], ['Погодив лікар', `${plan.approvedBy}, ${date(plan.approvedAt)}`]].filter((r) => r[1]);
  return (
    <article className="print-doc break-after-page last:break-after-auto">
      <div className="print-foot mb-4"><b>Bright Dentistry</b><span>{clinic.address} · {clinic.phone}</span></div>
      <h1>План лікування: {plan.title}</h1>
      <dl className="print-kv">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <h2>Етапи лікування</h2>
      <ol className="print-stages">
        {plan.stages.map((s, i) => (
          <li key={i} data-stage={s.state}>
            <span className="print-num">{i + 1}</span>
            <div><b>{s.name}</b><p>{[stateText(s), s.time].filter(Boolean).join(' · ')}</p>{s.text && <p className="whitespace-pre-line">{s.text}</p>}</div>
            <b className="whitespace-nowrap">{s.total === null ? noSum(s) : money(s.total)}</b>
          </li>
        ))}
      </ol>
      {priced.length > 0 && (
        <>
          <h2>{plan.cap ? 'Кошторис' : 'Кошторис визначених етапів'}</h2>
          <table>
            <thead><tr><th>Робота</th><th className="sum">Кількість</th><th className="sum">Ціна</th><th className="sum">Сума</th></tr></thead>
            {priced.map(([s, n]) => (
              <tbody key={n} className="print-group">
                <tr><th colSpan={3}>Етап {n}. {s.name}</th><th className="sum">{money(s.total)}</th></tr>
                {s.works.map((w, k) => (
                  <tr key={k}>
                    <td>{w.name}{w.tooth && `, зуб ${w.tooth}`}{w.discount > 0 && `, знижка ${w.discount}%`}</td>
                    <td className="sum">{w.qty}</td><td className="sum">{money(w.price)}</td><td className="sum">{money(w.total)}</td>
                  </tr>
                ))}
              </tbody>
            ))}
            <tbody>{[...cost.rows, ...(cost.sum === null ? [] : [[cost.label, cost.sum]])].map(([k, v]) => <tr key={k}><th colSpan={3}>{k}</th><th className="sum">{money(v)}</th></tr>)}</tbody>
          </table>
          {cost.note && <p><b>{cost.note.replace(/\.$/, '')}.</b></p>}
        </>
      )}
      {later.length > 0 && (
        <section className="print-keep">
          <h2>Етапи, які до кошторису не входять</h2>
          <table><thead><tr><th>Етап</th><th>Вартість</th></tr></thead><tbody>{later.map(([s, n]) => <tr key={n}><td>{n}. {s.name}{s.works.length > 0 && <small className="block">{s.works.map((w) => [w.name, w.tooth && `зуб ${w.tooth}`, w.qty > 1 && `кількість ${w.qty}`].filter(Boolean).join(', ')).join('; ')}</small>}</td><td>{laterText(s) || noSum(s)}</td></tr>)}</tbody></table>
        </section>
      )}
      <p className="mt-4">{priceNote(plan)}</p>
      <div className="print-sign"><div>Пацієнт або представник, дата</div><div>Лікар, дата</div></div>
    </article>
  );
}
