import React from 'react';

interface ReportCommentsCarryOverSectionProps {
  comments?: string;
  carryOverHours?: number | string;
}

export const ReportCommentsCarryOverSection: React.FC<ReportCommentsCarryOverSectionProps> = ({
  comments,
  carryOverHours
}) => {
  const trimmedComments = (comments || '').trim();
  const rawCarryOver = carryOverHours !== undefined && carryOverHours !== null ? String(carryOverHours).trim() : '';
  const hasCarryOver = rawCarryOver !== '';
  const parsedCarryOver = hasCarryOver ? Number(rawCarryOver) : NaN;
  const formattedCarryOver = hasCarryOver
    ? (!Number.isNaN(parsedCarryOver) ? `${parsedCarryOver.toFixed(2)} hrs` : rawCarryOver)
    : '';

  return (
    <div
      data-comments-carryover-section="true"
      data-carry-over-hours={formattedCarryOver}
      data-report-comments={trimmedComments}
      className="mt-4 mb-5 p-3.5 rounded-lg border border-slate-400 bg-slate-50 text-slate-950 font-sans text-xs print-bg-slate-50 print-border-slate-200 print-avoid-break"
      style={{ backgroundColor: '#f8fafc', borderColor: '#94a3b8', color: '#0f172a' }}
    >
      <div className="flex items-center justify-between border-b border-slate-300 pb-1.5 mb-2.5">
        <span
          className="text-[10px] font-extrabold uppercase tracking-wider text-slate-800"
          style={{ color: '#1e293b' }}
        >
          Comments &amp; Carry Over Hours
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-stretch">
        {/* Carry Over Hours */}
        <div
          className="sm:col-span-1 p-2.5 rounded-md border border-slate-300 bg-white flex flex-col justify-between"
          style={{ backgroundColor: '#ffffff', borderColor: '#cbd5e1' }}
        >
          <span
            className="block text-[9px] font-bold uppercase tracking-wider text-slate-600 mb-1.5"
            style={{ color: '#475569' }}
          >
            Carry Over Hours
          </span>
          {hasCarryOver ? (
            <span
              className="block font-mono text-sm font-black text-slate-950"
              style={{ color: '#0f172a' }}
            >
              {formattedCarryOver}
            </span>
          ) : (
            <div className="pt-2 flex items-end gap-1.5">
              <div className="flex-1 border-b border-slate-400 h-4" />
              <span className="font-mono text-[10px] font-semibold text-slate-600" style={{ color: '#475569' }}>
                hrs
              </span>
            </div>
          )}
        </div>

        {/* Comments */}
        <div
          className="sm:col-span-3 p-2.5 rounded-md border border-slate-300 bg-white flex flex-col justify-between"
          style={{ backgroundColor: '#ffffff', borderColor: '#cbd5e1' }}
        >
          <span
            className="block text-[9px] font-bold uppercase tracking-wider text-slate-600 mb-1"
            style={{ color: '#475569' }}
          >
            Comments / Notes
          </span>
          {trimmedComments ? (
            <p
              className="text-xs text-slate-950 whitespace-pre-wrap break-words leading-relaxed font-sans"
              style={{ color: '#0f172a' }}
            >
              {trimmedComments}
            </p>
          ) : (
            <div className="space-y-2 pt-1">
              <div className="border-b border-slate-300 h-4" />
              <div className="border-b border-slate-300 h-4" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ReportCommentsCarryOverSection;
