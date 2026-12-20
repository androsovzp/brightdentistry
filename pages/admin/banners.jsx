import React, { useState, useEffect, useRef } from 'react';
import Head from 'next/head';
import AdminLayout from '@/components/AdminLayout';
import { compressImageFile } from '@/lib/imageCompress';
import { ImagePlus, ArrowUp, ArrowDown, Trash2, Save, Loader2, Check, AlertCircle } from 'lucide-react';

export default function AdminBannersPage() {
  const fileInputRef = useRef(null);
  const versionRef = useRef(''); // версія списку, яку відкрила ця сторінка: сервер не дасть затерти чужі зміни
  const [slides, setSlides] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });

  useEffect(() => {
    Promise.all([
      fetch('/api/admin/banners').then((r) => {
        versionRef.current = r.headers.get('X-Store-Version') || '';
        return r.json();
      }),
      fetch('/api/admin/products').then((r) => r.json()),
    ])
      .then(([bData, pData]) => {
        setSlides(Array.isArray(bData) ? bData : []);
        setProducts(Array.isArray(pData) ? pData : []);
      })
      .catch((e) => console.error('❌ [Banners] Load error:', e))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const updateSlides = (updater) => {
    setSlides(updater);
    setDirty(true);
    setMessage({ type: '', text: '' });
  };

  const handleFiles = async (filesList) => {
    const files = Array.from(filesList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;

    setUploading(true);
    setMessage({ type: '', text: '' });
    try {
      const batch = [];
      for (let i = 0; i < files.length; i++) {
        // Banners are shown full width, so keep them much larger than product photos
        const base64 = await compressImageFile(files[i], 1920, 0.88);
        batch.push({ fileBase64: base64, filename: files[i].name, suffix: `${Date.now()}_${i}` });
      }

      const res = await fetch('/api/admin/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'banner', files: batch }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Сервер повернув помилку завантаження');
      }

      updateSlides((prev) => [
        ...prev,
        ...data.urls.map((url, i) => ({ id: `b_${Date.now()}_${i}`, image: url, productId: '' })),
      ]);
      setMessage({
        type: 'success',
        text: `Додано слайдів: ${data.urls.length}. Оберіть товар для кожного і натисніть «Зберегти банер».`,
      });
    } catch (err) {
      setMessage({ type: 'error', text: `Помилка завантаження: ${err.message}` });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const moveSlide = (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= slides.length) return;
    updateSlides((prev) => {
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const removeSlide = (index) => {
    updateSlides((prev) => prev.filter((_, i) => i !== index));
  };

  const setSlideProduct = (index, productId) => {
    updateSlides((prev) => prev.map((s, i) => (i === index ? { ...s, productId } : s)));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/admin/banners', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Store-Version': versionRef.current },
        body: JSON.stringify({ slides }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        versionRef.current = data.version;
        setSlides(data.slides);
        setDirty(false);
        setMessage({ type: 'success', text: 'Банер збережено! На сайті оновиться за 1–2 хвилини.' });
      } else {
        setMessage({ type: 'error', text: data.message || 'Не вдалося зберегти банер' });
      }
    } catch (e) {
      setMessage({ type: 'error', text: 'Помилка зв’язку з сервером' });
    } finally {
      setSaving(false);
    }
  };

  const sortedProducts = [...products].sort((a, b) => a.title.localeCompare(b.title, 'uk'));

  return (
    <AdminLayout title="🖼️ Банер на головній">
      <Head>
        <title>Банер — Bright Dentistry Admin</title>
      </Head>

      <div className="max-w-4xl mx-auto space-y-6">
        <div className="bg-white rounded-3xl p-6 border border-rose-100 shadow-sm space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            Слайди по колу змінюють один одного на головній сторінці (кожні 5 секунд). Клік по слайду відкриває
            обраний товар. Найкраще, щоб усі банери були однакового розміру —{' '}
            <strong>горизонтальні, наприклад 1600 × 600 px</strong>. Порядок слайдів тут = порядок показу.
          </p>

          <div className="flex flex-wrap gap-3">
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || loading}
              className="px-4 py-2.5 bg-pink-600 hover:bg-pink-700 disabled:opacity-50 text-white rounded-2xl text-xs font-bold shadow-card flex items-center gap-1.5"
            >
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImagePlus className="w-4 h-4" />}
              <span>{uploading ? 'Завантаження...' : 'Додати банери'}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => e.target.files && handleFiles(e.target.files)}
            />

            <button
              onClick={handleSave}
              disabled={!dirty || saving}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-2xl text-xs font-bold flex items-center gap-1.5"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{saving ? 'Збереження...' : 'Зберегти банер'}</span>
            </button>
          </div>

          {message.text && (
            <div
              className={`p-3 rounded-2xl text-xs font-semibold border flex items-center gap-2 ${
                message.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              {message.type === 'success' ? (
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{message.text}</span>
            </div>
          )}
        </div>

        {loading ? (
          <div className="text-center py-12 text-xs text-slate-400">Завантаження...</div>
        ) : slides.length === 0 ? (
          <div className="bg-white rounded-3xl p-10 border border-dashed border-rose-200 text-center text-xs text-slate-500">
            Банерів ще немає — натисніть «Додати банери». Поки їх немає, на головній банер не показується.
          </div>
        ) : (
          <div className="space-y-4">
            {slides.map((slide, index) => (
              <div key={slide.id} className="bg-white rounded-3xl p-4 border border-rose-100 shadow-sm">
                <div className="flex flex-col md:flex-row gap-4">
                  <div className="md:w-1/2 bg-rose-50/40 rounded-2xl overflow-hidden flex items-center justify-center">
                    <img src={slide.image} alt={`Слайд ${index + 1}`} className="w-full h-auto object-contain" />
                  </div>

                  <div className="md:w-1/2 flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-slate-700">Слайд {index + 1}</span>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => moveSlide(index, -1)}
                          disabled={index === 0}
                          title="Показувати раніше"
                          className="p-2 rounded-xl text-slate-500 hover:text-pink-700 hover:bg-rose-100 disabled:opacity-25"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => moveSlide(index, 1)}
                          disabled={index === slides.length - 1}
                          title="Показувати пізніше"
                          className="p-2 rounded-xl text-slate-500 hover:text-pink-700 hover:bg-rose-100 disabled:opacity-25"
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => removeSlide(index)}
                          title="Видалити слайд"
                          className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-100"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <label className="block text-xs font-bold text-slate-700">
                      Товар, який відкриється при кліку
                      <select
                        value={slide.productId}
                        onChange={(e) => setSlideProduct(index, e.target.value)}
                        className="mt-1 w-full px-3 py-2.5 bg-rose-50/50 border border-rose-200 rounded-2xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-pink-400 cursor-pointer"
                      >
                        <option value="">— без переходу (просто картинка) —</option>
                        {sortedProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title} (код {p.code})
                          </option>
                        ))}
                      </select>
                    </label>
                    {slide.productId && !products.some((p) => p.id === slide.productId) && (
                      <span className="text-[11px] text-rose-600 font-semibold">
                        Цього товару вже немає в каталозі — оберіть інший.
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
