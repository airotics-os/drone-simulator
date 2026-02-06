"use client";

import {
  createContext,
  useContext,
  useState,
  useEffect,
  ReactNode,
} from "react";

// Safe storage wrapper
const safeStorage = {
  getItem: (key: string): string | null => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        return window.localStorage.getItem(key);
      }
    } catch (error) {
      console.warn("localStorage.getItem failed:", error);
    }
    return null;
  },
  setItem: (key: string, value: string): void => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(key, value);
      }
    } catch (error) {
      console.warn("localStorage.setItem failed:", error);
    }
  },
  removeItem: (key: string): void => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch (error) {
      console.warn("localStorage.removeItem failed:", error);
    }
  },
};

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
}

const UserContext = createContext<UserContextType | undefined>(undefined);

export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    // Try to load user from localStorage only on client side
    const storedUser = safeStorage.getItem("drone_user");
    if (storedUser) {
      try {
        setUser(JSON.parse(storedUser));
      } catch (error) {
        console.error("Error parsing user from storage:", error);
      }
    }
  }, []);

  const login = async (email: string, password: string): Promise<boolean> => {
    // Mock login - replace with real authentication
    if (email && password) {
      const mockUser: User = {
        id: "user-001",
        name: "Admin User",
        email: email,
        role: "System Administrator",
        initials: email.substring(0, 2).toUpperCase(),
      };

      setUser(mockUser);
      safeStorage.setItem("drone_user", JSON.stringify(mockUser));

      return true;
    }
    return false;
  };

  const logout = () => {
    try {
      // Clear state first
      setUser(null);
      // Clear storage directly
      if (typeof window !== "undefined") {
        localStorage.removeItem("drone_user");
        localStorage.clear();
        // Hard redirect with cache bust
        window.location.replace("/");
      }
    } catch (e) {
      console.error("Logout error:", e);
      // Fallback - force reload
      window.location.href = "/";
    }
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
