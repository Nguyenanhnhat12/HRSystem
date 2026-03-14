// src/api/profileApi.ts
import api from "./apiClient";

export interface EmployeeProfileResponse {
  id: string;
  fullName: string;
  email: string;
  phone?: string | null;
  departmentName?: string | null;
  positionName?: string | null;
  faceProfileUrl?: string | null;

  /** BE có thể không trả về -> FE tự convert thành boolean */
  hasFaceEmbedding: boolean;
}

export interface UpdateProfileRequest {
  fullName: string;
  phone?: string | null;
}

const profileApi = {
  async getMyProfile(): Promise<EmployeeProfileResponse> {
    const res = await api.get<EmployeeProfileResponse>("/Employees/me");
    const data = res.data as any;

    return {
      ...res.data,
      hasFaceEmbedding: !!data.hasFaceEmbedding,
    };
  },

  async updateMyProfile(payload: UpdateProfileRequest): Promise<void> {
    await api.put("/Employees/me", payload);
  },

  /**
   * ✅ Lưu vector embedding khuôn mặt (chuẩn hoá)
   * FE gửi lên mảng embeddings để BE average + normalize.
   */
  async saveFaceEmbeddings(embeddings: number[][]): Promise<void> {
    await api.post("/Employees/me/face-embedding", {
      embeddings,
    });
  },

  /**
   * Backward-compatible: nếu chỗ khác còn gọi 1 embedding
   * -> wrap thành embeddings[].
   */
  async saveFaceEmbedding(embedding: number[]): Promise<void> {
    await profileApi.saveFaceEmbeddings([embedding]);
  },
};

export default profileApi;
