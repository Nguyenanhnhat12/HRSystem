using System.Threading.Tasks;

namespace HrSystem.Infrastructure.Email
{
    public interface IEmailSender
    {
        // Phương thức gửi email
        Task SendEmailAsync(string to, string subject, string html);
    }
}
