import React, { useEffect, useMemo, useState } from "react";

import departmentsApi from "../../api/departmentsApi";
import employeesApi from "../../api/employeesApi";
import positionsApi from "../../api/positionsApi";

import type { DepartmentDto, DepartmentUpsertDto } from "../../api/departmentsApi";
import type { EmployeeDto, UpdateEmployeeRequest } from "../../api/employeesApi";
import type { PositionDto } from "../../api/positionsApi";

import { useAuth } from "../../auth/useAuth";

type Mode = "none" | "create" | "edit";

type DeptForm = {
  id?: string;
  name: string;
  code?: string | null;
  isActive: boolean;
};

const DepartmentsPage: React.FC = () => {
  const { user } = useAuth();

  // ✅ FIX: check roles đúng + dependency đúng
  const isManagerOrAdmin = useMemo(() => {
    const roles = (user?.roles ?? []).map((r) => String(r).toLowerCase());
    return roles.includes("manager") || roles.includes("admin");
  }, [user?.roles]);

  const [departments, setDepartments] = useState<DepartmentDto[]>([]);
  const [employees, setEmployees] = useState<EmployeeDto[]>([]);
  const [positions, setPositions] = useState<PositionDto[]>([]);

  const [selectedDeptId, setSelectedDeptId] = useState<string | null>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // create/edit department modal state
  const [mode, setMode] = useState<Mode>("none");
  const [form, setForm] = useState<DeptForm | null>(null);
  const [saving, setSaving] = useState(false);

  // payroll editing (đã có)
  const [salaryBase, setSalaryBase] = useState<number>(0);
  const [salaryAllowance, setSalaryAllowance] = useState<number>(0);
  const [savingPayroll, setSavingPayroll] = useState(false);
  const [payrollMsg, setPayrollMsg] = useState<string | null>(null);

  // assignment (department/position) for employee
  const [assignDeptId, setAssignDeptId] = useState<string>("");
  const [assignPositionId, setAssignPositionId] = useState<string>("");
  const [savingAssign, setSavingAssign] = useState(false);
  const [assignMsg, setAssignMsg] = useState<string | null>(null);
  const [assignErr, setAssignErr] = useState<string | null>(null);

  const selectedDept = useMemo(
    () => departments.find((d) => d.id === selectedDeptId) || null,
    [departments, selectedDeptId]
  );

  const employeesInSelectedDept = useMemo(() => {
    if (!selectedDeptId) return [];
    return employees.filter((e) => (e.departmentId ?? null) === selectedDeptId);
  }, [employees, selectedDeptId]);

  const selectedEmployee = useMemo(() => {
    if (!selectedEmployeeId) return null;
    return employees.find((e) => e.id === selectedEmployeeId) || null;
  }, [employees, selectedEmployeeId]);

  const reloadEmployees = async () => {
    const empRes = await employeesApi.getAll();
    setEmployees(empRes);
    return empRes;
  };

  // initial load
  useEffect(() => {
    const load = async () => {
      try {
        setLoading(true);
        setError(null);

        const [deptRes, empRes, posRes] = await Promise.all([
          departmentsApi.getAll(),
          employeesApi.getAll(),
          positionsApi.getAll(),
        ]);

        setDepartments(deptRes);
        setEmployees(empRes);
        setPositions(posRes);

        const firstDeptId = deptRes[0]?.id ?? null;
        setSelectedDeptId(firstDeptId);

        const firstEmp = empRes.find((e) => (e.departmentId ?? null) === firstDeptId);
        setSelectedEmployeeId(firstEmp?.id ?? null);
      } catch (e) {
        console.error(e);
        setError("Không tải được dữ liệu phòng ban / nhân sự.");
      } finally {
        setLoading(false);
      }
    };

    load();
  }, []);

  // when selected dept changes -> auto pick first employee
  useEffect(() => {
    if (!selectedDeptId) {
      setSelectedEmployeeId(null);
      return;
    }
    const firstEmp = employees.find((e) => (e.departmentId ?? null) === selectedDeptId);
    setSelectedEmployeeId(firstEmp?.id ?? null);
  }, [selectedDeptId, employees]);

  // when selected employee changes -> sync payroll form + assignment dropdowns
  useEffect(() => {
    if (!selectedEmployee) return;

    setSalaryBase(Number(selectedEmployee.baseSalary ?? 0));
    setSalaryAllowance(Number(selectedEmployee.allowance ?? 0));

    setAssignDeptId(String(selectedEmployee.departmentId ?? ""));
    setAssignPositionId(String(selectedEmployee.positionId ?? ""));

    setAssignMsg(null);
    setAssignErr(null);
    setPayrollMsg(null);
  }, [selectedEmployee]);

  // ===== Department CRUD =====
  const openCreate = () => {
    if (!isManagerOrAdmin) return;
    setMode("create");
    setForm({ name: "", code: "", isActive: true });
  };

  const openEdit = () => {
    if (!isManagerOrAdmin || !selectedDept) return;
    setMode("edit");
    setForm({
      id: selectedDept.id,
      name: selectedDept.name,
      code: selectedDept.code ?? "",
      isActive: selectedDept.isActive,
    });
  };

  const closeModal = () => {
    setMode("none");
    setForm(null);
  };

  const handleSave = async () => {
    if (!isManagerOrAdmin || !form) return;

    setSaving(true);
    setError(null);
    try {
      const payload: DepartmentUpsertDto = {
        name: form.name,
        code: form.code ?? "",
        isActive: form.isActive,
      };

      if (mode === "create") {
        const created = await departmentsApi.create(payload);
        setDepartments((prev) => [...prev, created]);
        setSelectedDeptId(created.id);
      } else if (mode === "edit" && form.id) {
        const updated = await departmentsApi.update(form.id, payload);
        setDepartments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      }

      closeModal();
    } catch (err: any) {
      console.error("Save department error", err);
      setError(err?.response?.data?.message || "Không lưu được thông tin phòng ban.");
    } finally {
      setSaving(false);
    }
  };

  // ===== Payroll update (đã có) =====
  const handleSavePayroll = async () => {
    if (!isManagerOrAdmin || !selectedEmployeeId) return;

    setSavingPayroll(true);
    setPayrollMsg(null);
    try {
      await employeesApi.updatePayrollSettings(selectedEmployeeId, salaryBase, salaryAllowance);

      await reloadEmployees();
      setPayrollMsg("Đã lưu lương cho nhân viên.");
    } catch (err) {
      console.error("Save payroll error", err);
      setPayrollMsg("Không lưu được lương. Vui lòng thử lại.");
    } finally {
      setSavingPayroll(false);
      setTimeout(() => setPayrollMsg(null), 2500);
    }
  };

  // ✅ Assignment update: dùng PUT /api/employees/{id} và gửi đủ payload
  const handleSaveAssignment = async () => {
    if (!isManagerOrAdmin || !selectedEmployee) return;

    setSavingAssign(true);
    setAssignMsg(null);
    setAssignErr(null);

    try {
      const payload: UpdateEmployeeRequest = {
        code: selectedEmployee.code,               // 🔴 BẮT BUỘC
        fullName: selectedEmployee.fullName,
        email: selectedEmployee.email,
        phone: selectedEmployee.phone ?? null,

        departmentId: assignDeptId || null,
        positionId: assignPositionId || null,

        joinDate: selectedEmployee.joinDate,       // 🔴 BẮT BUỘC
        isActive: selectedEmployee.isActive ?? true,
      };

      await employeesApi.updateEmployee(selectedEmployee.id, payload);

      // reload list
      const empRes = await reloadEmployees();

      // focus sang phòng ban mới
      if (payload.departmentId) {
        setSelectedDeptId(payload.departmentId);
      }

      const updated = empRes.find((e) => e.id === selectedEmployee.id);
      setSelectedEmployeeId(updated?.id ?? null);

      setAssignMsg("Đã cập nhật phòng ban / chức vụ cho nhân viên.");
    } catch (err: any) {
      console.error("Update assignment error", err);
      setAssignErr(
        err?.response?.data?.title ||
        err?.response?.data?.message ||
        "Không cập nhật được phòng ban / chức vụ."
      );
    } finally {
      setSavingAssign(false);
      setTimeout(() => {
        setAssignMsg(null);
        setAssignErr(null);
      }, 3000);
    }
  };

  if (loading) return <div className="p-8">Đang tải dữ liệu...</div>;

  return (
    <div className="px-8 py-6 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Quản lý phòng ban</h1>
          <p className="text-sm text-gray-500">
            Manager có thể tạo / chỉnh sửa; Staff chỉ được xem danh sách và nhân sự của từng phòng ban.
          </p>
        </div>

        {isManagerOrAdmin && (
          <button
            onClick={openCreate}
            className="px-4 py-2 bg-blue-600 text-white rounded-full text-sm font-medium"
          >
            + Thêm phòng ban
          </button>
        )}
      </div>

      {error && <div className="text-sm text-red-600">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* LEFT */}
        <div className="bg-white rounded-2xl shadow-sm border p-5">
          <h2 className="font-semibold mb-3">Danh sách phòng ban</h2>

          <div className="space-y-2">
            {departments.map((d) => {
              const count = employees.filter((e) => (e.departmentId ?? null) === d.id).length;
              const activeClass =
                selectedDeptId === d.id ? "border-blue-300 bg-blue-50" : "border-gray-200 bg-white";

              return (
                <button
                  key={d.id}
                  onClick={() => setSelectedDeptId(d.id)}
                  className={`w-full text-left rounded-xl border p-3 ${activeClass}`}
                >
                  <div className="flex items-center justify-between">
                    <div className="font-medium">{d.name}</div>
                    <div className="text-xs px-2 py-1 rounded-full bg-gray-100">{count} NV</div>
                  </div>
                  <div className="text-xs text-gray-500">
                    Mã: {d.code || "(chưa có)"} • {d.isActive ? "Đang hoạt động" : "Tạm dừng"}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* MID */}
        <div className="bg-white rounded-2xl shadow-sm border p-5">
          <h2 className="font-semibold mb-3">Thông tin phòng ban</h2>

          {selectedDept ? (
            <div className="space-y-2 text-sm">
              <div>
                <div className="text-xs text-gray-500">Tên phòng ban</div>
                <div className="font-semibold">{selectedDept.name}</div>
              </div>
              <div>
                <div className="text-xs text-gray-500">Mã phòng ban</div>
                <div className="font-semibold">{selectedDept.code || "(chưa có)"}</div>
              </div>
              <div>
                <div className="text-xs text-gray-500">Trạng thái hoạt động</div>
                <div className="font-semibold">{selectedDept.isActive ? "Hoạt động" : "Tạm dừng"}</div>
              </div>

              {isManagerOrAdmin && (
                <button
                  onClick={openEdit}
                  className="mt-3 px-4 py-2 bg-gray-900 text-white rounded-full text-sm"
                >
                  Chỉnh sửa phòng ban
                </button>
              )}
            </div>
          ) : (
            <div className="text-sm text-gray-500">Chọn phòng ban để xem chi tiết.</div>
          )}
        </div>

        {/* RIGHT */}
        <div className="bg-white rounded-2xl shadow-sm border p-5 space-y-4">
          <div>
            <h2 className="font-semibold mb-3">Nhân sự trong phòng ban</h2>

            <div className="space-y-2">
              {employeesInSelectedDept.length === 0 && (
                <div className="text-sm text-gray-500">Chưa có nhân sự trong phòng ban này.</div>
              )}

              {employeesInSelectedDept.map((e) => {
                const activeClass =
                  selectedEmployeeId === e.id ? "border-blue-300 bg-blue-50" : "border-gray-200 bg-white";

                return (
                  <button
                    key={e.id}
                    onClick={() => setSelectedEmployeeId(e.id)}
                    className={`w-full text-left rounded-xl border p-3 ${activeClass}`}
                  >
                    <div className="font-medium">{e.fullName}</div>
                    <div className="text-xs text-gray-500">
                      Nhân viên • {e.email} • {e.phone ? e.phone : "(chưa có SĐT)"}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="h-px bg-gray-100" />

          {/* Assignment */}
          <div>
            <h3 className="font-semibold mb-2">Cập nhật phòng ban & chức vụ</h3>

            {!isManagerOrAdmin ? (
              <div className="text-sm text-gray-500">Bạn không có quyền thay đổi phòng ban / chức vụ.</div>
            ) : !selectedEmployee ? (
              <div className="text-sm text-gray-500">Chọn 1 nhân viên để cập nhật.</div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="text-xs text-gray-500">Phòng ban</label>
                  <select
                    value={assignDeptId}
                    onChange={(e) => setAssignDeptId(e.target.value)}
                    className="w-full rounded-xl border px-3 py-2 bg-white"
                  >
                    <option value="">(Chưa phân phòng ban)</option>
                    {departments
                      .filter((d) => d.isActive)
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs text-gray-500">Chức vụ</label>
                  <select
                    value={assignPositionId}
                    onChange={(e) => setAssignPositionId(e.target.value)}
                    className="w-full rounded-xl border px-3 py-2 bg-white"
                  >
                    <option value="">(Chưa có chức vụ)</option>
                    {positions
                      .filter((p) => p.isActive)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </div>

                <button
                  onClick={handleSaveAssignment}
                  disabled={savingAssign}
                  className="px-4 py-2 bg-gray-900 text-white rounded-full text-sm disabled:opacity-60"
                >
                  {savingAssign ? "Đang lưu..." : "Lưu thay đổi"}
                </button>

                {assignErr && <div className="text-xs text-red-600">{assignErr}</div>}
                {assignMsg && <div className="text-xs text-green-600">{assignMsg}</div>}
              </div>
            )}
          </div>

          <div className="h-px bg-gray-100" />

          {/* payroll */}
          <div>
            <h3 className="font-semibold mb-2">Hồ sơ & lương nhân viên</h3>

            {!selectedEmployee ? (
              <div className="text-sm text-gray-500">Chọn 1 nhân viên để xem.</div>
            ) : (
              <div className="space-y-2 text-sm">
                <div>
                  <span className="text-gray-500">Họ tên:</span> {selectedEmployee.fullName}
                </div>
                <div>
                  <span className="text-gray-500">Email:</span> {selectedEmployee.email}
                </div>
                <div>
                  <span className="text-gray-500">Chức danh:</span> {selectedEmployee.positionName ?? "—"}
                </div>

                <div className="pt-2">
                  <div className="text-xs text-gray-500">Lương cơ bản</div>
                  <input
                    type="number"
                    value={salaryBase}
                    onChange={(e) => setSalaryBase(Number(e.target.value))}
                    className="w-full rounded-xl border px-3 py-2"
                    disabled={!isManagerOrAdmin}
                  />
                </div>

                <div>
                  <div className="text-xs text-gray-500">Phụ cấp</div>
                  <input
                    type="number"
                    value={salaryAllowance}
                    onChange={(e) => setSalaryAllowance(Number(e.target.value))}
                    className="w-full rounded-xl border px-3 py-2"
                    disabled={!isManagerOrAdmin}
                  />
                </div>

                {isManagerOrAdmin && (
                  <button
                    onClick={handleSavePayroll}
                    disabled={savingPayroll}
                    className="mt-2 px-4 py-2 bg-blue-600 text-white rounded-full text-sm disabled:opacity-60"
                  >
                    {savingPayroll ? "Đang lưu..." : "Lưu lương"}
                  </button>
                )}

                {payrollMsg && (
                  <div className={`text-xs ${payrollMsg.includes("Đã") ? "text-green-600" : "text-red-600"}`}>
                    {payrollMsg}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal */}
      {mode !== "none" && form && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl shadow-lg border w-full max-w-md p-6">
            <h3 className="font-semibold text-lg mb-4">
              {mode === "create" ? "Thêm phòng ban" : "Chỉnh sửa phòng ban"}
            </h3>

            <div className="space-y-3">
              <div>
                <label className="text-xs text-gray-500">Tên phòng ban</label>
                <input
                  value={form.name}
                  onChange={(e) => setForm((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
                  className="w-full rounded-xl border px-3 py-2"
                />
              </div>

              <div>
                <label className="text-xs text-gray-500">Mã phòng ban</label>
                <input
                  value={form.code ?? ""}
                  onChange={(e) => setForm((prev) => (prev ? { ...prev, code: e.target.value } : prev))}
                  className="w-full rounded-xl border px-3 py-2"
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm((prev) => (prev ? { ...prev, isActive: e.target.checked } : prev))}
                />
                <span className="text-sm">Đang hoạt động</span>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button onClick={closeModal} className="px-4 py-2 rounded-full border text-sm">
                  Huỷ
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="px-4 py-2 rounded-full bg-blue-600 text-white text-sm disabled:opacity-60"
                >
                  {saving ? "Đang lưu..." : "Lưu"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DepartmentsPage;
