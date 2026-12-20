import { useEffect } from 'react';
import { useRouter } from 'next/router';
import { useCart } from '@/lib/store';
import Header from './Header';
import Footer from './Footer';
import CartDrawer from './CartDrawer';
import Toast from './Toast';

export default function Layout({ children }) {
  const { events } = useRouter();
  const { setIsCartOpen, setToast } = useCart();

  // Перехід на іншу сторінку (зокрема кнопкою «Назад») закриває кошик і сповіщення
  useEffect(() => {
    const closeAll = () => {
      setIsCartOpen(false);
      setToast(null);
    };
    events.on('routeChangeStart', closeAll);
    return () => events.off('routeChangeStart', closeAll);
  }, [events, setIsCartOpen, setToast]);

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="btn-primary sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50 focus:px-6">
        Перейти до вмісту
      </a>
      <Header />
      <main id="main" className="flex-1">{children}</main>
      <Footer />
      <CartDrawer />
      <Toast />
    </div>
  );
}
