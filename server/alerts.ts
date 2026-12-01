import nodemailer from 'nodemailer';
import { execQuery, getVietnamDateString } from './db.ts';

interface EmailDispatchResult {
  sent: boolean;
  recipients: string[];
  status: string;
}

function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
}

async function dispatchEmailToHrManagers(subject: string, textBody: string, htmlBody: string): Promise<EmailDispatchResult> {
  const managersRes = await execQuery(
    `SELECT email, full_name FROM users WHERE role = 'hr_manager' AND is_active = 1 AND email != ''`
  );
  const recipients = managersRes.rows.map((r) => String(r.email)).filter(Boolean);

  if (recipients.length === 0) {
    return {
      sent: false,
      recipients: [],
      status: 'no_hr_manager_email',
    };
  }

  if (!isSmtpConfigured()) {
    return {
      sent: false,
      recipients,
      status: 'logged_no_smtp',
    };
  }

  try {
    const port = Number(process.env.SMTP_PORT || 587);
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST!.trim(),
      port,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USER!.trim(),
        pass: process.env.SMTP_PASS!.trim(),
      },
    });

    await transporter.sendMail({
      from: process.env.SMTP_FROM?.trim() || process.env.SMTP_USER!.trim(),
      to: recipients.join(', '),
      subject,
      text: textBody,
      html: htmlBody,
    });

    return {
      sent: true,
      recipients,
      status: 'sent_smtp',
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'SMTP error';
    return {
      sent: false,
      recipients,
      status: `smtp_error: ${errMsg.slice(0, 120)}`,
    };
  }
}

