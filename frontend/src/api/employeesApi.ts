// src/api/employeesApi.ts
import apiClient from "./apiClient";

export interface EmployeeDto {
  id: string;
  code: string;

  fullName: string;
  email: string;
  phone?: string | null;

  departmentId?: string | null;
  departmentName?: string | null;

  positionId?: string | null;
  positionName?: string | null;

  baseSalary?: number | null;
  allowance?: number | null;

  joinDate: string;
  isActive: boolean;
}

export interface UpdateEmployeeRequest {
  code: string;
  fullName: string;
  email: string;
  phone?: string | null;

  departmentId?: string | null;
  positionId?: string | null;

  joinDate: string;
  isActive: boolean;
}

const employeesApi = {
  async getAll(): Promise<EmployeeDto[]> {
    const res = await apiClient.get("/employees");
    return res.data;
  },

  // ✅ đúng endpoint BE
  async updatePayrollSettings(
    employeeId: string,
    baseSalary: number,
    allowance: number
  ): Promise<void> {
    await apiClient.put(`/employees/${employeeId}/payroll-settings`, {
      baseSalary,
      allowance,
    });
  },

  // ✅ UPDATE EMPLOYEE ĐÚNG CONTRACT BE
  async updateEmployee(
    employeeId: string,
    payload: UpdateEmployeeRequest
  ): Promise<void> {
    await apiClient.put(`/employees/${employeeId}`, payload);
  },
};

export default employeesApi;
