// src/types/auth.ts

export type UserRole = "Admin" | "Manager" | "Staff" | string;

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse {
  token: string;
  expiresAt?: string; // optional nếu BE không trả
}

export interface MeResponse {
  // BE có thể trả các field khác nhau, nên để optional cho an toàn
  id?: string;
  userId?: string;

  email?: string;
  fullName?: string;

  roles: string[]; // AuthContext đang dùng roles
  // các field phụ nếu sau này bạn hiển thị profile
  departmentId?: number | null;
  departmentName?: string | null;
  positionId?: number | null;
  positionName?: string | null;

  [key: string]: any; // để không vỡ khi BE trả thêm field
}

export interface RegisterRequest {
  // tối thiểu để đăng ký
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;

  phoneNumber?: string;

  // cho phép BE yêu cầu thêm field mà FE chưa update kịp
  [key: string]: any;
}
