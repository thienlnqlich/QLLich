import { useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { getMondayOfWeek, parseQuickDateToIso } from '../lib/api';

interface WeekJumpInputProps {
  weekStart: string;
  weekEnd: string;
  onSelectWeekStart: (mondayIso: string) => void;
  onShiftWeek: (deltaDays: number) => void;
  onResetToThisWeek: () => void;
}

function formatDateVi(isoDate: string): string {
  const [y, m, d] = String(isoDate || '').split('-');
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

export function WeekJumpInput({
  weekStart,
  weekEnd,
  onSelectWeekStart,
  onShiftWeek,
  onResetToThisWeek,
}: WeekJumpInputProps) {
  const [textVal, setTextVal] = useState(formatDateVi(weekStart));
  const [editing, setEditing] = useState(false);
  const [invalidFlash, setInvalidFlash] = useState(false);
  const pickerRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!editing) {
      setTextVal(formatDateVi(weekStart));
      setInvalidFlash(false);
    }
  }, [weekStart, editing]);

  const commitValue = (raw: string, requireFullYear = false): boolean => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setTextVal(formatDateVi(weekStart));
      setInvalidFlash(false);
      return false;
    }
    if (requireFullYear) {
      // Only auto-jump while typing if a 4-digit year is fully typed
      const has4DigitYear =
        /^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}$/.test(trimmed) ||
        /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(trimmed) ||
        /^\d{8}$/.test(trimmed);
      if (!has4DigitYear) return false;
    }

    const fallbackYear = Number(weekStart.slice(0, 4)) || new Date().getFullYear();
    const parsedIso = parseQuickDateToIso(trimmed, fallbackYear);
    if (!parsedIso) {
      if (!requireFullYear) {
        setInvalidFlash(true);
        setTextVal(formatDateVi(weekStart));
      }
      return false;
    }

    const monday = getMondayOfWeek(parsedIso);
    onSelectWeekStart(monday);
    setInvalidFlash(false);
    if (!requireFullYear) {
      setTextVal(formatDateVi(monday));
    }
    return true;
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={() => onShiftWeek(-7)}
        className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
        title="Tuần trước"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>

      <div
        className={`relative inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
          invalidFlash
            ? 'border-red-300 bg-red-50'
            : 'border-slate-200 bg-slate-50 focus-within:border-teal-600 focus-within:bg-white'
        }`}
        title="Gõ ngày (vd: 02/11/2026 hoặc 11/2026) rồi nhấn Enter, hoặc bấm icon lịch để chọn nhanh"
      >
        <button
          type="button"
          onClick={() => {
            const el = pickerRef.current;
            if (!el) return;
            if (typeof el.showPicker === 'function') {
              el.showPicker();
            } else {
              el.focus();
              el.click();
            }
          }}
          className="relative rounded p-0.5 text-teal-700 hover:bg-teal-50"
          title="Chọn ngày từ lịch"
        >
          <CalendarDays className="h-3.5 w-3.5" />
          <input
            ref={pickerRef}
            type="date"
            value={weekStart}
            onChange={(e) => {
              if (!e.target.value) return;
              const monday = getMondayOfWeek(e.target.value);
              onSelectWeekStart(monday);
              setEditing(false);
              setTextVal(formatDateVi(monday));
            }}
            tabIndex={-1}
            className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
          />
        </button>

        <input
          type="text"
          value={textVal}
          onFocus={(e) => {
            setEditing(true);
            e.currentTarget.select();
          }}
          onChange={(e) => {
            const next = e.target.value;
            setTextVal(next);
            setInvalidFlash(false);
            commitValue(next, true);
          }}
          onBlur={() => {
            setEditing(false);
            commitValue(textVal, false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              setEditing(false);
              commitValue(textVal, false);
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              setEditing(false);
              setTextVal(formatDateVi(weekStart));
              setInvalidFlash(false);
              e.currentTarget.blur();
            }
          }}
          placeholder="dd/mm/yyyy"
          aria-label="Gõ ngày tháng để tìm tuần"
          className="w-[88px] bg-transparent font-mono-num text-xs font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none"
        />

        <span className="text-slate-400">→</span>
        <span className="font-mono-num text-xs font-semibold text-slate-700 whitespace-nowrap">
          {formatDateVi(weekEnd)}
        </span>
      </div>

      <button
        type="button"
        onClick={() => onShiftWeek(7)}
        className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
        title="Tuần sau"
      >
        <ChevronRight className="h-4 w-4" />
      </button>

      <button
        type="button"
        onClick={() => {
          setEditing(false);
          onResetToThisWeek();
        }}
        className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
      >
        Tuần này
      </button>
    </div>
  );
}
