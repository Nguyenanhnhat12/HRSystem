// src/dashboard/pages/StaffDashboard.tsx
import React, { useEffect, useMemo, useState } from "react";
import { useAuth } from "../../auth/useAuth";

import profileApi from "../../api/profileApi";
import reportsApi from "../../api/reportsApi";
import type { TimesheetResult } from "../../api/reportsApi";

// ✅ Dữ liệu thật: phòng ban + nhân viên
import departmentsApi from "../../api/departmentsApi";
import employeesApi from "../../api/employeesApi";
import type { DepartmentDto } from "../../api/departmentsApi";
import type { EmployeeDto } from "../../api/employeesApi";

// ✅ Gọi trực tiếp endpoint mới mà không cần tạo file api mới
import apiClient from "../../api/apiClient";

type DeptSlice = {
  key: string; // deptId hoặc "other"
  label: string;
  count: number;
  color: string; // tailwind class bg-...
};

type LeaveRequestDto = {
  id: string;
  employeeId: string;
  leaveTypeId: string;
  fromDate: string;
  toDate: string;
  days: number;
  reason?: string | null;
  status: string;
  approverId?: string | null;
  decisionAt?: string | null;
  note?: string | null;
};

type LeaveTypeDto = {
  id: string;
  name?: string;
  code?: string;
};

// ✅ Manager dashboard today DTO (bạn có thể chỉnh field cho đúng BE)
type ManagerTodayStats = {
  date?: string;
  totalCheckins: number;
  lateCount: number;
};

