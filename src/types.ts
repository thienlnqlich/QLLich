export type UserRole = 'admin' | 'hr_manager' | 'hr_staff';

export interface User {
  id: number;
  username: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_active: number;
  created_at?: string;
}

export interface School {
  id: number;
  name: string;
  code: string;
  address: string;
  phone: string;
  latitude: number | null;
  longitude: number | null;
  map_link: string;
  notes: string;
  class_count?: number;
  created_at?: string;
}

export interface ClassItem {
  id: number;
  school_id: number;
  school_name?: string;
  name: string;
  grade_level: string;
  student_count: number;
  room: string;
  has_assistant?: number;
}

export type TeacherType = 'main' | 'assistant';
export type RateUnit = 'hour' | 'period';

export interface Teacher {
  id: number;
  full_name: string;
  teacher_type?: TeacherType;
  nationality: string;
  hourly_rate: number;
  rate_unit?: RateUnit;
  passport_number: string;
  visa_number: string;
  visa_expiry: string | null;
  work_permit_number: string;
  work_permit_expiry: string | null;
  phone: string;
  email: string;
  status: 'active' | 'inactive';
  notes: string;
}

export interface TimetableSlot {
  id: number;
  school_id: number;
  school_name?: string;
  school_address?: string;
  class_id: number;
  class_name?: string;
  teacher_id: number | null;
  teacher_name?: string | null;
  teacher_nationality?: string | null;
  teacher_hourly_rate?: number | null;
  assistant_id?: number | null;
  assistant_name?: string | null;
  assistant_nationality?: string | null;
  assistant_hourly_rate?: number | null;
  requires_assistant?: number;
  is_teacher_absent?: number;
  absent_reason?: string;
  substitute_teacher_id?: number | null;
  substitute_teacher_name?: string | null;
  substitute_teacher_nationality?: string | null;
  substitute_teacher_hourly_rate?: number | null;
  is_assistant_absent?: number;
  assistant_absent_reason?: string;
  substitute_assistant_id?: number | null;
  substitute_assistant_name?: string | null;
  substitute_assistant_nationality?: string | null;
  substitute_assistant_hourly_rate?: number | null;
  is_cancelled?: number;
  cancel_reason?: string;
  slot_date: string;
  day_of_week: number;
  period_name: string;
  start_time: string;
  end_time: string;
  subject: string;
  room: string;
  notes: string;
}

export interface PayrollSlotDetail {
  id: number;
  slotDate: string;
  schoolName: string;
  className: string;
  periodName: string;
  subject: string;
  startTime: string;
  endTime: string;
  hours: number;
  amount: number;
  isSubstitute?: boolean;
  isAssistant?: boolean;
  replacedTeacherName?: string | null;
}

export interface PayrollAbsentSlot {
  id: number;
  slotDate: string;
  schoolName: string;
  className: string;
  periodName: string;
  subject: string;
  startTime: string;
  endTime: string;
  hours: number;
  absentReason: string;
  substituteTeacherName: string | null;
  isAssistant?: boolean;
}

export interface PayrollRow {
  teacherId: number;
  fullName: string;
  teacherType: TeacherType;
  nationality: string;
  hourlyRate: number;
  rateUnit?: RateUnit;
  sessionCount: number;
  totalHours: number;
  substituteSessionCount?: number;
  substituteHours?: number;
  absentSessionCount?: number;
  absentHours?: number;
  basePay: number;
  bonus: number;
  deduction: number;
  note: string;
  netPay: number;
  slots: PayrollSlotDetail[];
  absentSlots?: PayrollAbsentSlot[];
}

export interface NotificationItem {
  id: number;
  type: 'unassigned_tomorrow' | 'visa_expiring' | 'work_permit_expiring' | string;
  title: string;
  message: string;
  target_role: string;
  related_date: string | null;
  related_entity_id: number | null;
  email_sent: number;
  email_recipient: string;
  email_status: string;
  is_read: number;
  created_at: string;
}

export interface DashboardData {
  today: string;
  tomorrow: string;
  counts: {
    schools: number;
    classes: number;
    activeTeachers: number;
    tomorrowUnassigned: number;
    expiringDocuments: number;
    unreadNotifications: number;
  };
  tomorrowUnassignedList: Array<{
    id: number;
    slot_date: string;
    start_time: string;
    end_time: string;
    period_name: string;
    subject: string;
    school_name: string;
    class_name: string;
  }>;
  expiringTeachersList: Array<{
    id: number;
    full_name: string;
    nationality: string;
    visa_expiry: string | null;
    work_permit_expiry: string | null;
  }>;
}

export interface ParsedPdfResult {
  school: {
    name: string;
    address: string;
    phone: string;
    mapLink: string;
  };
  classes: Array<{
    name: string;
    gradeLevel: string;
    room: string;
  }>;
  slots: Array<{
    className: string;
    dayOfWeek: number;
    slotDate: string;
    periodName: string;
    startTime: string;
    endTime: string;
    subject: string;
    teacherName: string;
    room: string;
  }>;
  effectiveMondayDate?: string;
  parseMs?: number;
  detectedSubjects?: string[];
  skippedSubjects?: string[];
  columnLayoutSummary?: string;
  lastSubject?: string;
  lastTeacherName?: string;
}
