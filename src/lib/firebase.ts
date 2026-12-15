import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  serverTimestamp,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// CRITICAL: Pass firestoreDatabaseId explicitly for Enterprise Edition
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });
export { serverTimestamp };

export const BOOTSTRAPPED_ADMIN_EMAIL = 'malusarekrishnab@gmail.com';
export const FIREBASE_AUTH_HANDLER_URL = `https://${firebaseConfig.authDomain}/__/auth/handler`;

export interface ClassifiedAuthError {
  code: string | null;
  isPopupBlocked: boolean;
  isUnauthorizedDomain: boolean;
  userMessage: string;
}

export function classifyFirebaseAuthError(error: unknown): ClassifiedAuthError {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : null;

  if (
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment'
  ) {
    return {
      code,
      isPopupBlocked: true,
      isUnauthorizedDomain: false,
      userMessage:
        'Your browser or preview frame blocked the Google Sign-In popup. Use Redirect Sign-In below, open the app in a new tab, or allow popups for this site.',
    };
  }

  if (code === 'auth/cancelled-popup-request' || code === 'auth/popup-closed-by-user') {
    return {
      code,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
      userMessage: 'Sign-in was cancelled before completion. Click Sign In to try again.',
    };
  }

  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      isPopupBlocked: false,
      isUnauthorizedDomain: true,
      userMessage:
        'This preview domain is not yet allowlisted in Firebase Authentication Authorized Domains. Open the app in its authorized tab or add this domain in Firebase Console.',
    };
  }

  const rawMessage = error instanceof Error ? error.message : String(error || 'Sign-in failed.');
  return {
    code: code || null,
    isPopupBlocked: rawMessage.includes('auth/popup-blocked'),
    isUnauthorizedDomain: rawMessage.includes('auth/unauthorized-domain'),
    userMessage: rawMessage,
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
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

export async function testFirestoreConnection(): Promise<{
  online: boolean;
  message?: string;
}> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { online: true };
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
      return {
        online: false,
        message: 'Firestore client is offline. Verify Firebase configuration.',
      };
    }
    // Permission denied on test/connection confirms live server connectivity
    return { online: true };
  }
}
