import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfigJson from '../firebase-applet-config.json';
import {
  DEFAULT_PRODUCTS,
  DEFAULT_SHIPPING_CONFIG,
  EGYPT_PHONE_REGEX,
  HOODY_SIZES,
  PAYMENT_METHODS,
  PRODUCT_AVAILABILITY_STATUSES,
  formatEgp,
  getDefaultProducts,
  getEffectiveAvailability,
  normalizeEgyptianPhone,
  normalizeProduct,
  normalizeStockBySize,
  resolveColorSwatch,
  slugifyProductId,
} from './catalog.js';

const PENDING_ORDER_STORAGE_KEY = 'black_deer_pending_order_v1';
const CART_STORAGE_KEY = 'black_deer_cart_v1';

const env =
  typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};

function readEnv(key, fallback = '') {
  const value = env[key];
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : fallback;
}

const rawJsonConfig =
  firebaseConfigJson && typeof firebaseConfigJson === 'object'
    ? firebaseConfigJson
    : {};

const resolvedConfig = {
  apiKey: readEnv('VITE_FIREBASE_API_KEY', rawJsonConfig.apiKey || ''),
  authDomain: readEnv(
    'VITE_FIREBASE_AUTH_DOMAIN',
    rawJsonConfig.authDomain || ''
  ),
  projectId: readEnv('VITE_FIREBASE_PROJECT_ID', rawJsonConfig.projectId || ''),
  storageBucket: readEnv(
    'VITE_FIREBASE_STORAGE_BUCKET',
    rawJsonConfig.storageBucket || ''
  ),
  messagingSenderId: readEnv(
    'VITE_FIREBASE_MESSAGING_SENDER_ID',
    rawJsonConfig.messagingSenderId || ''
  ),
  appId: readEnv('VITE_FIREBASE_APP_ID', rawJsonConfig.appId || ''),
  measurementId: readEnv(
    'VITE_FIREBASE_MEASUREMENT_ID',
    rawJsonConfig.measurementId || ''
  ),
};

const resolvedDatabaseId = readEnv(
  'VITE_FIREBASE_DATABASE_ID',
  rawJsonConfig.firestoreDatabaseId || ''
);

export const ADMIN_EMAIL = readEnv(
  'VITE_ADMIN_EMAIL',
  'moheya309@gmail.com'
);

export const STORE_WHATSAPP_NUMBER = readEnv(
  'VITE_STORE_WHATSAPP_NUMBER',
  ''
);

export const DEFAULT_GOOGLE_SHEETS_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbwrdtGiYJAb3_dNYOzKahod0GheyjDtyH7Bv9NOhLFLa-K1TG4SaIvKLNDbdD-lW7jV/exec';

export const GOOGLE_SHEETS_WEBHOOK_URL = readEnv(
  'VITE_GOOGLE_SHEETS_WEBHOOK_URL',
  DEFAULT_GOOGLE_SHEETS_WEBHOOK_URL
);

export const PAYMENT_CONFIG = {
  vodafoneCashNumber: readEnv('VITE_VODAFONE_CASH_NUMBER', ''),
  bankAliasOrIban: readEnv('VITE_BANK_ALIAS_OR_IBAN', ''),
  bankBeneficiaryName: readEnv('VITE_BANK_BENEFICIARY_NAME', ''),
};

export function getPaymentMethodKey(paymentMethod) {
  const value = String(paymentMethod || '').trim().toLowerCase();
  if (
    value === 'vodafone_cash' ||
    value.includes('vodafone') ||
    value.includes('wallet')
  ) {
    return 'vodafone_cash';
  }
  if (
    value === 'bank_transfer' ||
    value === 'instapay' ||
    value.includes('instapay') ||
    value.includes('bank')
  ) {
    return 'bank_transfer';
  }
  return 'cod';
}

export const isFirebaseConfigured = Boolean(
  resolvedConfig.apiKey &&
    resolvedConfig.projectId &&
    resolvedConfig.appId &&
    resolvedConfig.projectId !== 'remixed-project-id'
);

let app = null;
export let db = null;
export let auth = null;
export let googleProvider = null;

if (isFirebaseConfigured) {
  try {
    const firebaseAppOptions = {
      apiKey: resolvedConfig.apiKey,
      authDomain: resolvedConfig.authDomain,
      projectId: resolvedConfig.projectId,
      storageBucket: resolvedConfig.storageBucket,
      messagingSenderId: resolvedConfig.messagingSenderId,
      appId: resolvedConfig.appId,
    };
    if (resolvedConfig.measurementId) {
      firebaseAppOptions.measurementId = resolvedConfig.measurementId;
    }

    app = getApps().length ? getApp() : initializeApp(firebaseAppOptions);
    db =
      resolvedDatabaseId && resolvedDatabaseId !== '(default)'
        ? getFirestore(app, resolvedDatabaseId)
        : getFirestore(app);
    auth = getAuth(app);
    googleProvider = new GoogleAuthProvider();
    googleProvider.setCustomParameters({ prompt: 'select_account' });
  } catch (initError) {
    console.error('Firebase initialization failed:', initError);
    db = null;
    auth = null;
    googleProvider = null;
  }
} else {
  console.warn(
    'Firebase configuration is incomplete. Set VITE_FIREBASE_* environment variables or update firebase-applet-config.json.'
  );
}

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

