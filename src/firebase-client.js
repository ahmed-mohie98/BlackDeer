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
  normalizeEgyptianPhone,
} from './catalog.js';

const PENDING_ORDER_STORAGE_KEY = 'black_deer_pending_order_v1';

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

export async function submitOrderBooking(form, shippingConfig) {
  const product = HOODIE_MODELS.find((m) => m.id === form.modelId);
  if (!product) {
    throw new Error('Selected hoodie model is unavailable.');
  }

  const normalizedPhone = normalizeEgyptianPhone(form.phone);
  if (!EGYPT_PHONE_REGEX.test(normalizedPhone)) {
    throw new Error('Please enter a valid Egyptian mobile or WhatsApp number.');
  }

  const cleanName = String(form.fullName || '').trim().slice(0, 100);
  const cleanGov = String(form.governorate || '').trim().slice(0, 60);
  const cleanAddress = String(form.address || '').trim().slice(0, 300);
  const cleanNotes = String(form.notes || '').trim().slice(0, 400);
  const quantity = Math.max(1, Math.min(10, Math.round(Number(form.quantity))));
  const unitPrice = product.priceEgp;
  const shippingFee =
    quantity >= shippingConfig.freeShippingMinQty
      ? 0
      : shippingConfig.flatShippingFeeEgp;
  const totalAmount = unitPrice * quantity + shippingFee;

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
    modelId: product.id,
    model: product.name,
    color: form.color,
    size: form.size,
    quantity,
    unitPrice,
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

    return {
      id: orderDocId,
      orderId,
      customerName: cleanName,
      phone: normalizedPhone,
      governorate: cleanGov,
      address: cleanAddress,
      modelId: product.id,
      model: product.name,
      color: form.color,
      size: form.size,
      quantity,
      unitPrice,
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
        'Connection interrupted while sending your booking. Your details are saved locally—please check your connection and tap Retry Booking.'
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
      return {
        id: d.id,
        orderId: String(data.orderId || d.id),
        customerName: String(data.customerName || ''),
        phone: String(data.phone || ''),
        governorate: String(data.governorate || ''),
        address: String(data.address || ''),
        modelId: data.modelId,
        model: String(data.model || ''),
        color: data.color,
        size: data.size,
        quantity: Number(data.quantity || 1),
        unitPrice: Number(data.unitPrice || 0),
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
