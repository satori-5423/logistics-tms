import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createApiClient, type ApiClient, type Principal } from "@logistics/api-client";

const TOKEN_KEY = "logistics.customer.token";
const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://127.0.0.1:18082";

interface AuthContextValue {
  api: ApiClient;
  principal: Principal | null;
  ready: boolean;
  login: (login: string, password: string) => Promise<void>;
  register: (input: { username: string; email: string; password: string }) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [principal, setPrincipal] = useState<Principal | null>(null);
  const [ready, setReady] = useState(false);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  const api = useMemo(
    () => createApiClient({ baseUrl: API_URL, getToken: () => tokenRef.current }),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    if (!token) {
      setPrincipal(null);
      setReady(true);
      return;
    }
    api.auth
      .me()
      .then((result) => {
        if (!cancelled) setPrincipal(result.principal);
      })
      .catch(() => {
        if (!cancelled) {
          localStorage.removeItem(TOKEN_KEY);
          setToken(null);
          setPrincipal(null);
        }
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [api, token]);

  const value: AuthContextValue = {
    api,
    principal,
    ready,
    async login(loginValue, password) {
      const result = await api.auth.login({ login: loginValue, password });
      localStorage.setItem(TOKEN_KEY, result.token);
      setToken(result.token);
      setPrincipal(result.principal);
    },
    async register(input) {
      const result = await api.auth.register(input);
      localStorage.setItem(TOKEN_KEY, result.token);
      setToken(result.token);
      setPrincipal(result.principal);
    },
    logout() {
      localStorage.removeItem(TOKEN_KEY);
      setToken(null);
      setPrincipal(null);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
