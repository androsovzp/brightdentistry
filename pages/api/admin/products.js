import { verifyAdminAuth } from '@/lib/adminAuth';
import { readJsonStore, persistJsonStore, persistErrorMessage } from '@/lib/githubJson';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '15mb',
    },
  },
};

const PRODUCTS_STORE = {
  repoPath: 'public/data/products.json',
  mirrorPaths: ['products.json'],
  label: 'Products API',
  commitMessage: 'admin: update products catalog via Admin Panel',
};

async function getLiveProducts() {
  const { data, sha, source } = await readJsonStore(PRODUCTS_STORE);
  return { products: data, sha, source };
}

function persistProducts(products, sha) {
  return persistJsonStore(PRODUCTS_STORE, products, sha);
}

// Categories come as an array (multi-category) or, from older clients, a single `category`.
function normalizeCategories(categories, category) {
  const list = Array.isArray(categories) ? categories : category ? [category] : [];
  const clean = list.map((c) => String(c).trim()).filter(Boolean);
  return [...new Set(clean)];
}

// Old (crossed-out) price is kept only when it is higher than the current price.
// discountType says how the badge reads on the site: 'percent' (−20%) or 'amount' (−50 грн).
function applyOldPrice(product, oldPrice, discountType) {
  const numOld = Number(oldPrice);
  const result = { ...product };
  if (numOld && numOld > result.price) {
    result.oldPrice = numOld;
    result.discountType = discountType === 'amount' ? 'amount' : 'percent';
  } else {
    delete result.oldPrice;
    delete result.discountType;
  }
  return result;
}

