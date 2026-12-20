import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { isOnSale } from '@/lib/productUtils';

const CART_KEY = 'bright_cart';
export const MAX_QUANTITY = 99;

const CartContext = createContext(null);

export function CartProvider({ children }) {
  const [cart, setCart] = useState([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [activeModalProduct, setActiveModalProduct] = useState(null);
  // { type: 'added' | 'info' | 'error', message } — зникненням керує components/Toast.jsx
  const [toast, setToast] = useState(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CART_KEY));
      if (Array.isArray(saved)) setCart(saved.filter((item) => item?.product?.id && item.quantity > 0));
    } catch (e) {
      console.error('Failed to load the cart', e);
    }
    setIsLoaded(true);
  }, []);

  useEffect(() => {
    if (!isLoaded) return;
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch (e) {
      console.error('Failed to save the cart', e);
    }
  }, [cart, isLoaded]);

  const showToast = useCallback((message, type = 'info') => setToast({ message, type }), []);

  const addToCart = (product, quantity = 1) => {
    setCart((prev) => {
      const existing = prev.find((item) => item.product.id === product.id);
      if (!existing) return [...prev, { product, quantity }];
      return prev.map((item) =>
        item === existing
          ? { product, quantity: Math.min(MAX_QUANTITY, item.quantity + quantity) }
          : item
      );
    });
    showToast('Додано в кошик', 'added');
  };

  const setQuantity = (productId, quantity) => {
    setCart((prev) => prev.map((item) => (item.product.id === productId ? { ...item, quantity } : item)));
  };

  const removeFromCart = (productId) => {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  };

  // Сервер повернув актуальні товари: оновлюємо ціни в кошику, а недоступні прибираємо
  const syncCartProducts = (products) => {
    const fresh = new Map(products.map((p) => [p.id, p]));
    setCart((prev) =>
      prev
        .filter((item) => fresh.has(item.product.id))
        .map((item) => ({ ...item, product: fresh.get(item.product.id) }))
    );
  };

  const sum = (fn) => cart.reduce((acc, { product, quantity }) => acc + fn(product) * quantity, 0);

  return (
    <CartContext.Provider
      value={{
        cart,
        isLoaded,
        addToCart,
        setQuantity,
        removeFromCart,
        syncCartProducts,
        clearCart: () => setCart([]),
        totalCount: sum(() => 1),
        totalPrice: sum((p) => p.price),
        savings: sum((p) => (isOnSale(p) ? p.oldPrice - p.price : 0)),
        isCartOpen,
        setIsCartOpen,
        toast,
        setToast,
        showToast,
        activeModalProduct,
        setActiveModalProduct,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) throw new Error('useCart must be used within a CartProvider');
  return context;
}
