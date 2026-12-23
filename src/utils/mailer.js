import nodemailer from 'nodemailer';

export async function sendMail({ to, subject, html, text }) {
  if (!process.env.SMTP_HOST) {
    console.log(`[mail disabled] To: ${to}\nSubject: ${subject}\n${text}`);
    return false;
  }
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  await transporter.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, html, text });
  return true;
}