const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

// Адмінку не можна вбудувати в чужу сторінку й підставити людині кнопку для натискання
const NO_FRAMES = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
];

/** @type {import('next').NextConfig} */
module.exports = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/:path*', headers: SECURITY_HEADERS },
      { source: '/admin/:path*', headers: NO_FRAMES },
    ];
  },
  experimental: {
    // Кнопка «Назад» зі сторінки товару повертає в каталог на те саме місце
    scrollRestoration: true,
  },
};
