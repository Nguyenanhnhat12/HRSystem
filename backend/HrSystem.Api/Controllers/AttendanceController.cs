using System.Security.Claims;
using System.Text.Json;
using HrSystem.Api.Contracts.Attendance;
using HrSystem.Domain.Entities;
using HrSystem.Infrastructure.Data;
using HrSystem.Infrastructure.Identity;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace HrSystem.Api.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize(Roles = "Staff,Manager,Admin")]
    [Produces("application/json")]
    public class AttendanceController : ControllerBase
    {
        private readonly HrDbContext _db;
        private readonly UserManager<ApplicationUser> _userManager;

        // Cosine similarity threshold
        private const double FACE_THRESHOLD = 0.60;

        // ✅ VN timezone (Windows + Linux fallback)
        private static readonly TimeZoneInfo VnTz = GetVnTimeZone();

        public AttendanceController(HrDbContext db, UserManager<ApplicationUser> userManager)
        {
            _db = db;
            _userManager = userManager;
        }

        #region Helpers

        private string? CurrentEmail() =>
            User.FindFirstValue(ClaimTypes.Email)
            ?? User.Identity?.Name
            ?? User.FindFirstValue(ClaimTypes.NameIdentifier);

        private async Task<Employee?> GetCurrentEmployeeAsync()
        {
            var email = CurrentEmail();
            if (string.IsNullOrWhiteSpace(email)) return null;
            return await _db.Employees.FirstOrDefaultAsync(e => e.Email == email);
        }

        private static TimeZoneInfo GetVnTimeZone()
        {
            // Windows
            try { return TimeZoneInfo.FindSystemTimeZoneById("SE Asia Standard Time"); }
            catch { }

            // Linux/Docker
            try { return TimeZoneInfo.FindSystemTimeZoneById("Asia/Ho_Chi_Minh"); }
            catch { }

            return TimeZoneInfo.Utc;
        }

        // ✅ “Giờ VN hiện tại”
        private static DateTime NowVn()
        {
            var utc = DateTime.UtcNow;
            return TimeZoneInfo.ConvertTimeFromUtc(utc, VnTz);
        }

        // ✅ “Ngày VN hôm nay” (00:00 theo VN)
        private static DateTime TodayVnDate()
        {
            return NowVn().Date; // DateTime kind unspecified - OK vì ta dùng như "date-only"
        }

        // ✅ Tính công dựa theo ngày VN (không còn dùng dayUtc)
        private static void RecalcBasicTimes(AttendanceRecord r, Shift shift, DateTime dayVn)
        {
            r.WorkMinutes = r.LateMinutes = r.EarlyMinutes = r.OtMinutes = 0;

            if (!r.CheckIn.HasValue || !r.CheckOut.HasValue) return;

            r.WorkMinutes = (int)(r.CheckOut.Value - r.CheckIn.Value).TotalMinutes;

            // dayVn là 00:00 VN
            var start = dayVn.Add(shift.StartTime);
            var end = dayVn.Add(shift.EndTime);

            // Nếu ca qua đêm (EndTime < StartTime), đẩy end sang ngày hôm sau
            if (shift.EndTime < shift.StartTime)
                end = end.AddDays(1);

            var grace = TimeSpan.FromMinutes(shift.GraceMinutes);

            if (r.CheckIn.Value > start + grace)
                r.LateMinutes = (int)(r.CheckIn.Value - start).TotalMinutes;

            if (r.CheckOut.Value < end - grace)
                r.EarlyMinutes = (int)(end - r.CheckOut.Value).TotalMinutes;

            var shiftMinutes = (int)(end - start).TotalMinutes;
            if (r.WorkMinutes > shiftMinutes)
                r.OtMinutes = r.WorkMinutes - shiftMinutes;
        }

        // ✅ Holiday cũng check theo ngày VN
        private Task<bool> IsTodayHolidayAsync(DateTime dayVn)
            => _db.Holidays.AnyAsync(h => h.Date == dayVn);

        private static float[] Normalize(float[] emb)
        {
            if (emb == null || emb.Length == 0) return Array.Empty<float>();
            double sumSq = 0;
            for (int i = 0; i < emb.Length; i++) sumSq += emb[i] * emb[i];
            var norm = Math.Sqrt(sumSq);
            if (norm <= 0) return Array.Empty<float>();
            var outArr = new float[emb.Length];
            for (int i = 0; i < emb.Length; i++) outArr[i] = (float)(emb[i] / norm);
            return outArr;
        }

        private static double CosineSimilarity(IReadOnlyList<float> a, IReadOnlyList<float> b)
        {
            if (a.Count != b.Count || a.Count == 0) return double.NaN;
            double dot = 0, na = 0, nb = 0;
            for (int i = 0; i < a.Count; i++)
            {
                var x = a[i]; var y = b[i];
                dot += x * y; na += x * x; nb += y * y;
            }
            if (na == 0 || nb == 0) return double.NaN;
            return dot / (Math.Sqrt(na) * Math.Sqrt(nb));
        }

        private Task<OfficeLocation?> GetActiveOfficeAsync()
        {
            return _db.OfficeLocations
                .Where(o => o.IsActive)
                .OrderByDescending(o => o.UpdatedAt ?? o.CreatedAt)
                .FirstOrDefaultAsync();
        }

        private static double DistanceInMeters(double lat1, double lon1, double lat2, double lon2)
        {
            const double R = 6371000d;
            double ToRad(double deg) => deg * Math.PI / 180d;

            var dLat = ToRad(lat2 - lat1);
            var dLon = ToRad(lon2 - lon1);

            var a =
                Math.Sin(dLat / 2) * Math.Sin(dLat / 2) +
                Math.Cos(ToRad(lat1)) * Math.Cos(ToRad(lat2)) *
                Math.Sin(dLon / 2) * Math.Sin(dLon / 2);

            var c = 2 * Math.Atan2(Math.Sqrt(a), Math.Sqrt(1 - a));
            return R * c;
        }

        private async Task<(bool ok, string? message, double similarity)> VerifyFaceAndGpsAsync(Employee emp, FaceCheckInRequest dto)
        {
            if (dto.Embedding == null || dto.Embedding.Length == 0)
                return (false, "Embedding trống.", 0);

            if (dto.Embedding.Length < 64 || dto.Embedding.Length > 1024)
                return (false, $"Embedding length không hợp lệ ({dto.Embedding.Length}).", 0);

            if (string.IsNullOrWhiteSpace(emp.FaceEmbedding))
                return (false, "Bạn chưa đăng ký khuôn mặt ở Profile.", 0);

            float[]? baseEmb;
            try { baseEmb = JsonSerializer.Deserialize<float[]>(emp.FaceEmbedding); }
            catch { return (false, "Baseline embedding không hợp lệ.", 0); }

            if (baseEmb == null || baseEmb.Length == 0)
                return (false, "Baseline embedding rỗng.", 0);

            if (baseEmb.Length != dto.Embedding.Length)
                return (false, $"Embedding length không khớp (base={baseEmb.Length}, current={dto.Embedding.Length}).", 0);

            var baseN = Normalize(baseEmb);
            var curN = Normalize(dto.Embedding);

            if (baseN.Length == 0 || curN.Length == 0)
                return (false, "Embedding normalize thất bại.", 0);

            var similarity = CosineSimilarity(baseN, curN);
            if (double.IsNaN(similarity) || similarity < FACE_THRESHOLD)
                return (false, $"Xác thực khuôn mặt thất bại (similarity={similarity:F2} < {FACE_THRESHOLD}).", similarity);

            // GPS check theo OfficeLocation
            var office = await GetActiveOfficeAsync();
            if (office != null)
            {
                if (dto.Latitude == null || dto.Longitude == null)
                    return (false, "Không có toạ độ GPS để kiểm tra vị trí.", similarity);

                var distance = DistanceInMeters(dto.Latitude.Value, dto.Longitude.Value, office.Latitude, office.Longitude);
                if (distance > office.RadiusMeters)
                {
                    return (false,
                        $"Bạn đang ở ngoài phạm vi chấm công (khoảng cách ~{distance:F0} m, bán kính cho phép {office.RadiusMeters:F0} m).",
                        similarity);
                }
            }

            return (true, null, similarity);
        }

        #endregion

        [HttpPost("check-in")]
        public async Task<IActionResult> CheckIn([FromBody] CheckInRequest? dto)
        {
            var emp = await GetCurrentEmployeeAsync();
            if (emp == null)
                return Unauthorized(new { message = "Không xác thực được nhân viên hiện tại." });

            Shift? shift = null;

            if (dto != null && dto.ShiftId != Guid.Empty)
            {
                shift = await _db.Shifts.FindAsync(dto.ShiftId);
                if (shift == null)
                    return BadRequest(new { message = "Shift không tồn tại." });
            }
            else
            {
                shift = await _db.Shifts.OrderBy(s => s.StartTime).FirstOrDefaultAsync();
                if (shift == null)
                    return BadRequest(new { message = "Chưa cấu hình ca làm việc." });
            }

            var nowVn = NowVn();
            var todayVn = nowVn.Date;

            var exists = await _db.AttendanceRecords.AnyAsync(x =>
                x.EmployeeId == emp.Id && x.Date == todayVn && x.ShiftId == shift.Id);

            if (exists)
                return BadRequest(new { message = "Bạn đã check-in ca này hôm nay." });

            var rec = new AttendanceRecord
            {
                EmployeeId = emp.Id,
                ShiftId = shift.Id,
                Date = todayVn,
                CheckIn = nowVn,
                IsHoliday = await IsTodayHolidayAsync(todayVn),
                Status = "Pending",
                Note = null
            };

            _db.AttendanceRecords.Add(rec);
            await _db.SaveChangesAsync();

            return Ok(new { message = "Check-in thành công", rec.Id });
        }

        // =============== POST /api/attendance/check-in/face =================
        [HttpPost("check-in/face")]
        public async Task<IActionResult> CheckInWithFace([FromBody] FaceCheckInRequest dto)
        {
            var emp = await GetCurrentEmployeeAsync();
            if (emp == null)
                return Unauthorized(new { message = "Không xác thực được nhân viên hiện tại." });

            var verify = await VerifyFaceAndGpsAsync(emp, dto);
            if (!verify.ok)
                return BadRequest(new { message = verify.message, similarity = verify.similarity });

            Shift? shift = null;

            if (dto.ShiftId.HasValue && dto.ShiftId.Value != Guid.Empty)
            {
                shift = await _db.Shifts.FindAsync(dto.ShiftId.Value);
                if (shift == null)
                    return BadRequest(new { message = "Shift không tồn tại." });
            }
            else
            {
                shift = await _db.Shifts.OrderBy(s => s.StartTime).FirstOrDefaultAsync();
                if (shift == null)
                    return BadRequest(new { message = "Chưa cấu hình ca làm việc." });
            }

            var nowVn = NowVn();
            var todayVn = nowVn.Date;

            var exists = await _db.AttendanceRecords.AnyAsync(x =>
                x.EmployeeId == emp.Id && x.Date == todayVn && x.ShiftId == shift.Id);

            if (exists)
                return BadRequest(new { message = "Bạn đã check-in ca này hôm nay." });

            var rec = new AttendanceRecord
            {
                EmployeeId = emp.Id,
                ShiftId = shift.Id,
                Date = todayVn,
                CheckIn = nowVn,
                IsHoliday = await IsTodayHolidayAsync(todayVn),
                Status = "Pending",
                Note = $"Face check-in, sim={verify.similarity:F2}"
            };

            _db.AttendanceRecords.Add(rec);
            await _db.SaveChangesAsync();

            return Ok(new { message = "Check-in thành công", rec.Id, similarity = verify.similarity });
        }

        // =============== POST /api/attendance/check-out =================
        [HttpPost("check-out")]
        public async Task<IActionResult> CheckOut([FromBody] CheckOutRequest? dto)
        {
            var emp = await GetCurrentEmployeeAsync();
            if (emp == null)
                return Unauthorized(new { message = "Không xác thực được nhân viên hiện tại." });

            var nowVn = NowVn();
            var todayVn = nowVn.Date;

            AttendanceRecord? rec = null;
            Shift? shift = null;

            if (dto != null && dto.ShiftId != Guid.Empty)
            {
                shift = await _db.Shifts.FindAsync(dto.ShiftId);
                if (shift == null)
                    return BadRequest(new { message = "Shift không tồn tại." });

                rec = await _db.AttendanceRecords.FirstOrDefaultAsync(x =>
                    x.EmployeeId == emp.Id && x.Date == todayVn && x.ShiftId == dto.ShiftId);
            }
            else
            {
                rec = await _db.AttendanceRecords
                    .Where(x => x.EmployeeId == emp.Id && x.Date == todayVn && x.CheckOut == null)
                    .OrderByDescending(x => x.CheckIn)
                    .FirstOrDefaultAsync();

                if (rec != null)
                    shift = await _db.Shifts.FindAsync(rec.ShiftId);
            }

            if (rec == null)
                return BadRequest(new { message = "Bạn chưa check-in ca này." });

            if (rec.CheckOut != null)
                return BadRequest(new { message = "Đã check-out rồi." });

            if (shift == null)
                return BadRequest(new { message = "Không xác định được ca làm để tính giờ." });

            rec.CheckOut = nowVn;
            rec.IsHoliday = await IsTodayHolidayAsync(todayVn);
            RecalcBasicTimes(rec, shift, todayVn);

            if (string.IsNullOrEmpty(rec.Status) || rec.Status == "Pending")
                rec.Status = "Pending";

            await _db.SaveChangesAsync();
            return Ok(new { message = "Check-out thành công", rec });
        }

        // =============== POST /api/attendance/check-out/face =================
        [HttpPost("check-out/face")]
        public async Task<IActionResult> CheckOutWithFace([FromBody] FaceCheckInRequest dto)
        {
            var emp = await GetCurrentEmployeeAsync();
            if (emp == null)
                return Unauthorized(new { message = "Không xác thực được nhân viên hiện tại." });

            var verify = await VerifyFaceAndGpsAsync(emp, dto);
            if (!verify.ok)
                return BadRequest(new { message = verify.message, similarity = verify.similarity });

            var nowVn = NowVn();
            var todayVn = nowVn.Date;

            AttendanceRecord? rec = null;
            Shift? shift = null;

            if (dto.ShiftId.HasValue && dto.ShiftId.Value != Guid.Empty)
            {
                shift = await _db.Shifts.FindAsync(dto.ShiftId.Value);
                if (shift == null)
                    return BadRequest(new { message = "Shift không tồn tại." });

                rec = await _db.AttendanceRecords.FirstOrDefaultAsync(x =>
                    x.EmployeeId == emp.Id && x.Date == todayVn && x.ShiftId == dto.ShiftId.Value);
            }
            else
            {
                rec = await _db.AttendanceRecords
                    .Where(x => x.EmployeeId == emp.Id && x.Date == todayVn && x.CheckIn != null && x.CheckOut == null)
                    .OrderByDescending(x => x.CheckIn)
                    .FirstOrDefaultAsync();

                if (rec != null)
                    shift = await _db.Shifts.FindAsync(rec.ShiftId);
            }

            if (rec == null)
                return BadRequest(new { message = "Bạn chưa check-in (hoặc đã check-out) hôm nay." });

            if (shift == null)
                return BadRequest(new { message = "Không xác định được ca làm để tính giờ." });

            rec.CheckOut = nowVn;
            rec.IsHoliday = await IsTodayHolidayAsync(todayVn);
            RecalcBasicTimes(rec, shift, todayVn);
            rec.Note = string.IsNullOrWhiteSpace(rec.Note)
                ? $"Face check-out, sim={verify.similarity:F2}"
                : $"{rec.Note} | Face check-out, sim={verify.similarity:F2}";

            await _db.SaveChangesAsync();

            return Ok(new { message = "Check-out thành công", rec.Id, similarity = verify.similarity });
        }

        [HttpGet("today")]
        public async Task<IActionResult> GetToday()
        {
            var emp = await GetCurrentEmployeeAsync();
            if (emp == null) return Unauthorized();

            var todayVn = TodayVnDate();

            var records = await _db.AttendanceRecords
                .Where(r => r.EmployeeId == emp.Id && r.Date == todayVn)
                .OrderBy(r => r.CheckIn)
                .ToListAsync();

            if (!records.Any())
            {
                return Ok(new TodayAttendanceDto
                {
                    HasRecord = false,
                    ShiftId = null,
                    ShiftName = null,
                    FirstCheckInAt = null,
                    LastCheckOutAt = null,
                    Status = null
                });
            }

            var first = records.First();
            var last = records.Last();
            var shift = await _db.Shifts.FindAsync(first.ShiftId);

            var dto = new TodayAttendanceDto
            {
                HasRecord = true,
                ShiftId = first.ShiftId,
                ShiftName = shift?.Name,
                FirstCheckInAt = first.CheckIn,
                LastCheckOutAt = last.CheckOut,
                Status = last.Status
            };

            return Ok(dto);
        }

        // (phần Admin/Manager GetAll + Approve/Reject/Fix giữ nguyên như file bạn đang có)
        // Nếu bạn muốn mình gộp full phần đó vào luôn, gửi file đầy đủ phần còn lại là mình merge y nguyên.
    }
}
