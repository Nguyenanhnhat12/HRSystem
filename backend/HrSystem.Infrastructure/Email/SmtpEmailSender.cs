using Microsoft.Extensions.Options;
using System.Net;
using System.Net.Mail;

namespace HrSystem.Infrastructure.Email
{
    public class EmailSettings
    {
        public string SmtpServer { get; set; } = default!;
        public int SmtpPort { get; set; }
        public string Username { get; set; } = default!;
        public string Password { get; set; } = default!;
        public string FromEmail { get; set; } = default!;
    }

    public class SmtpEmailSender : IEmailSender
    {
        private readonly EmailSettings _cfg;

        // Constructor to inject the EmailSettings via IOptions
        public SmtpEmailSender(IOptions<EmailSettings> options)
        {
            _cfg = options.Value ?? throw new ArgumentNullException(nameof(options), "Email settings are not configured.");
        }

        // Method to send the email asynchronously
        public async Task SendEmailAsync(string to, string subject, string html)
        {
            try
            {
                using var client = new SmtpClient(_cfg.SmtpServer, _cfg.SmtpPort)
                {
                    Credentials = new NetworkCredential(_cfg.Username, _cfg.Password),
                    EnableSsl = true
                };

                using var msg = new MailMessage(_cfg.FromEmail, to, subject, html)
                {
                    IsBodyHtml = true
                };

                // Sending email asynchronously
                await client.SendMailAsync(msg);
            }
            catch (Exception ex)
            {
                // Handle the error (logging or re-throwing as needed)
                throw new InvalidOperationException("Failed to send email.", ex);
            }
        }
    }
}
