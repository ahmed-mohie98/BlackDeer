export const HERO_CAMPAIGN_IMAGE =
  '/src/assets/images/hero_heavyweight_hoodie_1797285984131.jpg';

export const HOODY_SIZES = ['M', 'L', 'XL', 'XXL'];

export const PRODUCT_AVAILABILITY_STATUSES = [
  'In Stock',
  'Limited Batch',
  'Out of Stock',
];

export const COLOR_IMAGES = {
  'Olive Green': '/src/assets/images/hoodie_olive_green_1797285984223.jpg',
  'Classic Black': '/src/assets/images/hoodie_classic_black_1797285984283.jpg',
  'Heather Gray': '/src/assets/images/hoodie_heather_gray_1797285983941.jpg',
  'Off-White': '/src/assets/images/hoodie_off_white_1797285985225.jpg',
  'Deep Navy': '/src/assets/images/hoodie_classic_black_1797285984283.jpg',
};

const STUDIO_IMAGE_SET = new Set(Object.values(COLOR_IMAGES));

export const COLOR_HEX = {
  'Olive Green': '#556042',
  'Classic Black': '#1A1D21',
  'Heather Gray': '#8E949B',
  'Off-White': '#ECE7DD',
  'Deep Navy': '#0B1F33',
  Charcoal: '#363B42',
  Burgundy: '#5C1E26',
  Sand: '#C9B99B',
  'Forest Green': '#254434',
  Cream: '#F3EEE3',
  'Ash Gray': '#B5BAC0',
  Espresso: '#3D2B24',
  Camel: '#A67C52',
  'Slate Blue': '#475E75',
  White: '#F8FAFC',
};

export const DEFAULT_PRODUCTS = [
  {
    id: 'olive-heavyweight',
    name: 'Olive Green Heavyweight Hoodie',
    fabricSpec: 'Warm Brushed Winter Fleece · Combed Cotton',
    description:
      'Structured double-layered hood, reinforced kangaroo pocket, and dense wind-blocking ribbing built for crisp winter evenings.',
    price: 1350,
    shippingNote: 'Delivery across Egypt',
    imageUrl: COLOR_IMAGES['Olive Green'],
    colors: ['Olive Green', 'Classic Black', 'Heather Gray'],
    active: true,
    availabilityStatus: 'In Stock',
    stockBySize: { M: 6, L: 10, XL: 8, XXL: 4 },
  },
  {
    id: 'classic-black',
    name: 'Classic Black Hoodie',
    fabricSpec: 'Warm Brushed Winter Fleece · Pre-Shrunk Finish',
    description:
      'Deep matte reactive-dyed black cotton that retains richness wash after wash, paired with heavy-gauge 2x2 ribbed cuffs.',
    price: 1290,
    shippingNote: 'Delivery across Egypt',
    imageUrl: COLOR_IMAGES['Classic Black'],
    colors: ['Classic Black', 'Olive Green', 'Deep Navy'],
    active: true,
    availabilityStatus: 'In Stock',
    stockBySize: { M: 8, L: 12, XL: 9, XXL: 5 },
  },
  {
    id: 'heather-gray',
    name: 'Heather Gray Hoodie',
    fabricSpec: 'Melange Winter Fleece · Cotton-Rich Blend',
    description:
      'Timeless athletic melange knit with an ultra-soft brushed interior and tailored relaxed shoulder drape.',
    price: 1290,
    shippingNote: 'Delivery across Egypt',
    imageUrl: COLOR_IMAGES['Heather Gray'],
    colors: ['Heather Gray', 'Classic Black', 'Off-White'],
    active: true,
    availabilityStatus: 'Limited Batch',
    stockBySize: { M: 3, L: 5, XL: 4, XXL: 2 },
  },
  {
    id: 'off-white',
    name: 'Off-White Hoodie',
    fabricSpec: 'Warm Brushed Winter Fleece · Enzyme Washed',
    description:
      'Warm alabaster cotton fleece with a clean minimal silhouette, zero loud chest graphics, and heavyweight metal-tipped cords.',
    price: 1350,
    shippingNote: 'Delivery across Egypt',
    imageUrl: COLOR_IMAGES['Off-White'],
    colors: ['Off-White', 'Heather Gray', 'Olive Green'],
    active: true,
    availabilityStatus: 'Limited Batch',
    stockBySize: { M: 4, L: 6, XL: 3, XXL: 2 },
  },
];

export function slugifyProductId(raw) {
  const cleaned = String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || `hoodie-${Date.now()}`;
}

