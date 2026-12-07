import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  ReactNode,
} from "react";

interface User {
  id: string;
  name: string;
  email: string;
  role: string;
  avatar?: string;
  initials: string;
}

interface UserContextType {
  user: User | null;
  setUser: (user: User | null) => void;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<boolean>;
  logout: () => void;
  /** First /api/auth/session answer has arrived. */
  sessionChecked: boolean;
  /** Server runs without login (APP_ENV=development, no credentials). */
  authDisabled: boolean;
  /** Re-reads the session cookie's state from the server. */
  refreshSession: () => void;
}

function toUser(email: string): User {
  return {
    id: "operator",
    name: "Operator",
    email,
    role: "Operator",
    initials: email.substring(0, 2).toUpperCase(),
  };
}

const UserContext = createContext<UserContextType | undefined>(undefined);

export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [mounted, setMounted] = useState(false);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [authDisabled, setAuthDisabled] = useState(false);

  const refreshSession = useCallback(() => {
    fetch("/api/auth/session", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            user?: { email: string } | null;
            authDisabled?: boolean;
          } | null,
        ) => {
          if (!data) return; // server unreachable: keep the current state
          setAuthDisabled(!!data.authDisabled);
          setUser((prev) =>
            data.user?.email
              ? prev?.email === data.user.email
                ? prev
                : toUser(data.user.email)
              : null,
          );
          setSessionChecked(true);
        },
      )
      .catch(() => {});
  }, []);

  useEffect(() => {
    setMounted(true);
    // Restore the logged-in operator from the session cookie after a reload.
    refreshSession();
  }, [refreshSession]);

  // Any API call answered 401 means the session expired or was ended
  // elsewhere: re-check, so protected pages send the operator to login.
  useEffect(() => {
    const original = window.fetch;
    window.fetch = async (...args) => {
      const res = await original(...args);
      if (res.status === 401) {
        const input = args[0];
        const url = new URL(
          typeof input === "string" || input instanceof URL ? input : input.url,
          window.location.href,
        );
        if (
          url.origin === window.location.origin &&
          url.pathname.startsWith("/api/") &&
          !url.pathname.startsWith("/api/auth/")
        ) {
          refreshSession();
        }
      }
      return res;
    };
    return () => {
      window.fetch = original;
    };
  }, [refreshSession]);

  const login = async (email: string, password: string): Promise<boolean> => {
    if (!email || !password) return false;
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) return false;
      setUser(toUser(email));
      return true;
    } catch {
      return false;
    }
  };

  const logout = () => {
    setUser(null);
    fetch("/api/auth/logout", { method: "POST" })
      .catch(() => {})
      .finally(() => {
        if (typeof window !== "undefined") window.location.replace("/");
      });
  };

  // Don't render children until mounted to avoid hydration mismatch
  if (!mounted) {
    return null;
  }

  return (
    <UserContext.Provider
      value={{
        user,
        setUser,
        isAuthenticated: !!user,
        login,
        logout,
        sessionChecked,
        authDisabled,
        refreshSession,
      }}
    >
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error("useUser must be used within a UserProvider");
  }
  return context;
}
