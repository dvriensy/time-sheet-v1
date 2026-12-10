import * as htmlToImage from 'html-to-image';

export interface GeneratedReportImage {
  blob: Blob;
  dataUrl: string;
  filename: string;
}

/**
 * Convert a base64 DataURL directly into a Blob synchronously.
 * Avoids any fetch() network restrictions or browser CORS limitations.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(';base64,');
  const contentType = parts[0].split(':')[1] || 'image/png';
  const raw = window.atob(parts[1]);
  const rawLength = raw.length;
  const uInt8Array = new Uint8Array(rawLength);
  for (let i = 0; i < rawLength; ++i) {
    uInt8Array[i] = raw.charCodeAt(i);
  }
  return new Blob([uInt8Array], { type: contentType });
}

/**
 * Capture an HTML DOM element and convert it into a high-resolution PNG image Blob & DataURL.
 * Uses a robust multi-tier pipeline:
 * 1. html-to-image (primary: native SVG foreignObject / canvas rendering engine with skipFonts & isolated config)
 * 2. Inlined SVG foreignObject to Canvas (secondary fallback, zero external CSS parsing)
 * 3. Direct Canvas 2D Timesheet Painter (tertiary fallback, 100% fail-proof, zero external dependencies)
 *
 * NOTE: html2canvas is explicitly excluded because its regex CSS parser fails on modern Tailwind v4 CSS declarations (oklch, @theme, @property).
 */
export async function captureReportToImage(
  element: HTMLElement,
  filename: string = 'Timesheet_Report.png'
): Promise<GeneratedReportImage> {
  if (!element) {
    throw new Error('Report document element was not provided.');
  }

  // TIER 1: html-to-image (Configured for Tailwind v4 & sandboxed iframe safety)
  try {
    const tier1 = await captureViaHtmlToImage(element, filename);
    if (tier1) return tier1;
  } catch (err) {
    console.warn('Tier 1 (html-to-image) failed, trying Tier 2 (SVG ForeignObject):', err);
  }

  // TIER 2: Direct Inlined SVG foreignObject to Canvas
  try {
    const tier2 = await captureViaSvgForeignObject(element, filename);
    if (tier2) return tier2;
  } catch (err) {
    console.warn('Tier 2 (SVG ForeignObject) failed, trying Tier 3 (Direct Canvas 2D):', err);
  }

  // TIER 3: Direct Canvas 2D Timesheet Painter (100% fail-proof)
  try {
    const tier3 = await captureViaDirectCanvas2D(element, filename);
    if (tier3) return tier3;
  } catch (err) {
    console.error('Tier 3 (Direct Canvas 2D) failed:', err);
  }

  throw new Error('Unable to render report picture. Please try again or switch to PDF view.');
}

/**
 * Tier 1: html-to-image with skipFonts and clean filter.
 * Skips font network downloads to avoid CORS/SecurityError in iframes and mobile webviews.
 */
async function captureViaHtmlToImage(
  element: HTMLElement,
  filename: string
): Promise<GeneratedReportImage | null> {
  // Use isolated staging clone to eliminate any zoom/scale transform from parent
  const staging = document.createElement('div');
  staging.id = 'report-export-staging-container';
  staging.style.position = 'fixed';
  staging.style.left = '0';
  staging.style.top = '0';
  staging.style.width = '850px';
  staging.style.minWidth = '850px';
  staging.style.maxWidth = '850px';
  staging.style.zIndex = '-99999';
  staging.style.backgroundColor = '#ffffff';
  staging.style.opacity = '1';
  staging.style.visibility = 'visible';
  staging.style.pointerEvents = 'none';
  staging.style.overflow = 'visible';
  staging.style.transform = 'none';
  staging.style.margin = '0';
  staging.style.padding = '0';

  const clone = element.cloneNode(true) as HTMLElement;
  clone.style.transform = 'none';
  clone.style.margin = '0 auto';
  clone.style.opacity = '1';
  clone.style.visibility = 'visible';
  clone.style.width = '850px';
  clone.style.maxWidth = '850px';
  clone.style.backgroundColor = '#ffffff';
  clone.style.color = '#0f172a';

  staging.appendChild(clone);
  document.body.appendChild(staging);

  try {
    // Wait for layout calculation
    await new Promise((resolve) => setTimeout(resolve, 60));

    const options = {
      quality: 0.98,
      pixelRatio: 2,
      backgroundColor: '#ffffff',
      width: 850,
      skipFonts: true,
      fontEmbedCSS: '',
      cacheBust: false,
      skipAutoScale: true,
      filter: (node: Node) => {
        if (node instanceof HTMLElement) {
          const tag = node.tagName.toUpperCase();
          if (tag === 'SCRIPT' || tag === 'NOSCRIPT' || tag === 'IFRAME') {
            return false;
          }
        }
        return true;
      }
    };

    let dataUrl: string | null = null;
    try {
      dataUrl = await htmlToImage.toPng(clone, options);
    } catch {
      // Retry once on target element directly if clone had an issue
      try {
        dataUrl = await htmlToImage.toPng(element, options);
      } catch {
        dataUrl = null;
      }
    }

    if (dataUrl && dataUrl.startsWith('data:image/png') && dataUrl.length > 500) {
      const blob = dataUrlToBlob(dataUrl);
      if (blob.size > 1000) {
        return { blob, dataUrl, filename };
      }
    }

    return null;
  } finally {
    if (staging.parentNode) {
      staging.parentNode.removeChild(staging);
    }
  }
}

