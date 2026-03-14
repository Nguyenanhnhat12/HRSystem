using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HrSystem.Api.Controllers
{
    /// <summary>
    /// DEPRECATED CONTROLLER (Wrapper only)
    ///
    /// Controller này được giữ lại để tránh FE cũ gọi nhầm gây 404.
    /// Tất cả luồng Attendance + Face Check-in/Out đã được chuẩn hóa sang AttendanceController.
    ///
    /// ✅ Endpoint mới cần dùng:
    /// - GET    /api/attendance/today
    /// - POST   /api/attendance/check-in/face
    /// - POST   /api/attendance/check-out/face
    /// </summary>
    [ApiController]
    [Route("api/[controller]")]
    [Authorize(Roles = "Staff,Manager,Admin")]
    public class FaceAttendanceController : ControllerBase
    {
        private IActionResult Gone(string oldEndpoint, string newEndpoint)
        {
            // 410 Gone: endpoint đã bị thay thế/không còn dùng
            return StatusCode(StatusCodes.Status410Gone, new
            {
                message = "Endpoint này đã được chuẩn hóa và KHÔNG còn sử dụng nữa. Vui lòng dùng endpoint mới.",
                deprecated = true,
                oldEndpoint,
                newEndpoint,
                note = "Hãy cập nhật FE để gọi AttendanceController (chuẩn hoá 1 luồng duy nhất)."
            });
        }

        /// <summary>
        /// DEPRECATED: GET /api/faceattendance/today
        /// </summary>
        [HttpGet("today")]
        public IActionResult Today()
            => Gone(
                oldEndpoint: "GET /api/faceattendance/today",
                newEndpoint: "GET /api/attendance/today"
            );

        /// <summary>
        /// DEPRECATED: POST /api/faceattendance/checkin
        /// </summary>
        [HttpPost("checkin")]
        public IActionResult CheckIn()
            => Gone(
                oldEndpoint: "POST /api/faceattendance/checkin",
                newEndpoint: "POST /api/attendance/check-in/face"
            );

        /// <summary>
        /// DEPRECATED: POST /api/faceattendance/checkout
        /// </summary>
        [HttpPost("checkout")]
        public IActionResult CheckOut()
            => Gone(
                oldEndpoint: "POST /api/faceattendance/checkout",
                newEndpoint: "POST /api/attendance/check-out/face"
            );
    }
}
