/* Small head-sized copies of fighter photos. The roster sends these so it loads fast; the full photo is
   only needed in the editor. Shared by the browser and the backfill script, which pass their own canvas. */
const FighterThumb = (() => {
  const MAX_SIDE = 400;      // the ring draws heads far smaller than this
  const PHOTO_MAX_SIDE = 1600;

  // The part of the photo the crop uses, kept inside the photo.
  function region(crop, width, height) {
    if (!(crop?.sw > 0 && crop?.sh > 0)) return { x: 0, y: 0, w: width, h: height };
    const x = Math.max(0, Math.floor(crop.sx)), y = Math.max(0, Math.floor(crop.sy));
    const right = Math.min(width, Math.ceil(crop.sx + crop.sw)), bottom = Math.min(height, Math.ceil(crop.sy + crop.sh));
    if (right - x < 1 || bottom - y < 1) return { x: 0, y: 0, w: width, h: height };
    return { x, y, w: right - x, h: bottom - y };
  }

  // The same crop, expressed in the thumbnail's pixels.
  function cropFor(crop, box, scale) {
    if (!(crop?.sw > 0 && crop?.sh > 0)) return null;
    const moved = { sx: (crop.sx - box.x) * scale, sy: (crop.sy - box.y) * scale, sw: crop.sw * scale, sh: crop.sh * scale };
    if (crop.mode) moved.mode = crop.mode;
    if (crop.ovalRatio) moved.ovalRatio = crop.ovalRatio;
    if (Array.isArray(crop.outline)) moved.outline = crop.outline.map(p => ({ x: (p.x - box.x) * scale, y: (p.y - box.y) * scale }));
    return moved;
  }

  const hasAlpha = (context, width, height) => {
    const pixels = context.getImageData(0, 0, width, height).data;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 250) return true;
    return false;
  };

  const browserCanvas = (width, height) => Object.assign(document.createElement('canvas'), { width, height });

  // Returns { data, crop } or null when the photo cannot be drawn.
  function make(image, crop, createCanvas = browserCanvas) {
    const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    if (!width || !height) return null;
    const box = region(crop, width, height);
    const scale = Math.min(1, MAX_SIDE / Math.max(box.w, box.h));
    const w = Math.max(1, Math.round(box.w * scale)), h = Math.max(1, Math.round(box.h * scale));
    try {
      const canvas = createCanvas(w, h);
      const context = canvas.getContext('2d');
      context.drawImage(image, box.x, box.y, box.w, box.h, 0, 0, w, h);
      // Cut-out photos keep their transparency; ordinary photos become a much smaller JPEG.
      const data = hasAlpha(context, w, h) ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.82);
      if (typeof data !== 'string' || !data.startsWith('data:image/')) return null;
      return { data, crop: cropFor(crop, box, w / box.w) };
    } catch (_) { return null; }
  }

  // Phone photos are several megabytes. Shrink big ones before they reach the editor and the database.
  function shrinkPhoto(data) {
    return new Promise(resolve => {
      const image = new Image();
      image.onerror = () => resolve(data);
      image.onload = () => {
        const side = Math.max(image.naturalWidth, image.naturalHeight);
        if (side <= PHOTO_MAX_SIDE && data.length < 1200000) return resolve(data);
        try {
          const scale = Math.min(1, PHOTO_MAX_SIDE / side);
          const w = Math.max(1, Math.round(image.naturalWidth * scale)), h = Math.max(1, Math.round(image.naturalHeight * scale));
          const canvas = browserCanvas(w, h);
          const context = canvas.getContext('2d');
          context.drawImage(image, 0, 0, w, h);
          const smaller = hasAlpha(context, w, h) ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.88);
          resolve(smaller.startsWith('data:image/') && smaller.length < data.length ? smaller : data);
        } catch (_) { resolve(data); }
      };
      image.src = data;
    });
  }

  return { make, shrinkPhoto, region, cropFor, MAX_SIDE };
})();
if (typeof module !== 'undefined') module.exports = FighterThumb;
