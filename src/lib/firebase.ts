import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, signOut, onAuthStateChanged, updateProfile } from "firebase/auth";
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  setLogLevel,
  doc,
  setDoc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  serverTimestamp
} from "firebase/firestore";
import firebaseConfig from '../../firebase-applet-config.json';

setLogLevel("error");
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
export const auth = getAuth(app);

let firestoreDb: ReturnType<typeof getFirestore>;
if (typeof window !== "undefined") {
  try {
    firestoreDb = initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    try {
      firestoreDb = initializeFirestore(
        app,
        {
          experimentalAutoDetectLongPolling: true,
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      firestoreDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
} else {
  firestoreDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = firestoreDb;
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

export async function getAuthHeader(): Promise<Record<string, string>> {
  try {
    if (auth.authStateReady) {
      await auth.authStateReady();
    }
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken(/* forceRefresh */ false);
      if (token) {
        return { Authorization: `Bearer ${token}` };
      }
    }
  } catch (err) {
    console.warn("Failed to retrieve Auth ID Token:", err);
  }
  return {};
}

export async function authedFetch(url: string, options: RequestInit = {}, retries = 2): Promise<Response> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new Error("Browser is offline");
  }
  const authHeaders = await getAuthHeader();
  const headers = {
    ...(options.headers || {}),
    ...authHeaders
  };
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetch(url, { ...options, headers });
    } catch (err: any) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw err;
      }
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, (attempt + 1) * 350));
        continue;
      }
      throw err;
    }
  }
  return fetch(url, { ...options, headers });
}

export async function testConnection(): Promise<boolean> {
  if (typeof window === "undefined") return true;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  try {
    await getDocFromServer(doc(db, "test", "connection"));
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if (message.includes("the client is offline") || message.includes("unavailable")) {
      console.warn("Firestore connection check: client is currently offline or backend temporarily unreachable.");
      return false;
    }
    // Permission-denied on the probe doc confirms Cloud Firestore backend connectivity
    return true;
  }
}

if (typeof window !== "undefined") {
  void testConnection();
}

export { signInWithPopup, signInWithRedirect, getRedirectResult, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, signOut, onAuthStateChanged, updateProfile };
export { doc, setDoc, getDoc, getDocFromCache, getDocFromServer, serverTimestamp };

