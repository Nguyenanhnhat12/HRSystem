import api from "./apiClient";

export type PositionDto = {
  id: string;
  name: string;
  isActive: boolean;
};

const positionsApi = {
  async getAll() {
    const res = await api.get<PositionDto[]>("/positions");
    return res.data;
  },
};

export default positionsApi;
