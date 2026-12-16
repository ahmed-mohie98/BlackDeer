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
} from 'firebase/firestore';
import firebaseConfigJson from '../firebase-applet-config.json';
import {
  DEFAULT_SHIPPING_CONFIG,
  EGYPT_PHONE_REGEX,
  HOODIE_MODELS,
  PAYMENT_METHODS,
  formatEgp,
  normalizeEgyptianPhone,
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
        'Order request timed out. Please check your internet connection and retry.'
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

export function saveCartItems(items) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage errors
  }
}

export function loadCartItems() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => {
        const product = HOODIE_MODELS.find((m) => m.id === entry.modelId);
        if (!product) return null;
        const colorObj =
          product.colors.find((c) => c.name === entry.color) || product.colors[0];
        const size = ['M', 'L', 'XL', 'XXL'].includes(entry.size)
          ? entry.size
          : 'L';
        const quantity = Math.max(1, Math.min(10, Math.round(Number(entry.quantity) || 1)));
        return {
          key: `${product.id}__${colorObj.name}__${size}`,
          modelId: product.id,
          model: product.name,
          color: colorObj.name,
          size,
          quantity,
          unitPrice: product.priceEgp,
          imageUrl: colorObj.imageUrl,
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

export function buildWhatsAppOrderMessage(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  const itemsLines = items
    .map(
      (item, index) =>
        `${index + 1}. ${item.model} (${item.color}, Size ${item.size}) x${item.quantity} — ${formatEgp(item.lineTotal ?? item.unitPrice * item.quantity)}`
    )
    .join('\n');

  const lines = [
    `BLACK DEER Order Confirmation`,
    `Order ID: ${order.orderId}`,
    `Name: ${order.customerName}`,
    `Phone: ${order.phone}`,
    `Delivery: ${order.governorate} — ${order.address}`,
    `Payment Method: ${order.paymentMethod || 'Cash on Delivery (COD)'}`,
    ``,
    `Items (${order.totalQuantity} pcs):`,
    itemsLines,
    ``,
    `Subtotal: ${formatEgp(order.subtotalAmount)}`,
    `Shipping: ${order.shippingFee === 0 ? 'FREE' : formatEgp(order.shippingFee)}`,
    `Estimated Total: ${formatEgp(order.totalAmount)}`,
  ];

  if (order.notes) {
    lines.push(`Notes: ${order.notes}`);
  }

  return lines.join('\n');
}

export function buildWhatsAppOrderUrl(order, recipientPhone = '') {
  const cleanRecipient = normalizeEgyptianPhone(recipientPhone).replace(/^\+/, '');
  let waNumber = cleanRecipient;
  if (waNumber && waNumber.startsWith('01') && waNumber.length === 11) {
    waNumber = `20${waNumber.slice(1)}`;
  } else if (!waNumber && STORE_WHATSAPP_NUMBER) {
    waNumber = normalizeEgyptianPhone(STORE_WHATSAPP_NUMBER).replace(/^\+/, '');
  }

  const encoded = encodeURIComponent(buildWhatsAppOrderMessage(order));
  return waNumber ? `https://wa.me/${waNumber}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export async function submitOrderBooking(form, cartItems, shippingConfig) {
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

  const paymentMethodObj =
    PAYMENT_METHODS.find((m) => m.id === form.paymentMethod) || PAYMENT_METHODS[0];

  const cleanItems = cartItems.map((entry) => {
    const product = HOODIE_MODELS.find((m) => m.id === entry.modelId);
    if (!product) {
      throw new Error('One of the selected hoodie models is unavailable.');
    }
    const colorObj =
      product.colors.find((c) => c.name === entry.color) || product.colors[0];
    const size = ['M', 'L', 'XL', 'XXL'].includes(entry.size)
      ? entry.size
      : 'L';
    const quantity = Math.max(1, Math.min(10, Math.round(Number(entry.quantity) || 1)));
    const unitPrice = product.priceEgp;
    return {
      modelId: product.id,
      model: product.name,
      color: colorObj.name,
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

    return {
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
      createdAtIso: new Date().toISOString(),
    };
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
