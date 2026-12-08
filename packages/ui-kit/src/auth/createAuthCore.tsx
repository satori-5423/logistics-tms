import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { createApiClient, type ApiClient, type Principal } from "@logistics/api-client";
import { withRefreshRetry } from "../apiRetry.ts";
import {
  DEFAULT_PUBLIC_AUTH_PATHS,
  isPublicAuthPath,
  shouldRedirectToLogin,
  type PublicAuthPaths,
} from "./guards.ts";
import { shouldClearSessionOnAuthError, shouldRetrySessionBootstrap } from "./session.ts";
import type { StorageLike } from "../storage.ts";
import {
  readStoredSession,
  removeStoredSession,
  writeStoredSession,
  type Session,
  type StoredSession,
} from "./storage.ts";
import { allowAnyPrincipal, type PrincipalValidator } from "./validators.ts";

interface AuthContextValue {
  api: ApiClient;
  principal: Principal | null;
  ready: boolean;
  login: (login: string, password: string) => Promise<void>;
  register: (input: { username: string; email: string; password: string }) => Promise<void>;
  logout: () => void;
  requestPasswordReset: (email: string) => Promise<void>;
  confirmPasswordReset: (token: string, password: string) => Promise<void>;
}

export interface AuthCoreOptions {
  /** Prefix for the token keys, e.g. `logistics.admin`. */
  storagePrefix: string;
  apiBaseUrl: string;
  /** Defaults to allowing any principal. */
  validatePrincipal?: PrincipalValidator;
  /** Error thrown when login/register returns a disallowed principal. */
  createInvalidPrincipalError?: () => Error;
  publicAuthPaths?: PublicAuthPaths;
  /** Optional storage injection for tests; defaults to localStorage. */
  storage?: StorageLike | null;
  /** Optional api client factory injection for tests. */
  createApi?: (options: { baseUrl: string; getToken: () => string | null }) => ApiClient;
}

interface AuthCore {
  AuthProvider: ComponentType<{ children: ReactNode }>;
  useAuth: () => AuthContextValue;
  readStoredSession: () => StoredSession;
  isPublicAuthPath: (pathname: string) => boolean;
  shouldRedirectToLogin: (ready: boolean, principal: Principal | null, pathname: string) => boolean;
}

/**
 * Builds the app-scoped auth provider/hook pair used by the internal console and,
 * in later migrations, the customer and driver portals.
 */
export function createAuthCore(options: AuthCoreOptions): AuthCore {
  const {
    storagePrefix,
    apiBaseUrl,
    validatePrincipal = allowAnyPrincipal,
    createInvalidPrincipalError = () => new Error("principal is not allowed"),
    publicAuthPaths = DEFAULT_PUBLIC_AUTH_PATHS,
    storage,
    createApi = createApiClient,
  } = options;

  const AuthContext = createContext<AuthContextValue | null>(null);

  function AuthProvider({ children }: { children: ReactNode }) {
    const [initialSession] = useState(() => readStoredSession(storagePrefix, storage));
    const [token, setToken] = useState<string | null>(initialSession.token);
    const [refreshToken, setRefreshToken] = useState<string | null>(initialSession.refreshToken);
    const [principal, setPrincipal] = useState<Principal | null>(null);
    const [ready, setReady] = useState(false);
    const tokenRef = useRef(token);
    const refreshTokenRef = useRef(refreshToken);
    const refreshPromiseRef = useRef<Promise<boolean> | null>(null);
    tokenRef.current = token;
    refreshTokenRef.current = refreshToken;

    const rawApi = useMemo(
      () => createApi({ baseUrl: apiBaseUrl, getToken: () => tokenRef.current }),
      [createApi],
    );

    const clearSession = useCallback(() => {
      removeStoredSession(storagePrefix, storage);
      setToken(null);
      setRefreshToken(null);
      setPrincipal(null);
    }, []);

    const persistSession = useCallback((session: Session) => {
      writeStoredSession(storagePrefix, session, storage);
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
            if (!validatePrincipal(session.principal)) {
              clearSession();
              return false;
            }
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
    }, [clearSession, persistSession, rawApi, validatePrincipal]);

    const api = useMemo(
      () => withRefreshRetry(rawApi, refreshSession, { shouldRetry: shouldRetrySessionBootstrap }),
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
          if (cancelled) return;
          if (!validatePrincipal(result.principal)) {
            clearSession();
            return;
          }
          setPrincipal(result.principal);
        })
        .catch((error) => {
          if (!cancelled && shouldClearSessionOnAuthError(error)) clearSession();
        })
        .finally(() => {
          if (!cancelled) setReady(true);
        });
      return () => {
        cancelled = true;
      };
    }, [api, clearSession, token, validatePrincipal]);

    async function acceptSession(session: Session): Promise<void> {
      if (!validatePrincipal(session.principal)) {
        void rawApi.auth.logout(session.refreshToken).catch(() => undefined);
        throw createInvalidPrincipalError();
      }
      persistSession(session);
    }

    const value: AuthContextValue = {
      api,
      principal,
      ready,
      async login(loginValue, password) {
        await acceptSession(await rawApi.auth.login({ login: loginValue, password }));
      },
      async register(input) {
        await acceptSession(await rawApi.auth.register(input));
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

  function useAuth(): AuthContextValue {
    const value = useContext(AuthContext);
    if (!value) throw new Error("useAuth must be used inside AuthProvider");
    return value;
  }

  return {
    AuthProvider,
    useAuth,
    readStoredSession: () => readStoredSession(storagePrefix, storage),
    isPublicAuthPath: (pathname) => isPublicAuthPath(pathname, publicAuthPaths),
    shouldRedirectToLogin: (ready, principal, pathname) =>
      shouldRedirectToLogin(ready, principal, pathname, publicAuthPaths),
  };
}
