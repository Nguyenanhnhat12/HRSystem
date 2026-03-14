import api from "./apiClient";

export type DepartmentDto = {
  id: string;
  name: string;
  code?: string | null;
  isActive: boolean;
};

export type DepartmentUpsertDto = {
  name: string;
  code?: string | null;
  isActive: boolean;
};

const departmentsApi = {
  async getAll() {
    const res = await api.get<DepartmentDto[]>("/departments");
    return res.data;
  },

  async create(payload: DepartmentUpsertDto) {
    const res = await api.post<DepartmentDto>("/departments", payload);
    return res.data;
  },

  async update(id: string, payload: DepartmentUpsertDto) {
    const res = await api.put<DepartmentDto>(`/departments/${id}`, payload);
    return res.data;
  },
};

export default departmentsApi;
