// src/auth/api.ts
import apiClient from "../api/apiClient";
import type {
  LoginRequest,
  LoginResponse,
  MeResponse,
} from "../types/auth";

// LOGIN
export async function login(request: LoginRequest): Promise<LoginResponse> {
  const res = await apiClient.post<LoginResponse>("/auth/login", request);
  return res.data;
}

// LẤY THÔNG TIN ME
export async function fetchMe(): Promise<MeResponse> {
  const res = await apiClient.get("/auth/me");
  const data = res.data as any;

  const roles =
    data.roles ??
    data.Roles ??
    data.role ??
    data.Role ??
    [];

  return {
    email: data.email,
    fullName: data.fullName,
    roles: Array.isArray(roles) ? roles : [],
  };
}

// GỬI OTP ĐĂNG KÝ
export async function requestOtp(email: string): Promise<void> {
  await apiClient.post("/auth/request-otp", { email });
}

// GỬI OTP CHO QUÊN MẬT KHẨU
export async function requestResetOtp(email: string): Promise<void> {
  await apiClient.post("/Auth/forgot-password", { email });
}

// RESET PASSWORD
export async function resetPassword(payload: {
  email: string;
  otp: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<void> {
  await apiClient.post("/auth/reset-password", payload);
}

// ✅ ĐĂNG KÝ: tạm dùng any để không phụ thuộc type chưa tồn tại
export async function registerAccount(payload: any): Promise<void> {
  await apiClient.post("/auth/register", payload);
}
