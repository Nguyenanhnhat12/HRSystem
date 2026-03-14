// src/auth/AuthContext.tsx
import React, { createContext, useCallback, useEffect, useState } from "react";
import apiClient, { ACCESS_TOKEN_KEY } from "../api/apiClient";
import * as authApi from "./api";
import type { MeResponse, LoginRequest } from "../types/auth";

type AuthUser = MeResponse;

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

export const AuthContext = createContext<AuthContextValue>({
  user: null,
  isLoading: true,
  login: async () => {},
  logout: () => {},
});

const USER_KEY = "hr_user";

function setToken(token: string | null) {
  if (!token) {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    delete apiClient.defaults.headers.common.Authorization;
    return;
  }

  localStorage.setItem(ACCESS_TOKEN_KEY, token);
  apiClient.defaults.headers.common.Authorization = `Bearer ${token}`;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Khôi phục session khi F5
  const restoreSession = useCallback(async () => {
    setIsLoading(true);

    try {
      const storedToken = localStorage.getItem(ACCESS_TOKEN_KEY);

      // ✅ Không có token -> khỏi gọi /auth/me
      if (!storedToken) {
        setUser(null);
        localStorage.removeItem(USER_KEY);
        return;
      }

      setToken(storedToken);

      const me = await authApi.fetchMe();
      setUser(me);
      localStorage.setItem(USER_KEY, JSON.stringify(me));
    } catch (err) {
      console.error("Failed to restore auth session", err);
      setUser(null);
      setToken(null);
      localStorage.removeItem(USER_KEY);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  // Đăng nhập
  const login = useCallback(async (email: string, password: string) => {
    const request: LoginRequest = { email, password } as LoginRequest;

    try {
      const res = await authApi.login(request);
      const data: any = res;

      const token =
        data.token ??
        data.accessToken ??
        data.jwt ??
        data.access_token ??
        "";

      if (!token) throw new Error("Token not found in login response.");

      setToken(token);

      const me = await authApi.fetchMe();
      setUser(me);
      localStorage.setItem(USER_KEY, JSON.stringify(me));
    } catch (err: any) {
      console.error("Login failed", err);

      const apiMessage =
        err?.response?.data?.message ?? err?.response?.data?.error;

      const error = new Error(
        apiMessage ||
          "Đăng nhập thất bại. Vui lòng kiểm tra lại email/mật khẩu."
      );
      (error as any)._isAuthError = true;
      throw error;
    }
  }, []);

  // Đăng xuất
  const logout = useCallback(() => {
    setUser(null);
    setToken(null);
    localStorage.removeItem(USER_KEY);
  }, []);

  const value: AuthContextValue = {
    user,
    isLoading,
    login,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
