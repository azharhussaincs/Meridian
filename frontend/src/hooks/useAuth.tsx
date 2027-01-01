import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, clearToken, login as apiLogin, refreshSession, setSessionLostHandler } from "@/services/api";
import type { Permission, User } from "@/types/api";

interface Auth {
  user: User | null;
  status: "loading" | "ready" | "unreachable";
  can: (permission: Permission) => boolean;
  login: (username: string, password: string, remember: boolean) => Promise<void>;
  logout: () => Promise<void>;
  retry: () => void;
}
const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<Auth["status"]>("loading");

  const clear = useCallback(() => {
    clearToken();
    client.clear(); // no patient data survives a sign-out
    setUser(null);
  }, [client]);

  const restore = useCallback(() => {
    setStatus("loading");
    refreshSession()
      .then((u) => {
        setUser(u);
        setStatus("ready");
      })
      .catch(() => setStatus("unreachable"));
  }, []);

  useEffect(() => {
    setSessionLostHandler(clear);
    restore();
  }, [clear, restore]);

  const value = useMemo<Auth>(
    () => ({
      user,
      status,
      can: (p) => user?.permissions.includes(p) ?? false,
      login: async (username, password, remember) => {
        const next = await apiLogin(username, password, remember);
        client.clear();
        setUser(next);
      },
      logout: async () => {
        try {
          await api.post("/auth/logout");
        } finally {
          clear();
        }
      },
      retry: restore,
    }),
    [user, status, client, clear, restore],
  );
  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth must be used inside AuthProvider");
  return auth;
}
