import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Check, ChevronDown, Search, Trash2, X } from 'lucide-react';

export interface SubjectItemInfo {
  name: string;
  slotCount: number;
  weekCount: number;
}

interface SubjectFilterDropdownProps {
  subjects: SubjectItemInfo[];
  selectedSubjects: string[];
  focusedSubject?: string;
  onToggleSubject: (subjectName: string) => void;
  onSelectOnly: (subjectName: string) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
  onDeleteSubject: (subjectName: string) => void;
  onDeleteUnselected: () => void;
}

function normalizeViSearch(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function SubjectFilterDropdown({
  subjects,
  selectedSubjects,
  focusedSubject,
  onToggleSubject,
  onSelectOnly,
  onSelectAll,
  onClearAll,
  onDeleteSubject,
  onDeleteUnselected,
}: SubjectFilterDropdownProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
  }>({ top: 0, left: 0, width: 380, openUp: false });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedSet = useMemo(
    () => new Set(selectedSubjects.map((s) => normalizeViSearch(s))),
    [selectedSubjects]
  );

  const selectedStats = useMemo(() => {
    let count = 0;
    let slots = 0;
    for (const s of subjects) {
      if (selectedSet.has(normalizeViSearch(s.name))) {
        count += 1;
        slots += s.slotCount;
      }
    }
    return { count, slots, unselectedCount: Math.max(0, subjects.length - count) };
  }, [subjects, selectedSet]);

  const filteredSubjects = useMemo(() => {
    const q = normalizeViSearch(query);
    if (!q) return subjects;
    const tokens = q.split(/\s+/).filter(Boolean);
    return subjects.filter((s) => {
      const hay = normalizeViSearch(s.name);
      return tokens.every((tk) => hay.includes(tk));
    });
  }, [subjects, query]);

  const updatePosition = () => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const estimatedHeight = 360;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    const width = Math.min(Math.max(rect.width, 370), window.innerWidth - 16);
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const left = Math.min(Math.max(8, rect.left), maxLeft);
    setCoords({
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      left,
      width,
      openUp,
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    setQuery('');
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    const handleScrollOrResize = () => updatePosition();
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const triggerText = useMemo(() => {
    if (subjects.length === 0) return 'Chưa có môn học nào';
    if (selectedStats.count === 0) return `Chưa chọn môn nào (0/${subjects.length} môn)`;
    if (selectedStats.count === 1) {
      const only = subjects.find((s) => selectedSet.has(normalizeViSearch(s.name)));
      return only
        ? `Chỉ lưu môn: ${only.name} (${only.slotCount} tiết)`
        : `Đã chọn 1/${subjects.length} môn (${selectedStats.slots} tiết)`;
    }
    if (selectedStats.count === subjects.length) {
      return `Môn học đã quét: Tất cả (${subjects.length} môn · ${selectedStats.slots} tiết)`;
    }
    return `Đã chọn ${selectedStats.count}/${subjects.length} môn (${selectedStats.slots} tiết)`;
  }, [subjects, selectedStats, selectedSet]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="inline-flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs font-semibold text-slate-800 shadow-xs transition-colors hover:border-teal-500 focus:border-teal-600 focus:outline-none sm:w-auto sm:min-w-[300px]"
      >
        <span className="flex items-center gap-2 truncate">
          <BookOpen className="h-3.5 w-3.5 shrink-0 text-teal-700" />
          <span className="truncate">{triggerText}</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
            open ? 'rotate-180 text-teal-700' : ''
          }`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              left: coords.left,
              top: coords.top,
              width: coords.width,
              transform: coords.openUp ? 'translateY(-100%)' : undefined,
              zIndex: 9999,
            }}
            className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
          >
            {/* Search box */}
            <div className="border-b border-slate-100 bg-slate-50/90 p-2.5 space-y-2">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm kiếm môn học (vd: IC3, TABN, Tin QT)..."
                  className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-7 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      searchInputRef.current?.focus();
                    }}
                    className="absolute right-2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                    title="Xóa từ khóa"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onSelectAll}
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-700 hover:border-teal-400 hover:text-teal-800"
                  >
                    Chọn tất cả
                  </button>
                  <button
                    type="button"
                    onClick={onClearAll}
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-700 hover:border-slate-300 hover:text-slate-900"
                  >
                    Bỏ chọn hết
                  </button>
                </div>

                {selectedStats.unselectedCount > 0 && (
                  <button
                    type="button"
                    onClick={onDeleteUnselected}
                    className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 font-semibold text-red-700 hover:bg-red-100"
                    title="Xóa vĩnh viễn các môn chưa tích và toàn bộ tiết học của chúng"
                  >
                    <Trash2 className="h-3 w-3" />
                    Xóa {selectedStats.unselectedCount} môn bỏ tích
                  </button>
                )}
              </div>
            </div>

            {/* Subject items */}
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 py-0.5">
              {filteredSubjects.length === 0 ? (
                <div className="px-3 py-5 text-center text-xs text-slate-400">
                  Không tìm thấy môn học phù hợp với &ldquo;{query}&rdquo;
                </div>
              ) : (
                filteredSubjects.map((subj) => {
                  const isChecked = selectedSet.has(normalizeViSearch(subj.name));
                  const isFocused =
                    focusedSubject &&
                    normalizeViSearch(focusedSubject) === normalizeViSearch(subj.name);

                  return (
                    <div
                      key={subj.name}
                      className={`group flex items-center justify-between gap-2 px-2.5 py-2 text-xs transition-colors ${
                        isFocused
                          ? 'bg-teal-50/80'
                          : isChecked
                            ? 'bg-white hover:bg-slate-50'
                            : 'bg-slate-50/40 text-slate-400 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onToggleSubject(subj.name)}
                          aria-label={isChecked ? `Bỏ chọn môn ${subj.name}` : `Chọn môn ${subj.name}`}
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                            isChecked
                              ? 'border-teal-700 bg-teal-700 text-white'
                              : 'border-slate-300 bg-white text-transparent hover:border-teal-500'
                          }`}
                        >
                          <Check className="h-3 w-3 stroke-[2.5]" />
                        </button>

                        <button
                          type="button"
                          onClick={() => onToggleSubject(subj.name)}
                          className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                        >
                          <span
                            className={`truncate font-medium ${
                              isChecked ? 'text-slate-900' : 'line-through text-slate-400'
                            }`}
                          >
                            {subj.name}
                          </span>
                          <span className="shrink-0 font-mono-num text-[11px] text-slate-500">
                            {subj.slotCount} tiết
                            {subj.weekCount > 1 ? ` · ${subj.weekCount}T` : ''}
                          </span>
                        </button>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectOnly(subj.name);
                            setOpen(false);
                          }}
                          className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800 hover:bg-teal-100"
                          title={`Chỉ chọn và xem riêng môn ${subj.name}`}
                        >
                          Chỉ chọn
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSubject(subj.name)}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          title={`Xóa môn ${subj.name} và toàn bộ TKB của môn này`}
                          aria-label={`Xóa môn ${subj.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-500">
              <span>
                Tích chọn môn muốn giữ lại, hoặc bấm{' '}
                <strong className="text-red-600">thùng rác</strong> để xóa luôn TKB môn đó.
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="ml-2 shrink-0 rounded-md bg-teal-700 px-2.5 py-1 font-semibold text-white hover:bg-teal-800"
              >
                Xong
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