export function normalizeStockBySize(rawStock) {
  const stock = rawStock && typeof rawStock === 'object' ? rawStock : {};
  const clampQty = (val, fallback = 0) => {
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(0, Math.min(9999, Math.round(num)));
  };
  return {
    M: clampQty(stock.M, 0),
    L: clampQty(stock.L, 0),
    XL: clampQty(stock.XL, 0),
    XXL: clampQty(stock.XXL, 0),
  };
}

export function resolveColorHex(colorName) {
  const trimmed = String(colorName || '').trim();
  if (COLOR_HEX[trimmed]) return COLOR_HEX[trimmed];
  const lower = trimmed.toLowerCase();
  const matchedKey = Object.keys(COLOR_HEX).find(
    (key) => key.toLowerCase() === lower
  );
  if (matchedKey) return COLOR_HEX[matchedKey];
  if (lower.includes('black') || lower.includes('onyx')) return '#1A1D21';
  if (lower.includes('olive') || lower.includes('moss')) return '#556042';
  if (lower.includes('navy') || lower.includes('midnight')) return '#0B1F33';
  if (lower.includes('gray') || lower.includes('grey')) return '#8E949B';
  if (lower.includes('white') || lower.includes('cream') || lower.includes('ivory')) return '#ECE7DD';
  if (lower.includes('burgundy') || lower.includes('maroon') || lower.includes('wine')) return '#5C1E26';
  if (lower.includes('green') || lower.includes('forest')) return '#254434';
  if (lower.includes('sand') || lower.includes('beige') || lower.includes('khaki')) return '#C9B99B';
  if (lower.includes('brown') || lower.includes('espresso')) return '#3D2B24';
  if (lower.includes('blue')) return '#3B5998';
  return '#475569';
}

export function resolveColorSwatch(product, colorName) {
  const colors = Array.isArray(product?.colors) && product.colors.length > 0
    ? product.colors
    : ['Classic Black'];
  const chosen = colors.includes(colorName) ? colorName : colors[0];
  const baseImage = String(product?.imageUrl || '').trim();
  const usesStudioSet = !baseImage || STUDIO_IMAGE_SET.has(baseImage);

  let imageUrl = baseImage;
  if (chosen !== colors[0] && usesStudioSet && COLOR_IMAGES[chosen]) {
    imageUrl = COLOR_IMAGES[chosen];
  } else if (!imageUrl) {
    imageUrl = COLOR_IMAGES[chosen] || COLOR_IMAGES['Classic Black'];
  }

  return {
    name: chosen,
    hex: resolveColorHex(chosen),
    imageUrl,
  };
}

export function getProductTotalStock(product) {
  const stock = product?.stockBySize || {};
  return (
    Number(stock.M || 0) +
    Number(stock.L || 0) +
    Number(stock.XL || 0) +
    Number(stock.XXL || 0)
  );
}

export function getEffectiveAvailability(product) {
  if (!product) return 'Out of Stock';
  if (product.availabilityStatus === 'Out of Stock') return 'Out of Stock';
  if (getProductTotalStock(product) <= 0) return 'Out of Stock';
  return PRODUCT_AVAILABILITY_STATUSES.includes(product.availabilityStatus)
    ? product.availabilityStatus
    : 'In Stock';
}

export function normalizeProduct(raw, fallbackId = '') {
  const data = raw && typeof raw === 'object' ? raw : {};
  const id = String(data.id || fallbackId || slugifyProductId(data.name)).trim();
  const name = String(data.name || 'Heavyweight Hoodie').trim().slice(0, 100);

  const rawColors = Array.isArray(data.colors)
    ? data.colors
        .map((c) => (typeof c === 'string' ? c.trim() : String(c?.name || '').trim()))
        .filter((c) => c.length >= 2 && c.length <= 40)
    : [];
  const colors = Array.from(new Set(rawColors)).slice(0, 10);
  if (colors.length === 0) colors.push('Classic Black');

  const rawPrice = Number(data.price ?? data.priceEgp ?? 1290);
  const price = Number.isFinite(rawPrice)
    ? Math.max(100, Math.min(50000, Math.round(rawPrice)))
    : 1290;

  const availabilityStatus = PRODUCT_AVAILABILITY_STATUSES.includes(
    data.availabilityStatus || data.availability
  )
    ? data.availabilityStatus || data.availability
    : 'In Stock';

  const stockBySize = normalizeStockBySize(data.stockBySize);
  const imageUrl = String(data.imageUrl || '').trim().slice(0, 500) ||
    COLOR_IMAGES[colors[0]] ||
    COLOR_IMAGES['Classic Black'];

  const createdAtTs = data.createdAt;
  const updatedAtTs = data.updatedAt;

  return {
    id,
    name,
    description: String(data.description ?? data.shortDescription ?? '')
      .trim()
      .slice(0, 600),
    fabricSpec: String(
      data.fabricSpec || 'Warm Brushed Winter Fleece · Combed Cotton'
    )
      .trim()
      .slice(0, 120),
    price,
    priceEgp: price,
    shippingNote: String(data.shippingNote || 'Delivery across Egypt')
      .trim()
      .slice(0, 100),
    imageUrl,
    colors,
    primaryColor: colors[0],
    active: data.active !== false,
    availabilityStatus,
    stockBySize,
    sizes: [...HOODY_SIZES],
    createdAtIso:
      createdAtTs && typeof createdAtTs.toDate === 'function'
        ? createdAtTs.toDate().toISOString()
        : String(data.createdAtIso || ''),
    updatedAtIso:
      updatedAtTs && typeof updatedAtTs.toDate === 'function'
        ? updatedAtTs.toDate().toISOString()
        : String(data.updatedAtIso || ''),
  };
}

