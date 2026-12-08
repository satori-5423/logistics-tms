import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createApiClient, type ApiClient, type Principal } from "@logistics/api-client";
import { withRefreshRetry } from "@logistics/ui-kit";

const TOKEN_KEY = "logistics.admin.token";
const REFRESH_TOKEN_KEY = "logistics.admin.refreshToken";
const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://127.0.0.1:18082";

const SESSION_BOOTSTRAP_ACTIONS = new Set([
  "login",
  "register",
  "refresh",
  "logout",
  "requestPasswordReset",
  "confirmPasswordReset",
]);

interface Session {
  token: string;
  refreshToken: string;
  principal: Principal;
}

export class InternalAccessDeniedError extends Error {
  constructor() {
    super("INTERNAL_ACCESS_DENIED");
    this.name = "InternalAccessDeniedError";
  }
}

/** The internal console is for staff roles only; customer portal accounts are rejected. */
export function isInternalPrincipal(principal: Principal): boolean {
  return principal.roles.some((role) => role !== "customer");
}

interface AuthContextValue {
  api: ApiClient;
  principal: Principal | null;
  ready: boolean;
  login: (login: string, password: string) => Promise<void>;
  logout: () => void;
  requestPasswordReset: (email: string) => Promise<void>;
  confirmPasswordReset: (token: string, password: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStored(key: string): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable in private browsing; the in-memory session still works.
  }
}

function removeStored(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage failures while signing out.
  }
}

function shouldRetry(path: readonly string[]): boolean {
  return !(path[0] === "auth" && SESSION_BOOTSTRAP_ACTIONS.has(path[1] ?? ""));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => readStored(TOKEN_KEY));
  const [refreshToken, setRefreshToken] = useState<string | null>(() => readStored(REFRESH_TOKEN_KEY));
  const [principal, setPrincipal] = useState<Principal | null>(null);
  const [ready, setReady] = useState(false);
  const tokenRef = useRef(token);
  const refreshTokenRef = useRef(refreshToken);
  const refreshPromiseRef = useRef<Promise<boolean> | null>(null);
  tokenRef.current = token;
  refreshTokenRef.current = refreshToken;

  const rawApi = useMemo(
    () => createApiClient({ baseUrl: API_URL, getToken: () => tokenRef.current }),
    [],
  );

  const clearSession = useCallback(() => {
    removeStored(TOKEN_KEY);
    removeStored(REFRESH_TOKEN_KEY);
    setToken(null);
    setRefreshToken(null);
    setPrincipal(null);
  }, []);

  const persistSession = useCallback((session: Session) => {
    writeStored(TOKEN_KEY, session.token);
    writeStored(REFRESH_TOKEN_KEY, session.refreshToken);
    setToken(session.token);
    setRefreshToken(session.refreshToken);
    setPrincipal(session.principal);
  }, []);

  const refreshSession = useCallback(async (): Promise<boolean> => {
    const current = refreshTokenRef.current;
    if (!current) return false;
    if (!refreshPromiseRef.current) {
      refreshPromiseRef.current = rawApi.auth
        .refresh(current)
        .then((session) => {
          if (refreshTokenRef.current !== current) return false;
          persistSession(session);
          return true;
        })
        .catch(() => {
          if (refreshTokenRef.current === current) clearSession();
          return false;
        })
        .finally(() => {
          refreshPromiseRef.current = null;
        });
    }
    return refreshPromiseRef.current;
  }, [clearSession, persistSession, rawApi]);

  const api = useMemo(
    () => withRefreshRetry(rawApi, refreshSession, { shouldRetry }),
    [rawApi, refreshSession],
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
        if (!cancelled) {
          if (isInternalPrincipal(result.principal)) setPrincipal(result.principal);
          else clearSession();
        }
      })
      .catch(() => {
        if (!cancelled) clearSession();
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [api, clearSession, token]);

  const value: AuthContextValue = {
    api,
    principal,
    ready,
    async login(loginValue, password) {
      const session = await rawApi.auth.login({ login: loginValue, password });
      if (!isInternalPrincipal(session.principal)) {
        void rawApi.auth.logout(session.refreshToken).catch(() => undefined);
        throw new InternalAccessDeniedError();
      }
      persistSession(session);
    },
    logout() {
      const current = refreshTokenRef.current;
      clearSession();
      if (current) void rawApi.auth.logout(current).catch(() => undefined);
    },
    async requestPasswordReset(email) {
      await rawApi.auth.requestPasswordReset(email);
    },
    async confirmPasswordReset(resetToken, password) {
      await rawApi.auth.confirmPasswordReset(resetToken, password);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

export function hasPermission(principal: Principal | null, permission: string): boolean {
  return principal?.permissions.includes(permission) ?? false;
}
