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
  const hasComments = trimmedComments !== '';

  if (!hasCarryOver && !hasComments) {
    return null;
  }

  const parsedCarryOver = hasCarryOver ? Number(rawCarryOver) : NaN;
  const formattedCarryOver = hasCarryOver
    ? (!Number.isNaN(parsedCarryOver) ? `${parsedCarryOver.toFixed(2)} hrs` : rawCarryOver)
    : '';

  const sectionTitle = hasCarryOver && hasComments
    ? 'Comments & Carry Over Hours'
    : hasCarryOver
      ? 'Carry Over Hours'
      : 'Comments';

  return (
    <div
      data-comments-carryover-section="true"
      data-carry-over-hours={formattedCarryOver}
      data-report-comments={trimmedComments}
      className="mt-4 mb-5 p-3.5 rounded-lg border border-slate-500 bg-slate-50 text-black font-sans text-[13px] print-bg-slate-50 print-border-slate-200 print-avoid-break"
      style={{ backgroundColor: '#f8fafc', borderColor: '#64748b', color: '#000000' }}
    >
      <div className="flex items-center justify-between border-b border-slate-400 pb-1.5 mb-2.5">
        <span
          className="text-[11px] font-extrabold uppercase tracking-wider text-black"
          style={{ color: '#000000' }}
        >
          {sectionTitle}
        </span>
      </div>

      <div className={`grid grid-cols-1 ${hasCarryOver && hasComments ? 'sm:grid-cols-4' : ''} gap-2.5 items-stretch`}>
        {hasCarryOver && (
          <div
            className={`${hasComments ? 'sm:col-span-1' : ''} p-2.5 rounded-md border border-slate-400 bg-white flex flex-col justify-between`}
            style={{ backgroundColor: '#ffffff', borderColor: '#94a3b8' }}
          >
            <span
              className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-900 mb-1"
              style={{ color: '#0f172a' }}
            >
              Carry Over Hours
            </span>
            <span
              className="block font-mono text-base font-black text-black"
              style={{ color: '#000000' }}
            >
              {formattedCarryOver}
            </span>
          </div>
        )}

        {hasComments && (
          <div
            className={`${hasCarryOver ? 'sm:col-span-3' : ''} p-2.5 rounded-md border border-slate-400 bg-white flex flex-col justify-between`}
            style={{ backgroundColor: '#ffffff', borderColor: '#94a3b8' }}
          >
            <span
              className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-900 mb-1"
              style={{ color: '#0f172a' }}
            >
              Comments / Notes
            </span>
            <p
              className="text-[13px] font-medium text-black whitespace-pre-wrap break-words leading-relaxed font-sans"
              style={{ color: '#000000' }}
            >
              {trimmedComments}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default ReportCommentsCarryOverSection;
