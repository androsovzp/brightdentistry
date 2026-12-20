import { verifyAdminAuth } from '@/lib/adminAuth';
import { readJsonStore, sendStoreError, updateJsonStore } from '@/lib/githubJson';

const CATEGORIES_STORE = {
  repoPath: 'public/data/categories.json',
  mirrorPaths: ['categories.json'],
  label: 'Categories API',
  commitMessage: 'admin: update categories via Admin Panel',
};

export default async function handler(req, res) {
  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    const { data, version } = await readJsonStore(CATEGORIES_STORE);
    res.setHeader('X-Store-Version', version || '');
    return res.status(200).json(data);
  }

  if (!verifyAdminAuth(req)) {
    return res.status(401).json({ message: 'Необхідна авторизація адміністратора' });
  }

  if (req.method === 'POST' || req.method === 'PUT') {
    const categories = req.body;
    if (!Array.isArray(categories) || categories.length === 0) {
      return res.status(400).json({ message: 'Очікується непорожній список категорій' });
    }
    if (categories.some((c) => !c || !String(c.name || '').trim())) {
      return res.status(400).json({ message: 'У кожної категорії має бути назва' });
    }

    // The page sends the whole list, so it is saved only on top of the version the page was opened with
    try {
      const { version } = await updateJsonStore(CATEGORIES_STORE, () => categories, {
        expectedVersion: req.headers['x-store-version'] || null,
      });
      return res.status(200).json({ success: true, categories, version });
    } catch (err) {
      return sendStoreError(res, err);
    }
  }

  return res.status(405).json({ message: 'Method Not Allowed' });
}