export function getDefaultProducts() {
  return DEFAULT_PRODUCTS.map((item) => normalizeProduct(item, item.id));
}

export const HOODIE_MODELS = getDefaultProducts();

export const PAYMENT_METHODS = [
  {
    id: 'Cash on Delivery (COD)',
    label: 'Cash on Delivery (COD)',
    shortLabel: 'Cash on Delivery',
    description: 'Pay in cash when your order arrives.',
    instructions:
      'Pay in cash directly to the courier upon delivery after confirming your order on WhatsApp.',
  },
  {
    id: 'InstaPay / Bank Transfer',
    label: 'InstaPay / Bank Transfer',
    shortLabel: 'InstaPay / Bank',
    description: 'Fast transfer via InstaPay or bank account.',
    instructions:
      'After placing your order, our team will send our InstaPay handle and transfer details via WhatsApp to confirm payment before dispatch.',
  },
  {
    id: 'Mobile Wallet',
    label: 'Mobile Wallet',
    shortLabel: 'Mobile Wallet',
    description: 'Vodafone Cash, Orange Cash, or Etisalat Cash.',
    instructions:
      'After placing your order, we will share the verified Mobile Wallet number via WhatsApp so you can transfer and send a confirmation screenshot.',
  },
];

export const SIZE_GUIDE = [
  {
    size: 'M',
    heightCm: '165 – 174 cm',
    weightKg: '60 – 72 kg',
    chestCm: 114,
    lengthCm: 69,
    shoulderCm: 52,
  },
  {
    size: 'L',
    heightCm: '173 – 181 cm',
    weightKg: '72 – 84 kg',
    chestCm: 120,
    lengthCm: 72,
    shoulderCm: 55,
  },
  {
    size: 'XL',
    heightCm: '180 – 188 cm',
    weightKg: '84 – 96 kg',
    chestCm: 126,
    lengthCm: 74,
    shoulderCm: 58,
  },
  {
    size: 'XXL',
    heightCm: '186 – 195 cm',
    weightKg: '96 – 112 kg',
    chestCm: 132,
    lengthCm: 77,
    shoulderCm: 61,
  },
];

export const EGYPT_GOVERNORATES = [
  'Cairo',
  'Giza',
  'Alexandria',
  'Qalyubia',
  'Sharqia',
  'Dakahlia',
  'Gharbia',
  'Monufia',
  'Beheira',
  'Kafr El Sheikh',
  'Damietta',
  'Port Said',
  'Ismailia',
  'Suez',
  'Fayoum',
  'Beni Suef',
  'Minya',
  'Assiut',
  'Sohag',
  'Qena',
  'Luxor',
  'Aswan',
  'Red Sea',
  'Matrouh',
  'North Sinai',
  'South Sinai',
  'New Valley',
];

export const ORDER_STATUSES = [
  'Pending Confirmation',
  'Confirmed',
  'Out for Delivery',
  'Delivered',
  'Cancelled',
];

export const DEFAULT_SHIPPING_CONFIG = {
  flatShippingFeeEgp: 75,
  freeShippingMinQty: 2,
};

export const EGYPT_PHONE_REGEX = /^(\+?20|0)?1[0125][0-9]{8}$/;

export function normalizeEgyptianPhone(raw) {
  return String(raw || '').replace(/[\s\-().]/g, '').trim();
}

export function formatEgp(amount) {
  return `${Number(amount || 0).toLocaleString('en-US')} EGP`;
}