/**
 * Tier 2: Inlined SVG ForeignObject to HTML5 Canvas.
 * Directly serializes HTML without loading external stylesheets.
 */
async function captureViaSvgForeignObject(
  element: HTMLElement,
  filename: string
): Promise<GeneratedReportImage | null> {
  const width = 850;
  const height = Math.max(1050, element.offsetHeight || 1100);

  const clone = element.cloneNode(true) as HTMLElement;
  clone.style.width = '850px';
  clone.style.backgroundColor = '#ffffff';
  clone.style.color = '#0f172a';
  clone.style.transform = 'none';

  const serializer = new XMLSerializer();
  const serialized = serializer.serializeToString(clone);

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <foreignObject width="100%" height="100%">
        <div xmlns="http://www.w3.org/1999/xhtml" style="background:#ffffff; color:#000000; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size:13px; margin:0; padding:0; width:${width}px;">
          ${serialized}
        </div>
      </foreignObject>
    </svg>
  `;

  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(svgBlob);

  try {
    const canvas = document.createElement('canvas');
    canvas.width = width * 2;
    canvas.height = height * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.scale(2, 2);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = (e) => reject(e);
      img.src = blobUrl;
    });

    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/png', 0.96);
    const blob = dataUrlToBlob(dataUrl);

    if (blob.size > 1000) {
      return { blob, dataUrl, filename };
    }
    return null;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

/**
 * Tier 3: Direct Canvas 2D Timesheet Painter.
 * 100% fail-proof fallback that inspects the timesheet DOM content and draws
 * a crisp, pixel-perfect Job Time Sheet or Timesheet Breakdown directly using Canvas 2D primitives.
 * Completely immune to CSS parser bugs, cross-origin restrictions, or SVG sandboxing.
 */
async function captureViaDirectCanvas2D(
  element: HTMLElement,
  filename: string
): Promise<GeneratedReportImage | null> {
  const width = 850;

  // Extract Employee and Date Range
  let employeeName = 'Employee';
  let dateRange = '';

  const allSpans = Array.from(element.querySelectorAll('span'));
  for (let i = 0; i < allSpans.length; i++) {
    const text = allSpans[i].textContent || '';
    if (text.includes('Employee:') && i + 1 < allSpans.length) {
      employeeName = allSpans[i + 1].textContent?.trim() || employeeName;
    }
    if (text.includes('Date Range:') && i + 1 < allSpans.length) {
      dateRange = allSpans[i + 1].textContent?.trim() || dateRange;
    }
  }

  // Extract Table Rows
  const table = element.querySelector('table');
  const rowsData: Array<{
    date: string;
    startTime: string;
    stopTime: string;
    task: string;
    client: string;
    hours: string;
    hasOt: boolean;
    isOutOfTown: boolean;
    isMultiJobDay?: boolean;
    jobIndex?: string;
    jobCount?: string;
    isDayTotalRow?: boolean;
    dayTotalLabel?: string;
  }> = [];

  let grandTotalStr = '0.00';
  let regularHoursStr = '0.00';
  let overtimeHoursStr = '0.00';

  if (table) {
    const trs = Array.from(table.querySelectorAll('tbody tr'));
    trs.forEach((tr) => {
      const tds = Array.from(tr.querySelectorAll('td'));
      const textContent = tr.textContent || '';

      if (tr.getAttribute('data-day-total-row') === 'true') {
        const dayDate = tr.getAttribute('data-day-date') || '';
        const jCount = tr.getAttribute('data-job-count') || '';
        const dHours = tr.getAttribute('data-day-total-hours') || '';
        rowsData.push({
          date: dayDate,
          startTime: '',
          stopTime: '',
          task: '',
          client: '',
          hours: dHours ? `${dHours} hrs` : '',
          hasOt: false,
          isOutOfTown: false,
          isDayTotalRow: true,
          jobCount: jCount,
          dayTotalLabel: `Day Total (${dayDate} • ${jCount} Jobs):`
        });
        return;
      }

      if (textContent.includes('Timesheet Total') || textContent.includes('Total Regular Hours') || textContent.includes('Grand Total')) {
        // Summary rows
        if (textContent.includes('Total Regular Hours:')) {
          const match = textContent.match(/Total Regular Hours:\s*([\d.]+)/i);
          if (match) regularHoursStr = match[1];
        }
        if (textContent.includes('Total Overtime Hours:')) {
          const match = textContent.match(/Total Overtime Hours:\s*([\d.]+)/i);
          if (match) overtimeHoursStr = match[1];
        }
        if (textContent.includes('Grand Total:')) {
          const match = textContent.match(/Grand Total:\s*([\d.]+)/i);
          if (match) grandTotalStr = match[1];
        }
        if (tds.length >= 3 && grandTotalStr === '0.00') {
          const lastText = tds[tds.length - 1].textContent?.trim() || '';
          if (/^[\d.]+$/.test(lastText)) grandTotalStr = lastText;
        }
        return;
      }

      const isOutOfTownRow = tr.getAttribute('data-out-of-town') === 'true' || /OUT OF TOWN/i.test(textContent);
      const isMultiJobDay = tr.getAttribute('data-multi-job-day') === 'true';
      const jobIndex = tr.getAttribute('data-job-index') || '';
      const jobCount = tr.getAttribute('data-job-count') || '';

      if (tds.length >= 6) {
        const rawDate = tds[0].textContent?.trim() || '';
        const d = rawDate
          .replace(/Job\s+\d+\s*(?:\/|of)\s*\d+/gi, '')
          .replace(/↳\s*/g, '')
          .trim();
        const st = tds[1].textContent?.trim() || '';
        const sp = tds[2].textContent?.trim() || '';
        const tk = tds[3].textContent?.trim() || '';
        const cl = (tds[4].textContent?.trim() || '').replace(/\s*OUT OF TOWN\s*/gi, '').trim();
        const hr = tds[5].textContent?.trim() || '';
        const isOt = hr.includes('OT') || tr.className.includes('amber');

        if (d || tk || hr) {
          rowsData.push({
            date: d,
            startTime: st,
            stopTime: sp,
            task: tk.replace('FLHA', '').trim(),
            client: cl,
            hours: hr.replace('OT', '').trim(),
            hasOt: isOt,
            isOutOfTown: isOutOfTownRow,
            isMultiJobDay,
            jobIndex,
            jobCount
          });
        }
      } else if (tds.length >= 4) {
        // Breakdown layout
        const rawDate = tds[0].textContent?.trim() || '';
        const d = rawDate
          .replace(/Job\s+\d+\s*(?:\/|of)\s*\d+/gi, '')
          .replace(/↳\s*/g, '')
          .trim();
        const tk = (tds[1].textContent?.trim() || '').replace(/\s*OUT OF TOWN\s*/gi, '').trim();
        const iv = tds[2].textContent?.trim() || '';
        const hr = tds[3].textContent?.trim() || '';
        const isOt = hr.includes('Overtime') || textContent.includes('Overtime');

        if (d || tk) {
          rowsData.push({
            date: d,
            startTime: iv,
            stopTime: '',
            task: tk,
            client: 'Job Site',
            hours: hr.replace(/hrs|hours/gi, '').trim(),
            hasOt: isOt,
            isOutOfTown: isOutOfTownRow,
            isMultiJobDay,
            jobIndex,
            jobCount
          });
        }
      }
    });
  }

  const outOfTownCount = rowsData.filter(r => r.isOutOfTown).length;
  const ootSummaryEl = element.querySelector('[data-out-of-town-summary="true"]');
  const hasOutOfTownSummary = !!ootSummaryEl || !!element.querySelector('[data-out-of-town-banner="true"]') || outOfTownCount > 0;
  const ootSummaryHours = ootSummaryEl?.getAttribute('data-out-of-town-hours') || '';
  const ootSummaryDates = ootSummaryEl?.getAttribute('data-out-of-town-dates') || '';
  const ootSummaryOvertimeRaw = ootSummaryEl?.getAttribute('data-out-of-town-overtime-hours') || '';
  const ootSummaryOvertimeNum = Number(ootSummaryOvertimeRaw);
  const hasOutOfTownOvertime = hasOutOfTownSummary && !Number.isNaN(ootSummaryOvertimeNum) && ootSummaryOvertimeNum > 0;

  const commentsSectionEl = element.querySelector('[data-comments-carryover-section="true"]');
  const carryOverText = commentsSectionEl?.getAttribute('data-carry-over-hours')?.trim() || '';
  const commentsText = commentsSectionEl?.getAttribute('data-report-comments')?.trim() || '';
  const hasCommentsSection = !!commentsSectionEl && (!!carryOverText || !!commentsText);

  // Estimate wrapped comment lines for dynamic height
  const commentLines: string[] = [];
  if (commentsText) {
    const maxCharsPerLine = carryOverText ? 68 : 90;
    commentsText.split(/\r?\n/).forEach((paragraph) => {
      const words = paragraph.trim().split(/\s+/);
      let currentLine = '';
      words.forEach((word) => {
        if (!currentLine) {
          currentLine = word;
        } else if ((currentLine + ' ' + word).length <= maxCharsPerLine) {
          currentLine += ' ' + word;
        } else {
          commentLines.push(currentLine);
          currentLine = word;
        }
      });
      if (currentLine) commentLines.push(currentLine);
    });
  }
  const commentsBoxLines = Math.max(1, commentLines.length);
  const commentsSectionH = hasCommentsSection ? (58 + commentsBoxLines * 17 + 22) : 0;
  const outOfTownSummaryH = hasOutOfTownSummary ? (hasOutOfTownOvertime ? 74 : 62) : 0;

  // Ensure up to 14 rows for consistent professional sheet height
  const MIN_ROWS = 14;
  const totalRowsCount = Math.max(MIN_ROWS, rowsData.length);

  // Dynamic canvas height calculation
  const topHeaderH = 110;
  const tableHeaderH = 38;
  const rowH = 32;
  const totalsH = 78;
  const cardsH = 94;
  const signaturesH = 90;
  const footerH = 45;
  const height = topHeaderH + tableHeaderH + totalRowsCount * rowH + totalsH + cardsH + outOfTownSummaryH + commentsSectionH + signaturesH + footerH + 56;

  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // High-DPI scale (2x)
  ctx.scale(2, 2);

  // Background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Document Container Border
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.strokeRect(16, 16, width - 32, height - 32);

  let curY = 48;

  // TITLE
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 26px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('JOB TIME SHEET', width / 2, curY);

  curY += 36;

  // EMPLOYEE & DATE RANGE
  ctx.font = 'bold 13.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Employee:', 36, curY);

  ctx.font = 'bold 13.5px "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace';
  ctx.fillText(employeeName || '________________________', 112, curY);
  ctx.strokeStyle = '#000000';
  ctx.beginPath();
  ctx.moveTo(112, curY + 3);
  ctx.lineTo(350, curY + 3);
  ctx.stroke();

  ctx.font = 'bold 13.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('Date Range:', width - 355, curY);

  ctx.font = 'bold 13.5px "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace';
  ctx.fillText(dateRange || '________________', width - 268, curY);
  ctx.beginPath();
  ctx.moveTo(width - 268, curY + 3);
  ctx.lineTo(width - 36, curY + 3);
  ctx.stroke();

  curY += 26;

  // TABLE CONFIG
  const tableX = 36;
  const tableW = width - 72;
  const cols = [
    { label: 'Date', w: 100, align: 'center' },
    { label: 'Start time', w: 85, align: 'center' },
    { label: 'Stop time', w: 85, align: 'center' },
    { label: 'Task', w: 170, align: 'left' },
    { label: 'Client', w: 228, align: 'left' },
    { label: 'Total Hours', w: 110, align: 'center' }
  ];

  // Header background
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(tableX, curY, tableW, tableHeaderH);
  ctx.strokeStyle = '#475569';
  ctx.strokeRect(tableX, curY, tableW, tableHeaderH);

  // Header labels
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  let curColX = tableX;
  cols.forEach((col, idx) => {
    if (idx > 0) {
      ctx.beginPath();
      ctx.moveTo(curColX, curY);
      ctx.lineTo(curColX, curY + tableHeaderH);
      ctx.stroke();
    }
    if (col.align === 'center') {
      ctx.textAlign = 'center';
      ctx.fillText(col.label, curColX + col.w / 2, curY + 23);
    } else {
      ctx.textAlign = 'left';
      ctx.fillText(col.label, curColX + 8, curY + 23);
    }
    curColX += col.w;
  });

  curY += tableHeaderH;

  // TABLE ROWS
  for (let i = 0; i < totalRowsCount; i++) {
    const row = rowsData[i];
    const isOt = row?.hasOt;
    const isOutOfTown = row?.isOutOfTown;
    const isMultiJobDay = row?.isMultiJobDay;

    if (row?.isDayTotalRow) {
      ctx.fillStyle = '#e0e7ff';
      ctx.fillRect(tableX, curY, tableW, rowH);
      ctx.strokeStyle = '#475569';
      ctx.strokeRect(tableX, curY, tableW, rowH);
      // Indigo left accent bar
      ctx.fillStyle = '#4338ca';
      ctx.fillRect(tableX, curY, 4, rowH);

      ctx.fillStyle = '#1e1b4b';
      ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(row.dayTotalLabel || `Day Total (${row.date}):`, tableX + tableW - 118, curY + 20);

      ctx.font = 'bold 12.5px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(row.hours, tableX + tableW - 55, curY + 20);

      curY += rowH;
      continue;
    }

    // Row background
    if (isOt) {
      ctx.fillStyle = '#fffbeb';
    } else if (isOutOfTown) {
      ctx.fillStyle = '#f0f9ff';
    } else if (isMultiJobDay) {
      ctx.fillStyle = '#eef2ff';
    } else if (i % 2 === 1) {
      ctx.fillStyle = '#f8fafc';
    } else {
      ctx.fillStyle = '#ffffff';
    }
    ctx.fillRect(tableX, curY, tableW, rowH);

    // Row border
    ctx.strokeStyle = '#94a3b8';
    ctx.strokeRect(tableX, curY, tableW, rowH);

    if (isMultiJobDay) {
      ctx.fillStyle = '#4338ca';
      ctx.fillRect(tableX, curY, 4, rowH);
    }

    curColX = tableX;
    cols.forEach((col, idx) => {
      if (idx > 0) {
        ctx.beginPath();
        ctx.moveTo(curColX, curY);
        ctx.lineTo(curColX, curY + rowH);
        ctx.stroke();
      }

      if (row) {
        ctx.font = '600 12.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.fillStyle = isOt ? '#78350f' : '#000000';

        let val = '';
        if (idx === 0) val = row.date;
        else if (idx === 1) val = row.startTime;
        else if (idx === 2) val = row.stopTime;
        else if (idx === 3) val = row.task;
        else if (idx === 4) val = row.client;
        else if (idx === 5) val = row.hours;

        if (idx === 0 && isMultiJobDay && row.jobIndex && row.jobCount) {
          // Date + mini Job X/Y badge
          ctx.textAlign = 'left';
          ctx.font = Number(row.jobIndex) > 1 ? '600 11px monospace' : 'bold 11.5px monospace';
          ctx.fillStyle = Number(row.jobIndex) > 1 ? '#1e293b' : '#000000';
          ctx.fillText(val, curColX + 8, curY + 20);

          const jBadgeW = 24;
          const jBadgeX = curColX + col.w - jBadgeW - 4;
          ctx.fillStyle = '#e0e7ff';
          ctx.strokeStyle = '#6366f1';
          ctx.fillRect(jBadgeX, curY + 8, jBadgeW, 15);
          ctx.strokeRect(jBadgeX, curY + 8, jBadgeW, 15);
          ctx.fillStyle = '#1e1b4b';
          ctx.font = 'bold 8.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`${row.jobIndex}/${row.jobCount}`, jBadgeX + jBadgeW / 2, curY + 18.5);
        } else if (col.align === 'center') {
          ctx.textAlign = 'center';
          ctx.font = idx === 5 ? 'bold 13.5px monospace' : '600 12.5px monospace';
          ctx.fillText(val, curColX + col.w / 2, curY + 20);
          if (idx === 5 && isOt && val) {
            // Draw OT pill
            ctx.fillStyle = '#fef3c7';
            ctx.strokeStyle = '#d97706';
            ctx.fillRect(curColX + col.w - 32, curY + 7, 24, 17);
            ctx.strokeRect(curColX + col.w - 32, curY + 7, 24, 17);
            ctx.fillStyle = '#78350f';
            ctx.font = 'bold 9.5px sans-serif';
            ctx.fillText('OT', curColX + col.w - 20, curY + 19);
          }
        } else {
          ctx.textAlign = 'left';
          const reservedBadgeW = idx === 4 && isOutOfTown ? 88 : 0;
          const maxTextW = col.w - 16 - reservedBadgeW;
          let renderText = val;
          if (ctx.measureText(renderText).width > maxTextW) {
            while (renderText.length > 3 && ctx.measureText(renderText + '...').width > maxTextW) {
              renderText = renderText.slice(0, -1);
            }
            renderText += '...';
          }
          ctx.fillText(renderText, curColX + 8, curY + 20);

          if (idx === 4 && isOutOfTown) {
            const badgeW = 80;
            const badgeX = curColX + col.w - badgeW - 6;
            ctx.fillStyle = '#e0f2fe';
            ctx.strokeStyle = '#0369a1';
            ctx.fillRect(badgeX, curY + 7, badgeW, 18);
            ctx.strokeRect(badgeX, curY + 7, badgeW, 18);
            ctx.fillStyle = '#082f49';
            ctx.font = 'bold 9px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('OUT OF TOWN', badgeX + badgeW / 2, curY + 19);
          }
        }
      }
      curColX += col.w;
    });

    curY += rowH;
  }

  // TOTALS ROW 1
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(tableX, curY, tableW, 38);
  ctx.strokeStyle = '#334155';
  ctx.strokeRect(tableX, curY, tableW, 38);

  ctx.fillStyle = '#000000';
  ctx.font = 'bold 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Timesheet Total', tableX + 12, curY + 24);

  ctx.textAlign = 'center';
  ctx.fillText('Total', tableX + tableW - 170, curY + 24);

  ctx.font = 'bold 14.5px "SFMono-Regular", Consolas, monospace';
  ctx.fillText(grandTotalStr, tableX + tableW - 55, curY + 24);

  curY += 38;

  // BREAKDOWN ROW 2
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(tableX, curY, tableW, 38);
  ctx.strokeStyle = '#64748b';
  ctx.strokeRect(tableX, curY, tableW, 38);

  ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#000000';
  ctx.fillText(`Total Regular Hours: `, tableX + 14, curY + 23);
  ctx.font = 'bold 13px monospace';
  ctx.fillText(`${regularHoursStr} hrs`, tableX + 142, curY + 23);

  ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillStyle = '#78350f';
  ctx.fillText(`Total Overtime Hours: `, tableX + 265, curY + 23);
  ctx.font = 'bold 13px monospace';
  ctx.fillText(`${overtimeHoursStr} hrs`, tableX + 402, curY + 23);

  ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillStyle = '#172554';
  ctx.fillText(`Grand Total: `, tableX + tableW - 210, curY + 23);
  ctx.font = 'bold 13.5px monospace';
  ctx.fillText(`${grandTotalStr} hrs`, tableX + tableW - 125, curY + 23);

  curY += 52;

  // 3 HIGHLIGHT CARDS
  const cardW = (tableW - 24) / 3;
  const cardH = 72;

  // Card 1: Regular
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#64748b';
  ctx.fillRect(tableX, curY, cardW, cardH);
  ctx.strokeRect(tableX, curY, cardW, cardH);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('TOTAL REGULAR HOURS', tableX + cardW / 2, curY + 24);
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 19px monospace';
  ctx.fillText(`${regularHoursStr} hrs`, tableX + cardW / 2, curY + 52);

  // Card 2: Overtime (Amber highlight)
  ctx.fillStyle = '#fffbeb';
  ctx.strokeStyle = '#d97706';
  ctx.lineWidth = 1.5;
  ctx.fillRect(tableX + cardW + 12, curY, cardW, cardH);
  ctx.strokeRect(tableX + cardW + 12, curY, cardW, cardH);
  ctx.lineWidth = 1;

  ctx.fillStyle = '#78350f';
  ctx.font = 'bold 11px sans-serif';
  ctx.fillText('TOTAL OVERTIME HOURS', tableX + cardW + 12 + cardW / 2, curY + 24);
  ctx.font = 'bold 19px monospace';
  ctx.fillText(`${overtimeHoursStr} hrs`, tableX + cardW + 12 + cardW / 2, curY + 52);

  // Card 3: Grand Total
  ctx.fillStyle = '#eff6ff';
  ctx.strokeStyle = '#60a5fa';
  ctx.fillRect(tableX + (cardW + 12) * 2, curY, cardW, cardH);
  ctx.strokeRect(tableX + (cardW + 12) * 2, curY, cardW, cardH);

  ctx.fillStyle = '#172554';
  ctx.font = 'bold 11px sans-serif';
  ctx.fillText('GRAND TOTAL HOURS', tableX + (cardW + 12) * 2 + cardW / 2, curY + 24);
  ctx.font = 'bold 19px monospace';
  ctx.fillText(`${grandTotalStr} hrs`, tableX + (cardW + 12) * 2 + cardW / 2, curY + 52);

  curY += cardH;

  if (hasOutOfTownSummary) {
    curY += 16;
    const ootBoxH = hasOutOfTownOvertime ? 58 : 48;
    ctx.fillStyle = '#f0f9ff';
    ctx.strokeStyle = '#0369a1';
    ctx.lineWidth = 1.5;
    ctx.fillRect(tableX, curY, tableW, ootBoxH);
    ctx.strokeRect(tableX, curY, tableW, ootBoxH);
    ctx.lineWidth = 1;

    ctx.fillStyle = '#082f49';
    ctx.font = 'bold 10.5px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('OUT OF TOWN WORK CONFIRMATION', tableX + 12, curY + 19);

    ctx.fillStyle = '#082f49';
    ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const datesLabel = ootSummaryDates ? `Out-of-town shift dates: ${ootSummaryDates}` : 'Includes Out of Town Work Shifts';
    ctx.fillText(datesLabel, tableX + 12, curY + 38);

    if (hasOutOfTownOvertime) {
      // Draw separate Out of Town Overtime Total pill on the far right, and Out of Town Total to its left
      const otPillW = 175;
      const otPillH = 42;
      const otPillX = tableX + tableW - otPillW - 10;
      const otPillY = curY + 8;

      ctx.fillStyle = '#fef3c7';
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 1.5;
      ctx.fillRect(otPillX, otPillY, otPillW, otPillH);
      ctx.strokeRect(otPillX, otPillY, otPillW, otPillH);
      ctx.lineWidth = 1;

      ctx.fillStyle = '#78350f';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('OUT OF TOWN OVERTIME TOTAL', otPillX + otPillW - 8, otPillY + 15);
      ctx.font = 'bold 14.5px monospace';
      ctx.fillText(`${ootSummaryOvertimeNum.toFixed(2)} hrs`, otPillX + otPillW - 8, otPillY + 34);

      ctx.fillStyle = '#082f49';
      ctx.font = 'bold 9.5px sans-serif';
      ctx.fillText('OUT OF TOWN TOTAL', otPillX - 12, curY + 21);
      ctx.font = 'bold 14px monospace';
      const rightSummary = ootSummaryHours
        ? `${ootSummaryHours} hrs (${outOfTownCount} shift${outOfTownCount === 1 ? '' : 's'})`
        : `${outOfTownCount} shift${outOfTownCount === 1 ? '' : 's'}`;
      ctx.fillText(rightSummary, otPillX - 12, curY + 41);
    } else {
      ctx.fillStyle = '#082f49';
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'right';
      const rightSummary = ootSummaryHours
        ? `${ootSummaryHours} hrs (${outOfTownCount} shift${outOfTownCount === 1 ? '' : 's'})`
        : `${outOfTownCount} shift${outOfTownCount === 1 ? '' : 's'}`;
      ctx.fillText(rightSummary, tableX + tableW - 12, curY + 30);
    }

    curY += ootBoxH;
  }

  if (hasCommentsSection) {
    curY += 20;

    // COMMENTS & CARRY OVER HOURS SECTION
    const secH = 46 + commentsBoxLines * 17;
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1;
    ctx.fillRect(tableX, curY, tableW, secH);
    ctx.strokeRect(tableX, curY, tableW, secH);

    const headerTitle = carryOverText && commentsText
      ? 'COMMENTS & CARRY OVER HOURS'
      : carryOverText
        ? 'CARRY OVER HOURS'
        : 'COMMENTS';

    ctx.fillStyle = '#000000';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(headerTitle, tableX + 12, curY + 19);

    ctx.strokeStyle = '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(tableX + 12, curY + 26);
    ctx.lineTo(tableX + tableW - 12, curY + 26);
    ctx.stroke();

    const innerBoxH = secH - 44;

    if (carryOverText && commentsText) {
      const carryBoxW = 180;
      const commentsBoxX = tableX + carryBoxW + 22;
      const commentsBoxW = tableW - carryBoxW - 34;

      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#94a3b8';
      ctx.fillRect(tableX + 12, curY + 33, carryBoxW, innerBoxH);
      ctx.strokeRect(tableX + 12, curY + 33, carryBoxW, innerBoxH);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText('CARRY OVER HOURS', tableX + 20, curY + 48);
      ctx.fillStyle = '#000000';
      ctx.font = 'bold 15px monospace';
      ctx.fillText(carryOverText, tableX + 20, curY + 70);

      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#94a3b8';
      ctx.fillRect(commentsBoxX, curY + 33, commentsBoxW, innerBoxH);
      ctx.strokeRect(commentsBoxX, curY + 33, commentsBoxW, innerBoxH);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText('COMMENTS / NOTES', commentsBoxX + 10, curY + 48);
      ctx.fillStyle = '#000000';
      ctx.font = '500 12.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      commentLines.forEach((line, idx) => {
        ctx.fillText(line, commentsBoxX + 10, curY + 67 + idx * 17);
      });
    } else if (carryOverText) {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#94a3b8';
      ctx.fillRect(tableX + 12, curY + 33, tableW - 24, innerBoxH);
      ctx.strokeRect(tableX + 12, curY + 33, tableW - 24, innerBoxH);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText('CARRY OVER HOURS', tableX + 20, curY + 48);
      ctx.fillStyle = '#000000';
      ctx.font = 'bold 15px monospace';
      ctx.fillText(carryOverText, tableX + 20, curY + 70);
    } else if (commentsText) {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#94a3b8';
      ctx.fillRect(tableX + 12, curY + 33, tableW - 24, innerBoxH);
      ctx.strokeRect(tableX + 12, curY + 33, tableW - 24, innerBoxH);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText('COMMENTS / NOTES', tableX + 20, curY + 48);
      ctx.fillStyle = '#000000';
      ctx.font = '500 12.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      commentLines.forEach((line, idx) => {
        ctx.fillText(line, tableX + 20, curY + 67 + idx * 17);
      });
    }

    curY += secH + 34;
  } else {
    curY += 40;
  }

  // SIGNATURES
  ctx.strokeStyle = '#000000';
  ctx.beginPath();
  ctx.moveTo(36, curY);
  ctx.lineTo(260, curY);
  ctx.stroke();

  ctx.fillStyle = '#000000';
  ctx.font = 'bold 12.5px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Employee signature', 36, curY + 17);

  ctx.beginPath();
  ctx.moveTo(width - 260, curY);
  ctx.lineTo(width - 36, curY);
  ctx.stroke();

  ctx.textAlign = 'right';
  ctx.fillText('Approved by signature', width - 36, curY + 17);

  curY += 40;

  // FOOTER
  ctx.strokeStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.moveTo(36, curY);
  ctx.lineTo(width - 36, curY);
  ctx.stroke();

  ctx.fillStyle = '#1e293b';
  ctx.font = '11px monospace';
  ctx.textAlign = 'left';
  ctx.fillText('© 2013 www.double-entry-bookkeeping.com', 36, curY + 18);

  ctx.textAlign = 'right';
  ctx.fillText('v 1.0', width - 36, curY + 18);

  const dataUrl = canvas.toDataURL('image/png', 0.96);
  const blob = dataUrlToBlob(dataUrl);

  return { blob, dataUrl, filename };
}

/**
 * Check if the browser natively supports sharing files (e.g. mobile Safari / Chrome).
 */
export function canShareReportFiles(): boolean {
  if (typeof navigator === 'undefined' || !navigator.canShare) return false;
  try {
    const testFile = new File(['test'], 'test.png', { type: 'image/png' });
    return navigator.canShare({ files: [testFile] });
  } catch {
    return false;
  }
}

/**
 * Share report image file via native Web Share API (which directly opens Messenger, WhatsApp, Messages, etc. on mobile).
 */
export async function shareReportImage(
  imageBlob: Blob,
  filename: string = 'Timesheet_Report.png',
  title: string = 'Timesheet Report',
  text: string = 'Here is my pay period timesheet report.'
): Promise<{ success: boolean; method: 'native-share' | 'clipboard' | 'download' | 'cancelled'; message: string }> {
  const file = new File([imageBlob], filename, { type: 'image/png' });

  // 1. Try Native Web Share with files (Mobile devices: Messenger, WhatsApp, iMessage, etc.)
  if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({
        title,
        text,
        files: [file]
      });
      return { success: true, method: 'native-share', message: 'Shared successfully!' };
    } catch (err: any) {
      if (err.name === 'AbortError') {
        return { success: false, method: 'cancelled', message: 'Share dismissed.' };
      }
      console.warn('Native file share failed, falling back:', err);
    }
  }

  // 2. Try copying image directly to clipboard (for pasting into web Messenger / chat)
  const copied = await copyImageToClipboard(imageBlob);
  if (copied) {
    return {
      success: true,
      method: 'clipboard',
      message: 'Report image copied to clipboard! Paste directly into Messenger (Ctrl+V).'
    };
  }

  // 3. Fallback: Download file
  downloadImage(imageBlob, filename);
  return {
    success: true,
    method: 'download',
    message: 'Report image saved to your downloads!'
  };
}

/**
 * Copy a PNG blob directly to the system clipboard so it can be pasted into Messenger, Slack, Teams, or WhatsApp.
 */
export async function copyImageToClipboard(blob: Blob): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard || !window.ClipboardItem) {
    return false;
  }
  try {
    await navigator.clipboard.write([
      new window.ClipboardItem({
        'image/png': blob
      })
    ]);
    return true;
  } catch (err) {
    console.warn('ClipboardItem image copy failed:', err);
    return false;
  }
}

/**
 * Trigger browser download of an image blob.
 */
export function downloadImage(blob: Blob, filename: string = 'Timesheet_Report.png') {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Detect if user is viewing on mobile or desktop
 */
export function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || window.innerWidth < 768;
}
