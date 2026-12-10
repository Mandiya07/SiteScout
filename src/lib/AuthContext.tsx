import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, signOut } from 'firebase/auth';
import { auth, onAuthStateChanged, db, getDoc, getDocFromCache, doc, setDoc, serverTimestamp, handleFirestoreError, OperationType } from './firebase';
import { UserSession } from '../types';
import { flushPendingSyncQueue, isOfflineError, scrubGlobalUnscopedKeys, setActiveSessionUid } from './persistenceSync';

interface AuthContextType {
  user: UserSession | null;
  loading: boolean;
  setSessionUser: (user: UserSession | null) => void;
  loginAsPreviewAdmin: () => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  setSessionUser: () => {},
  loginAsPreviewAdmin: () => {},
  logout: async () => {},
});

export const useAuth = () => useContext(AuthContext);

const ALLOW_LOCAL_DEV_PREVIEW =
  Boolean(import.meta.env?.DEV && import.meta.env?.VITE_ENABLE_DEV_PREVIEW_AUTH === 'true');

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserSession | null>(null);
  const [loading, setLoading] = useState(true);

  const loginAsPreviewAdmin = () => {
    // Strictly disabled in production and unless explicitly opted in during local development
    if (!ALLOW_LOCAL_DEV_PREVIEW) {
      console.warn('Preview authentication is disabled. Sign in with Firebase Authentication.');
      return;
    }
    const adminUser: UserSession = {
      uid: 'local_dev_preview',
      email: 'dev-preview@localhost.localdomain',
      name: 'Local Dev Preview',
      role: 'User',
      subscription: 'Pro Plan',
      isVerified: false
    };
    setActiveSessionUid(adminUser.uid);
    setUser(adminUser);
  };

  const logout = async () => {
    try {
      scrubGlobalUnscopedKeys();
      await signOut(auth);
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      setActiveSessionUid(null);
      setUser(null);
    }
  };

  useEffect(() => {
    // Scrub any legacy unscoped caches immediately on startup
    scrubGlobalUnscopedKeys();

    let cleanupOnlineRetry: (() => void) | null = null;
    let isMounted = true;

    const clearOnlineRetry = () => {
      if (cleanupOnlineRetry) {
        cleanupOnlineRetry();
        cleanupOnlineRetry = null;
      }
    };

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser: User | null) => {
      clearOnlineRetry();

      if (firebaseUser) {
        // Switch active persistence session UID immediately (clears prior user caches & advances generation)
        setActiveSessionUid(firebaseUser.uid);

        let role: 'Admin' | 'User' = 'User';
        let claimRoleResolved = false;

        try {
          // Check verified Firebase custom claims first
          const tokenResult = await firebaseUser.getIdTokenResult();
          const claims: Record<string, any> = tokenResult?.claims || {};
          const claimRole = typeof claims.role === 'string' ? claims.role.toUpperCase() : '';
          const hasAdminClaim =
            claims.admin === true ||
            claims.superAdmin === true ||
            claimRole === 'ADMIN' ||
            claimRole === 'SUPER_ADMIN' ||
            claimRole === 'MANAGER';

          if (hasAdminClaim) {
            role = 'Admin';
            claimRoleResolved = true;
          }
        } catch (claimErr) {
          console.warn('[Auth] Could not inspect ID token claims cleanly:', claimErr);
        }

        const userDocRef = doc(db, 'users', firebaseUser.uid);

        // Attempt immediate local cache read so offline/slow connections never stall login
        if (!claimRoleResolved) {
          try {
            const cachedDoc = await getDocFromCache(userDocRef);
            if (cachedDoc.exists()) {
              const cachedRole = String(cachedDoc.data().role || '').toUpperCase();
              if (cachedRole === 'ADMIN' || cachedRole === 'SUPER_ADMIN') {
                role = 'Admin';
              }
            }
          } catch {
            // Cache miss on cold start is normal
          }
        }

        const buildSession = (resolvedRole: 'Admin' | 'User'): UserSession => ({
          uid: firebaseUser.uid,
          email: firebaseUser.email || '',
          name: firebaseUser.displayName || 'User',
          role: resolvedRole,
          subscription: 'Pro Plan',
          isVerified: firebaseUser.emailVerified
        });

        const syncUserProfile = async (): Promise<'synced' | 'offline' | 'error'> => {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return 'offline';
          }
          try {
            const userDoc = await getDoc(userDocRef);
            let syncedRole = role;

            if (userDoc.exists()) {
              const dataRole = String(userDoc.data().role || '').toUpperCase();
              if (dataRole === 'ADMIN' || dataRole === 'SUPER_ADMIN') {
                syncedRole = 'Admin';
              }
            } else {
              // Ensure default user document exists (never self-grant admin)
              try {
                await setDoc(userDocRef, {
                  email: firebaseUser.email || '',
                  displayName: firebaseUser.displayName || 'User',
                  role: 'user',
                  createdAt: serverTimestamp()
                }, { merge: true });
              } catch (createErr) {
                if (isOfflineError(createErr)) {
                  console.warn('[Auth] Firestore offline while creating initial user profile; will retry when online.');
                  return 'offline';
                }
                handleFirestoreError(createErr, OperationType.CREATE, `users/${firebaseUser.uid}`);
                return 'error';
              }
            }

            if (isMounted && auth.currentUser?.uid === firebaseUser.uid) {
              setUser(buildSession(syncedRole));
            }
            return 'synced';
          } catch (error) {
            if (isOfflineError(error)) {
              console.warn('[Auth] Firestore unreachable while reading user profile; using local/cached session until reconnected.');
              return 'offline';
            }
            handleFirestoreError(error, OperationType.GET, `users/${firebaseUser.uid}`);
            return 'error';
          }
        };

        // Race Firestore profile sync against a 2.5s startup window so offline/slow networks don't stall the UI for 10s
        const syncPromise = syncUserProfile();
        const raceOutcome = await Promise.race([
          syncPromise,
          new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 2500))
        ]);

        if (!isMounted || auth.currentUser?.uid !== firebaseUser.uid) {
          return;
        }

        if (raceOutcome !== 'synced') {
          setUser(buildSession(role));
        }

        // Best-effort sync replay of any queued offline writes owned by this UID
        flushPendingSyncQueue(firebaseUser.uid).catch(() => {});

        // If profile sync timed out or was offline, continue syncing in background and retry on 'online'
        if (raceOutcome === 'timeout' || raceOutcome === 'offline') {
          syncPromise.then((outcome) => {
            if (outcome === 'offline' && isMounted && typeof window !== 'undefined') {
              const handleOnline = () => {
                window.removeEventListener('online', handleOnline);
                cleanupOnlineRetry = null;
                if (isMounted && auth.currentUser?.uid === firebaseUser.uid) {
                  syncUserProfile().catch(() => {});
                  flushPendingSyncQueue(firebaseUser.uid).catch(() => {});
                }
              };
              window.addEventListener('online', handleOnline, { once: true });
              cleanupOnlineRetry = () => window.removeEventListener('online', handleOnline);
            }
          }).catch(() => {});
        }
      } else {
        setActiveSessionUid(null);
        setUser(null);
      }
      if (isMounted) {
        setLoading(false);
      }
    });

    return () => {
      isMounted = false;
      clearOnlineRetry();
      unsubscribe();
    };
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, setSessionUser: setUser, loginAsPreviewAdmin, logout }}>
      {!loading && children}
    </AuthContext.Provider>
  );
};
