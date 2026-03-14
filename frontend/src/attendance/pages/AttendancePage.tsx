// src/attendance/pages/AttendancePage.tsx
import React from "react";
import CheckInOutCard from "../CheckInOutCard";
import useAttendance from "../useAttendance";

type TodayStatus = {
  checkInAt: string | null;
  checkOutAt: string | null;
  canCheckIn: boolean;
  canCheckOut: boolean;
};

const AttendancePage: React.FC = () => {
  const { today, loadingToday, errorToday, reloadToday } = useAttendance();

  const todayStatus: TodayStatus | null = (() => {
    if (!today) {
      return {
        checkInAt: null,
        checkOutAt: null,
        canCheckIn: true,
        canCheckOut: false,
      };
    }

    const checkInAt: string | null = today.firstCheckInAt ?? null;
    const checkOutAt: string | null = today.lastCheckOutAt ?? null;

    return {
      checkInAt,
      checkOutAt,
      canCheckIn: !checkInAt,
      canCheckOut: !!checkInAt && !checkOutAt,
    };
  })();

  const formatTime = (value: string | null) => {
    if (!value) return "--:--";
    const dt = new Date(value);
    return dt.toLocaleTimeString("vi-VN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  return (
    <div className="px-8 py-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold mb-1">Chấm công hôm nay</h1>
          <p className="text-sm text-gray-500">
            Check-in / check-out bằng khuôn mặt &amp; GPS.
          </p>
        </div>

        <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-100">
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          Attendance
        </span>
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
        <h2 className="font-semibold text-base mb-3">Trạng thái hôm nay</h2>

        {loadingToday && (
          <p className="text-sm text-gray-500">Đang tải dữ liệu chấm công...</p>
        )}

        {!loadingToday && errorToday && (
          <p className="text-sm text-red-600">{errorToday}</p>
        )}

        {!loadingToday && !errorToday && todayStatus && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3">
            <div className="rounded-xl border border-gray-200 px-4 py-3 bg-sky-50">
              <h3 className="text-xs uppercase tracking-wide text-sky-700 mb-1">
                Giờ check-in
              </h3>
              <div className="text-lg font-semibold text-slate-900">
                {formatTime(todayStatus.checkInAt)}
              </div>
            </div>

            <div className="rounded-xl border border-gray-200 px-4 py-3 bg-rose-50">
              <h3 className="text-xs uppercase tracking-wide text-rose-700 mb-1">
                Giờ check-out
              </h3>
              <div className="text-lg font-semibold text-slate-900">
                {formatTime(todayStatus.checkOutAt)}
              </div>
            </div>
          </div>
        )}
      </div>

      <CheckInOutCard todayStatus={todayStatus} reloadToday={reloadToday} />
    </div>
  );
};

export default AttendancePage;
