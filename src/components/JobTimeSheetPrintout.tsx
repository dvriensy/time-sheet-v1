import React from 'react';
import { TimesheetEntry } from '../types';
import { compareTimesheetEntriesEarlierFirst, ensureEntriesWithOvertime } from '../utils/storage';
import ReportCommentsCarryOverSection from './ReportCommentsCarryOverSection';

interface JobTimeSheetPrintoutProps {
  employeeName: string;
  dateRange: string;
  entries: TimesheetEntry[];
  comments?: string;
  carryOverHours?: number | string;
  footerCopyright?: string;
  version?: string;
}

export const JobTimeSheetPrintout: React.FC<JobTimeSheetPrintoutProps> = ({
  employeeName,
  dateRange,
  entries,
  comments,
  carryOverHours,
  footerCopyright = '© 2013 www.double-entry-bookkeeping.com',
  version = 'v 1.0'
}) => {
  // Ensure overtime breakdown is populated, then sort chronologically so earlier jobs on the same day always appear first
  const enrichedEntries = ensureEntriesWithOvertime(entries);
  const sortedEntries = [...enrichedEntries].sort(compareTimesheetEntriesEarlierFirst);

  // Process entries into regular vs overtime hours and row structure
  const dayCounts: Record<string, number> = {};
  const dayTotalHoursMap: Record<string, number> = {};
  const dayRegHoursMap: Record<string, number> = {};
  const dayOtHoursMap: Record<string, number> = {};

  sortedEntries.forEach(entry => {
    const ot = typeof entry.overtimeHours === 'number'
      ? Number(entry.overtimeHours)
      : (entry.isOvertime ? entry.totalHours : 0);
    const reg = typeof entry.regularHours === 'number'
      ? Number(entry.regularHours)
      : (entry.isOvertime ? 0 : entry.totalHours);
    dayCounts[entry.date] = (dayCounts[entry.date] || 0) + 1;
    dayTotalHoursMap[entry.date] = (dayTotalHoursMap[entry.date] || 0) + (entry.totalHours || 0);
    dayRegHoursMap[entry.date] = (dayRegHoursMap[entry.date] || 0) + reg;
    dayOtHoursMap[entry.date] = (dayOtHoursMap[entry.date] || 0) + ot;
  });

  const dayRunningIdx: Record<string, number> = {};

  const processedRows = sortedEntries.map(entry => {
    const ot = typeof entry.overtimeHours === 'number'
      ? Number(entry.overtimeHours)
      : (entry.isOvertime ? entry.totalHours : 0);
    const reg = typeof entry.regularHours === 'number'
      ? Number(entry.regularHours)
      : (entry.isOvertime ? 0 : entry.totalHours);
    const hasOt = ot > 0 || !!entry.isOvertime;

    dayRunningIdx[entry.date] = (dayRunningIdx[entry.date] || 0) + 1;
    const jobIndex = dayRunningIdx[entry.date];
    const jobCount = dayCounts[entry.date] || 1;

    return {
      date: entry.date,
      startTime: entry.startTime,
      stopTime: entry.endTime,
      task: entry.project,
      client: entry.locationName || 'Client Project',
      regHours: reg,
      otHours: ot,
      totalHours: entry.totalHours,
      notes: entry.notes,
      hasFlha: !!entry.flhaImageUrl,
      hasOvertime: hasOt,
      isOutOfTown: !!entry.isOutOfTown,
      jobIndex,
      jobCount,
      isMultiJobDay: jobCount > 1,
      isFirstOfMultiJob: jobCount > 1 && jobIndex === 1,
      isLastOfMultiJob: jobCount > 1 && jobIndex === jobCount,
      dayTotalHours: dayTotalHoursMap[entry.date] || 0,
      dayRegHours: dayRegHoursMap[entry.date] || 0,
      dayOtHours: dayOtHoursMap[entry.date] || 0
    };
  });

  // Out of town aggregates (only shown if explicitly inputted on at least one shift)
  const outOfTownRows = processedRows.filter(r => r.isOutOfTown);
  const hasOutOfTown = outOfTownRows.length > 0;
  const outOfTownHours = Number(outOfTownRows.reduce((sum, r) => sum + (r.totalHours || 0), 0).toFixed(2));
  const outOfTownOvertimeHours = Number(outOfTownRows.reduce((sum, r) => sum + (r.otHours || 0), 0).toFixed(2));
  const hasOutOfTownOvertime = outOfTownOvertimeHours > 0;
  const outOfTownDates = Array.from(new Set(outOfTownRows.map(r => r.date))).join(', ');

  // Calculate totals
  const totalRegularHours = processedRows.reduce((sum, r) => sum + r.regHours, 0);
  const totalOvertimeHours = processedRows.reduce((sum, r) => sum + r.otHours, 0);
  const totalHoursSum = processedRows.reduce((sum, r) => sum + (r.totalHours || 0), 0);
  const grandTotalHours = totalHoursSum > 0 ? totalHoursSum : (totalRegularHours + totalOvertimeHours);

  // Fill up to 14 rows to mirror the reference template layout
  const MIN_ROWS = 14;
  const multiJobSubtotalCount = Object.values(dayCounts).filter(c => c > 1).length;
  const emptyRowsCount = Math.max(0, MIN_ROWS - (processedRows.length + multiJobSubtotalCount));

  return (
    <div 
      id="payperiod-printout" 
      className="print-sheet w-full max-w-4xl mx-auto bg-white text-black p-3 sm:p-6 md:p-10 rounded-xl border border-slate-400 shadow-2xl print:shadow-none print:border-none print:p-0 print:m-0 print:bg-white font-sans text-[13px] select-none"
      style={{ color: '#000000' }}
    >
      {/* HEADER SECTION */}
      <div className="text-center mb-4 sm:mb-6">
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-black uppercase font-sans" style={{ color: '#000000' }}>
          Job Time Sheet
        </h1>
      </div>

      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-2 mb-4 font-sans text-sm md:text-[15px] text-black px-1" style={{ color: '#000000' }}>
        <div className="w-full sm:w-auto">
          <span className="font-extrabold text-black" style={{ color: '#000000' }}>Employee:</span>{' '}
          <span className="ml-1 border-b border-black min-w-[180px] sm:min-w-[220px] inline-block font-mono !text-black pb-0.5 font-extrabold" style={{ color: '#000000' }}>
            {employeeName || '________________________'}
          </span>
        </div>
        <div className="w-full sm:w-auto sm:text-right">
          <span className="font-extrabold text-black" style={{ color: '#000000' }}>Date Range:</span>{' '}
          <span className="ml-1 border-b border-black min-w-[140px] sm:min-w-[160px] inline-block font-mono !text-black text-left sm:text-right pb-0.5 font-extrabold" style={{ color: '#000000' }}>
            {dateRange || '________________'}
          </span>
        </div>
      </div>

      {/* MAIN TABLE */}
      <div className="overflow-x-auto mb-6 sm:mb-8 w-full touch-pan-x" style={{ WebkitOverflowScrolling: 'touch' }}>
        <table className="w-full min-w-[650px] sm:min-w-[700px] border-collapse border border-slate-700 text-[13px] text-black" style={{ color: '#000000' }}>
          <thead>
            <tr className="bg-slate-200 border-b-2 border-slate-700 font-extrabold text-center text-xs">
              <th className="border border-slate-600 py-2 px-1.5 w-[18%] !text-black" style={{ color: '#000000' }}>Date</th>
              <th className="border border-slate-600 py-2 px-1.5 w-[13%] !text-black" style={{ color: '#000000' }}>Start time</th>
              <th className="border border-slate-600 py-2 px-1.5 w-[13%] !text-black" style={{ color: '#000000' }}>Stop time</th>
              <th className="border border-slate-600 py-2 px-1.5 w-28 max-w-[110px] !text-black" style={{ color: '#000000' }}>Task</th>
              <th className="border border-slate-600 py-2 px-1.5 w-[34%] !text-black" style={{ color: '#000000' }}>Client</th>
              <th className="border border-slate-600 py-2 px-1.5 w-[12%] !text-black" style={{ color: '#000000' }}>Total Hours</th>
            </tr>
          </thead>
          <tbody>
            {processedRows.map((row, idx) => (
              <React.Fragment key={idx}>
                <tr
                  data-out-of-town={row.isOutOfTown ? 'true' : undefined}
                  data-multi-job-day={row.isMultiJobDay ? 'true' : undefined}
                  data-job-index={row.isMultiJobDay ? String(row.jobIndex) : undefined}
                  data-job-count={row.isMultiJobDay ? String(row.jobCount) : undefined}
                  className={`h-8.5 border-b border-slate-500 text-center ${
                    row.isFirstOfMultiJob ? 'border-t-2 border-t-slate-700' : ''
                  } ${
                    row.isOutOfTown && !row.hasOvertime
                      ? 'bg-sky-50/50'
                      : row.isMultiJobDay && !row.hasOvertime
                        ? 'bg-indigo-50/35'
                        : ''
                  }`}
                  style={
                    row.isOutOfTown && !row.hasOvertime
                      ? { backgroundColor: '#f0f9ff' }
                      : row.isMultiJobDay && !row.hasOvertime
                        ? { backgroundColor: '#eef2ff' }
                        : undefined
                  }
                >
                  <td
                    className={`border border-slate-500 py-1.5 px-1.5 font-mono text-xs whitespace-nowrap !text-black font-semibold ${
                      row.isMultiJobDay ? 'border-l-4 border-l-indigo-700' : ''
                    }`}
                    style={
                      row.isMultiJobDay
                        ? { color: '#000000', borderLeftWidth: '4px', borderLeftColor: '#4338ca' }
                        : { color: '#000000' }
                    }
                  >
                    {row.isMultiJobDay ? (
                      <div className="flex items-center justify-between gap-1">
                        <span className={row.jobIndex > 1 ? 'text-slate-800 text-[11px] font-semibold' : 'font-bold text-black'} style={{ color: row.jobIndex > 1 ? '#1e293b' : '#000000' }}>
                          {row.jobIndex === 1 ? row.date : `↳ ${row.date}`}
                        </span>
                        <span
                          className="inline-block rounded px-1 py-0.5 text-[9px] font-extrabold uppercase tracking-tight border border-indigo-500 bg-indigo-100 text-indigo-950 shrink-0"
                          style={{ backgroundColor: '#e0e7ff', borderColor: '#6366f1', color: '#1e1b4b' }}
                        >
                          Job {row.jobIndex}/{row.jobCount}
                        </span>
                      </div>
                    ) : (
                      row.date
                    )}
                  </td>
                  <td className="border border-slate-500 py-1.5 px-1.5 font-mono text-[13px] whitespace-nowrap !text-black font-semibold" style={{ color: '#000000' }}>
                    {row.startTime}
                  </td>
                  <td className="border border-slate-500 py-1.5 px-1.5 font-mono text-[13px] whitespace-nowrap !text-black font-semibold" style={{ color: '#000000' }}>
                    {row.stopTime}
                  </td>
                  <td className="border border-slate-500 py-1.5 px-1.5 text-left text-[13px] font-semibold truncate w-28 max-w-[110px] !text-black" style={{ color: '#000000' }}>
                    {row.task}
                    {row.hasFlha && (
                      <span className="ml-1.5 inline-block text-[9.5px] font-extrabold text-emerald-900 bg-emerald-100 px-1 py-0.2 rounded border border-emerald-500 uppercase tracking-tighter">
                        FLHA
                      </span>
                    )}
                  </td>
                  <td className="border border-slate-500 py-1.5 px-1.5 text-left text-[13px] font-semibold !text-black" style={{ color: '#000000' }}>
                    {row.isOutOfTown ? (
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate">{row.client}</span>
                        <span
                          className="inline-block shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider border border-sky-700 bg-sky-100 text-sky-950"
                          style={{ backgroundColor: '#e0f2fe', borderColor: '#0369a1', color: '#082f49' }}
                        >
                          OUT OF TOWN
                        </span>
                      </div>
                    ) : (
                      <span className="block truncate">{row.client}</span>
                    )}
                  </td>
                  <td 
                    className={`border border-slate-500 py-1.5 px-1.5 font-mono text-sm font-extrabold whitespace-nowrap ${
                      row.hasOvertime 
                        ? 'bg-amber-50 text-amber-950 border-l-2 border-amber-600 !text-amber-950' 
                        : '!text-black'
                    }`}
                    style={
                      row.hasOvertime 
                        ? { color: '#78350f', backgroundColor: '#fffbeb', borderLeftColor: '#d97706' } 
                        : { color: '#000000' }
                    }
                  >
                    {row.totalHours > 0 ? (
                      <div className="flex items-center justify-center gap-1.5">
                        <span className="font-extrabold">{row.totalHours.toFixed(2)}</span>
                        {row.hasOvertime && (
                          <span 
                            className="bg-amber-100 text-amber-950 border border-amber-500 font-extrabold text-[10px] px-1 rounded inline-block tracking-tight shrink-0"
                            style={{ color: '#78350f', borderColor: '#d97706', backgroundColor: '#fef3c7' }}
                          >
                            OT
                          </span>
                        )}
                      </div>
                    ) : ''}
                  </td>
                </tr>

                {row.isLastOfMultiJob && (
                  <tr
                    data-day-total-row="true"
                    data-day-date={row.date}
                    data-job-count={String(row.jobCount)}
                    data-day-total-hours={row.dayTotalHours.toFixed(2)}
                    className="h-8 bg-indigo-100/90 border-b-2 border-b-slate-700 text-xs font-extrabold"
                    style={{ backgroundColor: '#e0e7ff', color: '#1e1b4b' }}
                  >
                    <td
                      colSpan={5}
                      className="border border-slate-500 border-l-4 border-l-indigo-700 py-1.5 px-2.5 text-right font-sans"
                      style={{ color: '#1e1b4b', borderLeftWidth: '4px', borderLeftColor: '#4338ca' }}
                    >
                      <span className="uppercase tracking-wider font-extrabold">
                        Day Total ({row.date} • {row.jobCount} Jobs):
                      </span>
                      <span className="ml-2 font-mono text-[11px] font-bold text-slate-900" style={{ color: '#0f172a' }}>
                        Reg {row.dayRegHours.toFixed(2)}h{row.dayOtHours > 0 ? ` • OT ${row.dayOtHours.toFixed(2)}h` : ''}
                      </span>
                    </td>
                    <td
                      className="border border-slate-500 py-1.5 px-1.5 text-center font-mono text-[13px] font-black text-indigo-950"
                      style={{ color: '#1e1b4b' }}
                    >
                      {row.dayTotalHours.toFixed(2)} hrs
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}

            {/* Blank Filler Rows matching reference layout */}
            {Array.from({ length: emptyRowsCount }).map((_, idx) => (
              <tr key={`empty-${idx}`} className="h-7.5 border-b border-slate-400">
                <td className="border border-slate-400"></td>
                <td className="border border-slate-400"></td>
                <td className="border border-slate-400"></td>
                <td className="border border-slate-400 w-28 max-w-[110px]"></td>
                <td className="border border-slate-400"></td>
                <td className="border border-slate-400"></td>
              </tr>
            ))}

            {/* TOTAL SUMMARY ROW */}
            <tr className="bg-slate-200 font-extrabold border-t-2 border-slate-700 text-center text-[13px] h-10">
              <td colSpan={4} className="border border-slate-600 py-2 px-3 text-left font-extrabold !text-black font-sans" style={{ color: '#000000' }}>
                Timesheet Total
              </td>
              <td className="border border-slate-600 py-2 px-2 text-center font-extrabold !text-black font-sans" style={{ color: '#000000' }}>
                Total
              </td>
              <td className="border border-slate-600 py-2 px-2 font-mono !text-black font-black text-sm" style={{ color: '#000000' }}>
                {grandTotalHours > 0 ? grandTotalHours.toFixed(2) : '0.00'}
              </td>
            </tr>
            {/* REGULAR / OVERTIME / GRAND TOTAL BREAKDOWN ROW */}
            <tr className="bg-slate-100 font-extrabold border-t border-slate-600 text-[13px] h-10">
              <td colSpan={2} className="border border-slate-600 py-2 px-3 text-right font-sans !text-black" style={{ color: '#000000' }}>
                Total Regular Hours: <span className="font-mono font-black ml-1.5 text-sm !text-black" style={{ color: '#000000' }}>{totalRegularHours.toFixed(2)}</span>
              </td>
              <td colSpan={2} className="border border-slate-600 py-2 px-3 text-right font-sans text-amber-950 bg-amber-50" style={{ color: '#78350f', backgroundColor: '#fffbeb' }}>
                Total Overtime Hours: <span className="font-mono font-black text-amber-950 ml-1.5 text-sm" style={{ color: '#78350f' }}>{totalOvertimeHours.toFixed(2)}</span>
              </td>
              <td colSpan={2} className="border border-slate-600 py-2 px-3 text-center font-sans text-black bg-blue-50/90" style={{ color: '#000000' }}>
                Grand Total: <span className="font-mono font-black text-blue-950 ml-1.5 text-sm" style={{ color: '#172554' }}>{grandTotalHours.toFixed(2)} hrs</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* SUMMARY HIGHLIGHT CARDS FOR PRINT / REVIEW */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3 mb-6 p-3 bg-slate-50 border border-slate-400 rounded-lg text-black font-sans text-[13px]" style={{ color: '#000000' }}>
        <div className="p-3 bg-white border border-slate-400 rounded-md text-center">
          <span className="block text-[11px] font-extrabold text-slate-900 uppercase tracking-wider" style={{ color: '#0f172a' }}>Total Regular Hours</span>
          <span className="block text-lg font-black !text-black font-mono mt-0.5" style={{ color: '#000000' }}>{totalRegularHours.toFixed(2)} hrs</span>
        </div>
        <div 
          className="p-3 bg-amber-50 border-2 border-amber-600 rounded-md text-center shadow-sm"
          style={{ borderColor: '#d97706', backgroundColor: '#fffbeb' }}
        >
          <span className="block text-[11px] font-extrabold uppercase tracking-wider text-amber-950" style={{ color: '#78350f' }}>
            TOTAL OVERTIME HOURS
          </span>
          <div className="flex items-center justify-center gap-1.5 mt-0.5">
            <span className="text-lg font-black font-mono text-amber-950" style={{ color: '#78350f' }}>
              {totalOvertimeHours.toFixed(2)} hrs
            </span>
            {totalOvertimeHours > 0 && (
              <span 
                className="bg-amber-100 text-amber-950 border border-amber-500 font-extrabold text-[10.5px] px-1 rounded inline-block tracking-tight"
                style={{ color: '#78350f', borderColor: '#d97706', backgroundColor: '#fef3c7' }}
              >
                OT
              </span>
            )}
          </div>
        </div>
        <div className="p-3 bg-blue-50 border border-blue-400 rounded-md text-center">
          <span className="block text-[11px] font-extrabold text-blue-950 uppercase tracking-wider" style={{ color: '#172554' }}>Grand Total Hours</span>
          <span className="block text-lg font-black text-blue-950 font-mono mt-0.5" style={{ color: '#172554' }}>{grandTotalHours.toFixed(2)} hrs</span>
        </div>
      </div>

      {hasOutOfTown && (
        <div
          data-out-of-town-summary="true"
          data-out-of-town-hours={outOfTownHours.toFixed(2)}
          data-out-of-town-dates={outOfTownDates}
          data-out-of-town-overtime-hours={hasOutOfTownOvertime ? outOfTownOvertimeHours.toFixed(2) : undefined}
          className="mb-6 p-3.5 rounded-lg border-2 border-sky-700 bg-sky-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[13px]"
          style={{ backgroundColor: '#f0f9ff', borderColor: '#0369a1', color: '#082f49' }}
        >
          <div>
            <span className="font-extrabold uppercase tracking-wider block text-[11px]" style={{ color: '#082f49' }}>
              Out of Town Work Confirmation
            </span>
            <span className="font-semibold" style={{ color: '#082f49' }}>
              Out-of-town shift dates: <strong className="font-mono font-extrabold">{outOfTownDates}</strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 sm:justify-end">
            <div className="text-left sm:text-right">
              <span className="block text-[10px] font-extrabold uppercase tracking-wider" style={{ color: '#082f49' }}>
                Out of Town Total
              </span>
              <span className="font-mono font-black text-base" style={{ color: '#082f49' }}>
                {outOfTownHours.toFixed(2)} hrs ({outOfTownRows.length} shift{outOfTownRows.length > 1 ? 's' : ''})
              </span>
            </div>
            {hasOutOfTownOvertime && (
              <div
                data-out-of-town-overtime-box="true"
                className="px-3 py-1.5 rounded-md border-2 border-amber-600 bg-amber-50 text-left sm:text-right"
                style={{ backgroundColor: '#fef3c7', borderColor: '#d97706', color: '#78350f' }}
              >
                <span className="block text-[10px] font-extrabold uppercase tracking-wider" style={{ color: '#78350f' }}>
                  Out of Town Overtime Total
                </span>
                <span className="font-mono font-black text-base" style={{ color: '#78350f' }}>
                  {outOfTownOvertimeHours.toFixed(2)} hrs
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* COMMENTS & CARRY OVER HOURS SECTION */}
      <ReportCommentsCarryOverSection
        comments={comments}
        carryOverHours={carryOverHours}
      />

      {/* SIGNATURES SECTION */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-6 pt-6 sm:pt-12 pb-4 sm:pb-6 px-1 sm:px-4">
        <div className="w-full sm:w-auto text-left space-y-1">
          <div className="w-full sm:w-56 md:w-64 border-b border-black mb-1.5" />
          <p className="text-[13px] font-bold text-black" style={{ color: '#000000' }}>Employee signature</p>
        </div>
        <div className="w-full sm:w-auto text-left sm:text-right space-y-1">
          <div className="w-full sm:w-56 md:w-64 border-b border-black mb-1.5 sm:ml-auto" />
          <p className="text-[13px] font-bold text-black" style={{ color: '#000000' }}>Approved by signature</p>
        </div>
      </div>

      {/* FOOTER */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-1 text-[11px] text-slate-800 pt-4 sm:pt-8 border-t border-slate-300 mt-4 sm:mt-6 font-mono font-medium" style={{ color: '#1e293b' }}>
        <span>{footerCopyright}</span>
        <span>{version}</span>
      </div>
    </div>
  );
};

export default JobTimeSheetPrintout;
