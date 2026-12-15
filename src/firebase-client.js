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
import firebaseConfig from '../firebase-applet-config.json';
import {
  DEFAULT_SHIPPING_CONFIG,
  EGYPT_PHONE_REGEX,
  HOODIE_MODELS,
  normalizeEgyptianPhone,
} from './catalog.js';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const ADMIN_EMAIL = 'moheya309@gmail.com';

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

export function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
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

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export function subscribeToAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function logOut() {
  return signOut(auth);
}

export async function fetchShippingConfig() {
  try {
    const snap = await getDoc(doc(db, 'settings', 'shipping'));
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
  const path = 'settings/shipping';
  const clampedFee = Math.max(0, Math.min(500, Math.round(Number(flatShippingFeeEgp))));
  const clampedMinQty = Math.max(1, Math.min(20, Math.round(Number(freeShippingMinQty))));

  try {
    await setDoc(doc(db, 'settings', 'shipping'), {
      flatShippingFeeEgp: clampedFee,
      freeShippingMinQty: clampedMinQty,
      updatedAt: serverTimestamp(),
    });
    return {
      flatShippingFeeEgp: clampedFee,
      freeShippingMinQty: clampedMinQty,
    };
  } catch (error) {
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
  const unitPriceEgp = product.priceEgp;
  const shippingFeeEgp =
    quantity >= shippingConfig.freeShippingMinQty
      ? 0
      : shippingConfig.flatShippingFeeEgp;
  const totalEgp = unitPriceEgp * quantity + shippingFeeEgp;

  const orderId = generateDocId();
  const orderCode = generateOrderCode();
  const path = `orders/${orderId}`;

  const payload = {
    orderCode,
    fullName: cleanName,
    phone: normalizedPhone,
    governorate: cleanGov,
    address: cleanAddress,
    modelId: product.id,
    modelName: product.name,
    color: form.color,
    size: form.size,
    quantity,
    unitPriceEgp,
    shippingFeeEgp,
    totalEgp,
    notes: cleanNotes,
    status: 'Pending Confirmation',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'orders', orderId), payload);
    return {
      id: orderId,
      orderCode,
      fullName: cleanName,
      phone: normalizedPhone,
      governorate: cleanGov,
      address: cleanAddress,
      modelId: product.id,
      modelName: product.name,
      color: form.color,
      size: form.size,
      quantity,
      unitPriceEgp,
      shippingFeeEgp,
      totalEgp,
      notes: cleanNotes,
      status: 'Pending Confirmation',
      createdAtIso: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchAllOrders() {
  const path = 'orders';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const createdAtTs = data.createdAt;
      return {
        id: d.id,
        orderCode: String(data.orderCode || d.id),
        fullName: String(data.fullName || ''),
        phone: String(data.phone || ''),
        governorate: String(data.governorate || ''),
        address: String(data.address || ''),
        modelId: data.modelId,
        modelName: String(data.modelName || ''),
        color: data.color,
        size: data.size,
        quantity: Number(data.quantity || 1),
        unitPriceEgp: Number(data.unitPriceEgp || 0),
        shippingFeeEgp: Number(data.shippingFeeEgp || 0),
        totalEgp: Number(data.totalEgp || 0),
        notes: String(data.notes || ''),
        status: data.status || 'Pending Confirmation',
        createdAtIso:
          createdAtTs && typeof createdAtTs.toDate === 'function'
            ? createdAtTs.toDate().toISOString()
            : new Date().toISOString(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateOrderStatus(orderId, status) {
  const path = `orders/${orderId}`;
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteOrderRecord(orderId) {
  const path = `orders/${orderId}`;
  try {
    await deleteDoc(doc(db, 'orders', orderId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
