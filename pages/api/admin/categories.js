import { verifyAdminAuth } from '@/lib/adminAuth';
import { readJsonStore, persistJsonStore, persistErrorMessage } from '@/lib/githubJson';

const CATEGORIES_STORE = {
  repoPath: 'public/data/categories.json',
  mirrorPaths: ['categories.json'],
  label: 'Categories API',
  commitMessage: 'admin: update categories via Admin Panel',
};

export default async function handler(req, res) {
  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    const { data } = await readJsonStore(CATEGORIES_STORE);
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

    const { sha } = await readJsonStore(CATEGORIES_STORE);
    const { persisted, github } = await persistJsonStore(CATEGORIES_STORE, categories, sha);
    if (!persisted) {
      return res.status(502).json({ message: persistErrorMessage(github), debug: { github } });
    }

    return res.status(200).json({ success: true, categories });
  }

  return res.status(405).json({ message: 'Method Not Allowed' });
}
