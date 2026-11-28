import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {auth, googleAuthProvider} from '../lib/firebase.ts';

interface AuthContextValue {
  user: User | null;
  idToken: string | null;
  loading: boolean;
  signInWithGoogle: () => Promise<User | null>;
  signOutUser: () => Promise<void>;
  getAuthHeaders: () => Promise<Record<string, string>>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  idToken: null,
  loading: true,
  signInWithGoogle: async () => null,
  signOutUser: async () => {},
  getAuthHeaders: async () => ({}),
});

export function AuthProvider({children}: {children: React.ReactNode}) {
  const [user, setUser] = useState<User | null>(null);
  // Store ID token strictly in memory (never in localStorage)
  const [idToken, setIdToken] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        try {
          const token = await firebaseUser.getIdToken();
          setIdToken(token);
          tokenRef.current = token;

          // Synchronize user profile with PostgreSQL backend
          await fetch('/api/auth/me', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
          }).catch(() => null);
        } catch (err) {
          console.error('Failed to retrieve Firebase ID token:', err);
          setIdToken(null);
          tokenRef.current = null;
        }
      } else {
        setIdToken(null);
        tokenRef.current = null;
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const signInWithGoogle = useCallback(async () => {
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const token = await result.user.getIdToken();
      setIdToken(token);
      tokenRef.current = token;
      await fetch('/api/auth/me', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      }).catch(() => null);
      return result.user;
    } catch (err) {
      console.error('Google Sign-In failed:', err);
      return null;
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await firebaseSignOut(auth);
    setIdToken(null);
    tokenRef.current = null;
  }, []);

  const getAuthHeaders = useCallback(async (): Promise<
    Record<string, string>
  > => {
    if (auth.currentUser) {
      try {
        const freshToken = await auth.currentUser.getIdToken();
        tokenRef.current = freshToken;
        setIdToken(freshToken);
        return {Authorization: `Bearer ${freshToken}`};
      } catch {
        // Fallback to cached memory token
      }
    }
    if (tokenRef.current) {
      return {Authorization: `Bearer ${tokenRef.current}`};
    }
    return {};
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        idToken,
        loading,
        signInWithGoogle,
        signOutUser,
        getAuthHeaders,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
