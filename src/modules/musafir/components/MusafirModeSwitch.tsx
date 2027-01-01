import { Compass, MapPin } from 'lucide-react';
import type { MusafirTripMode } from '../types/musafir';

interface MusafirModeSwitchProps {
  tripMode: MusafirTripMode;
  onChange: (mode: MusafirTripMode) => void;
}

export function MusafirModeSwitch({ tripMode, onChange }: MusafirModeSwitchProps) {
  return (
    <div
      dir="rtl"
      role="tablist"
      aria-label="نوع الخدمة"
      className="inline-flex w-full sm:w-auto items-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-900 p-1 gap-1"
    >
      <button
        type="button"
        role="tab"
        aria-selected={tripMode === 'local'}
        onClick={() => onChange('local')}
        className={`flex-1 sm:flex-none min-h-[44px] sm:min-h-[40px] px-4 rounded-lg text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
          tripMode === 'local'
            ? 'bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-xs border border-slate-200/80 dark:border-slate-700'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-transparent'
        }`}
      >
        <MapPin className="w-4 h-4 shrink-0" />
        <span>مشاوير داخلية</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={tripMode === 'musafir'}
        onClick={() => onChange('musafir')}
        className={`flex-1 sm:flex-none min-h-[44px] sm:min-h-[40px] px-4 rounded-lg text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
          tripMode === 'musafir'
            ? 'bg-teal-700 dark:bg-teal-600 text-white shadow-xs border border-teal-700 dark:border-teal-600'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-transparent'
        }`}
      >
        <Compass className="w-4 h-4 shrink-0" />
        <span>مسافر</span>
      </button>
    </div>
  );
}
