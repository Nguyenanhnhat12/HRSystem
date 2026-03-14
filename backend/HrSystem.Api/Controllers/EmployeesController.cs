using System.Security.Claims;
using System.Text.Json;
using HrSystem.Domain.Entities;
using HrSystem.Infrastructure.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace HrSystem.Api.Controllers.Catalog
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize(Roles = "Staff,Manager,Admin")]
    public class EmployeesController : ControllerBase
    {
        private readonly HrDbContext _db;

        public EmployeesController(HrDbContext db)
        {
            _db = db;
        }

        // =====================================================================
        // Helpers
        // =====================================================================

        private string? CurrentEmail()
        {
            var email = User.FindFirstValue(ClaimTypes.Email);
            if (!string.IsNullOrWhiteSpace(email))
                return email;

            var name = User.Identity?.Name;
            if (!string.IsNullOrWhiteSpace(name))
                return name;

            return null;
        }

        private static string NewCode(int next) => $"E{next:0000}";

        private async Task<(Guid deptId, Guid posId)?> GetDefaultDeptPosAsync()
        {
            var dept = await _db.Departments.OrderBy(x => x.Name).FirstOrDefaultAsync();
            var pos = await _db.Positions.OrderBy(x => x.Name).FirstOrDefaultAsync();

            if (dept == null || pos == null) return null;
            return (dept.Id, pos.Id);
        }

        /// <summary>
        /// Đảm bảo luôn có 1 bản ghi Employee cho user hiện tại.
        /// Nếu chưa có thì tự tạo mới dựa trên Claims.
        /// </summary>
        private async Task<Employee?> EnsureEmployeeForCurrentUserAsync()
        {
            var email = CurrentEmail();
            if (string.IsNullOrWhiteSpace(email))
                return null;

            var emp = await _db.Employees
                .Include(e => e.Department)
                .Include(e => e.Position)
                .FirstOrDefaultAsync(e => e.Email == email);

            if (emp != null)
                return emp;

            // Nếu chưa có -> cần Department/Position mặc định
            var defaults = await GetDefaultDeptPosAsync();
            if (defaults == null)
            {
                // Tránh tạo Employee thiếu FK bắt buộc
                throw new InvalidOperationException("Chưa cấu hình Department/Position. Vui lòng seed dữ liệu danh mục trước.");
            }

            var fullName =
                User.FindFirstValue(ClaimTypes.Name) ??
                User.FindFirstValue("fullName") ??
                email;

            var phone =
                User.FindFirstValue(ClaimTypes.MobilePhone) ??
                User.FindFirstValue("phone_number");

            var nextNo = await _db.Employees.CountAsync() + 1;

            emp = new Employee
            {
                Id = Guid.NewGuid(),
                Code = NewCode(nextNo),
                Email = email,
                FullName = fullName,
                Phone = phone,
                JoinDate = DateTime.UtcNow,
                IsActive = true,
                DepartmentId = defaults.Value.deptId,
                PositionId = defaults.Value.posId
            };

            _db.Employees.Add(emp);
            await _db.SaveChangesAsync();

            return await _db.Employees
                .Include(e => e.Department)
                .Include(e => e.Position)
                .FirstOrDefaultAsync(e => e.Id == emp.Id);
        }

        private static float[] NormalizeEmbedding(float[] emb)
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

        private static float[] AverageEmbeddings(IReadOnlyList<float[]> list)
        {
            if (list == null || list.Count == 0) return Array.Empty<float>();
            var len = list[0].Length;
            if (len == 0) return Array.Empty<float>();

            // đảm bảo cùng length
            if (list.Any(x => x.Length != len)) return Array.Empty<float>();

            var sum = new double[len];
            foreach (var emb in list)
            {
                for (int i = 0; i < len; i++) sum[i] += emb[i];
            }

            var avg = new float[len];
            for (int i = 0; i < len; i++) avg[i] = (float)(sum[i] / list.Count);

            // normalize để so khớp cosine ổn định hơn
            return NormalizeEmbedding(avg);
        }

        // =====================================================================
        // GET /api/Employees/me
        // =====================================================================

        [HttpGet("me")]
        public async Task<IActionResult> GetMe()
        {
            try
            {
                var emp = await EnsureEmployeeForCurrentUserAsync();
                if (emp == null)
                    return NotFound(new { message = "Không tìm thấy nhân viên cho tài khoản hiện tại." });

                return Ok(new
                {
                    emp.Id,
                    emp.FullName,
                    emp.Email,
                    emp.Phone,
                    DepartmentId = emp.DepartmentId,
                    PositionId = emp.PositionId,
                    DepartmentName = emp.Department?.Name,
                    PositionName = emp.Position?.Name,
                    emp.FaceProfileUrl,
                    HasFaceEmbedding = !string.IsNullOrEmpty(emp.FaceEmbedding)
                });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        // =====================================================================
        // PUT /api/Employees/me
        // =====================================================================

        public class UpdateMeDto
        {
            public string FullName { get; set; } = default!;
            public string? Phone { get; set; }
        }

        [HttpPut("me")]
        public async Task<IActionResult> PutMe([FromBody] UpdateMeDto dto)
        {
            try
            {
                var emp = await EnsureEmployeeForCurrentUserAsync();
                if (emp == null)
                    return NotFound(new { message = "Không tìm thấy nhân viên cho tài khoản hiện tại." });

                if (string.IsNullOrWhiteSpace(dto.FullName))
                    return BadRequest(new { message = "FullName là bắt buộc." });

                emp.FullName = dto.FullName.Trim();
                emp.Phone = dto.Phone?.Trim();

                await _db.SaveChangesAsync();
                return NoContent();
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        // =====================================================================
        // POST /api/Employees/me/face — upload ảnh khuôn mặt (avatar)
        // =====================================================================

        [HttpPost("me/face")]
        [RequestSizeLimit(10_000_000)]
        public async Task<IActionResult> UploadMyFace(IFormFile photo, [FromServices] IWebHostEnvironment env)
        {
            if (photo == null || photo.Length == 0)
                return BadRequest(new { message = "Chưa chọn ảnh." });

            Employee? emp;
            try
            {
                emp = await EnsureEmployeeForCurrentUserAsync();
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }

            if (emp == null)
                return NotFound(new { message = "Không tìm thấy nhân viên hiện tại." });

            var allow = new[] { "image/jpeg", "image/png", "image/webp" };
            if (!allow.Contains(photo.ContentType))
                return BadRequest(new { message = "Chỉ chấp nhận JPEG/PNG/WebP." });

            var webRoot = env.WebRootPath ?? Path.Combine(env.ContentRootPath, "wwwroot");
            var facesDir = Path.Combine(webRoot, "uploads", "faces");
            Directory.CreateDirectory(facesDir);

            var ext = Path.GetExtension(photo.FileName);
            if (string.IsNullOrWhiteSpace(ext)) ext = ".jpg";

            var fileName = $"{emp.Id:N}-{DateTime.UtcNow.Ticks}{ext}";
            var absPath = Path.Combine(facesDir, fileName);

            using (var stream = System.IO.File.Create(absPath))
                await photo.CopyToAsync(stream);

            var publicUrl = $"/uploads/faces/{fileName}";
            emp.FaceProfileUrl = publicUrl;

            await _db.SaveChangesAsync();

            return Ok(new { url = publicUrl });
        }

        // =====================================================================
        // POST /api/Employees/me/face-embedding — ENROLL (lưu embedding)
        // =====================================================================

        public class FaceEmbeddingDto
        {
            /// <summary>
            /// 1 embedding (128 số) từ face-api.js
            /// </summary>
            public float[]? Embedding { get; set; }

            /// <summary>
            /// (optional) nhiều embedding để lấy trung bình (khuyến khích 3-5 cái)
            /// </summary>
            public List<float[]>? Embeddings { get; set; }
        }

        [HttpPost("me/face-embedding")]
        public async Task<IActionResult> SaveMyFaceEmbedding([FromBody] FaceEmbeddingDto dto)
        {
            // gom dữ liệu
            var list = new List<float[]>();

            if (dto.Embeddings != null && dto.Embeddings.Count > 0)
            {
                list.AddRange(dto.Embeddings.Where(x => x != null && x.Length > 0));
            }

            if (dto.Embedding != null && dto.Embedding.Length > 0)
                list.Add(dto.Embedding);

            if (list.Count == 0)
                return BadRequest(new { message = "Embedding trống." });

            // validate length
            var len = list[0].Length;
            if (len < 64 || len > 1024)
                return BadRequest(new { message = $"Embedding length không hợp lệ ({len})." });

            if (list.Any(x => x.Length != len))
                return BadRequest(new { message = "Các embedding phải có cùng số phần tử." });

            float[] template = AverageEmbeddings(list);
            if (template.Length == 0)
                return BadRequest(new { message = "Không tạo được face template từ embedding." });

            Employee? emp;
            try
            {
                emp = await EnsureEmployeeForCurrentUserAsync();
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }

            if (emp == null)
                return NotFound(new { message = "Không tìm thấy nhân viên hiện tại." });

            emp.FaceEmbedding = JsonSerializer.Serialize(template);
            await _db.SaveChangesAsync();

            return Ok(new { message = "Đã lưu face embedding (template)." });
        }

        // =====================================================================
        // CRUD chung cho Manager/Admin
        // =====================================================================

        [HttpGet]
        public async Task<IActionResult> GetAll([FromQuery] string? q)
        {
            var query = _db.Employees
                .Include(e => e.Department)
                .Include(e => e.Position)
                .AsQueryable();

            if (!string.IsNullOrWhiteSpace(q))
            {
                query = query.Where(x =>
                    x.FullName.Contains(q) ||
                    (x.Email != null && x.Email.Contains(q)));
            }

            var data = await query
                .OrderBy(x => x.FullName)
                .ToListAsync();

            return Ok(data);
        }

        [HttpGet("{id:guid}")]
        public async Task<IActionResult> Get(Guid id)
        {
            var e = await _db.Employees
                .Include(x => x.Department)
                .Include(x => x.Position)
                .FirstOrDefaultAsync(x => x.Id == id);

            if (e == null) return NotFound();
            return Ok(e);
        }

        public class UpdatePayrollSettingsDto
        {
            public decimal? BaseSalary { get; set; }
            public decimal? Allowance { get; set; }
        }

        [Authorize(Roles = "Manager,Admin")]
        [HttpGet("{id:guid}/payroll-settings")]
        public async Task<IActionResult> GetPayrollSettings(Guid id)
        {
            var e = await _db.Employees
                .Include(x => x.Department)
                .Include(x => x.Position)
                .FirstOrDefaultAsync(x => x.Id == id);

            if (e == null) return NotFound();

            return Ok(new
            {
                e.Id,
                e.Code,
                e.FullName,
                e.Email,
                e.BaseSalary,
                e.Allowance,
                DepartmentName = e.Department?.Name,
                PositionName = e.Position?.Name
            });
        }

        [Authorize(Roles = "Manager,Admin")]
        [HttpPut("{id:guid}/payroll-settings")]
        public async Task<IActionResult> UpdatePayrollSettings(Guid id, [FromBody] UpdatePayrollSettingsDto dto)
        {
            var e = await _db.Employees.FindAsync(id);
            if (e == null) return NotFound();

            if (dto.BaseSalary.HasValue && dto.BaseSalary.Value < 0)
                return BadRequest(new { message = "BaseSalary phải >= 0." });

            if (dto.Allowance.HasValue && dto.Allowance.Value < 0)
                return BadRequest(new { message = "Allowance phải >= 0." });

            if (dto.BaseSalary.HasValue)
                e.BaseSalary = dto.BaseSalary.Value;

            if (dto.Allowance.HasValue)
                e.Allowance = dto.Allowance.Value;

            await _db.SaveChangesAsync();
            return NoContent();
        }

        [Authorize(Roles = "Manager,Admin")]
        [HttpPost]
        public async Task<IActionResult> Create([FromBody] Employee dto)
        {
            dto.Id = Guid.NewGuid();
            if (dto.JoinDate == default)
                dto.JoinDate = DateTime.UtcNow;

            _db.Employees.Add(dto);
            await _db.SaveChangesAsync();

            return CreatedAtAction(nameof(Get), new { id = dto.Id }, dto);
        }

        [Authorize(Roles = "Manager,Admin")]
        [HttpPut("{id:guid}")]
        public async Task<IActionResult> Update(Guid id, [FromBody] Employee dto)
        {
            var e = await _db.Employees.FindAsync(id);
            if (e == null) return NotFound();

            e.Code = dto.Code;
            e.FullName = dto.FullName;
            e.Email = dto.Email;
            e.Phone = dto.Phone;
            e.DepartmentId = dto.DepartmentId;
            e.PositionId = dto.PositionId;
            e.JoinDate = dto.JoinDate;
            e.IsActive = dto.IsActive;

            await _db.SaveChangesAsync();
            return NoContent();
        }

        [Authorize(Roles = "Manager,Admin")]
        [HttpDelete("{id:guid}")]
        public async Task<IActionResult> Delete(Guid id)
        {
            var e = await _db.Employees.FindAsync(id);
            if (e == null) return NotFound();

            _db.Employees.Remove(e);
            await _db.SaveChangesAsync();

            return NoContent();
        }
    }
}
