import 'regenerator-runtime/runtime';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, rgb, type PDFPage, type PDFFont } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { Receipt } from '@/types/database';
import type { AnalyticsFilters } from '@/types';
import type { PolicyViolation } from '@/lib/policies';
import type { BalancesComputation } from '@/lib/splits';
import {
  getDateRangeLabel,
  getLocalTodayIsoDate,
  getSpendingSummary,
  partitionReceipts,
  resolveDateRangeBounds,
  spendingByCategory,
  spendingByOriginalCurrency,
  spendingOverTime,
} from '@/lib/analytics';
import { formatCurrency } from '@/lib/format';

export const MAX_PDF_RECEIPT_ROWS = 2000;

interface FontSlot {
  pdfFont: PDFFont;
  fkFont: ReturnType<typeof fontkit.create>;
}

interface FontRegistry {
  regular: FontSlot[];
  bold: FontSlot[];
}

const FONT_SUBSETS = [
  'latin',
  'latin-ext',
  'devanagari',
  'cyrillic',
  'greek',
  'vietnamese',
] as const;

interface CachedFontData {
  buffer: Buffer;
  fkFont: ReturnType<typeof fontkit.create>;
}

let cachedFontData: {
  regular: CachedFontData[];
  bold: CachedFontData[];
} | null = null;

function loadBundledFontData(): {
  regular: CachedFontData[];
  bold: CachedFontData[];
} {
  if (cachedFontData) return cachedFontData;

  const fontsDir = path.join(process.cwd(), 'lib', 'reports', 'fonts');
  const regular = FONT_SUBSETS.map((subset) => {
    const buffer = fs.readFileSync(
      path.join(fontsDir, `noto-sans-${subset}-400-normal.woff`)
    );
    return { buffer, fkFont: fontkit.create(buffer) };
  });
  const bold = FONT_SUBSETS.map((subset) => {
    const buffer = fs.readFileSync(
      path.join(fontsDir, `noto-sans-${subset}-700-normal.woff`)
    );
    return { buffer, fkFont: fontkit.create(buffer) };
  });

  cachedFontData = { regular, bold };
  return cachedFontData;
}

async function createFontRegistry(
  doc: PDFDocument,
  sampleTexts: string[]
): Promise<FontRegistry> {
  doc.registerFontkit(fontkit);
  const data = loadBundledFontData();

  // Always embed latin (index 0); embed other subsets only if any character needs them
  const neededIndices = new Set<number>([0]);
  for (const text of sampleTexts) {
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp === undefined) continue;
      for (let i = 0; i < data.regular.length; i += 1) {
        if (data.regular[i].fkFont.hasGlyphForCodePoint(cp)) {
          neededIndices.add(i);
          break;
        }
      }
    }
  }

  const indices = Array.from(neededIndices).sort((a, b) => a - b);

  const regular = await Promise.all(
    indices.map(async (i) => ({
      pdfFont: await doc.embedFont(data.regular[i].buffer, { subset: true }),
      fkFont: data.regular[i].fkFont,
    }))
  );

  const bold = await Promise.all(
    indices.map(async (i) => ({
      pdfFont: await doc.embedFont(data.bold[i].buffer, { subset: true }),
      fkFont: data.bold[i].fkFont,
    }))
  );

  return { regular, bold };
}

function pickFontForChar(char: string, slots: FontSlot[]): FontSlot {
  const cp = char.codePointAt(0);
  if (cp !== undefined) {
    for (const slot of slots) {
      if (slot.fkFont.hasGlyphForCodePoint(cp)) {
        return slot;
      }
    }
  }
  return slots[0];
}

function normalizeRenderableText(text: string, slots: FontSlot[]): string {
  let out = '';
  for (const ch of text) {
    if (ch === '\r' || ch === '\n' || ch === '\t') {
      out += ' ';
      continue;
    }
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    const supported = slots.some((slot) => slot.fkFont.hasGlyphForCodePoint(cp));
    out += supported ? ch : '?';
  }
  return out;
}

