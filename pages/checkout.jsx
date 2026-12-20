import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertCircle } from 'lucide-react';
import Seo from '@/components/Seo';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import ChoiceCard from '@/components/ui/ChoiceCard';
import EmptyState from '@/components/ui/EmptyState';
import Field from '@/components/ui/Field';
import ProductImage from '@/components/ui/ProductImage';
import { useCart } from '@/lib/store';
import { DELIVERY, PAYMENT } from '@/lib/order';
import { countProducts, formatLocalPhone, formatPrice } from '@/lib/format';
import { ADDRESS, HOURS, PHONE } from '@/lib/site';

const EMPTY_FORM = { firstName: '', lastName: '', phone: '', city: '', warehouse: '', notes: '' };

function validate(form, isPickup) {
  const errors = {};
  if (!form.firstName.trim()) errors.firstName = 'Вкажіть ім’я';
  if (formatLocalPhone(form.phone).replace(/\D/g, '').length !== 9) errors.phone = 'Введіть 9 цифр після +380';
  if (!isPickup && !form.city.trim()) errors.city = 'Вкажіть місто';
  if (!isPickup && !form.warehouse.trim()) errors.warehouse = 'Вкажіть відділення або поштомат';
  return errors;
}

function Section({ number, title, children }) {
  return (
    <section aria-labelledby={`step-${number}`} className="space-y-4 rounded-tile bg-white p-4 shadow-card md:p-6">
      <h2 id={`step-${number}`} className="flex items-center gap-3 text-h3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-pink-100 text-sm font-extrabold text-pink-800">{number}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Success({ order }) {
  const heading = useRef(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current.focus();
  }, []);

  const rows = [
    ['Отримувач', order.recipient],
    ['Телефон', order.phone],
    ['Отримання', order.delivery],
    ['Оплата', order.payment],
    ['Сума', formatPrice(order.total)],
  ];
  return (
    <div className="container-page max-w-xl space-y-6 py-8 text-center">
      <img src="/images/categories/kids.webp" alt="" width="480" height="420" className="mx-auto h-auto w-44" />
      <div className="space-y-2">
        <h1 ref={heading} tabIndex={-1} className="heading-1">Дякуємо за замовлення!</h1>
        <p className="text-h3">Номер {order.orderId}</p>
        <p className="text-ink-soft">Ми зателефонуємо вам, щоб підтвердити замовлення.</p>
      </div>
      <dl className="divide-y divide-ink-line rounded-tile bg-white px-4 text-left shadow-card md:px-6">
        {rows.map(([name, value]) => (
          <div key={name} className="flex justify-between gap-4 py-3">
            <dt className="shrink-0 text-ink-soft">{name}</dt>
            <dd className="min-w-0 break-words text-right font-bold">{value}</dd>
          </div>
        ))}
      </dl>
      <p>
        Є питання? <a href={PHONE.href} className="link">{PHONE.label}</a>
      </p>
      <Link href="/catalog" className="btn-secondary">Повернутися в каталог</Link>
    </div>
  );
}

export default function CheckoutPage() {
  const { cart, isLoaded, totalPrice, totalCount, savings, clearCart, syncCartProducts } = useCart();
  // Один ключ на відкриту форму: повторна відправка після збою не створить друге замовлення
  const requestKey = useRef(null);
  const formError = useRef(null);

  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [deliveryMethod, setDeliveryMethod] = useState(DELIVERY.NOVA_POSHTA);
  const [paymentMethod, setPaymentMethod] = useState(PAYMENT.PREPAYMENT);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [successOrder, setSuccessOrder] = useState(null);

  const isPickup = deliveryMethod === DELIVERY.PICKUP;

  useEffect(() => {
    if (errorMessage) formError.current?.focus();
  }, [errorMessage]);

  const setValue = (name, value) => {
    setForm((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => ({ ...prev, [name]: undefined }));
  };
  const field = (id) => ({ id, value: form[id], error: errors[id], onChange: (e) => setValue(id, e.target.value) });

  // Номер форматуємо на льоту, лише коли людина друкує в кінці: інакше курсор стрибав би під час виправлення
  const handlePhoneChange = ({ target }) => {
    const atEnd = target.selectionStart === target.value.length;
    setValue('phone', atEnd ? formatLocalPhone(target.value) : target.value);
  };

  const changeDelivery = (value) => {
    setDeliveryMethod(value);
    setErrors({});
    if (value !== DELIVERY.PICKUP) setPaymentMethod(PAYMENT.PREPAYMENT);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);

    const found = validate(form, isPickup);
    setErrors(found);
    const firstInvalid = Object.keys(found)[0];
    if (firstInvalid) {
      document.getElementById(firstInvalid).focus();
      return;
    }

    setIsSubmitting(true);
    requestKey.current = requestKey.current || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const phone = `+380 ${formatLocalPhone(form.phone)}`;

    try {
      const response = await fetch('/api/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: { ...form, phone, ...(isPickup && { city: '', warehouse: '' }) },
          items: cart.map(({ product, quantity }) => ({ id: product.id, quantity })),
          totalPrice,
          paymentMethod,
          deliveryMethod,
          requestKey: requestKey.current,
        }),
      });
      const data = await response.json();

      if (response.ok && data.success) {
        setSuccessOrder({
          orderId: data.orderId,
          total: data.total,
          recipient: `${form.firstName} ${form.lastName}`.trim(),
          phone,
          delivery: isPickup ? `Самовивіз: ${ADDRESS}` : `Нова Пошта: ${form.city}, ${form.warehouse}`,
          payment: paymentMethod === PAYMENT.AT_CLINIC ? 'У клініці при отриманні' : 'Передоплата на картку',
        });
        clearCart();
        return;
      }
      if (data.code === 'CART_CHANGED') syncCartProducts(data.products);
      setErrorMessage(data.error || 'Не вдалося оформити замовлення. Спробуйте ще раз.');
    } catch (error) {
      console.error('Checkout submit error:', error);
      setErrorMessage('Немає зв’язку. Перевірте інтернет і спробуйте ще раз.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (successOrder) {
    return (
      <>
        <Seo title="Замовлення прийнято" />
        <Success order={successOrder} />
      </>
    );
  }

  return (
    <>
      <Seo title="Оформлення замовлення" />

      <div className="container-page space-y-6 py-4 md:py-6">
        <div>
          <Breadcrumbs items={[{ label: 'Каталог', href: '/catalog' }, { label: 'Оформлення' }]} />
          <h1 className="heading-1">Оформлення замовлення</h1>
        </div>

        {errorMessage && (
          <div ref={formError} tabIndex={-1} role="alert" className="flex gap-3 rounded-card bg-danger-soft p-4 font-bold">
            <AlertCircle size={24} aria-hidden="true" className="shrink-0 text-danger" />
            <p>
              {errorMessage}{' '}
              <a href={PHONE.href} className="whitespace-nowrap underline underline-offset-4">{PHONE.label}</a>
            </p>
          </div>
        )}

        {isLoaded && cart.length === 0 && (
          <EmptyState title="Кошик порожній">
            <p className="text-ink-soft">Додайте товари, щоб оформити замовлення.</p>
            <Link href="/catalog" className="btn-primary">Перейти в каталог</Link>
          </EmptyState>
        )}

        {cart.length > 0 && (
          <form onSubmit={handleSubmit} noValidate className="grid items-start gap-4 md:gap-6 xl:grid-cols-3">
            <div className="space-y-4 md:space-y-6 xl:col-span-2">
              <Section number={1} title="Контакти">
                <div className="grid gap-4 md:grid-cols-2">
                  <Field {...field('firstName')} label="Ім’я" autoComplete="given-name" />
                  <Field {...field('lastName')} label="Прізвище" optional autoComplete="family-name" />
                  <Field
                    {...field('phone')}
                    onChange={handlePhoneChange}
                    onBlur={() => form.phone && setForm((prev) => ({ ...prev, phone: formatLocalPhone(prev.phone) }))}
                    label="Телефон"
                    prefix="+380"
                    type="tel"
                    autoComplete="tel"
                    placeholder="97 123 45 67"
                    hint="Зателефонуємо, щоб підтвердити замовлення"
                  />
                </div>
              </Section>

              <Section number={2} title="Отримання">
                <div role="radiogroup" aria-labelledby="step-2" className="grid gap-3 md:grid-cols-2">
                  <ChoiceCard
                    name="delivery"
                    value={DELIVERY.NOVA_POSHTA}
                    checked={!isPickup}
                    onChange={changeDelivery}
                    title="Нова Пошта"
                    hint="У відділення або поштомат, за тарифами перевізника"
                  />
                  <ChoiceCard
                    name="delivery"
                    value={DELIVERY.PICKUP}
                    checked={isPickup}
                    onChange={changeDelivery}
                    title="Самовивіз"
                    hint={ADDRESS}
                  />
                </div>
                {isPickup ? (
                  <p className="text-ink-soft">
                    Зателефонуємо, коли замовлення буде готове. Графік: {HOURS.map(({ days, time }) => `${days} ${time}`).join(', ')}.
                  </p>
                ) : (
                  <div className="grid gap-4 md:grid-cols-2">
                    <Field {...field('city')} label="Місто" autoComplete="address-level2" placeholder="Наприклад, Київ" />
                    <Field {...field('warehouse')} label="Відділення або поштомат" autoComplete="off" placeholder="Наприклад, відділення № 15" />
                  </div>
                )}
              </Section>

              <Section number={3} title="Оплата">
                <div role="radiogroup" aria-labelledby="step-3" className="grid gap-3 md:grid-cols-2">
                  <ChoiceCard
                    name="payment"
                    value={PAYMENT.PREPAYMENT}
                    checked={paymentMethod === PAYMENT.PREPAYMENT}
                    onChange={setPaymentMethod}
                    title="Передоплата на картку"
                    hint="Реквізити надішлемо після підтвердження замовлення"
                  />
                  <ChoiceCard
                    name="payment"
                    value={PAYMENT.AT_CLINIC}
                    checked={paymentMethod === PAYMENT.AT_CLINIC}
                    onChange={setPaymentMethod}
                    title="Оплата в клініці"
                    hint="Готівкою або карткою під час отримання"
                    unavailable={isPickup ? null : 'Доступно лише для самовивозу'}
                  />
                </div>
                <Field {...field('notes')} as="textarea" rows={3} maxLength={1000} label="Коментар" optional autoComplete="off" />
              </Section>
            </div>

            <section aria-labelledby="summary" className="space-y-4 rounded-tile bg-white p-4 shadow-card md:p-6 xl:sticky xl:top-36">
              <h2 id="summary" className="text-h3">Ваше замовлення · {countProducts(totalCount)}</h2>
              <ul className="divide-y divide-ink-line">
                {cart.map(({ product, quantity }) => (
                  <li key={product.id} className="flex items-center gap-3 py-3">
                    <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-thumb border border-ink-line p-1">
                      <ProductImage src={product.image} compact />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-card-title">{product.title}</span>
                      <span className="text-small text-ink-muted">{quantity} шт</span>
                    </span>
                    <span className="shrink-0 text-price-sm tabular-nums">{formatPrice(product.price * quantity)}</span>
                  </li>
                ))}
              </ul>
              <div className="space-y-2 border-t border-ink-line pt-4">
                {savings > 0 && (
                  <p className="flex justify-between font-bold text-success">
                    <span>Економія</span>
                    <span>−{formatPrice(savings)}</span>
                  </p>
                )}
                <p className="flex justify-between gap-4 text-ink-soft">
                  <span>Доставка</span>
                  <span className="text-right">{isPickup ? 'Самовивіз' : 'За тарифами Нової Пошти'}</span>
                </p>
                <p className="flex items-baseline justify-between">
                  <span className="text-body-strong">Разом</span>
                  <span className="text-price-md tabular-nums">{formatPrice(totalPrice)}</span>
                </p>
              </div>
              <button type="submit" disabled={isSubmitting} aria-busy={isSubmitting} className="btn-primary w-full">
                {isSubmitting ? 'Надсилаємо…' : 'Підтвердити замовлення'}
              </button>
            </section>
          </form>
        )}
      </div>
    </>
  );
}