const StaffDashboard: React.FC = () => {
  const { user } = useAuth();

  // ===== Role detect (chịu được nhiều format roles khác nhau) =====
  const roles = useMemo(() => {
    const u: any = user as any;
    const raw =
      u?.roles ??
      u?.Roles ??
      u?.role ??
      u?.Role ??
      u?.roleName ??
      u?.RoleName ??
      [];
    if (Array.isArray(raw)) return raw.map((x) => String(x));
    if (typeof raw === "string") return [raw];
    return [];
  }, [user]);

  const isManager = useMemo(() => {
    const lower = roles.map((r) => r.toLowerCase());
    return lower.includes("manager") || lower.includes("admin");
  }, [roles]);

  const today = new Date().toLocaleDateString("vi-VN", {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

  // ==== TIMESHEET (dữ liệu thật) ====
  const [timesheet, setTimesheet] = useState<TimesheetResult | null>(null);
  const [tsLoading, setTsLoading] = useState(false);
  const [tsError, setTsError] = useState<string | null>(null);

  // ==== OVERVIEW COUNTS (dữ liệu thật) ====
  const [employeeCount, setEmployeeCount] = useState<number>(0);
  const [leaveTypeCount, setLeaveTypeCount] = useState<number>(0);
  const [pendingLeaveCount, setPendingLeaveCount] = useState<number>(0);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  // ==== EMPLOYEES BY DEPARTMENT (donut dữ liệu thật) ====
  const [deptSlices, setDeptSlices] = useState<DeptSlice[]>([]);
  const [deptTotal, setDeptTotal] = useState<number>(0);
  const [deptLoading, setDeptLoading] = useState(false);
  const [deptError, setDeptError] = useState<string | null>(null);

  // ==== MANAGER STATS TODAY ====
  const [mgrStats, setMgrStats] = useState<ManagerTodayStats | null>(null);
  const [mgrLoading, setMgrLoading] = useState(false);
  const [mgrError, setMgrError] = useState<string | null>(null);

  // Tháng hiện tại dạng YYYY-MM để gửi lên API
  const currentMonthParam = useMemo(() => {
    const now = new Date();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    return `${now.getFullYear()}-${m}`;
  }, []);

  const currentMonthLabel = useMemo(() => {
    try {
      const now = new Date();
      return now.toLocaleDateString("vi-VN", { month: "long", year: "numeric" });
    } catch {
      return currentMonthParam;
    }
  }, [currentMonthParam]);

  // ====== LOAD TIMESHEET (DỮ LIỆU THẬT) ======
  useEffect(() => {
    const fetchTimesheetForDashboard = async () => {
      setTsLoading(true);
      setTsError(null);
      try {
        const emp = await profileApi.getMyProfile();
        const result = await reportsApi.getTimesheet(emp.id, currentMonthParam);
        setTimesheet(result);
      } catch (err: any) {
        console.error("Load dashboard timesheet error", err);
        let msg = "Không tải được dữ liệu chấm công tháng này.";
        if (err?.response?.data?.message) msg = err.response.data.message;
        setTsError(msg);
      } finally {
        setTsLoading(false);
      }
    };

    fetchTimesheetForDashboard();
  }, [currentMonthParam]);

  const summary = timesheet?.summary;

  // ====== LOAD OVERVIEW + DONUT (DỮ LIỆU THẬT) ======
  useEffect(() => {
    const fetchOverviewAndDonut = async () => {
      setOverviewLoading(true);
      setOverviewError(null);

      setDeptLoading(true);
      setDeptError(null);

      try {
        const [depts, emps, leaveTypesRes, pendingLeavesRes] = await Promise.all([
          departmentsApi.getAll() as Promise<DepartmentDto[]>,
          employeesApi.getAll() as Promise<EmployeeDto[]>,
          apiClient.get<LeaveTypeDto[]>("/LeaveTypes"),
          apiClient.get<LeaveRequestDto[]>("/Leaves", { params: { status: "Pending" } }),
        ]);

        // counts
        setEmployeeCount(Array.isArray(emps) ? emps.length : 0);
        setLeaveTypeCount(Array.isArray(leaveTypesRes.data) ? leaveTypesRes.data.length : 0);
        setPendingLeaveCount(Array.isArray(pendingLeavesRes.data) ? pendingLeavesRes.data.length : 0);

        // donut
        const { slices, total } = buildDepartmentDistribution(depts, emps);
        setDeptSlices(slices);
        setDeptTotal(total);
      } catch (err: any) {
        console.error("Load overview/dashboard error", err);
        

        let msg = "Không tải được dữ liệu dashboard.";
        if (err?.response?.data?.message) msg = err.response.data.message;

        setOverviewError(msg);

        setEmployeeCount(0);
        setLeaveTypeCount(0);
        setPendingLeaveCount(0);

        setDeptSlices([]);
        setDeptTotal(0);
        setDeptError(msg);
      } finally {
        setOverviewLoading(false);
        setDeptLoading(false);
      }
    };

    fetchOverviewAndDonut();
  }, []);

  // ====== LOAD MANAGER TODAY STATS (chỉ Manager/Admin) ======
  useEffect(() => {
    const fetchManagerToday = async () => {
      if (!isManager) return;

      setMgrLoading(true);
      setMgrError(null);
      try {
        // ✅ QUAN TRỌNG:
        // Nếu BE bạn đã có endpoint khác, chỉ đổi đúng 1 dòng này.
        // Ví dụ: "/reports/manager-today" hoặc "/reports/summary-today"...
        const res = await apiClient.get<ManagerTodayStats>("/reports/dashboard-today");
        const data = res.data as any;

        // chịu được vài kiểu field
        const totalCheckins =
          Number(data?.totalCheckins ?? data?.total ?? data?.checkinCount ?? 0) || 0;
        const lateCount =
          Number(data?.lateCount ?? data?.late ?? data?.lateCheckins ?? 0) || 0;

        setMgrStats({
          date: data?.date,
          totalCheckins,
          lateCount,
        });
      } catch (err: any) {
        console.error("Load manager today stats error", err);

        // Nếu endpoint chưa có, không làm dashboard bị đỏ/banh UI
        // -> chỉ hiện msg nhẹ cho manager.
        let msg = "Không tải được thống kê hôm nay (Manager).";
        if (err?.response?.status === 404) msg = "Chưa có endpoint thống kê hôm nay trên backend.";
        if (err?.response?.data?.message) msg = err.response.data.message;
        setMgrError(msg);
        setMgrStats(null);
      } finally {
        setMgrLoading(false);
      }
    };

    fetchManagerToday();
  }, [isManager]);

  // donut style (conic-gradient) dựa trên % các slice
  const donutStyle = useMemo(() => {
    if (!deptSlices.length || deptTotal <= 0) return undefined;

    const colors = deptSlices.map((s) => tailwindBgToHex(s.color));
    const counts = deptSlices.map((s) => s.count);

    let acc = 0;
    const stops: string[] = [];
    for (let i = 0; i < counts.length; i++) {
      const pct = (counts[i] / deptTotal) * 100;
      const start = acc;
      const end = acc + pct;
      acc = end;
      stops.push(`${colors[i]} ${start.toFixed(2)}% ${end.toFixed(2)}%`);
    }

    return {
      background: `conic-gradient(${stops.join(", ")})`,
    } as React.CSSProperties;
  }, [deptSlices, deptTotal]);

  // ====== UI ======
  return (
    <div className="space-y-6">
      {/* Thanh welcome */}
      <div className="bg-white rounded-3xl border border-slate-200 px-8 py-5 flex items-center justify-between shadow-md">
        <div>
          <div className="text-[11px] uppercase tracking-[0.16em] text-slate-400 font-semibold">
            Chào mừng trở lại
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900">
            {user?.fullName || user?.email || "Nhân viên"}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Hôm nay là <span className="font-medium">{today}</span>
          </div>
        </div>

        <div className="flex flex-col items-end gap-2 text-xs">
          <div className="inline-flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 px-3 py-1 font-semibold">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Đang hoạt động
            </span>

            {/* Hiển thị role gọn */}
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 text-sky-700 px-3 py-1">
              Vai trò: {roles[0] ?? "Staff"}
            </span>
          </div>
          <div className="text-[11px] text-slate-400">
            HR Attendance & Payroll · Phiên bản demo đồ án
          </div>
        </div>
      </div>

      {/* Manager: 2 card thống kê hôm nay */}
      {isManager && (
        <>
          {mgrError && (
            <div className="rounded-2xl bg-amber-50 border border-amber-100 px-4 py-3 text-sm text-amber-800">
              {mgrError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <SummaryCard
              color="sky"
              title="Số lượt chấm công hôm nay"
              value={mgrLoading ? "..." : String(mgrStats?.totalCheckins ?? 0)}
              pill="Toàn hệ thống"
              pillColor="sky"
              icon="📌"
            />
            <SummaryCard
              color="rose"
              title="Số ca đi trễ hôm nay"
              value={mgrLoading ? "..." : String(mgrStats?.lateCount ?? 0)}
              pill="Cần theo dõi"
              pillColor="amber"
              icon="⏰"
            />
          </div>
        </>
      )}

      {/* Thông báo lỗi overview (nếu có) */}
      {overviewError && (
        <div className="rounded-2xl bg-rose-50 border border-rose-100 px-4 py-3 text-sm text-rose-700">
          {overviewError}
        </div>
      )}

      {/* 4 ô tổng quan (DỮ LIỆU THẬT) */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <SummaryCard
          color="sky"
          title="Nhân viên"
          value={overviewLoading ? "..." : String(employeeCount)}
          pill="Đang hoạt động"
          pillColor="emerald"
          icon="👥"
        />
        <SummaryCard
          color="emerald"
          title="Giấy phép"
          value={overviewLoading ? "..." : String(leaveTypeCount)}
          pill="Loại nghỉ phép"
          pillColor="sky"
          icon="🗂️"
        />
        <SummaryCard
          color="violet"
          title="Nghỉ phép"
          value={overviewLoading ? "..." : String(pendingLeaveCount)}
          pill="Chờ duyệt"
          pillColor="amber"
          icon="📝"
        />
        <SummaryCard
          color="rose"
          title="Cài đặt nhân sự"
          value="HR"
          pill="Cấu hình"
          pillColor="slate"
          icon="⚙️"
        />
      </div>

      {/* 3 ô nhỏ */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <SmallCard
          color="amber"
          title="Ngày lễ"
          description="Xem lịch nghỉ lễ & lịch làm việc điều chỉnh."
        />
        <SmallCard
          color="sky"
          title="Dự án"
          description="2 dự án đang hoạt động · 1 dự án đã hoàn tất."
        />
        <SmallCard
          color="emerald"
          title="Công việc"
          description="Bạn có 4 task hôm nay · 2 task sắp đến hạn."
        />
      </div>

      {/* Biểu đồ + tình trạng chấm công tháng này */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Donut phân bố phòng ban */}
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Nhân viên theo phòng ban
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Phân bố nhân sự hiện tại trong công ty
              </p>
            </div>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-50 text-slate-500 border border-slate-200">
              {deptLoading ? "Đang tải..." : deptError ? "Lỗi" : "Dữ liệu thật"}
            </span>
          </div>

          {deptError && !deptLoading && (
            <div className="mb-3 rounded-2xl bg-rose-50 border border-rose-100 px-3 py-2 text-[11px] text-rose-700">
              {deptError}
            </div>
          )}

          {!deptError && deptLoading && (
            <div className="mb-3 rounded-2xl bg-slate-50 border border-slate-100 px-3 py-2 text-[11px] text-slate-500">
              Đang tải phân bố nhân sự theo phòng ban...
            </div>
          )}

          <div className="flex items-center gap-6 mt-2">
            {/* Donut */}
            <div className="relative h-32 w-32 mx-auto">
              <div className="absolute inset-0 rounded-full" style={donutStyle} />
              <div className="absolute inset-8 rounded-full bg-white" />
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="text-center">
                  <div className="text-xs text-slate-500">Tổng</div>
                  <div className="text-lg font-bold text-slate-900">{deptTotal}</div>
                </div>
              </div>
            </div>

            {/* Legend */}
            <div className="flex-1 space-y-2 text-xs">
              {deptSlices.length === 0 && !deptLoading && !deptError ? (
                <div className="text-sm text-slate-500">
                  Chưa có dữ liệu phòng ban / nhân viên.
                </div>
              ) : (
                deptSlices.map((s) => (
                  <Legend key={s.key} color={s.color} label={s.label} value={`${s.count} nhân viên`} />
                ))
              )}
            </div>
          </div>
        </div>

        {/* Tình trạng chấm công tháng này */}
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Tình trạng chấm công tháng này
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Tổng hợp Work · Late · Early · OT · Nghỉ phép
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Kỳ: {currentMonthLabel}
              </p>
            </div>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-50 text-slate-500 border border-slate-200">
              Dữ liệu thật
            </span>
          </div>

          {tsLoading && (
            <div className="mb-3 rounded-2xl bg-slate-50 border border-slate-100 px-3 py-2 text-[11px] text-slate-500">
              Đang tải dữ liệu chấm công tháng này...
            </div>
          )}

          {tsError && !tsLoading && (
            <div className="mb-3 rounded-2xl bg-rose-50 border border-rose-100 px-3 py-2 text-[11px] text-rose-700">
              {tsError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 text-xs mt-3">
            <AttendanceStat
              label="Giờ làm (Work)"
              value={minutesToHourText(summary?.totalWorkMinutes)}
              color="text-emerald-600"
            />
            <AttendanceStat
              label="OT có hưởng lương"
              value={minutesToHourText(summary?.totalOtMinutes)}
              color="text-indigo-600"
            />
            <AttendanceStat
              label="Đi trễ (Late)"
              value={minutesToHourText(summary?.totalLateMinutes)}
              color="text-amber-600"
            />
            <AttendanceStat
              label="Về sớm (Early)"
              value={minutesToHourText(summary?.totalEarlyMinutes)}
              color="text-rose-600"
            />
            <AttendanceStat
              label="Nghỉ phép có lương"
              value={`${summary?.totalLeavePaidDays ?? 0} ngày`}
              color="text-slate-700"
            />
            <AttendanceStat
              label="Nghỉ không lương"
              value={`${summary?.totalLeaveUnpaidDays ?? 0} ngày`}
              color="text-slate-700"
            />
          </div>

          <div className="mt-4 h-20 rounded-2xl bg-slate-50 flex items-end overflow-hidden">
            <div className="flex-1 flex items-end justify-around px-3 pb-2">
              <Bar height={barHeight(summary?.totalWorkMinutes)} color="bg-emerald-400" />
              <Bar height={barHeight(summary?.totalOtMinutes)} color="bg-indigo-400" />
              <Bar height={barHeight(summary?.totalLateMinutes)} color="bg-amber-400" />
              <Bar height={barHeight(summary?.totalEarlyMinutes)} color="bg-rose-400" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ================== LOGIC GROUP DATA ================== */

function buildDepartmentDistribution(
  departments: DepartmentDto[],
  employees: EmployeeDto[]
): { slices: DeptSlice[]; total: number } {
  const deptNameById = new Map<string, string>();
  for (const d of departments) {
    deptNameById.set(d.id, d.name);
  }

  const counts = new Map<string, number>();
  let total = 0;

  for (const e of employees) {
    const deptId = (e as any).departmentId ?? "";
    if (!deptId) continue;

    total += 1;
    counts.set(deptId, (counts.get(deptId) ?? 0) + 1);
  }

  const items = Array.from(counts.entries()).map(([deptId, count]) => ({
    deptId,
    label: deptNameById.get(deptId) ?? "Khác",
    count,
  }));

  items.sort((a, b) => b.count - a.count);

  const top = items.slice(0, 3);
  const rest = items.slice(3);

  const palette = ["bg-emerald-400", "bg-sky-400", "bg-rose-400"] as const;

  const slices: DeptSlice[] = top.map((x, idx) => ({
    key: x.deptId,
    label: x.label,
    count: x.count,
    color: palette[idx] ?? "bg-slate-300",
  }));

  const otherCount = rest.reduce((sum, x) => sum + x.count, 0);
  if (otherCount > 0) {
    slices.push({
      key: "other",
      label: "Khác",
      count: otherCount,
      color: "bg-slate-300",
    });
  }

  if (total === 0) return { slices: [], total: 0 };
  return { slices, total };
}

function tailwindBgToHex(bg: string): string {
  switch (bg) {
    case "bg-emerald-400":
      return "#34d399";
    case "bg-sky-400":
      return "#38bdf8";
    case "bg-rose-400":
      return "#fb7185";
    case "bg-slate-300":
      return "#cbd5e1";
    default:
      return "#cbd5e1";
  }
}

/* ================== UI COMPONENTS ================== */

interface SummaryCardProps {
  color: "sky" | "emerald" | "violet" | "rose";
  title: string;
  value: string;
  pill: string;
  pillColor: "emerald" | "amber" | "sky" | "slate";
  icon?: string;
}

const SummaryCard: React.FC<SummaryCardProps> = ({
  color,
  title,
  value,
  pill,
  pillColor,
  icon,
}) => {
  const topBar =
    color === "emerald"
      ? "bg-emerald-500"
      : color === "sky"
      ? "bg-sky-500"
      : color === "violet"
      ? "bg-violet-500"
      : "bg-rose-500";

  const iconBox =
    color === "emerald"
      ? "bg-emerald-50 text-emerald-700"
      : color === "sky"
      ? "bg-sky-50 text-sky-700"
      : color === "violet"
      ? "bg-violet-50 text-violet-700"
      : "bg-rose-50 text-rose-700";

  const pillCls =
    pillColor === "emerald"
      ? "bg-emerald-50 text-emerald-700"
      : pillColor === "amber"
      ? "bg-amber-50 text-amber-700"
      : pillColor === "sky"
      ? "bg-sky-50 text-sky-700"
      : "bg-slate-100 text-slate-700";

  return (
    <div className="relative overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm hover:shadow-md transition">
      <div className={`absolute inset-x-0 top-0 h-1 ${topBar}`} />

      <div className="p-5 flex items-center justify-between">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            {title}
          </div>

          <div className="mt-1 text-2xl font-bold text-slate-900">{value}</div>

          <span className={`inline-flex mt-2 text-[11px] px-2.5 py-0.5 rounded-full font-medium ${pillCls}`}>
            {pill}
          </span>
        </div>

        <div className={`h-11 w-11 rounded-2xl flex items-center justify-center text-lg shadow-sm ${iconBox}`}>
          <span className="select-none">{icon || "✨"}</span>
        </div>
      </div>
    </div>
  );
};

interface SmallCardProps {
  color: "amber" | "sky" | "emerald";
  title: string;
  description: string;
}

const smallColorMap: Record<SmallCardProps["color"], string> = {
  amber: "bg-amber-500",
  sky: "bg-sky-500",
  emerald: "bg-emerald-500",
};

const SmallCard: React.FC<SmallCardProps> = ({ color, title, description }) => {
  return (
    <div className="rounded-3xl border border-slate-200 bg-white shadow-sm p-4 flex items-start gap-3">
      <div
        className={`${smallColorMap[color]} h-10 w-10 rounded-2xl flex items-center justify-center text-white text-lg shadow-md`}
      >
        ✦
      </div>
      <div>
        <div className="text-sm font-semibold text-slate-900">{title}</div>
        <p className="text-xs text-slate-500 mt-1 leading-snug">{description}</p>
      </div>
    </div>
  );
};

interface LegendProps {
  color: string;
  label: string;
  value: string;
}

const Legend: React.FC<LegendProps> = ({ color, label, value }) => {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <span className={`h-2.5 w-2.5 rounded-full ${color}`} />
        <span className="text-slate-600">{label}</span>
      </div>
      <span className="text-slate-500">{value}</span>
    </div>
  );
};

interface AttendanceStatProps {
  label: string;
  value: string;
  color?: string;
}

const AttendanceStat: React.FC<AttendanceStatProps> = ({ label, value, color }) => {
  return (
    <div className="rounded-2xl bg-slate-50 px-3 py-2">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className={`text-sm font-semibold ${color ?? "text-slate-800"}`}>{value}</div>
    </div>
  );
};

interface BarProps {
  height: string;
  color: string;
}

const Bar: React.FC<BarProps> = ({ height, color }) => {
  return <div className={`w-4 rounded-t-full ${height} ${color} shadow-sm`} />;
};

// ===== Helpers =====
function minutesToHourText(value?: number | null): string {
  if (!value || value <= 0) return "0h";
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  if (!minutes) return `${hours}h`;
  return `${hours}h ${minutes}p`;
}

function barHeight(value?: number | null): string {
  if (!value || value <= 0) return "h-1";
  const hours = value / 60;
  if (hours >= 10) return "h-16";
  if (hours >= 8) return "h-14";
  if (hours >= 6) return "h-12";
  if (hours >= 4) return "h-10";
  if (hours >= 2) return "h-8";
  return "h-6";
}

export default StaffDashboard;
