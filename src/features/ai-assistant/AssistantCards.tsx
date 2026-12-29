import React from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  Car,
  CheckCircle2,
  Clock,
  MapPin,
  MessageSquare,
  Route,
  Star,
  Tag,
  Users,
} from 'lucide-react';
import type { AssistantCard } from './readOnlyTools';

function formatYer(val: number): string {
  return `${Math.round(val).toLocaleString('ar-YE')} ر.ي`;
}

function availabilityMeta(status: 'available' | 'busy' | 'offline'): {
  label: string;
  colorClass: string;
} {
  if (status === 'available') {
    return {
      label: 'متاح الآن',
      colorClass: 'text-emerald-700 dark:text-emerald-300',
    };
  }
  if (status === 'busy') {
    return {
      label: 'مشغول',
      colorClass: 'text-amber-700 dark:text-amber-300',
    };
  }
  return {
    label: 'غير متصل',
    colorClass: 'text-slate-500 dark:text-slate-400',
  };
}

export interface AssistantCardsListProps {
  cards: AssistantCard[];
}

export const AssistantCardsList: React.FC<AssistantCardsListProps> = ({ cards }) => {
  if (!cards || cards.length === 0) return null;

  return (
    <div className="mt-2.5 space-y-2" dir="rtl">
      {cards.map((card) => {
        if (card.kind === 'driver') {
          const av = availabilityMeta(card.availabilityStatus);
          return (
            <div
              key={`drv_${card.id}`}
              className="rounded-xl border border-slate-200/90 bg-slate-50/90 p-3 text-xs text-slate-800 dark:border-slate-700/80 dark:bg-slate-900/70 dark:text-slate-100"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 font-semibold text-teal-900 dark:text-teal-200">
                  <Car className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" />
                  <span className="truncate">{card.displayLabel}</span>
                </div>
                <span className={`shrink-0 text-[11px] font-semibold ${av.colorClass}`}>
                  {av.label}
                </span>
              </div>

              <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                <span>{card.vehicleLabel}</span>
                {card.areaName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-0.5">
                      <MapPin className="h-3 w-3 shrink-0" />
                      {card.areaName}
                    </span>
                  </>
                )}
                {card.distanceKm !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{card.distanceKm} كم</span>
                  </>
                )}
                {card.seatCapacity > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-0.5 tabular-nums">
                      <Users className="h-3 w-3 shrink-0" />
                      {card.seatCapacity} مقاعد
                    </span>
                  </>
                )}
                {card.ratingCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-0.5 tabular-nums text-amber-700 dark:text-amber-300">
                      <Star className="h-3 w-3 fill-current shrink-0" />
                      {card.ratingAvg.toFixed(1)}
                    </span>
                  </>
                )}
              </p>

              {(card.routeSummary || card.estimatedFareYer) && (
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-200/70 pt-1.5 text-[11px] dark:border-slate-700/70">
                  <span className="truncate text-slate-500 dark:text-slate-400">
                    {card.routeSummary || card.freshnessLabel}
                  </span>
                  {card.estimatedFareYer && (
                    <span className="shrink-0 font-bold tabular-nums text-teal-800 dark:text-teal-300">
                      {formatYer(card.estimatedFareYer)}
                    </span>
                  )}
                </div>
              )}

              {card.isStaffView && card.phoneForStaff && (
                <p className="mt-1.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  هاتف (إدارة فقط): {card.phoneForStaff}
                </p>
              )}
            </div>
          );
        }

        if (card.kind === 'shared_route') {
          return (
            <div
              key={`rt_${card.id}`}
              className="rounded-xl border border-teal-200/80 bg-teal-50/45 p-3 text-xs text-slate-800 dark:border-teal-800/70 dark:bg-teal-950/30 dark:text-slate-100"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 font-semibold text-teal-900 dark:text-teal-200">
                  <Route className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" />
                  <span className="truncate">{card.title}</span>
                </div>
                <span className="shrink-0 text-[11px] font-semibold text-teal-800 dark:text-teal-300">
                  {card.statusLabel}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                {card.originAreaName} ← {card.destinationAreaName}
              </p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-teal-200/60 pt-1.5 text-[11px] dark:border-teal-800/50">
                <span className="inline-flex items-center gap-1 tabular-nums text-slate-700 dark:text-slate-200">
                  <Users className="h-3 w-3 shrink-0" />
                  المتاح {card.availableSeatsCount} من {card.bookableSeatsCount}
                </span>
                {card.departureTime && (
                  <span className="inline-flex items-center gap-1 tabular-nums text-slate-600 dark:text-slate-300">
                    <Clock className="h-3 w-3 shrink-0" />
                    {card.departureTime}
                  </span>
                )}
                {card.pricePerSeatHint !== null && card.pricePerSeatHint > 0 && (
                  <span className="font-bold tabular-nums text-teal-800 dark:text-teal-300">
                    {formatYer(card.pricePerSeatHint)} / مقعد
                  </span>
                )}
              </div>
            </div>
          );
        }

        if (card.kind === 'pricing') {
          return (
            <div
              key={`prc_${card.id}`}
              className="rounded-xl border border-slate-200/90 bg-slate-50/90 p-3 text-xs dark:border-slate-700/80 dark:bg-slate-900/70"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <Tag className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" />
                  {card.vehicleLabel}
                </span>
                <span
                  className={`text-[11px] font-semibold ${
                    card.pricingSource === 'official'
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {card.pricingSource === 'official' ? 'رسمي معتمد' : 'تقديري'}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                <span>
                  {card.originAreaName} ↔ {card.destinationAreaName}
                  {card.estimatedMinutes ? ` · نحو ${card.estimatedMinutes} د` : ''}
                </span>
                <span className="text-sm font-bold tabular-nums text-teal-800 dark:text-teal-300">
                  {formatYer(card.fareYer)}
                </span>
              </div>
              {card.minFareYer !== null && card.maxFareYer !== null && (
                <p className="mt-1 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  النطاق: {formatYer(card.minFareYer)} – {formatYer(card.maxFareYer)}
                </p>
              )}
            </div>
          );
        }

        if (card.kind === 'trip_request' || card.kind === 'trip') {
          const isTrip = card.kind === 'trip';
          return (
            <div
              key={`${card.kind}_${card.id}`}
              className="rounded-xl border border-slate-200/90 bg-slate-50/90 p-3 text-xs dark:border-slate-700/80 dark:bg-slate-900/70"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" />
                  {isTrip ? `رحلة ${card.tripCode}` : 'طلب رحلة'}
                </span>
                <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  {card.statusLabel}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                {card.originAreaName} ← {card.destinationAreaName} · {card.vehicleLabel}
              </p>
              <div className="mt-1.5 flex items-center justify-between text-[11px]">
                <span className="tabular-nums text-slate-500 dark:text-slate-400">
                  {isTrip
                    ? card.distanceKm > 0
                      ? `${card.distanceKm.toFixed(1)} كم`
                      : card.driverCode
                      ? `سائق ${card.driverCode}`
                      : ''
                    : `${card.passengersCount} راكب`}
                </span>
                {card.fareYer > 0 && (
                  <span className="font-bold tabular-nums text-teal-800 dark:text-teal-300">
                    {formatYer(card.fareYer)}
                  </span>
                )}
              </div>
            </div>
          );
        }

        if (card.kind === 'schedule') {
          return (
            <div
              key={`sch_${card.id}`}
              className="rounded-xl border border-slate-200/90 bg-slate-50/90 p-3 text-xs dark:border-slate-700/80 dark:bg-slate-900/70"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <CalendarClock className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" />
                  موعد {card.scheduleCode}
                </span>
                <span className="text-[11px] font-semibold text-teal-800 dark:text-teal-300">
                  {card.statusLabel}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                {card.originAreaName} ← {card.destinationAreaName}
              </p>
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="tabular-nums">{card.scheduledAtLabel}</span>
                {card.estimatedFareYer > 0 && (
                  <span className="font-bold tabular-nums text-teal-800 dark:text-teal-300">
                    {formatYer(card.estimatedFareYer)}
                  </span>
                )}
              </div>
            </div>
          );
        }

        if (card.kind === 'notification') {
          return (
            <div
              key={`ntf_${card.id}`}
              className={`rounded-xl border p-3 text-xs ${
                card.isRead
                  ? 'border-slate-200/90 bg-slate-50/90 dark:border-slate-700/80 dark:bg-slate-900/50'
                  : 'border-teal-300/90 bg-teal-50/60 dark:border-teal-700/80 dark:bg-teal-950/35'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <Bell className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" />
                  {card.title}
                </span>
                {!card.isRead && (
                  <span className="text-[11px] font-bold text-teal-800 dark:text-teal-300">
                    جديد
                  </span>
                )}
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] text-slate-600 dark:text-slate-300">
                {card.body}
              </p>
            </div>
          );
        }

        if (card.kind === 'conversation') {
          return (
            <div
              key={`cnv_${card.id}`}
              className="rounded-xl border border-slate-200/90 bg-slate-50/90 p-3 text-xs dark:border-slate-700/80 dark:bg-slate-900/70"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <MessageSquare className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" />
                  {card.counterpartLabel}
                </span>
                {card.unreadCount > 0 && (
                  <span className="tabular-nums text-[11px] font-bold text-rose-700 dark:text-rose-300">
                    {card.unreadCount} غير مقروءة
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-[11px] text-slate-600 dark:text-slate-300">
                {card.lastMessagePreview}
              </p>
            </div>
          );
        }

        return (
          <div
            key={`cmp_${card.id}`}
            className="rounded-xl border border-amber-200/90 bg-amber-50/55 p-3 text-xs dark:border-amber-800/80 dark:bg-amber-950/30"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {card.subject}
              </span>
              <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                {card.statusLabel}
              </span>
            </div>
            {card.resolutionNote && (
              <p className="mt-1 text-[11px] text-slate-700 dark:text-slate-300">
                {card.resolutionNote}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
};