export function handleFirestoreError(error, operationType, path) {
  const currentUser = auth?.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function isOfflineOrTimeoutError(error) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String(error.code)
      : '';
  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    code === 'resource-exhausted'
  ) {
    return true;
  }
  const message =
    error instanceof Error ? error.message : String(error || '');
  return /offline|network|failed to fetch|timed out|unavailable|backend/i.test(
    message
  );
}

function withTimeout(promise, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const timeoutErr = new Error(
        'Request timed out. Please check your internet connection and retry.'
      );
      timeoutErr.code = 'deadline-exceeded';
      reject(timeoutErr);
    }, timeoutMs);

    promise.then(
      (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function testConnection() {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore appears offline. Please check your Firebase configuration or network connection.');
    }
  }
}

if (typeof window !== 'undefined' && db) {
  void testConnection().catch(() => {});
}

/* ---------------- Products Catalog (Firestore + Fallback) ---------------- */
const DEFAULT_ORDER_INDEX = Object.fromEntries(
  DEFAULT_PRODUCTS.map((p, idx) => [p.id, idx])
);

function sortCatalogProducts(list) {
  return [...list].sort((a, b) => {
    const idxA = Object.prototype.hasOwnProperty.call(DEFAULT_ORDER_INDEX, a.id)
      ? DEFAULT_ORDER_INDEX[a.id]
      : 999;
    const idxB = Object.prototype.hasOwnProperty.call(DEFAULT_ORDER_INDEX, b.id)
      ? DEFAULT_ORDER_INDEX[b.id]
      : 999;
    if (idxA !== idxB) return idxA - idxB;
    return a.name.localeCompare(b.name);
  });
}

function buildProductPayloadForWrite(rawInput, productId, includeCreatedAt) {
  const normalized = normalizeProduct(rawInput, productId);
  if (normalized.name.length < 2) {
    throw new Error('Product name must be at least 2 characters long.');
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(normalized.id)) {
    throw new Error('Product ID may only contain letters, numbers, hyphens, and underscores.');
  }

  const payload = {
    name: normalized.name,
    description: normalized.description,
    fabricSpec: normalized.fabricSpec,
    price: normalized.price,
    shippingNote: normalized.shippingNote,
    imageUrl: normalized.imageUrl,
    colors: normalized.colors,
    active: Boolean(normalized.active),
    availabilityStatus: PRODUCT_AVAILABILITY_STATUSES.includes(normalized.availabilityStatus)
      ? normalized.availabilityStatus
      : 'In Stock',
    stockBySize: normalizeStockBySize(normalized.stockBySize),
    updatedAt: serverTimestamp(),
  };

  if (includeCreatedAt) {
    payload.id = normalized.id;
    payload.createdAt = serverTimestamp();
  }

  return { normalized, payload };
}

export async function fetchActiveProducts() {
  if (!db || !isFirebaseConfigured) {
    return { products: getDefaultProducts(), fromFallback: true };
  }

  try {
    const q = query(
      collection(db, 'products'),
      where('active', '==', true),
      limit(50)
    );
    const snap = await withTimeout(getDocs(q), 8000);
    if (snap.empty) {
      // Also check if admin intentionally hid all products? Without an admin query we cannot tell if collection is empty vs all hidden,
      // so fallback to defaults on empty active snapshot guarantees a working storefront on first-time setup.
      return { products: getDefaultProducts(), fromFallback: true };
    }
    const products = sortCatalogProducts(
      snap.docs.map((d) => normalizeProduct(d.data(), d.id))
    );
    return { products, fromFallback: false };
  } catch (error) {
    console.warn('Unable to fetch live products from Firestore, using defaults:', error);
    return { products: getDefaultProducts(), fromFallback: true };
  }
}

