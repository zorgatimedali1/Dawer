export interface PreparedPosterPhoto {
  mimeType: 'image/jpeg';
  dataBase64: string;
}

const ALLOWED_PHOTO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_SIDE = 1600;
const TARGET_BYTES = 900 * 1024;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('photo-invalid'));
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('photo-invalid'));
    };
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(new Error('photo-invalid'));
    image.onload = () => resolve(image);
    image.src = src;
  });
}

function estimateBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  return Math.ceil((base64.length * 3) / 4);
}

/**
 * Resizes and compresses an uploaded poster photo in the browser so the
 * embedded data URL stays small enough for D1 storage and vector exports.
 */
export async function preparePosterPhoto(file: File): Promise<PreparedPosterPhoto> {
  if (!ALLOWED_PHOTO_TYPES.has(file.type)) throw new Error('photo-unsupported');
  if (file.size > MAX_SOURCE_BYTES) throw new Error('photo-too-large');

  const source = await readAsDataUrl(file);
  const image = await loadImage(source);
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) throw new Error('photo-invalid');

  const scale = Math.min(1, MAX_SIDE / Math.max(sourceWidth, sourceHeight));
  let width = Math.max(1, Math.round(sourceWidth * scale));
  let height = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('photo-invalid');

  const draw = (): void => {
    canvas.width = width;
    canvas.height = height;
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
  };

  draw();
  let quality = 0.88;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (estimateBytes(dataUrl) > TARGET_BYTES && quality > 0.52) {
    quality = Math.max(0.5, quality - 0.08);
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  let attempts = 0;
  while (estimateBytes(dataUrl) > TARGET_BYTES && width > 480 && attempts < 4) {
    attempts += 1;
    width = Math.max(320, Math.round(width * 0.82));
    height = Math.max(320, Math.round(height * 0.82));
    draw();
    quality = 0.82;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  if (estimateBytes(dataUrl) > TARGET_BYTES) throw new Error('photo-too-large');

  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('photo-invalid');
  return { mimeType: 'image/jpeg', dataBase64: dataUrl.slice(comma + 1) };
}
