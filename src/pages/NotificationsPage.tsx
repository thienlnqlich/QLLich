import { useState } from 'react';
import { AlertTriangle, Bell, CheckCheck, FileWarning, Mail, RefreshCw } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { NotificationItem } from '../types';

interface NotificationsPageProps {
  notifications: NotificationItem[];
  onRefresh: () => void;
}

export function NotificationsPage({ notifications, onRefresh }: NotificationsPageProps) {
  const [checking, setChecking] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const handleRunCheck = async () => {
    setChecking(true);
    setStatusMessage('');
    try {
      const res = await apiFetch<{
        unassignedAlertsCreated: number;
        expiryAlertsCreated: number;
        emailStatus: string;
      }>('/api/notifications/check', { method: 'POST' });
      setStatusMessage(
        `Đã quét hệ thống: +${res.unassignedAlertsCreated} cảnh báo thiếu GV ngày mai, +${res.expiryAlertsCreated} cảnh báo hạn Visa/GPLĐ. Trạng thái email: ${res.emailStatus}`
      );
      onRefresh();
    } finally {
      setChecking(false);
    }
  };

  const handleMarkRead = async (id: number) => {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
    onRefresh();
  };

  const handleReadAll = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    onRefresh();
  };

  const formatEmailStatus = (n: NotificationItem) => {
    if (n.type !== 'unassigned_tomorrow') return null;
    if (n.email_sent === 1) {
      return `Đã gửi email tới Trưởng phòng NS (${n.email_recipient})`;
    }
    if (n.email_status === 'no_hr_manager_email') {
      return 'Chưa có tài khoản Trưởng phòng nhân sự để gửi email';
    }
    if (n.email_status === 'logged_no_smtp') {
      return `Đã tạo nội dung email cho ${n.email_recipient || 'Trưởng phòng NS'} (cần cấu hình SMTP để gửi trực tiếp)`;
    }
    return n.email_status;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Trung tâm Thông báo &amp; Cảnh báo Tự động</h1>
          <p className="text-sm text-slate-500">
            Tự động thông báo cho Trưởng phòng Nhân sự &amp; Nhân sự trước 1 ngày khi lớp chưa có giáo viên và cảnh báo Visa/GPLĐ.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleReadAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <CheckCheck className="h-4 w-4" />
            Đánh dấu tất cả đã đọc
          </button>
          <button
            type="button"
            disabled={checking}
            onClick={handleRunCheck}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Đang kiểm tra...' : 'Quét & gửi cảnh báo ngay'}
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
          {statusMessage}
        </div>
      )}

      <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
        {notifications.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Hiện chưa có thông báo cảnh báo nào.
          </div>
        ) : (
          notifications.map((n) => {
            const emailInfo = formatEmailStatus(n);
            const isUnassigned = n.type === 'unassigned_tomorrow';
            return (
              <div
                key={n.id}
                className={`flex flex-wrap items-start justify-between gap-4 p-5 ${
                  n.is_read === 0 ? 'bg-amber-50/40' : 'bg-white'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 shrink-0">
                    {isUnassigned ? (
                      <AlertTriangle className="h-5 w-5 text-red-600" />
                    ) : n.type === 'visa_expiring' || n.type === 'work_permit_expiring' ? (
                      <FileWarning className="h-5 w-5 text-amber-600" />
                    ) : (
                      <Bell className="h-5 w-5 text-teal-700" />
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{n.title}</h3>
                      {n.is_read === 0 && (
                        <span className="text-xs font-semibold text-red-600">· Chưa đọc</span>
                      )}
                    </div>
                    <p className="text-sm text-slate-600">{n.message}</p>
                    <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-500">
                      <span className="font-mono-num">{n.created_at}</span>
                      {emailInfo && (
                        <span className="inline-flex items-center gap-1 text-slate-600">
                          <Mail className="h-3.5 w-3.5 text-teal-700" />
                          {emailInfo}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {n.is_read === 0 && (
                  <button
                    type="button"
                    onClick={() => handleMarkRead(n.id)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Đã đọc
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