export async function fetchAllProductsAdmin() {
  if (!db) {
    throw new Error('Firebase Firestore is not configured.');
  }
  const path = 'products';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await withTimeout(getDocs(q), 12000);
    return sortCatalogProducts(
      snap.docs.map((d) => normalizeProduct(d.data(), d.id))
    );
  } catch (error) {
    if (isOfflineOrTimeoutError(error)) {
      throw new Error(
        'Unable to load products right now. Please check your internet connection and click Refresh.'
      );
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function seedDefaultProducts() {
  if (!db) {
    throw new Error('Firebase Firestore is not configured.');
  }
  let createdCount = 0;
  let skippedCount = 0;

  for (const item of DEFAULT_PRODUCTS) {
    const path = `products/${item.id}`;
    try {
      const ref = doc(db, 'products', item.id);
      const existingSnap = await withTimeout(getDoc(ref), 8000);
      if (existingSnap.exists()) {
        skippedCount += 1;
        continue;
      }
      const { payload } = buildProductPayloadForWrite(item, item.id, true);
      await withTimeout(setDoc(ref, payload), 10000);
      createdCount += 1;
    } catch (error) {
      if (isOfflineOrTimeoutError(error)) {
        throw new Error('Network unavailable while seeding default products. Please retry.');
      }
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  return { createdCount, skippedCount };
}

export async function saveProductRecord(rawInput, isNew = false) {
  if (!db) {
    throw new Error('Firebase Firestore is not configured.');
  }
  const baseId = isNew
    ? slugifyProductId(rawInput.id || rawInput.name)
    : String(rawInput.id || '').trim();

  if (!baseId) {
    throw new Error('Product ID is required.');
  }

  const path = `products/${baseId}`;
  const ref = doc(db, 'products', baseId);

  try {
    if (isNew) {
      const existingSnap = await withTimeout(getDoc(ref), 6000);
      const finalId = existingSnap.exists()
        ? `${baseId.slice(0, 48)}-${Math.random().toString(36).slice(2, 6)}`
        : baseId;
      const finalRef = doc(db, 'products', finalId);
      const { normalized, payload } = buildProductPayloadForWrite(
        { ...rawInput, id: finalId },
        finalId,
        true
      );
      await withTimeout(setDoc(finalRef, payload), 10000);
      return normalized;
    }

    const { normalized, payload } = buildProductPayloadForWrite(
      rawInput,
      baseId,
      false
    );
    await withTimeout(updateDoc(ref, payload), 10000);
    return normalized;
  } catch (error) {
    if (isOfflineOrTimeoutError(error)) {
      throw new Error('Network unavailable. Could not save product—please retry.');
    }
    handleFirestoreError(
      error,
      isNew ? OperationType.CREATE : OperationType.UPDATE,
      path
    );
  }
}

export async function updateProductStock(productId, stockBySize, availabilityStatus) {
  if (!db) {
    throw new Error('Firebase Firestore is not configured.');
  }
  const path = `products/${productId}`;
  const cleanStock = normalizeStockBySize(stockBySize);
  const totalStock = cleanStock.M + cleanStock.L + cleanStock.XL + cleanStock.XXL;
  let nextStatus = PRODUCT_AVAILABILITY_STATUSES.includes(availabilityStatus)
    ? availabilityStatus
    : 'In Stock';

  if (totalStock === 0) {
    nextStatus = 'Out of Stock';
  } else if (nextStatus === 'Out of Stock') {
    nextStatus = 'In Stock';
  }

  try {
    await withTimeout(
      updateDoc(doc(db, 'products', productId), {
        stockBySize: cleanStock,
        availabilityStatus: nextStatus,
        updatedAt: serverTimestamp(),
      }),
      10000
    );
    return { stockBySize: cleanStock, availabilityStatus: nextStatus };
  } catch (error) {
    if (isOfflineOrTimeoutError(error)) {
      throw new Error('Network unavailable. Could not save inventory—please retry.');
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleProductVisibility(productId, active) {
  if (!db) {
    throw new Error('Firebase Firestore is not configured.');
  }
  const path = `products/${productId}`;
  try {
    await withTimeout(
      updateDoc(doc(db, 'products', productId), {
        active: Boolean(active),
        updatedAt: serverTimestamp(),
      }),
      10000
    );
  } catch (error) {
    if (isOfflineOrTimeoutError(error)) {
      throw new Error('Network unavailable. Could not update visibility—please retry.');
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProductRecord(productId) {
  if (!db) {
    throw new Error('Firebase Firestore is not configured.');
  }
  const path = `products/${productId}`;
  try {
    await withTimeout(deleteDoc(doc(db, 'products', productId)), 10000);
  } catch (error) {
    if (isOfflineOrTimeoutError(error)) {
      throw new Error('Network unavailable. Could not delete product—please retry.');
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/* ---------------- Local Cart & Draft Storage ---------------- */
export function saveCartItems(items) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage errors
  }
}

export function loadCartItems(catalogProducts = getDefaultProducts()) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const products = Array.isArray(catalogProducts) && catalogProducts.length > 0
      ? catalogProducts
      : getDefaultProducts();

    const allocatedBySize = {};

    return parsed
      .map((entry) => {
        const product = products.find(
          (m) => m.id === entry.modelId && m.active !== false
        );
        if (!product || getEffectiveAvailability(product) === 'Out of Stock') {
          return null;
        }
        const swatch = resolveColorSwatch(product, entry.color);
        const size = HOODY_SIZES.includes(entry.size) ? entry.size : 'L';
        const sizeStock = Number(product.stockBySize?.[size] ?? 0);
        const sizeKey = `${product.id}__${size}`;
        const usedSoFar = allocatedBySize[sizeKey] || 0;
        const availableLeft = Math.max(0, sizeStock - usedSoFar);
        if (availableLeft <= 0) return null;

        const requestedQty = Math.max(
          1,
          Math.min(10, Math.round(Number(entry.quantity) || 1))
        );
        const quantity = Math.min(requestedQty, availableLeft);
        allocatedBySize[sizeKey] = usedSoFar + quantity;

        return {
          key: `${product.id}__${swatch.name}__${size}`,
          modelId: product.id,
          model: product.name,
          color: swatch.name,
          size,
          quantity,
          unitPrice: product.price,
          imageUrl: swatch.imageUrl,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function clearCartItems() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(CART_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function savePendingOrderDraft(form) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(PENDING_ORDER_STORAGE_KEY, JSON.stringify(form));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function loadPendingOrderDraft() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(PENDING_ORDER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function clearPendingOrderDraft() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(PENDING_ORDER_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/* ---------------- Auth & Shipping Settings ---------------- */
export function subscribeToAuth(callback) {
  if (!auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, callback, (err) => {
    console.warn('Auth state listener error:', err);
    callback(null);
  });
}

export async function signInWithGoogle() {
  if (!auth || !googleProvider) {
    throw new Error(
      'Firebase Authentication is not configured. Check your VITE_FIREBASE_* environment variables.'
    );
  }
  return signInWithPopup(auth, googleProvider);
}

export async function logOut() {
  if (!auth) return;
  return signOut(auth);
}

export async function fetchShippingConfig() {
  if (!db) {
    return { ...DEFAULT_SHIPPING_CONFIG };
  }
  try {
    const snap = await withTimeout(getDoc(doc(db, 'settings', 'shipping')), 6000);
    if (!snap.exists()) {
      return { ...DEFAULT_SHIPPING_CONFIG };
    }
    const data = snap.data();
    return {
      flatShippingFeeEgp:
        typeof data.flatShippingFeeEgp === 'number'
          ? data.flatShippingFeeEgp
          : DEFAULT_SHIPPING_CONFIG.flatShippingFeeEgp,
      freeShippingMinQty:
        typeof data.freeShippingMinQty === 'number'
          ? data.freeShippingMinQty
          : DEFAULT_SHIPPING_CONFIG.freeShippingMinQty,
    };
  } catch (error) {
    console.warn('Using default shipping config:', error);
    return { ...DEFAULT_SHIPPING_CONFIG };
  }
}

export async function saveShippingConfig(flatShippingFeeEgp, freeShippingMinQty) {
  if (!db) {
    throw new Error('Firebase Firestore is not configured.');
  }
  const path = 'settings/shipping';
  const clampedFee = Math.max(0, Math.min(500, Math.round(Number(flatShippingFeeEgp))));
  const clampedMinQty = Math.max(1, Math.min(20, Math.round(Number(freeShippingMinQty))));

  try {
    await withTimeout(
      setDoc(doc(db, 'settings', 'shipping'), {
        flatShippingFeeEgp: clampedFee,
        freeShippingMinQty: clampedMinQty,
        updatedAt: serverTimestamp(),
      }),
      10000
    );
    return {
      flatShippingFeeEgp: clampedFee,
      freeShippingMinQty: clampedMinQty,
    };
  } catch (error) {
    if (isOfflineOrTimeoutError(error)) {
      throw new Error('Unable to save shipping settings while offline. Please retry.');
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/* ---------------- Order Creation & Admin Management ---------------- */
function generateOrderCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `BD-2026-${suffix}`;
}

function generateDocId() {
  const randomPart = Math.random().toString(36).slice(2, 10);
  return `ord_${Date.now()}_${randomPart}`;
}

export function formatWhatsAppPhoneNumber(rawPhone) {
  const digits = normalizeEgyptianPhone(rawPhone).replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('01') && digits.length === 11) {
    return `20${digits.slice(1)}`;
  }
  if (digits.startsWith('1') && digits.length === 10) {
    return `20${digits}`;
  }
  if (digits.startsWith('00')) {
    return digits.slice(2);
  }
  return digits;
}

function formatEgpAr(amount) {
  return `${Number(amount || 0).toLocaleString('en-US')} ج.م`;
}

function getArabicPaymentMethodLabel(paymentMethod) {
  const methodKey = getPaymentMethodKey(paymentMethod);
  if (methodKey === 'bank_transfer') return 'إنستا باي / تحويل بنكي';
  if (methodKey === 'vodafone_cash') return 'محفظة إلكترونية / فودافون كاش';
  return 'الدفع عند الاستلام';
}

function formatOrderItemsSummary(items) {
  const list = Array.isArray(items) ? items : [];
  return list
    .map(
      (item, index) =>
        `${index + 1}. ${item.model} (${item.color}, Size ${item.size}) x${item.quantity} — ${formatEgp(item.lineTotal ?? item.unitPrice * item.quantity)}`
    )
    .join('\n');
}

function formatOrderItemsSummaryAr(items) {
  const list = Array.isArray(items) ? items : [];
  return list
    .map(
      (item, index) =>
        `${index + 1}. ${item.model} (${item.color}، مقاس ${item.size}) × ${item.quantity} — ${formatEgpAr(item.lineTotal ?? item.unitPrice * item.quantity)}`
    )
    .join('\n');
}

export function buildWhatsAppOrderMessage(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  const itemsLinesEn = formatOrderItemsSummary(items);
  const itemsLinesAr = formatOrderItemsSummaryAr(items);
  const paymentMethodLabel = order.paymentMethod || 'Cash on Delivery (COD)';
  const paymentMethodAr = getArabicPaymentMethodLabel(paymentMethodLabel);
  const methodKey = getPaymentMethodKey(paymentMethodLabel);

  const enLines = [
    `BLACK DEER Order Confirmation`,
    `Order ID: ${order.orderId}`,
    `Name: ${order.customerName}`,
    `Phone: ${order.phone}`,
    `Delivery: ${order.governorate} — ${order.address}`,
    `Payment Method: ${paymentMethodLabel}`,
    ``,
    `Items (${order.totalQuantity} pcs):`,
    itemsLinesEn,
    ``,
    `Subtotal: ${formatEgp(order.subtotalAmount)}`,
    `Shipping: ${order.shippingFee === 0 ? 'FREE' : formatEgp(order.shippingFee)}`,
    `Total Amount: ${formatEgp(order.totalAmount)}`,
  ];

  const arLines = [
    `تأكيد طلب BLACK DEER`,
    `رقم الطلب: ${order.orderId}`,
    `الاسم: ${order.customerName}`,
    `رقم الهاتف: ${order.phone}`,
    `التوصيل: ${order.governorate} — ${order.address}`,
    `طريقة الدفع: ${paymentMethodAr}`,
    ``,
    `المنتجات (${order.totalQuantity} قطعة):`,
    itemsLinesAr,
    ``,
    `المجموع الفرعي: ${formatEgpAr(order.subtotalAmount)}`,
    `الشحن: ${order.shippingFee === 0 ? 'مجاني' : formatEgpAr(order.shippingFee)}`,
    `الإجمالي: ${formatEgpAr(order.totalAmount)}`,
  ];

  if (order.notes) {
    enLines.push(`Notes: ${order.notes}`);
    arLines.push(`ملاحظات: ${order.notes}`);
  }

  if (methodKey !== 'cod') {
    enLines.push(
      ``,
      `Payment Screenshot: Please attach your transfer screenshot in this chat so we can verify and confirm your order.`
    );
    arLines.push(
      ``,
      `صورة التحويل: يرجى إرفاق صورة إيصال التحويل في هذه المحادثة حتى نتمكن من مراجعة وتأكيد طلبك.`
    );
  }

  return `${enLines.join('\n')}\n\n\n${arLines.join('\n')}`;
}

export function buildWhatsAppOrderUrl(order, recipientPhone = '') {
  const waNumber = formatWhatsAppPhoneNumber(
    recipientPhone || STORE_WHATSAPP_NUMBER
  );
  const encoded = encodeURIComponent(buildWhatsAppOrderMessage(order));
  return waNumber
    ? `https://wa.me/${waNumber}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}

export function buildAdminWhatsAppCustomerMessage(order) {
  const status = String(order.status || 'Pending Confirmation');
  const paymentMethod = String(order.paymentMethod || 'Cash on Delivery (COD)');
  const methodKey = getPaymentMethodKey(paymentMethod);
  const itemsLinesEn = formatOrderItemsSummary(order.items);
  const itemsLinesAr = formatOrderItemsSummaryAr(order.items);

  let statusLineEn = `We received your order #${order.orderId} and would like to confirm your sizing and delivery details.`;
  let statusLineAr = `تم استلام طلبك رقم #${order.orderId} ونود تأكيد المقاسات وتفاصيل التوصيل معك.`;

  if (status === 'Confirmed') {
    statusLineEn = `Your BLACK DEER order #${order.orderId} is confirmed and currently being prepared for dispatch.`;
    statusLineAr = `تم تأكيد طلبك من BLACK DEER رقم #${order.orderId} وجاري تجهيزه للشحن حالياً.`;
  } else if (status === 'Out for Delivery') {
    statusLineEn = `Good news! Your BLACK DEER order #${order.orderId} is now out for delivery to ${order.governorate}.`;
    statusLineAr = `خبر سار! طلبك من BLACK DEER رقم #${order.orderId} خرج للتوصيل الآن إلى ${order.governorate}.`;
  } else if (status === 'Delivered') {
    statusLineEn = `Your BLACK DEER order #${order.orderId} has been delivered. Thank you for choosing BLACK DEER!`;
    statusLineAr = `تم تسليم طلبك من BLACK DEER رقم #${order.orderId}. شكراً لاختيارك BLACK DEER!`;
  } else if (status === 'Cancelled') {
    statusLineEn = `Update on your BLACK DEER order #${order.orderId}: this order has been cancelled. Reply here if you would like to reorder.`;
    statusLineAr = `تحديث بخصوص طلبك من BLACK DEER رقم #${order.orderId}: تم إلغاء هذا الطلب. يمكنك الرد هنا إذا كنت ترغب في إعادة الطلب.`;
  }

  let paymentLineEn = `Payment: Cash on Delivery (${formatEgp(order.totalAmount)} payable to the courier on arrival).`;
  let paymentLineAr = `طريقة الدفع: الدفع عند الاستلام (${formatEgpAr(order.totalAmount)} تُدفع للمندوب عند الوصول).`;

  if (methodKey === 'bank_transfer') {
    paymentLineEn = `Payment: InstaPay / Bank Transfer (${formatEgp(order.totalAmount)}). Please transfer using the details on your receipt and attach the transfer screenshot in this chat to confirm before dispatch.`;
    paymentLineAr = `طريقة الدفع: إنستا باي / تحويل بنكي (${formatEgpAr(order.totalAmount)}). يرجى التحويل باستخدام البيانات الموضحة في الإيصال وإرفاق صورة التحويل في هذه المحادثة للتأكيد قبل الشحن.`;
  } else if (methodKey === 'vodafone_cash') {
    paymentLineEn = `Payment: Mobile Wallet / Vodafone Cash (${formatEgp(order.totalAmount)}). Please transfer using the number on your receipt and attach the transfer screenshot in this chat to confirm before dispatch.`;
    paymentLineAr = `طريقة الدفع: محفظة إلكترونية / فودافون كاش (${formatEgpAr(order.totalAmount)}). يرجى التحويل باستخدام الرقم الموضح في الإيصال وإرفاق صورة التحويل في هذه المحادثة للتأكيد قبل الشحن.`;
  }

  const enLines = [
    `Hello ${order.customerName},`,
    statusLineEn,
    ``,
    `Order Summary (${order.totalQuantity} pcs):`,
    itemsLinesEn,
    ``,
    `Subtotal: ${formatEgp(order.subtotalAmount)}`,
    `Shipping: ${order.shippingFee === 0 ? 'FREE' : formatEgp(order.shippingFee)}`,
    `Total Amount: ${formatEgp(order.totalAmount)}`,
    `Address: ${order.governorate} — ${order.address}`,
    paymentLineEn,
  ];

  const arLines = [
    `مرحباً ${order.customerName}،`,
    statusLineAr,
    ``,
    `ملخص الطلب (${order.totalQuantity} قطعة):`,
    itemsLinesAr,
    ``,
    `المجموع الفرعي: ${formatEgpAr(order.subtotalAmount)}`,
    `الشحن: ${order.shippingFee === 0 ? 'مجاني' : formatEgpAr(order.shippingFee)}`,
    `الإجمالي: ${formatEgpAr(order.totalAmount)}`,
    `العنوان: ${order.governorate} — ${order.address}`,
    paymentLineAr,
  ];

  if (order.notes) {
    enLines.push(`Notes: ${order.notes}`);
    arLines.push(`ملاحظات: ${order.notes}`);
  }

  if (status === 'Pending Confirmation' || status === 'Confirmed') {
    enLines.push(``, `Please reply to confirm so we can proceed smoothly.`);
    arLines.push(``, `يرجى الرد للتأكيد حتى نتمكن من استكمال الطلب بسلاسة.`);
  }

  return `${enLines.join('\n')}\n\n\n${arLines.join('\n')}`;
}

export function buildAdminWhatsAppCustomerUrl(order) {
  const waNumber = formatWhatsAppPhoneNumber(order.phone);
  const encoded = encodeURIComponent(buildAdminWhatsAppCustomerMessage(order));
  return waNumber
    ? `https://wa.me/${waNumber}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}

function extractSheetOrderId(data) {
  if (!data || typeof data !== 'object') return '';
  const candidate =
    data.sheetOrderId ??
    data.sheet_order_id ??
    data.orderRef ??
    data.sheetId ??
    '';
  const normalized = String(candidate || '').trim();
  return normalized.length <= 40 ? normalized : normalized.slice(0, 40);
}

export async function logOrderToGoogleSheets(order) {
  const webhookUrl = String(GOOGLE_SHEETS_WEBHOOK_URL || '').trim();
  if (!webhookUrl || typeof fetch !== 'function') {
    return { sheetOrderId: '' };
  }

  const itemsSummary = (Array.isArray(order.items) ? order.items : [])
    .map(
      (item, idx) =>
        `${idx + 1}. ${item.model} (${item.color}, Size ${item.size}) x${item.quantity}`
    )
    .join('\n');

  const sheetPayload = {
    orderId: order.orderId,
    customerName: order.customerName,
    phone: order.phone,
    governorate: order.governorate,
    address: order.address,
    itemsSummary,
    paymentMethod: order.paymentMethod || 'Cash on Delivery (COD)',
    subtotal: Number(order.subtotalAmount ?? 0),
    shippingFee: Number(order.shippingFee ?? 0),
    totalAmount: Number(order.totalAmount ?? 0),
    status: order.status || 'Pending Confirmation',
    notes: order.notes || '',
  };

  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller !== null ? setTimeout(() => controller.abort(), 5000) : null;

  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(sheetPayload),
      ...(controller ? { signal: controller.signal } : {}),
    });

    if (response && response.ok) {
      const text = await response.text();
      if (text) {
        try {
          const parsed = JSON.parse(text);
          const sheetOrderId = extractSheetOrderId(parsed);
          return { sheetOrderId };
        } catch {
          return { sheetOrderId: '' };
        }
      }
    }
    return { sheetOrderId: '' };
  } catch (err) {
    console.warn('Google Sheets webhook logging skipped:', err);
    return { sheetOrderId: '' };
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}

export async function syncOrderStatusToSheets(payload) {
  const webhookUrl = String(GOOGLE_SHEETS_WEBHOOK_URL || '').trim();
  if (!webhookUrl || typeof fetch !== 'function') return;

  const statusPayload = {
    action: 'updateStatus',
    orderId: String(payload?.orderId || '').trim(),
    sheetOrderId: String(payload?.sheetOrderId || '').trim(),
    status: String(payload?.status || '').trim(),
  };

  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller !== null ? setTimeout(() => controller.abort(), 5000) : null;

  try {
    await fetch(webhookUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(statusPayload),
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch (err) {
    console.warn('Google Sheets status sync skipped:', err);
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}

export async function submitOrderBooking(
  form,
  cartItems,
  shippingConfig,
  catalogProducts = getDefaultProducts()
) {
  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    throw new Error('Your cart is empty. Please add at least one hoodie before submitting.');
  }

  if (cartItems.length > 20) {
    throw new Error('You can include up to 20 line items per order.');
  }

  const normalizedPhone = normalizeEgyptianPhone(form.phone);
  if (!EGYPT_PHONE_REGEX.test(normalizedPhone)) {
    throw new Error('Please enter a valid Egyptian mobile or WhatsApp number.');
  }

  const products = Array.isArray(catalogProducts) && catalogProducts.length > 0
    ? catalogProducts
    : getDefaultProducts();

  const paymentMethodObj =
    PAYMENT_METHODS.find((m) => m.id === form.paymentMethod) || PAYMENT_METHODS[0];

  const requestedPerSize = {};
  const cleanItems = cartItems.map((entry) => {
    const product = products.find(
      (m) => m.id === entry.modelId && m.active !== false
    );
    if (!product || getEffectiveAvailability(product) === 'Out of Stock') {
      throw new Error(
        `"${entry.model || entry.modelId}" is currently unavailable or sold out.`
      );
    }
    const swatch = resolveColorSwatch(product, entry.color);
    const size = HOODY_SIZES.includes(entry.size) ? entry.size : 'L';
    const quantity = Math.max(
      1,
      Math.min(10, Math.round(Number(entry.quantity) || 1))
    );

    const stockForSize = Number(product.stockBySize?.[size] ?? 0);
    const sizeKey = `${product.id}__${size}`;
    requestedPerSize[sizeKey] = (requestedPerSize[sizeKey] || 0) + quantity;
    if (requestedPerSize[sizeKey] > stockForSize) {
      throw new Error(
        `Only ${stockForSize} left in stock for ${product.name} (Size ${size}). Please adjust your cart quantity.`
      );
    }

    const unitPrice = product.price;
    return {
      modelId: product.id,
      model: product.name,
      color: swatch.name,
      size,
      quantity,
      unitPrice,
      lineTotal: unitPrice * quantity,
    };
  });

  const totalQuantity = cleanItems.reduce((sum, item) => sum + item.quantity, 0);
  if (totalQuantity < 1 || totalQuantity > 50) {
    throw new Error('Total order quantity must be between 1 and 50 pieces.');
  }

  const subtotalAmount = cleanItems.reduce((sum, item) => sum + item.lineTotal, 0);
  const shippingFee =
    totalQuantity >= shippingConfig.freeShippingMinQty
      ? 0
      : shippingConfig.flatShippingFeeEgp;
  const totalAmount = subtotalAmount + shippingFee;

  const cleanName = String(form.fullName || '').trim().slice(0, 100);
  const cleanGov = String(form.governorate || '').trim().slice(0, 60);
  const cleanAddress = String(form.address || '').trim().slice(0, 300);
  const cleanNotes = String(form.notes || '').trim().slice(0, 400);

  if (!db || !isFirebaseConfigured) {
    savePendingOrderDraft(form);
    const configErr = new Error(
      'Order booking service is not configured or temporarily unreachable. Your details were saved locally on this device so you can retry.'
    );
    configErr.isOffline = true;
    throw configErr;
  }

  const orderDocId = generateDocId();
  const orderId = generateOrderCode();
  const path = `orders/${orderDocId}`;

  const payload = {
    orderId,
    customerName: cleanName,
    phone: normalizedPhone,
    governorate: cleanGov,
    address: cleanAddress,
    paymentMethod: paymentMethodObj.id,
    items: cleanItems,
    totalQuantity,
    subtotalAmount,
    shippingFee,
    totalAmount,
    notes: cleanNotes,
    status: 'Pending Confirmation',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offlineErr = new Error('The client is offline.');
      offlineErr.code = 'unavailable';
      throw offlineErr;
    }

    await withTimeout(setDoc(doc(db, 'orders', orderDocId), payload), 12000);
    clearPendingOrderDraft();
    clearCartItems();

    const savedReceipt = {
      id: orderDocId,
      orderId,
      customerName: cleanName,
      phone: normalizedPhone,
      governorate: cleanGov,
      address: cleanAddress,
      paymentMethod: paymentMethodObj.id,
      items: cleanItems,
      totalQuantity,
      subtotalAmount,
      shippingFee,
      totalAmount,
      notes: cleanNotes,
      status: 'Pending Confirmation',
      sheetOrderId: '',
      createdAtIso: new Date().toISOString(),
    };

    void logOrderToGoogleSheets(savedReceipt).then((result) => {
      const sheetOrderId = String(result?.sheetOrderId || '').trim().slice(0, 40);
      if (!sheetOrderId) return;
      savedReceipt.sheetOrderId = sheetOrderId;
      if (
        db &&
        auth?.currentUser?.email &&
        auth.currentUser.email.toLowerCase() === ADMIN_EMAIL.toLowerCase()
      ) {
        void updateDoc(doc(db, 'orders', orderDocId), {
          sheetOrderId,
          updatedAt: serverTimestamp(),
        }).catch((err) => {
          console.warn('Could not save sheetOrderId to Firestore:', err);
        });
      }
    });

    return savedReceipt;
  } catch (error) {
    if (isOfflineOrTimeoutError(error)) {
      savePendingOrderDraft(form);
      const offlineErr = new Error(
        'Connection interrupted while sending your order. Your cart and delivery details are saved locally—please check your connection and tap Retry Booking.'
      );
      offlineErr.isOffline = true;
      throw offlineErr;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchAllOrders() {
  if (!db) {
    throw new Error('Firebase Firestore is not configured.');
  }
  const path = 'orders';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(100));
    const snap = await withTimeout(getDocs(q), 12000);
    return snap.docs.map((d) => {
      const data = d.data();
      const createdAtTs = data.createdAt;
      const hasMultiItems = Array.isArray(data.items) && data.items.length > 0;
      const normalizedItems = hasMultiItems
        ? data.items.map((item) => {
            const qty = Number(item.quantity || 1);
            const price = Number(item.unitPrice || 0);
            return {
              modelId: String(item.modelId || ''),
              model: String(item.model || ''),
              color: String(item.color || ''),
              size: String(item.size || 'L'),
              quantity: qty,
              unitPrice: price,
              lineTotal: Number(item.lineTotal ?? price * qty),
            };
          })
        : [
            {
              modelId: String(data.modelId || ''),
              model: String(data.model || ''),
              color: String(data.color || ''),
              size: String(data.size || 'L'),
              quantity: Number(data.quantity || 1),
              unitPrice: Number(data.unitPrice || 0),
              lineTotal:
                Number(data.unitPrice || 0) * Number(data.quantity || 1),
            },
          ];

      const computedQty = normalizedItems.reduce((s, it) => s + it.quantity, 0);
      const computedSubtotal = normalizedItems.reduce((s, it) => s + it.lineTotal, 0);

      return {
        id: d.id,
        orderId: String(data.orderId || d.id),
        sheetOrderId: String(data.sheetOrderId || ''),
        customerName: String(data.customerName || ''),
        phone: String(data.phone || ''),
        governorate: String(data.governorate || ''),
        address: String(data.address || ''),
        paymentMethod: String(data.paymentMethod || 'Cash on Delivery (COD)'),
        items: normalizedItems,
        totalQuantity: Number(data.totalQuantity || computedQty),
        subtotalAmount: Number(data.subtotalAmount ?? computedSubtotal),
        shippingFee: Number(data.shippingFee || 0),
        totalAmount: Number(data.totalAmount || 0),
        notes: String(data.notes || ''),
        status: data.status || 'Pending Confirmation',
        createdAtIso:
          createdAtTs && typeof createdAtTs.toDate === 'function'
            ? createdAtTs.toDate().toISOString()
            : new Date().toISOString(),
      };
    });
  } catch (error) {
    if (isOfflineOrTimeoutError(error)) {
      throw new Error(
        'Unable to reach Firestore right now. Please check your internet connection and click Refresh.'
      );
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateOrderStatus(orderDocId, status) {
  if (!db) {
    throw new Error('Firebase Firestore is not configured.');
  }
  const path = `orders/${orderDocId}`;
  try {
    await withTimeout(
      updateDoc(doc(db, 'orders', orderDocId), {
        status,
        updatedAt: serverTimestamp(),
      }),
      10000
    );
  } catch (error) {
    if (isOfflineOrTimeoutError(error)) {
      throw new Error('Network unavailable. Could not update order status—please retry.');
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteOrderRecord(orderDocId) {
  if (!db) {
    throw new Error('Firebase Firestore is not configured.');
  }
  const path = `orders/${orderDocId}`;
  try {
    await withTimeout(deleteDoc(doc(db, 'orders', orderDocId)), 10000);
  } catch (error) {
    if (isOfflineOrTimeoutError(error)) {
      throw new Error('Network unavailable. Could not delete order—please retry.');
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
