export const HERO_CAMPAIGN_IMAGE =
  '/src/assets/images/hero_heavyweight_hoodie_1797285984131.jpg';

export const COLOR_IMAGES = {
  'Olive Green': '/src/assets/images/hoodie_olive_green_1797285984223.jpg',
  'Classic Black': '/src/assets/images/hoodie_classic_black_1797285984283.jpg',
  'Heather Gray': '/src/assets/images/hoodie_heather_gray_1797285983941.jpg',
  'Off-White': '/src/assets/images/hoodie_off_white_1797285985225.jpg',
  'Deep Navy': '/src/assets/images/hoodie_classic_black_1797285984283.jpg',
};

export const COLOR_HEX = {
  'Olive Green': '#556042',
  'Classic Black': '#1A1D21',
  'Heather Gray': '#8E949B',
  'Off-White': '#ECE7DD',
  'Deep Navy': '#0B1F33',
};

export const HOODIE_MODELS = [
  {
    id: 'olive-heavyweight',
    name: 'Olive Green Heavyweight Hoodie',
    fabricSpec: 'Warm Brushed Winter Fleece · Combed Cotton',
    shortDescription:
      'Structured double-layered hood, reinforced kangaroo pocket, and dense wind-blocking ribbing built for crisp winter evenings.',
    priceEgp: 1350,
    availability: 'In Stock',
    shippingNote: 'Delivery across Egypt',
    primaryColor: 'Olive Green',
    imageUrl: COLOR_IMAGES['Olive Green'],
    colors: [
      { name: 'Olive Green', hex: COLOR_HEX['Olive Green'], imageUrl: COLOR_IMAGES['Olive Green'] },
      { name: 'Classic Black', hex: COLOR_HEX['Classic Black'], imageUrl: COLOR_IMAGES['Classic Black'] },
      { name: 'Heather Gray', hex: COLOR_HEX['Heather Gray'], imageUrl: COLOR_IMAGES['Heather Gray'] },
    ],
    sizes: ['M', 'L', 'XL', 'XXL'],
  },
  {
    id: 'classic-black',
    name: 'Classic Black Hoodie',
    fabricSpec: 'Warm Brushed Winter Fleece · Pre-Shrunk Finish',
    shortDescription:
      'Deep matte reactive-dyed black cotton that retains richness wash after wash, paired with heavy-gauge 2x2 ribbed cuffs.',
    priceEgp: 1290,
    availability: 'In Stock',
    shippingNote: 'Delivery across Egypt',
    primaryColor: 'Classic Black',
    imageUrl: COLOR_IMAGES['Classic Black'],
    colors: [
      { name: 'Classic Black', hex: COLOR_HEX['Classic Black'], imageUrl: COLOR_IMAGES['Classic Black'] },
      { name: 'Olive Green', hex: COLOR_HEX['Olive Green'], imageUrl: COLOR_IMAGES['Olive Green'] },
      { name: 'Deep Navy', hex: COLOR_HEX['Deep Navy'], imageUrl: COLOR_IMAGES['Deep Navy'] },
    ],
    sizes: ['M', 'L', 'XL', 'XXL'],
  },
  {
    id: 'heather-gray',
    name: 'Heather Gray Hoodie',
    fabricSpec: 'Melange Winter Fleece · Cotton-Rich Blend',
    shortDescription:
      'Timeless athletic melange knit with an ultra-soft brushed interior and tailored relaxed shoulder drape.',
    priceEgp: 1290,
    availability: 'Limited Batch',
    shippingNote: 'Delivery across Egypt',
    primaryColor: 'Heather Gray',
    imageUrl: COLOR_IMAGES['Heather Gray'],
    colors: [
      { name: 'Heather Gray', hex: COLOR_HEX['Heather Gray'], imageUrl: COLOR_IMAGES['Heather Gray'] },
      { name: 'Classic Black', hex: COLOR_HEX['Classic Black'], imageUrl: COLOR_IMAGES['Classic Black'] },
      { name: 'Off-White', hex: COLOR_HEX['Off-White'], imageUrl: COLOR_IMAGES['Off-White'] },
    ],
    sizes: ['M', 'L', 'XL', 'XXL'],
  },
  {
    id: 'off-white',
    name: 'Off-White Hoodie',
    fabricSpec: 'Warm Brushed Winter Fleece · Enzyme Washed',
    shortDescription:
      'Warm alabaster cotton fleece with a clean minimal silhouette, zero loud chest graphics, and heavyweight metal-tipped cords.',
    priceEgp: 1350,
    availability: 'Limited Batch',
    shippingNote: 'Delivery across Egypt',
    primaryColor: 'Off-White',
    imageUrl: COLOR_IMAGES['Off-White'],
    colors: [
      { name: 'Off-White', hex: COLOR_HEX['Off-White'], imageUrl: COLOR_IMAGES['Off-White'] },
      { name: 'Heather Gray', hex: COLOR_HEX['Heather Gray'], imageUrl: COLOR_IMAGES['Heather Gray'] },
      { name: 'Olive Green', hex: COLOR_HEX['Olive Green'], imageUrl: COLOR_IMAGES['Olive Green'] },
    ],
    sizes: ['M', 'L', 'XL', 'XXL'],
  },
];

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
