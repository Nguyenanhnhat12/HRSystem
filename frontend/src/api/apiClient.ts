import axios from "axios";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.toString()?.trim() ||
  "http://localhost:5166/api";

// ✅ 1 key duy nhất cho toàn FE
export const ACCESS_TOKEN_KEY = "access_token";

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
});

// Các route public (không cần token)
const PUBLIC_PATHS = [
  "/auth/login",
  "/auth/register",
  "/auth/request-otp",
  "/auth/reset-password",
  "/auth/me", // ❗/auth/me là private, nhưng ta vẫn cho interceptor tự gắn token nếu có
  "/Auth/forgot-password", // BE có thể dùng PascalCase
  "/auth/forgot-password",
];

function isPublicPath(url?: string) {
  if (!url) return false;
  const u = url.toLowerCase();
  return PUBLIC_PATHS.some((p) => u.startsWith(p.toLowerCase()));
}

// ✅ Request interceptor: tự gắn Bearer token nếu có
apiClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem(ACCESS_TOKEN_KEY);

    // Nếu không có token: đảm bảo không gắn Authorization
    if (!token) {
      if (config.headers && "Authorization" in config.headers) {
        // @ts-ignore
        delete config.headers.Authorization;
      }
      return config;
    }

    // Nếu có token: gắn Authorization cho mọi request (kể cả /auth/me)
    config.headers = config.headers ?? {};
    // @ts-ignore
    config.headers.Authorization = `Bearer ${token}`;

    return config;
  },
  (error) => Promise.reject(error)
);

// ✅ Response interceptor: nếu 401 thì clear token (tránh loop lỗi)
apiClient.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = err?.response?.status;

    if (status === 401) {
      localStorage.removeItem(ACCESS_TOKEN_KEY);
    }

    return Promise.reject(err);
  }
);

export default apiClient;
