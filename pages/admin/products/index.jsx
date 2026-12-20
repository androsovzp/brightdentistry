import React, { useState, useEffect, useMemo } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import AdminLayout from '@/components/AdminLayout';
import {
  Package,
  PlusCircle,
  Search,
  Filter,
  Edit,
  Trash2,
  CheckCircle2,
  XCircle,
  RefreshCw,
  AlertTriangle,
  GripVertical,
  ArrowUp,
  ArrowDown,
  ArrowUpToLine,
  ArrowUpDown,
  Save,
  X,
  Percent,
} from 'lucide-react';
import { getProductCategories, productInCategory, getDiscountPercent, getDiscountLabel, isOnSale } from '@/lib/productUtils';

export default function AdminProductsPage() {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Всі');
  const [stockFilter, setStockFilter] = useState('all');
  const [deletingId, setDeletingId] = useState(null);
  const [updatingId, setUpdatingId] = useState(null);

  // Manual ordering: products state is reordered in place, savedOrder is the last saved id list
  const [sortMode, setSortMode] = useState(false);
  const [savedOrder, setSavedOrder] = useState([]);
  const [savingOrder, setSavingOrder] = useState(false);
  const [dragId, setDragId] = useState(null);
  const [notice, setNotice] = useState(null);

  const fetchProducts = async () => {
    setLoading(true);
    try {
      console.log('🔄 [Products List] Fetching products and categories...');
      const [resP, resC] = await Promise.all([
        fetch('/api/admin/products'),
        fetch('/api/admin/categories'),
      ]);
      const pData = await resP.json();
      const cData = await resC.json();

      console.group('🛍️ [Products List] Data Loaded');
      console.log('Total Products Count:', Array.isArray(pData) ? pData.length : 0);
      if (Array.isArray(pData) && pData.length > 0) {
        console.log('Sample Products:', pData.slice(0, 5).map((p) => ({
          id: p.id,
          code: p.code,
          title: p.title,
          image: p.image,
        })));
      }
      console.groupEnd();

      setProducts(Array.isArray(pData) ? pData : []);
      setCategories(Array.isArray(cData) ? cData : []);
    } catch (err) {
      console.error('❌ [Products List] Error loading products:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProducts();
  }, []);

  const orderDirty =
    sortMode &&
    (products.length !== savedOrder.length || products.some((p, i) => p.id !== savedOrder[i]));

  useEffect(() => {
    if (!orderDirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [orderDirty]);

  const startSortMode = () => {
    setSavedOrder(products.map((p) => p.id));
    setSearchQuery('');
    setStockFilter('all');
    setNotice(null);
    setSortMode(true);
  };

  const cancelSortMode = () => {
    const position = new Map(savedOrder.map((id, i) => [id, i]));
    setProducts((prev) => [...prev].sort((a, b) => position.get(a.id) - position.get(b.id)));
    setSortMode(false);
  };

  // Puts the visible products (current filter) into a new order, using the same
  // slots of the full list — so sorting inside one category never moves others.
  const applyVisibleOrder = (newVisible) => {
    setProducts((prev) => {
      const visibleIds = new Set(newVisible.map((p) => p.id));
      const queue = [...newVisible];
      return prev.map((p) => (visibleIds.has(p.id) ? queue.shift() : p));
    });
  };

  const moveVisible = (fromIndex, toIndex) => {
    if (toIndex < 0 || toIndex >= filteredProducts.length || fromIndex === toIndex) return;
    const next = [...filteredProducts];
    const [item] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, item);
    applyVisibleOrder(next);
  };

  const handleSaleFirst = () => {
    applyVisibleOrder([
      ...filteredProducts.filter(isOnSale),
      ...filteredProducts.filter((p) => !isOnSale(p)),
    ]);
  };

  const handleDrop = (targetId) => {
    const from = filteredProducts.findIndex((p) => p.id === dragId);
    const to = filteredProducts.findIndex((p) => p.id === targetId);
    setDragId(null);
    if (from >= 0 && to >= 0) moveVisible(from, to);
  };

  const handleSaveOrder = async () => {
    setSavingOrder(true);
    try {
      const order = products.map((p) => p.id);
      const res = await fetch('/api/admin/products', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setSavedOrder(order);
        setSortMode(false);
        setNotice({ type: 'success', text: 'Порядок збережено! На сайті оновиться за 1–2 хвилини.' });
      } else {
        setNotice({ type: 'error', text: data.message || 'Не вдалося зберегти порядок' });
      }
    } catch (e) {
      setNotice({ type: 'error', text: 'Помилка зв’язку з сервером' });
    } finally {
      setSavingOrder(false);
    }
  };

  const handleToggleStock = async (product) => {
    setUpdatingId(product.id);
    const newStockState = !product.inStock;

    try {
      const res = await fetch('/api/admin/products', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: product.id, inStock: newStockState }),
      });

      if (res.ok) {
        setProducts((prev) =>
          prev.map((p) => (p.id === product.id ? { ...p, inStock: newStockState } : p))
        );
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.message || 'Не вдалося змінити наявність товару');
      }
    } catch (e) {
      console.error('Toggle stock error:', e);
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDelete = async (id) => {
    if (!confirm('Ви дійсно бажаєте видалити цей товар з каталогу?')) return;
    setDeletingId(id);

    try {
      const res = await fetch(`/api/admin/products?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });

      if (res.ok) {
        setProducts((prev) => prev.filter((p) => p.id !== id));
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.message || 'Не вдалося видалити товар');
      }
    } catch (e) {
      console.error('Delete product error:', e);
    } finally {
      setDeletingId(null);
    }
  };

  const filteredProducts = useMemo(() => {
    let result = [...products];

    // Category filter
    if (selectedCategory !== 'Всі') {
      result = result.filter((p) => productInCategory(p, selectedCategory));
    }

    // Stock filter
    if (stockFilter === 'inStock') {
      result = result.filter((p) => p.inStock);
    } else if (stockFilter === 'outOfStock') {
      result = result.filter((p) => !p.inStock);
    }

    // Search filter
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const qClean = q.replace(/^0+/, '');
      result = result.filter((p) => {
        const title = p.title.toLowerCase();
        const code = p.code.toLowerCase();
        const category = getProductCategories(p).join(' ').toLowerCase();
        const desc = (p.description || '').toLowerCase();
        return (
          title.includes(q) ||
          code.includes(q) ||
          (qClean && code.includes(qClean)) ||
          category.includes(q) ||
          desc.includes(q)
        );
      });
    }

    return result;
  }, [products, selectedCategory, stockFilter, searchQuery]);

  return (
    <AdminLayout title="🛍️ Управління Товарами">
      <Head>
        <title>Товари — Bright Dentistry Admin</title>
      </Head>

      <div className="space-y-6">
        {/* Top Actions & Filters Toolbar */}
        <div className="bg-white rounded-3xl p-5 border border-rose-100 shadow-sm space-y-4">
          <div className="flex flex-col md:flex-row gap-4 justify-between items-center">
            {/* Search Input */}
            <div className="relative w-full md:w-80">
              <input
                type="text"
                placeholder="Пошук за назвою або кодом (0010)..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                disabled={sortMode}
                className="w-full pl-10 pr-4 py-2.5 bg-rose-50/50 hover:bg-rose-50 focus:bg-white border border-rose-200 rounded-full text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-400"
              />
              <Search className="w-4 h-4 text-brand-400 absolute left-3.5 top-3" />
            </div>

            {/* Category & Stock Selectors */}
            <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="bg-rose-50/60 border border-rose-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer"
              >
                <option value="Всі">Всі Категорії</option>
                {categories.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>

              <select
                value={stockFilter}
                onChange={(e) => setStockFilter(e.target.value)}
                disabled={sortMode}
                className="bg-rose-50/60 border border-rose-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer"
              >
                <option value="all">Будь-яка наявність</option>
                <option value="inStock">Тільки В Наявності</option>
                <option value="outOfStock">Тільки Немає</option>
              </select>

              {!sortMode && (
                <button
                  onClick={startSortMode}
                  disabled={loading || products.length === 0}
                  className="px-4 py-2.5 bg-white hover:bg-rose-50 text-slate-700 border border-rose-200 rounded-2xl text-xs font-bold transition-all flex items-center gap-1.5 shrink-0"
                >
                  <ArrowUpDown className="w-4 h-4" />
                  <span>Змінити порядок</span>
                </button>
              )}

              <Link
                href="/admin/products/editor"
                className="px-4 py-2.5 bg-brand-500 hover:bg-brand-600 text-white rounded-2xl text-xs font-bold shadow-pink-soft transition-all flex items-center gap-1.5 shrink-0"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Додати товар</span>
              </Link>
            </div>
          </div>

          {/* Results Summary Bar */}
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold pt-2 border-t border-rose-50">
            <span>
              Знайдено товарів: <strong className="text-brand-600">{filteredProducts.length}</strong> із {products.length}
            </span>
            <button
              onClick={fetchProducts}
              disabled={sortMode}
              className="text-xs text-slate-400 hover:text-brand-600 flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Оновити список
            </button>
          </div>

          {notice && (
            <div
              className={`p-3 rounded-2xl text-xs font-semibold border ${
                notice.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              {notice.text}
            </div>
          )}

          {sortMode && (
            <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-3">
              <p className="text-xs text-amber-900 leading-relaxed">
                <strong>Режим зміни порядку.</strong> Перетягуйте рядки мишкою або використовуйте стрілки. Щоб
                впорядкувати одну категорію — оберіть її у фільтрі вище: інші товари не зсунуться. Нагорі списку —
                перші на сайті. Зміни застосуються лише після «Зберегти порядок».
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={handleSaleFirst}
                  className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <Percent className="w-3.5 h-3.5" />
                  <span>Акційні — першими</span>
                </button>
                <button
                  onClick={handleSaveOrder}
                  disabled={!orderDirty || savingOrder}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingOrder ? 'Збереження...' : 'Зберегти порядок'}</span>
                </button>
                <button
                  onClick={cancelSortMode}
                  disabled={savingOrder}
                  className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Скасувати</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Products Table */}
        <div className="bg-white rounded-3xl border border-rose-100 p-6 shadow-sm">
          {loading ? (
            <div className="text-center py-12 text-xs text-slate-400">
              Завантаження каталогу товарів...
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="text-center py-12 space-y-3">
              <div className="w-12 h-12 bg-rose-50 text-brand-400 rounded-full flex items-center justify-center mx-auto text-xl font-bold">
                🔍
              </div>
              <p className="text-xs font-semibold text-slate-600">
                Товарів за вказаними фільтрами не знайдено
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-rose-100 text-slate-400 uppercase font-bold text-[10px]">
                    {sortMode && <th className="py-3 px-2">Порядок</th>}
                    <th className="py-3 px-2">Фото & Назва</th>
                    <th className="py-3 px-2">Код (Артикул)</th>
                    <th className="py-3 px-2">Категорія</th>
                    <th className="py-3 px-2">Ціна</th>
                    <th className="py-3 px-2">Статус наявності</th>
                    {!sortMode && <th className="py-3 px-2 text-right">Дії</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-rose-50">
                  {filteredProducts.map((p, index) => (
                    <tr
                      key={p.id}
                      draggable={sortMode}
                      onDragStart={(e) => {
                        // Firefox only starts a drag when some data is set
                        e.dataTransfer.setData('text/plain', p.id);
                        e.dataTransfer.effectAllowed = 'move';
                        setDragId(p.id);
                      }}
                      onDragOver={(e) => sortMode && e.preventDefault()}
                      onDrop={() => sortMode && handleDrop(p.id)}
                      onDragEnd={() => setDragId(null)}
                      className={`hover:bg-rose-50/40 transition-colors ${sortMode ? 'cursor-move' : ''} ${
                        dragId === p.id ? 'opacity-40' : ''
                      }`}
                    >
                      {sortMode && (
                        <td className="py-3 px-2">
                          <div className="flex items-center gap-1">
                            <GripVertical className="w-4 h-4 text-slate-300" />
                            <span className="w-6 text-center font-bold text-slate-500">{index + 1}</span>
                            <button
                              onClick={() => moveVisible(index, 0)}
                              disabled={index === 0}
                              title="На самий верх"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-brand-600 hover:bg-rose-100 disabled:opacity-25"
                            >
                              <ArrowUpToLine className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => moveVisible(index, index - 1)}
                              disabled={index === 0}
                              title="Вище"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-brand-600 hover:bg-rose-100 disabled:opacity-25"
                            >
                              <ArrowUp className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => moveVisible(index, index + 1)}
                              disabled={index === filteredProducts.length - 1}
                              title="Нижче"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-brand-600 hover:bg-rose-100 disabled:opacity-25"
                            >
                              <ArrowDown className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      )}
                      <td className="py-3 px-2">
                        <div className="flex items-center gap-3">
                          <div className="relative shrink-0">
                            <img
                              src={p.image || (p.images && p.images[0]) || '/images/products/placeholder.webp'}
                              alt={p.title}
                              className="w-12 h-12 object-contain bg-white rounded-xl border border-rose-100 p-1"
                              onError={(e) => {
                                e.target.src = '/images/products/placeholder.webp';
                              }}
                            />
                            {Array.isArray(p.images) && p.images.length > 1 && (
                              <span className="absolute -bottom-1 -right-1 bg-brand-600 text-white text-[9px] font-bold px-1.5 py-0.2 rounded-full shadow-xs">
                                📸 {p.images.length}
                              </span>
                            )}
                          </div>
                          <div>
                            <div className="font-bold text-slate-800 max-w-sm">{p.title}</div>
                            {p.description && (
                              <div className="text-[11px] text-slate-400 line-clamp-1 max-w-xs">
                                {p.description}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-2 font-mono font-bold text-brand-700">{p.code}</td>
                      <td className="py-3 px-2 text-slate-600">{getProductCategories(p).join(', ')}</td>
                      <td className="py-3 px-2 font-bold text-slate-900 whitespace-nowrap">
                        {getDiscountPercent(p) > 0 && (
                          <div className="text-[10px] text-slate-400 line-through font-semibold">{p.oldPrice} грн</div>
                        )}
                        <span className={getDiscountPercent(p) > 0 ? 'text-rose-600' : ''}>{p.priceFormatted}</span>
                        {getDiscountPercent(p) > 0 && (
                          <span className="ml-1 text-[10px] font-extrabold text-rose-600">{getDiscountLabel(p)}</span>
                        )}
                      </td>
                      <td className="py-3 px-2">
                        <button
                          onClick={() => handleToggleStock(p)}
                          disabled={updatingId === p.id}
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold transition-all ${
                            p.inStock
                              ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                              : 'bg-rose-100 text-rose-800 hover:bg-rose-200'
                          }`}
                        >
                          {p.inStock ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              <span>В наявності</span>
                            </>
                          ) : (
                            <>
                              <XCircle className="w-3.5 h-3.5 text-rose-600" />
                              <span>Немає</span>
                            </>
                          )}
                        </button>
                      </td>
                      {!sortMode && (
                      <td className="py-3 px-2 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            href={`/admin/products/editor?id=${p.id}`}
                            className="p-2 text-slate-600 hover:text-brand-600 hover:bg-rose-100 rounded-xl transition-colors"
                            title="Редагувати"
                          >
                            <Edit className="w-4 h-4" />
                          </Link>
                          <button
                            onClick={() => handleDelete(p.id)}
                            disabled={deletingId === p.id}
                            className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-100 rounded-xl transition-colors"
                            title="Видалити"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
