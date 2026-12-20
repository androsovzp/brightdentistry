// Checks for files that the admin uploads: the name goes into a repo path, the content is served on the site.

// Only characters that cannot change the path. Without this a product code with "../" could write any file of the repo
export function safeNamePart(value, fallback) {
  const clean = String(value ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .slice(0, 60);
  return /[A-Za-z0-9]/.test(clean) ? clean : String(fallback);
}

const startsWith = (buffer, bytes, offset = 0) => bytes.every((b, i) => buffer[offset + i] === b);
const ascii = (text) => [...text].map((c) => c.charCodeAt(0));

export function isImage(buffer) {
  return (
    (startsWith(buffer, ascii('RIFF')) && startsWith(buffer, ascii('WEBP'), 8)) ||
    startsWith(buffer, [0xff, 0xd8, 0xff]) || // JPEG
    startsWith(buffer, [0x89, ...ascii('PNG')]) ||
    startsWith(buffer, ascii('GIF8'))
  );
}

// Returns the image bytes, or null when this is not a picture
export function decodeImage(fileBase64) {
  if (typeof fileBase64 !== 'string') return null;
  const buffer = Buffer.from(fileBase64.replace(/^data:image\/[\w.+-]+;base64,/, ''), 'base64');
  return isImage(buffer) ? buffer : null;
}
