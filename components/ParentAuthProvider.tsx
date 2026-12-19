"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";

interface ParentAuthContextValue {
  session: Session | null;
  isParent: boolean;
  needsMfa: boolean;
  hasMfaFactor: boolean;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  signOutAllDevices: () => Promise<void>;
  refreshAuthState: () => Promise<void>;
}

const ParentAuthContext = createContext<ParentAuthContextValue | null>(null);

export function ParentAuthProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [session, setSession] = useState<Session | null>(null);
  const [needsMfa, setNeedsMfa] = useState(false);
  const [hasMfaFactor, setHasMfaFactor] = useState(false);
  const [loading, setLoading] = useState(true);

  const syncAuthState = useCallback(async (nextSession: Session | null) => {
    setSession(nextSession);

    if (!nextSession) {
      setNeedsMfa(false);
      setHasMfaFactor(false);
      setLoading(false);
      return;
    }

    try {
      const { data: aalData } =
        await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

      const requiresSecondFactor =
        Boolean(aalData) &&
        aalData.nextLevel === "aal2" &&
        aalData.currentLevel !== "aal2";

      const factorEnrolled =
        Boolean(aalData) && aalData.nextLevel === "aal2";

      setNeedsMfa(requiresSecondFactor);
      setHasMfaFactor(factorEnrolled);
    } catch {
      setNeedsMfa(false);
      setHasMfaFactor(false);
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshAuthState = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    await syncAuthState(data.session);
  }, [syncAuthState]);

  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(({ data }) => {
      if (active) syncAuthState(data.session);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      // Defer async auth checks to avoid callback deadlocks
      setTimeout(() => {
        if (active) syncAuthState(nextSession);
      }, 0);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [syncAuthState]);

  async function signIn(email: string, password: string) {
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) return { error: error.message };
    await refreshAuthState();
    return { error: null };
  }

  // Locks ONLY this device (keeps your own phone logged in)
  async function signOut() {
    await supabase.auth.signOut({ scope: "local" });
  }

  // Revokes sessions across ALL devices (use if a device is lost)
  async function signOutAllDevices() {
    await supabase.auth.signOut({ scope: "global" });
  }

  return (
    <ParentAuthContext.Provider
      value={{
        session,
        isParent: Boolean(session) && !needsMfa && !loading,
        needsMfa,
        hasMfaFactor,
        loading,
        signIn,
        signOut,
        signOutAllDevices,
        refreshAuthState,
      }}
    >
      {children}
    </ParentAuthContext.Provider>
  );
}

export function useParentAuth() {
  const ctx = useContext(ParentAuthContext);
  if (!ctx) {
    throw new Error("useParentAuth must be used inside ParentAuthProvider");
  }
  return ctx;
}