export default async function handler(req, res) {
  // Public GET access to list products
  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    const { products, source } = await getLiveProducts();
    console.log(`📦 [Products API] GET /api/admin/products served ${products.length} products (Source: ${source})`);
    return res.status(200).json(products);
  }

  // All modification methods require admin authentication
  if (!verifyAdminAuth(req)) {
    return res.status(401).json({ message: 'Необхідна авторизація адміністратора' });
  }

  const { products, sha } = await getLiveProducts();

  if (req.method === 'POST') {
    const { code, title, category, categories, price, oldPrice, discountType, description, image, images, inStock } = req.body || {};
    const cleanCategories = normalizeCategories(categories, category);

    console.log('➕ [Products API POST] Creating new product:', { code, title, categories: cleanCategories, price, oldPrice });

    if (!code || !title || cleanCategories.length === 0) {
      return res.status(400).json({ message: 'Поля "Код", "Назва" та "Категорія" обов’язкові' });
    }

    const numPrice = Number(price) || 0;
    const cleanCode = String(code).trim();
    const productId = `p_${cleanCode}`;
    
    // Sanitize images array and primary image
    let sanitizedImages = [];
    if (Array.isArray(images) && images.length > 0) {
      sanitizedImages = images
        .filter((img) => typeof img === 'string' && img.trim().length > 0)
        .map((img, idx) => {
          if (img.startsWith('data:image/')) {
            return `/images/products/prod_${cleanCode}_${Date.now()}_${idx}.webp`;
          }
          return img.trim();
        });
    }

    let imagePath = image || (sanitizedImages.length > 0 ? sanitizedImages[0] : `/images/products/prod_${cleanCode}.webp`);
    if (typeof imagePath === 'string' && imagePath.startsWith('data:image/')) {
      imagePath = sanitizedImages[0] || `/images/products/prod_${cleanCode}.webp`;
    }

    if (sanitizedImages.length === 0 && imagePath) {
      sanitizedImages = [imagePath];
    }

    const newProduct = applyOldPrice(
      {
        id: productId,
        code: cleanCode,
        title: title.trim(),
        category: cleanCategories[0],
        categories: cleanCategories,
        description: (description || '').trim(),
        price: numPrice,
        priceFormatted: `${numPrice} грн`,
        image: imagePath,
        images: sanitizedImages,
        inStock: inStock !== undefined ? Boolean(inStock) : true,
      },
      oldPrice,
      discountType
    );

    // Never silently overwrite another product with the same code
    const existing = products.find((p) => p.code === cleanCode || p.id === productId);
    if (existing) {
      return res.status(409).json({
        message: `Товар з кодом "${cleanCode}" вже існує ("${existing.title}"). Вкажіть інший код або відредагуйте наявний товар.`,
      });
    }

    products.unshift(newProduct);

    const { persisted, github: githubResult } = await persistProducts(products, sha);
    if (!persisted) {
      return res.status(502).json({ message: persistErrorMessage(githubResult), debug: { github: githubResult } });
    }

    return res.status(200).json({
      success: true,
      product: newProduct,
      debug: {
        github: githubResult,
        hasGithubToken: Boolean(process.env.GITHUB_TOKEN),
      },
    });
  }

  if (req.method === 'PUT') {
    const { id, code, title, category, categories, price, oldPrice, discountType, description, image, images, inStock } = req.body || {};

    console.log('✏️ [Products API PUT] Updating product:', { id, code, title, category, categories, price, oldPrice, inStock });

    if (!id && !code) {
      return res.status(400).json({ message: 'Вкажіть ID або Код товару' });
    }

    // Match by id first: codes are not guaranteed unique, so "id OR code" could hit another product
    const index = id
      ? products.findIndex((p) => p.id === id)
      : products.findIndex((p) => p.code === String(code));
    if (index === -1) {
      return res.status(404).json({ message: 'Товар не знайдено' });
    }

    const current = products[index];
    const numPrice = price !== undefined ? Number(price) : current.price;

    // Sanitize images array
    let sanitizedImages = current.images || (current.image ? [current.image] : []);
    if (images !== undefined && Array.isArray(images)) {
      sanitizedImages = images
        .filter((img) => typeof img === 'string' && img.trim().length > 0)
        .map((img, idx) => {
          if (img.startsWith('data:image/')) {
            return `/images/products/prod_${current.code || code}_${Date.now()}_${idx}.webp`;
          }
          return img.trim();
        });
    }

    // Sanitize primary image
    let imagePath = image !== undefined ? image : (sanitizedImages.length > 0 ? sanitizedImages[0] : current.image);
    if (typeof imagePath === 'string' && imagePath.startsWith('data:image/')) {
      imagePath = sanitizedImages[0] || current.image || `/images/products/prod_${current.code || code}.webp`;
    }

    if (sanitizedImages.length === 0 && imagePath) {
      sanitizedImages = [imagePath];
    }

    const cleanCategories = normalizeCategories(categories, category);
    if ((categories !== undefined || category !== undefined) && cleanCategories.length === 0) {
      return res.status(400).json({ message: 'Оберіть хоча б одну категорію' });
    }

    let updatedProduct = {
      ...current,
      title: title !== undefined ? title.trim() : current.title,
      description: description !== undefined ? description.trim() : current.description,
      price: numPrice,
      priceFormatted: `${numPrice} грн`,
      image: imagePath,
      images: sanitizedImages,
      inStock: inStock !== undefined ? Boolean(inStock) : current.inStock,
    };
    if (cleanCategories.length > 0) {
      updatedProduct.category = cleanCategories[0];
      updatedProduct.categories = cleanCategories;
    }
    // Partial updates (e.g. stock toggle) don't send oldPrice — keep the current one
    updatedProduct =
      oldPrice !== undefined
        ? applyOldPrice(updatedProduct, oldPrice, discountType)
        : applyOldPrice(updatedProduct, current.oldPrice, current.discountType);

    products[index] = updatedProduct;

    const { persisted, github: githubResult } = await persistProducts(products, sha);
    if (!persisted) {
      return res.status(502).json({ message: persistErrorMessage(githubResult), debug: { github: githubResult } });
    }

    return res.status(200).json({
      success: true,
      product: updatedProduct,
      debug: {
        github: githubResult,
        hasGithubToken: Boolean(process.env.GITHUB_TOKEN),
      },
    });
  }

  // Manual ordering: body is { order: [productId, ...] } — the full catalog order from the admin list
  if (req.method === 'PATCH') {
    const { order } = req.body || {};
    if (!Array.isArray(order) || order.length === 0) {
      return res.status(400).json({ message: 'Очікується список товарів у новому порядку' });
    }

    // Queue per id so even accidental duplicate ids keep all their entries
    const byId = new Map();
    products.forEach((p) => {
      if (!byId.has(p.id)) byId.set(p.id, []);
      byId.get(p.id).push(p);
    });

    const ordered = [];
    order.forEach((id) => {
      const queue = byId.get(id);
      if (queue && queue.length > 0) ordered.push(queue.shift());
    });
    // Products the admin list didn't know about (added meanwhile) stay on top, like new products do
    const missing = [...byId.values()].flat();
    const reordered = [...missing, ...ordered];

    console.log(`↕️ [Products API PATCH] Reordering ${ordered.length} products (${missing.length} unknown kept on top)`);

    const { persisted, github: githubResult } = await persistProducts(reordered, sha);
    if (!persisted) {
      return res.status(502).json({ message: persistErrorMessage(githubResult), debug: { github: githubResult } });
    }

    return res.status(200).json({ success: true, count: reordered.length });
  }

  if (req.method === 'DELETE') {
    const { id, code } = req.query;
    console.log('🗑️ [Products API DELETE] Deleting product:', { id, code });

    if (!id && !code) {
      return res.status(400).json({ message: 'Потрібно вказати ID або Код для видалення' });
    }

    const initialLen = products.length;
    const filtered = products.filter((p) => p.id !== id && p.code !== String(code));

    if (filtered.length === initialLen) {
      return res.status(404).json({ message: 'Товар не знайдено' });
    }

    const { persisted, github: githubResult } = await persistProducts(filtered, sha);
    if (!persisted) {
      return res.status(502).json({ message: persistErrorMessage(githubResult), debug: { github: githubResult } });
    }

    return res.status(200).json({ success: true, message: 'Товар видалено' });
  }

  return res.status(405).json({ message: 'Method Not Allowed' });
}
