import { verifyAdminAuth } from '@/lib/adminAuth';
import { readJsonStore, persistJsonStore, persistErrorMessage } from '@/lib/githubJson';

const BANNERS_STORE = {
  repoPath: 'public/data/banners.json',
  label: 'Banners API',
  commitMessage: 'admin: update home banner via Admin Panel',
  allowEmpty: true,
};

const MAX_SLIDES = 10;

export default async function handler(req, res) {
  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    const { data } = await readJsonStore(BANNERS_STORE);
    return res.status(200).json(data);
  }

  if (!verifyAdminAuth(req)) {
    return res.status(401).json({ message: 'Необхідна авторизація адміністратора' });
  }

  // The admin page always sends the full list of slides in display order
  if (req.method === 'PUT') {
    const { slides } = req.body || {};
    if (!Array.isArray(slides)) {
      return res.status(400).json({ message: 'Очікується список слайдів' });
    }
    if (slides.length > MAX_SLIDES) {
      return res.status(400).json({ message: `Максимум ${MAX_SLIDES} слайдів` });
    }

    const clean = [];
    for (const slide of slides) {
      const image = typeof slide?.image === 'string' ? slide.image.trim() : '';
      if (!image || image.startsWith('data:')) {
        return res.status(400).json({ message: 'У кожного слайда має бути завантажене зображення' });
      }
      clean.push({
        id: String(slide.id || `b_${Date.now()}_${clean.length}`),
        image,
        productId: slide.productId ? String(slide.productId) : '',
      });
    }

    const { sha } = await readJsonStore(BANNERS_STORE);
    const { persisted, github } = await persistJsonStore(BANNERS_STORE, clean, sha);
    if (!persisted) {
      return res.status(502).json({ message: persistErrorMessage(github), debug: { github } });
    }

    return res.status(200).json({ success: true, slides: clean });
  }

  return res.status(405).json({ message: 'Method Not Allowed' });
}