function splitFontRuns(
  text: string,
  slots: FontSlot[]
): Array<{ text: string; slot: FontSlot }> {
  const safe = normalizeRenderableText(text, slots);
  const runs: Array<{ text: string; slot: FontSlot }> = [];

  for (const ch of safe) {
    const slot = pickFontForChar(ch, slots);
    const last = runs[runs.length - 1];
    if (last && last.slot === slot) {
      last.text += ch;
    } else {
      runs.push({ text: ch, slot });
    }
  }

  return runs;
}

function measureTextWidth(
  text: string,
  size: number,
  slots: FontSlot[]
): number {
  const runs = splitFontRuns(text, slots);
  let width = 0;
  for (const run of runs) {
    width += run.slot.pdfFont.widthOfTextAtSize(run.text, size);
  }
  return width;
}

function drawText(
  page: PDFPage,
  text: string,
  opts: {
    x: number;
    y: number;
    size: number;
    slots: FontSlot[];
    color?: ReturnType<typeof rgb>;
    align?: 'left' | 'right';
    maxWidth?: number;
  }
) {
  const { x, y, size, slots, color = NAVY, align = 'left', maxWidth } = opts;
  let content = text;
  if (maxWidth !== undefined && measureTextWidth(content, size, slots) > maxWidth) {
    const chars = Array.from(content);
    while (
      chars.length > 0 &&
      measureTextWidth(`${chars.join('')}…`, size, slots) > maxWidth
    ) {
      chars.pop();
    }
    content = chars.length > 0 ? `${chars.join('')}…` : '…';
  }

  const totalWidth = measureTextWidth(content, size, slots);
  let cursorX = align === 'right' ? x - totalWidth : x;

  for (const run of splitFontRuns(content, slots)) {
    page.drawText(run.text, {
      x: cursorX,
      y,
      size,
      font: run.slot.pdfFont,
      color,
    });
    cursorX += run.slot.pdfFont.widthOfTextAtSize(run.text, size);
  }
}

function wrapTextLines(
  text: string,
  maxWidth: number,
  size: number,
  slots: FontSlot[],
  maxLines = 2
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['—'];

  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measureTextWidth(candidate, size, slots) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      if (lines.length === maxLines) {
        const last = lines[lines.length - 1];
        const trimmed = Array.from(last);
        while (
          trimmed.length > 0 &&
          measureTextWidth(`${trimmed.join('')}…`, size, slots) > maxWidth
        ) {
          trimmed.pop();
        }
        lines[lines.length - 1] = `${trimmed.join('')}…`;
        return lines;
      }
      current = word;
    } else {
      // Single long token: truncate cleanly
      const chars = Array.from(word);
      while (
        chars.length > 1 &&
        measureTextWidth(`${chars.join('')}…`, size, slots) > maxWidth
      ) {
        chars.pop();
      }
      current = `${chars.join('')}…`;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  return lines;
}

const PAGE_WIDTH = 595.28; // A4 portrait
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const TOP_Y = PAGE_HEIGHT - 48;
const BOTTOM_Y = 52;

const NAVY = rgb(0.043, 0.106, 0.2); // #0B1B33
const TEAL = rgb(0.059, 0.616, 0.561); // #0F9D8F
const SLATE = rgb(0.322, 0.384, 0.467); // #526277
const BORDER = rgb(0.886, 0.91, 0.941); // #E2E8F0
const SURFACE_ALT = rgb(0.969, 0.976, 0.984); // #F7F9FB
const WHITE = rgb(1, 1, 1);

export interface PdfExportResult {
  bytes: Uint8Array;
  rowCount: number;
  totalConverted: number;
  targetCurrency: string;
}