export async function runDailyAlertChecks(): Promise<{
  unassignedAlertsCreated: number;
  expiryAlertsCreated: number;
  emailStatus: string;
}> {
  const tomorrow = getVietnamDateString(1);
  const today = getVietnamDateString(0);
  const warningCutoff = getVietnamDateString(30);

  let unassignedAlertsCreated = 0;
  let expiryAlertsCreated = 0;
  let latestEmailStatus = 'none';

  // 1. Check classes tomorrow without a main teacher or required assistant (before 1 day)
  const unassignedRes = await execQuery(
    `SELECT ts.id, ts.slot_date, ts.start_time, ts.end_time, ts.period_name, ts.subject,
            ts.teacher_id, ts.is_teacher_absent, ts.absent_reason, ts.substitute_teacher_id,
            ts.requires_assistant, ts.assistant_id, ts.is_assistant_absent, ts.assistant_absent_reason, ts.substitute_assistant_id,
            s.name AS school_name, c.name AS class_name,
            t.full_name AS absent_teacher_name,
            ta.full_name AS absent_assistant_name
     FROM timetable_slots ts
     JOIN schools s ON s.id = ts.school_id
     JOIN classes c ON c.id = ts.class_id
     LEFT JOIN teachers t ON t.id = ts.teacher_id
     LEFT JOIN teachers ta ON ta.id = ts.assistant_id
     WHERE ts.slot_date = ?
       AND COALESCE(ts.is_cancelled, 0) = 0
       AND (
         ts.teacher_id IS NULL
         OR (COALESCE(ts.is_teacher_absent, 0) = 1 AND ts.substitute_teacher_id IS NULL)
         OR (COALESCE(ts.requires_assistant, 1) = 1 AND (
           ts.assistant_id IS NULL
           OR (COALESCE(ts.is_assistant_absent, 0) = 1 AND ts.substitute_assistant_id IS NULL)
         ))
       )
     ORDER BY ts.start_time ASC`,
    [tomorrow]
  );

  if (unassignedRes.rows.length > 0) {
    const newUnassignedRows = [];
    for (const row of unassignedRes.rows) {
      const slotId = Number(row.id);
      const existing = await execQuery(
        `SELECT id FROM notifications WHERE type = 'unassigned_tomorrow' AND related_entity_id = ? AND related_date = ?`,
        [slotId, tomorrow]
      );
      if (existing.rows.length === 0) {
        newUnassignedRows.push(row);
      }
    }

    if (newUnassignedRows.length > 0) {
      const describeMissing = (r: Record<string, unknown>) => {
        const parts: string[] = [];
        const needMainSub = Number(r.is_teacher_absent || 0) === 1 && !r.substitute_teacher_id;
        const needMain = !r.teacher_id;
        const reqAsst = Number(r.requires_assistant ?? 1) === 1;
        const needAsstSub = reqAsst && Number(r.is_assistant_absent || 0) === 1 && !r.substitute_assistant_id;
        const needAsst = reqAsst && !r.assistant_id;
        if (needMain) parts.push('chưa có GV chính');
        if (needMainSub) parts.push(`GV ${String(r.absent_teacher_name || '')} nghỉ - cần GV dạy thay`);
        if (needAsst) parts.push('chưa có Trợ giảng');
        if (needAsstSub) parts.push(`TG ${String(r.absent_assistant_name || '')} nghỉ - cần TG thay`);
        return parts.join(', ');
      };

      const lines = newUnassignedRows.map(
        (r) =>
          `- ${String(r.school_name)} | Lớp ${String(r.class_name)} | ${String(r.period_name)} (${String(r.start_time)}–${String(r.end_time)}) - ${String(r.subject || 'Chưa rõ môn')} [${describeMissing(r)}]`
      );
      const subject = `[Cảnh báo TKB ngày mai ${tomorrow}] Có ${newUnassignedRows.length} tiết học thiếu GV / Trợ giảng`;
      const textBody = `Kính gửi Trưởng phòng Nhân sự,\n\nHệ thống EduHR thông báo các tiết học vào ngày mai (${tomorrow}) hiện còn thiếu nhân sự đứng lớp:\n\n${lines.join('\n')}\n\nVui lòng phân công giáo viên / trợ giảng kịp thời trước giờ lên lớp.`;
      const htmlBody = `<p>Kính gửi <strong>Trưởng phòng Nhân sự</strong>,</p><p>Hệ thống EduHR thông báo các tiết học vào ngày mai (<strong>${tomorrow}</strong>) hiện <strong>còn thiếu giáo viên / trợ giảng</strong>:</p><ul>${newUnassignedRows
        .map(
          (r) =>
            `<li><strong>${String(r.school_name)}</strong> · Lớp <strong>${String(r.class_name)}</strong> · ${String(r.period_name)} (${String(r.start_time)}–${String(r.end_time)}) — ${String(r.subject || 'Chưa rõ môn')} <span style="color:#b91c1c;">(${describeMissing(r)})</span></li>`
        )
        .join('')}</ul><p>Vui lòng truy cập hệ thống để phân công kịp thời.</p>`;

      const emailResult = await dispatchEmailToHrManagers(subject, textBody, htmlBody);
      latestEmailStatus = emailResult.status;

      for (const r of newUnassignedRows) {
        const missingDesc = describeMissing(r);
        const title = `Thiếu nhân sự ngày mai (${tomorrow}): ${String(r.school_name)} - Lớp ${String(r.class_name)}`;
        const message = `${String(r.period_name)} (${String(r.start_time)}–${String(r.end_time)}) môn ${String(r.subject || 'Tiếng Anh')} ngày ${tomorrow}: ${missingDesc}.`;
        await execQuery(
          `INSERT INTO notifications (type, title, message, target_role, related_date, related_entity_id, email_sent, email_recipient, email_status)
           VALUES ('unassigned_tomorrow', ?, ?, 'hr_manager,hr_staff', ?, ?, ?, ?, ?)`,
          [
            title,
            message,
            tomorrow,
            Number(r.id),
            emailResult.sent ? 1 : 0,
            emailResult.recipients.join(', '),
            emailResult.status,
          ]
        );
        unassignedAlertsCreated += 1;
      }
    }
  }

  // 2. Check Foreign Teacher Visa & Work Permit expiration (within 30 days or already expired)
  const teachersRes = await execQuery(
    `SELECT id, full_name, nationality, visa_expiry, work_permit_expiry
     FROM teachers
     WHERE status = 'active' AND COALESCE(teacher_type, 'main') = 'main'`
  );

  for (const t of teachersRes.rows) {
    const teacherId = Number(t.id);
    const teacherName = String(t.full_name);

    const checks: Array<{ field: string; label: string; type: string; dateStr: string | null }> = [
      {
        field: 'visa_expiry',
        label: 'Visa',
        type: 'visa_expiring',
        dateStr: t.visa_expiry ? String(t.visa_expiry) : null,
      },
      {
        field: 'work_permit_expiry',
        label: 'Giấy phép lao động',
        type: 'work_permit_expiring',
        dateStr: t.work_permit_expiry ? String(t.work_permit_expiry) : null,
      },
    ];

    for (const chk of checks) {
      if (!chk.dateStr) continue;
      if (chk.dateStr <= warningCutoff) {
        const existing = await execQuery(
          `SELECT id FROM notifications WHERE type = ? AND related_entity_id = ? AND related_date = ?`,
          [chk.type, teacherId, chk.dateStr]
        );
        if (existing.rows.length === 0) {
          const isExpired = chk.dateStr < today;
          const title = isExpired
            ? `${chk.label} ĐÃ HẾT HẠN: ${teacherName}`
            : `${chk.label} sắp hết hạn (${chk.dateStr}): ${teacherName}`;
          const message = isExpired
            ? `Giáo viên ${teacherName} (${String(t.nationality)}) có ${chk.label} hết hạn từ ngày ${chk.dateStr}. Cần xử lý ngay.`
            : `Giáo viên ${teacherName} (${String(t.nationality)}) có ${chk.label} sẽ hết hạn vào ngày ${chk.dateStr} (trong vòng 30 ngày tới).`;

          await execQuery(
            `INSERT INTO notifications (type, title, message, target_role, related_date, related_entity_id, email_sent, email_recipient, email_status)
             VALUES (?, ?, ?, 'hr_manager,hr_staff', ?, ?, 0, '', 'in_app_only')`,
            [chk.type, title, message, chk.dateStr, teacherId]
          );
          expiryAlertsCreated += 1;
        }
      }
    }
  }

  return { unassignedAlertsCreated, expiryAlertsCreated, emailStatus: latestEmailStatus };
}
