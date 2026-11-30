"use client";

import {
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
  createContext,
} from "react";
import * as auth from "./auth";
import { loadProfilePhoto } from "./profile-photo";
import type { UserRole } from "@/types";

export type AuthStatus = "loading" | "authenticated" | "anonymous";

export interface AuthUser {
  id?: string;
  name: string;
  email: string;
  initials: string;
  photoUrl?: string;
  /** Missing on sessions stored before roles existed — treat as "guest". */
  role?: UserRole;
}

interface AuthContextValue {
  isLoggedIn: boolean;
  isLoading: boolean;
  /** Tri-state session state: loading until the stored session has been checked. */
  status: AuthStatus;
  isAdmin: boolean;
  user: AuthUser | null;
  login: (email: string, password: string) => Promise<AuthUser>;
  signup: (name: string, email: string, password: string) => Promise<auth.SignupResult>;
  /** Confirm the 6-digit signup code, then sign the new account in. */
  verifySignup: (email: string, code: string) => Promise<void>;
  resendSignupCode: (email: string) => Promise<string>;
  logOut: () => void;
  updateProfile: (patch: Partial<AuthUser>) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/** Attaches a photo saved on this device (there is no backend for photos yet). */
function withLocalPhoto(user: AuthUser): AuthUser {
  const photo = loadProfilePhoto(user.id);
  return photo ? { ...user, photoUrl: photo } : user;
}

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const status: AuthStatus = isLoading
    ? "loading"
    : user
      ? "authenticated"
      : "anonymous";

  // fetchCurrentUser rejects without hitting the network when there is no token,
  // so anonymous visitors cost no request. Every state update below happens in a
  // promise callback, never synchronously in the effect.
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      try {
        let fresh: AuthUser;
        try {
          fresh = await auth.fetchCurrentUser();
        } catch (err: unknown) {
          const errStatus = err instanceof auth.AuthError ? err.status : undefined;
          // The access token may have expired between visits; try the stored
          // refresh token once before treating the session as anonymous.
          if (errStatus === 401 && auth.getRefreshToken()) {
            const token = await auth.refreshAccessToken();
            if (!token) throw err;
            fresh = await auth.fetchCurrentUser();
          } else {
            throw err;
          }
        }
        if (!cancelled) setUser(withLocalPhoto(fresh));
      } catch (err: unknown) {
        // Only an explicit auth rejection (401/403) means the tokens are dead.
        // A network blip or a 5xx should NOT log the user out mid-session.
        const errStatus = err instanceof auth.AuthError ? err.status : undefined;
        if (!cancelled) {
          if (errStatus === 401 || errStatus === 403) auth.clearSession();
          setUser(null);
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      isLoggedIn: user !== null,
      isLoading,
      status,
      isAdmin: user?.role === "admin",
      user,
      login: async (email: string, password: string) => {
        await auth.signIn(email, password);
        const fresh = withLocalPhoto(await auth.fetchCurrentUser());
        setUser(fresh);
        return fresh;
      },
      signup: async (name, email, password) => {
        const result = await auth.signUp(name, email, password);
        if (!result.requiresVerification) {
          setUser(withLocalPhoto(await auth.fetchCurrentUser()));
        }
        return result;
      },
      verifySignup: async (email, code) => {
        await auth.verifySignupCode(email, code);
        setUser(withLocalPhoto(await auth.fetchCurrentUser()));
      },
      resendSignupCode: (email) => auth.resendSignupCode(email),
      logOut: () => {
        void auth.revokeSession();
        auth.clearSession();
        setUser(null);
      },
      updateProfile: (patch) => {
        setUser((prev) => {
          if (!prev) return prev;
          return { ...prev, ...patch };
        });
      },
    }),
    [user, isLoading, status],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}