export async function generateExpenseReportPdf(
  receipts: Receipt[],
  filters: AnalyticsFilters,
  generatedDate: string = getLocalTodayIsoDate(),
  policyViolations: PolicyViolation[] = [],
  splitComputation?: BalancesComputation | null
): Promise<PdfExportResult> {
  const partitioned = partitionReceipts(receipts, filters);
  if (partitioned.included.length > MAX_PDF_RECEIPT_ROWS) {
    throw new Error(
      `PDF export supports up to ${MAX_PDF_RECEIPT_ROWS} receipts at once. Narrow the date range or export CSV instead.`
    );
  }

  const summary = getSpendingSummary(receipts, filters);
  const categories = spendingByCategory(receipts, filters);
  const timeSeries = spendingOverTime(receipts, filters);
  const currencies = spendingByOriginalCurrency(receipts, filters);
  const bounds = resolveDateRangeBounds(filters.dateRange);
  const periodLabel = getDateRangeLabel(filters.dateRange, bounds);

  const sortedReceipts = [...partitioned.included].sort((a, b) => {
    const da = a.receipt_date ?? '';
    const db = b.receipt_date ?? '';
    if (da !== db) return db.localeCompare(da);
    return b.created_at.localeCompare(a.created_at);
  });

  const includedIds = new Set(sortedReceipts.map((r) => r.id));
  const includedViolations = policyViolations.filter((v) =>
    includedIds.has(v.receipt_id)
  );
  const receiptLookup = new Map(sortedReceipts.map((r) => [r.id, r]));

  const doc = await PDFDocument.create();
  doc.setTitle('FINCOVE Expense Report');
  doc.setCreator('FINCOVE');
  const sampleTexts = [
    formatCurrency(summary.totalConverted, summary.targetCurrency),
    ...categories.map((c) => `${c.category} ${formatCurrency(c.amount, summary.targetCurrency)}`),
    ...currencies.map((c) =>
      `${c.originalCurrency} ${formatCurrency(c.originalTotal, c.originalCurrency)} ${formatCurrency(c.convertedTotal, c.targetCurrency)}`
    ),
    ...sortedReceipts.flatMap((r) => [
      r.merchant ?? '',
      r.file_name,
      r.category ?? '',
      r.original_currency ?? '',
      r.total_amount !== null
        ? formatCurrency(Number(r.total_amount), r.original_currency)
        : '',
    ]),
    ...includedViolations.flatMap((v) => [v.policy_name, v.reason]),
    ...(splitComputation?.balances.flatMap((b) => [
      b.name,
      formatCurrency(b.paid_total, b.currency),
      formatCurrency(b.share_total, b.currency),
      formatCurrency(Math.abs(b.net_balance), b.currency),
    ]) ?? []),
    ...(splitComputation?.transfers.flatMap((t) => [
      t.from_name,
      t.to_name,
      formatCurrency(t.amount, t.currency),
    ]) ?? []),
  ];
  const fonts = await createFontRegistry(doc, sampleTexts);

  const pages: PDFPage[] = [];
  let page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  pages.push(page);
  let y = TOP_Y;

  const newPage = (continuationHeader?: () => void) => {
    page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    pages.push(page);
    y = TOP_Y;
    if (continuationHeader) {
      continuationHeader();
    }
  };

  const ensureSpace = (neededHeight: number, continuationHeader?: () => void) => {
    if (y - neededHeight < BOTTOM_Y) {
      newPage(continuationHeader);
    }
  };

  // Header band
  page.drawRectangle({
    x: MARGIN_X,
    y: y - 54,
    width: CONTENT_WIDTH,
    height: 58,
    color: NAVY,
  });

  drawText(page, 'FINCOVE', {
    x: MARGIN_X + 16,
    y: y - 22,
    size: 16,
    slots: fonts.bold,
    color: WHITE,
  });
  drawText(page, 'Expense Report · Confirmed Receipts', {
    x: MARGIN_X + 16,
    y: y - 40,
    size: 9.5,
    slots: fonts.regular,
    color: rgb(0.75, 0.84, 0.92),
  });
  drawText(page, `Generated ${generatedDate}`, {
    x: PAGE_WIDTH - MARGIN_X - 16,
    y: y - 22,
    size: 9,
    slots: fonts.regular,
    color: WHITE,
    align: 'right',
  });
  drawText(page, `Target Currency: ${summary.targetCurrency}`, {
    x: PAGE_WIDTH - MARGIN_X - 16,
    y: y - 40,
    size: 9,
    slots: fonts.bold,
    color: TEAL,
    align: 'right',
  });

  y -= 76;

  // Report KPI box
  page.drawRectangle({
    x: MARGIN_X,
    y: y - 56,
    width: CONTENT_WIDTH,
    height: 56,
    color: SURFACE_ALT,
    borderColor: BORDER,
    borderWidth: 1,
  });

  const col1X = MARGIN_X + 14;
  const col2X = MARGIN_X + 185;
  const col3X = MARGIN_X + 355;

  drawText(page, 'REPORT PERIOD', {
    x: col1X,
    y: y - 18,
    size: 7.5,
    slots: fonts.bold,
    color: SLATE,
  });
  drawText(page, periodLabel, {
    x: col1X,
    y: y - 36,
    size: 10.5,
    slots: fonts.bold,
    color: NAVY,
    maxWidth: 155,
  });

  drawText(page, 'CONFIRMED RECEIPTS', {
    x: col2X,
    y: y - 18,
    size: 7.5,
    slots: fonts.bold,
    color: SLATE,
  });
  drawText(
    page,
    `${summary.receiptCount} included (${summary.excluded.totalExcluded} excluded)`,
    {
      x: col2X,
      y: y - 36,
      size: 10,
      slots: fonts.bold,
      color: NAVY,
      maxWidth: 155,
    }
  );

  drawText(page, `GRAND TOTAL (${summary.targetCurrency})`, {
    x: col3X,
    y: y - 18,
    size: 7.5,
    slots: fonts.bold,
    color: SLATE,
  });
  drawText(
    page,
    formatCurrency(summary.totalConverted, summary.targetCurrency),
    {
      x: col3X,
      y: y - 38,
      size: 13,
      slots: fonts.bold,
      color: TEAL,
      maxWidth: 150,
    }
  );

  y -= 76;

  if (filters.category) {
    drawText(page, `Category filter: ${filters.category}`, {
      x: MARGIN_X,
      y,
      size: 9,
      slots: fonts.regular,
      color: SLATE,
    });
    y -= 18;
  }

  // Section 1: Summary by Category
  const drawSectionHeading = (title: string) => {
    ensureSpace(36);
    drawText(page, title, {
      x: MARGIN_X,
      y,
      size: 11,
      slots: fonts.bold,
      color: NAVY,
    });
    page.drawLine({
      start: { x: MARGIN_X, y: y - 5 },
      end: { x: PAGE_WIDTH - MARGIN_X, y: y - 5 },
      thickness: 1,
      color: BORDER,
    });
    y -= 20;
  };

  drawSectionHeading('Summary by Category');
  for (const cat of categories) {
    ensureSpace(18);
    drawText(page, cat.category, {
      x: MARGIN_X + 6,
      y,
      size: 9,
      slots: fonts.regular,
      color: NAVY,
      maxWidth: 220,
    });
    drawText(page, `${cat.count} receipt${cat.count === 1 ? '' : 's'}`, {
      x: MARGIN_X + 290,
      y,
      size: 8.5,
      slots: fonts.regular,
      color: SLATE,
      align: 'right',
    });
    drawText(
      page,
      `${formatCurrency(cat.amount, summary.targetCurrency)} (${cat.percent}%)`,
      {
        x: PAGE_WIDTH - MARGIN_X - 6,
        y,
        size: 9,
        slots: fonts.bold,
        color: NAVY,
        align: 'right',
      }
    );
    y -= 16;
  }

  y -= 10;

  // Section 2: Summary by Date Bucket
  const nonEmptyBuckets = timeSeries.buckets.filter(
    (b) => b.count > 0 || b.amount > 0
  );
  if (nonEmptyBuckets.length > 0) {
    drawSectionHeading(`Summary by Period (${timeSeries.granularity})`);
    for (const bucket of nonEmptyBuckets) {
      ensureSpace(18);
      const bucketDesc =
        bucket.startDate === bucket.endDate
          ? `${bucket.label} (${bucket.startDate})`
          : `${bucket.label} (${bucket.startDate} to ${bucket.endDate})`;
      drawText(page, bucketDesc, {
        x: MARGIN_X + 6,
        y,
        size: 8.5,
        slots: fonts.regular,
        color: NAVY,
        maxWidth: 260,
      });
      drawText(
        page,
        `${bucket.count} receipt${bucket.count === 1 ? '' : 's'}`,
        {
          x: MARGIN_X + 330,
          y,
          size: 8.5,
          slots: fonts.regular,
          color: SLATE,
          align: 'right',
        }
      );
      drawText(
        page,
        formatCurrency(bucket.amount, summary.targetCurrency),
        {
          x: PAGE_WIDTH - MARGIN_X - 6,
          y,
          size: 9,
          slots: fonts.bold,
          color: NAVY,
          align: 'right',
        }
      );
      y -= 16;
    }
    y -= 10;
  }

  // Section 3: Summary by Original Currency
  drawSectionHeading('Summary by Original Currency');
  for (const cur of currencies) {
    ensureSpace(18);
    drawText(page, `${cur.originalCurrency} (${cur.count} receipts)`, {
      x: MARGIN_X + 6,
      y,
      size: 9,
      slots: fonts.regular,
      color: NAVY,
      maxWidth: 200,
    });
    drawText(
      page,
      `Orig: ${formatCurrency(cur.originalTotal, cur.originalCurrency)}`,
      {
        x: MARGIN_X + 350,
        y,
        size: 8.5,
        slots: fonts.regular,
        color: SLATE,
        align: 'right',
      }
    );
    drawText(
      page,
      formatCurrency(cur.convertedTotal, cur.targetCurrency),
      {
        x: PAGE_WIDTH - MARGIN_X - 6,
        y,
        size: 9,
        slots: fonts.bold,
        color: NAVY,
        align: 'right',
      }
    );
    y -= 16;
  }

  y -= 14;

  // Section 4: Detailed Receipts Table (paginated with repeated headers)
  const drawReceiptsTableHeader = () => {
    page.drawRectangle({
      x: MARGIN_X,
      y: y - 20,
      width: CONTENT_WIDTH,
      height: 22,
      color: NAVY,
    });
    drawText(page, 'Date', {
      x: MARGIN_X + 6,
      y: y - 13,
      size: 8,
      slots: fonts.bold,
      color: WHITE,
    });
    drawText(page, 'Merchant', {
      x: MARGIN_X + 74,
      y: y - 13,
      size: 8,
      slots: fonts.bold,
      color: WHITE,
    });
    drawText(page, 'Category', {
      x: MARGIN_X + 225,
      y: y - 13,
      size: 8,
      slots: fonts.bold,
      color: WHITE,
    });
    drawText(page, 'Original', {
      x: MARGIN_X + 355,
      y: y - 13,
      size: 8,
      slots: fonts.bold,
      color: WHITE,
      align: 'right',
    });
    drawText(page, `Converted (${summary.targetCurrency})`, {
      x: MARGIN_X + 445,
      y: y - 13,
      size: 8,
      slots: fonts.bold,
      color: WHITE,
      align: 'right',
    });
    drawText(page, 'Rate', {
      x: PAGE_WIDTH - MARGIN_X - 6,
      y: y - 13,
      size: 8,
      slots: fonts.bold,
      color: WHITE,
      align: 'right',
    });
    y -= 26;
  };

  ensureSpace(64);
  drawText(page, 'Confirmed Receipts Detail', {
    x: MARGIN_X,
    y,
    size: 11,
    slots: fonts.bold,
    color: NAVY,
  });
  y -= 14;
  drawReceiptsTableHeader();

  for (let idx = 0; idx < sortedReceipts.length; idx += 1) {
    const r = sortedReceipts[idx];
    const merchantText = r.merchant?.trim() || r.file_name;
    const merchantLines = wrapTextLines(merchantText, 142, 8.5, fonts.regular, 2);
    const rowHeight = merchantLines.length > 1 ? 26 : 18;

    ensureSpace(rowHeight + 4, () => {
      drawText(page, 'Confirmed Receipts Detail (continued)', {
        x: MARGIN_X,
        y,
        size: 10,
        slots: fonts.bold,
        color: NAVY,
      });
      y -= 14;
      drawReceiptsTableHeader();
    });

    if (idx % 2 === 1) {
      page.drawRectangle({
        x: MARGIN_X,
        y: y - rowHeight + 6,
        width: CONTENT_WIDTH,
        height: rowHeight,
        color: SURFACE_ALT,
      });
    }

    const rowTopY = y - 6;
    drawText(page, r.receipt_date ?? '—', {
      x: MARGIN_X + 6,
      y: rowTopY,
      size: 8,
      slots: fonts.regular,
      color: SLATE,
    });

    merchantLines.forEach((line, lineIdx) => {
      drawText(page, line, {
        x: MARGIN_X + 74,
        y: rowTopY - lineIdx * 10,
        size: 8.5,
        slots: fonts.regular,
        color: NAVY,
      });
    });

    drawText(page, r.category ?? 'Uncategorized', {
      x: MARGIN_X + 225,
      y: rowTopY,
      size: 8,
      slots: fonts.regular,
      color: SLATE,
      maxWidth: 68,
    });

    const origStr =
      r.total_amount !== null
        ? formatCurrency(Number(r.total_amount), r.original_currency)
        : '—';
    drawText(page, origStr, {
      x: MARGIN_X + 355,
      y: rowTopY,
      size: 8.5,
      slots: fonts.regular,
      color: NAVY,
      align: 'right',
    });

    const convStr =
      r.converted_amount !== null
        ? formatCurrency(
            Number(r.converted_amount),
            r.target_currency || summary.targetCurrency
          )
        : '—';
    drawText(page, convStr, {
      x: MARGIN_X + 445,
      y: rowTopY,
      size: 8.5,
      slots: fonts.bold,
      color: NAVY,
      align: 'right',
    });

    const rateStr =
      r.exchange_rate !== null && r.exchange_rate !== undefined
        ? Number(r.exchange_rate).toFixed(4)
        : '—';
    drawText(page, rateStr, {
      x: PAGE_WIDTH - MARGIN_X - 6,
      y: rowTopY,
      size: 8,
      slots: fonts.regular,
      color: SLATE,
      align: 'right',
    });

    y -= rowHeight;
  }

  // Section 5: Policy Violations (omitted if none)
  if (includedViolations.length > 0) {
    y -= 14;
    drawSectionHeading('Policy Violations');
    for (const v of includedViolations) {
      const rec = receiptLookup.get(v.receipt_id);
      const recLabel = `${rec?.merchant?.trim() || rec?.file_name || v.receipt_id} (${rec?.receipt_date ?? '—'})`;
      const reasonLines = wrapTextLines(
        `${v.policy_name}: ${v.reason}`,
        CONTENT_WIDTH - 175,
        8.5,
        fonts.regular,
        2
      );
      const vRowHeight = reasonLines.length > 1 ? 26 : 18;
      ensureSpace(vRowHeight + 6);

      drawText(page, recLabel, {
        x: MARGIN_X + 6,
        y,
        size: 8.5,
        slots: fonts.bold,
        color: NAVY,
        maxWidth: 160,
      });
      reasonLines.forEach((line, lineIdx) => {
        drawText(page, line, {
          x: MARGIN_X + 174,
          y: y - lineIdx * 10,
          size: 8.5,
          slots: fonts.regular,
          color: SLATE,
        });
      });
      y -= vRowHeight;
    }
  }

  // Section 6: Split Summary (only when active splits exist)
  if (splitComputation && splitComputation.activeSplitCount > 0) {
    y -= 14;
    drawSectionHeading('Split Summary');

    for (const b of splitComputation.balances) {
      ensureSpace(18);
      const netStr =
        b.net_direction === 'owed'
          ? `+${formatCurrency(b.net_balance, b.currency)} (owed)`
          : b.net_direction === 'owes'
            ? `-${formatCurrency(Math.abs(b.net_balance), b.currency)} (owes)`
            : formatCurrency(0, b.currency);

      drawText(page, b.name, {
        x: MARGIN_X + 6,
        y,
        size: 9,
        slots: fonts.bold,
        color: NAVY,
        maxWidth: 160,
      });
      drawText(
        page,
        `Paid ${formatCurrency(b.paid_total, b.currency)} · Share ${formatCurrency(b.share_total, b.currency)}`,
        {
          x: MARGIN_X + 350,
          y,
          size: 8.5,
          slots: fonts.regular,
          color: SLATE,
          align: 'right',
        }
      );
      drawText(page, netStr, {
        x: PAGE_WIDTH - MARGIN_X - 6,
        y,
        size: 9,
        slots: fonts.bold,
        color: NAVY,
        align: 'right',
      });
      y -= 16;
    }

    y -= 6;
    ensureSpace(24);
    drawText(page, 'Who owes whom:', {
      x: MARGIN_X + 6,
      y,
      size: 9,
      slots: fonts.bold,
      color: NAVY,
    });
    y -= 15;

    if (splitComputation.transfers.length === 0) {
      ensureSpace(16);
      drawText(page, 'All split balances are settled.', {
        x: MARGIN_X + 12,
        y,
        size: 8.5,
        slots: fonts.regular,
        color: SLATE,
      });
      y -= 16;
    } else {
      for (const t of splitComputation.transfers) {
        ensureSpace(16);
        drawText(page, `${t.from_name} pays ${t.to_name}`, {
          x: MARGIN_X + 12,
          y,
          size: 8.5,
          slots: fonts.regular,
          color: NAVY,
          maxWidth: 340,
        });
        drawText(page, formatCurrency(t.amount, t.currency), {
          x: PAGE_WIDTH - MARGIN_X - 6,
          y,
          size: 9,
          slots: fonts.bold,
          color: TEAL,
          align: 'right',
        });
        y -= 15;
      }
    }
  }

  // Footer on every page
  const totalPages = pages.length;
  pages.forEach((p, pageIdx) => {
    p.drawLine({
      start: { x: MARGIN_X, y: 36 },
      end: { x: PAGE_WIDTH - MARGIN_X, y: 36 },
      thickness: 0.75,
      color: BORDER,
    });
    drawText(
      p,
      'Exchange rates: Frankfurter (frankfurter.dev) · Confirmed and converted receipts only.',
      {
        x: MARGIN_X,
        y: 22,
        size: 7.5,
        slots: fonts.regular,
        color: SLATE,
      }
    );
    drawText(p, `Page ${pageIdx + 1} of ${totalPages}`, {
      x: PAGE_WIDTH - MARGIN_X,
      y: 22,
      size: 7.5,
      slots: fonts.regular,
      color: SLATE,
      align: 'right',
    });
  });

  const bytes = await doc.save();
  return {
    bytes,
    rowCount: sortedReceipts.length,
    totalConverted: summary.totalConverted,
    targetCurrency: summary.targetCurrency,
  };
}
