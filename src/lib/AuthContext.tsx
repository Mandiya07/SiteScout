import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, signOut } from 'firebase/auth';
import { auth, onAuthStateChanged, db, getDoc, doc, setDoc, serverTimestamp, handleFirestoreError, OperationType } from './firebase';
import { UserSession } from '../types';
import { flushPendingSyncQueue, scrubGlobalUnscopedKeys, setActiveSessionUid } from './persistenceSync';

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
  import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEV_PREVIEW_AUTH === 'true';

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

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser: User | null) => {
      if (firebaseUser) {
        // Switch active persistence session UID immediately (clears prior user caches & advances generation)
        setActiveSessionUid(firebaseUser.uid);

        let role: 'Admin' | 'User' = 'User';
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
          }

          const userDocRef = doc(db, 'users', firebaseUser.uid);
          const userDoc = await getDoc(userDocRef);

          if (userDoc.exists()) {
            const dataRole = String(userDoc.data().role || '').toUpperCase();
            if (dataRole === 'ADMIN' || dataRole === 'SUPER_ADMIN') {
              role = 'Admin';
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
              handleFirestoreError(createErr, OperationType.CREATE, `users/${firebaseUser.uid}`);
            }
          }

          const newSession: UserSession = {
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            name: firebaseUser.displayName || 'User',
            role,
            subscription: 'Pro Plan',
            isVerified: firebaseUser.emailVerified
          };
          setUser(newSession);
          // Best-effort sync replay of any queued offline writes owned by this UID
          flushPendingSyncQueue(firebaseUser.uid).catch(() => {});
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, `users/${firebaseUser.uid}`);
          const fallbackSession: UserSession = {
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            name: firebaseUser.displayName || 'User',
            role,
            subscription: 'Pro Plan',
            isVerified: firebaseUser.emailVerified
          };
          setUser(fallbackSession);
        }
      } else {
        setActiveSessionUid(null);
        setUser(null);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, setSessionUser: setUser, loginAsPreviewAdmin, logout }}>
      {!loading && children}
    </AuthContext.Provider>
  );
};
