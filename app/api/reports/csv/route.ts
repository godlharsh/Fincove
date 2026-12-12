import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  generateBalancesCsv,
  generateDetailedReceiptsCsv,
  generateSummaryCsv,
} from '@/lib/reports';
import { loadReportContext } from '@/lib/reports/query';

export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const url = new URL(request.url);
    const rawType = url.searchParams.get('type');
    const kind =
      rawType === 'summary'
        ? 'summary'
        : rawType === 'balances'
          ? 'balances'
          : 'detailed';

    const { receipts, filters, policyByReceiptId, splitComputation, error } =
      await loadReportContext(supabase, user.id, url);

    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }

    if (kind === 'balances') {
      if (!splitComputation || splitComputation.activeSplitCount === 0) {
        return NextResponse.json(
          { error: 'No active split receipts exist to export balances.' },
          { status: 400 }
        );
      }
      const balancesResult = generateBalancesCsv(splitComputation);
      const dateStamp = new Date().toISOString().slice(0, 10);
      return new NextResponse(balancesResult.csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="fincove-split-balances-${dateStamp}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    const result =
      kind === 'summary'
        ? generateSummaryCsv(receipts, filters)
        : generateDetailedReceiptsCsv(receipts, filters, policyByReceiptId);

    if (result.rowCount === 0) {
      return NextResponse.json(
        {
          error:
            'No confirmed, converted receipts match these filters for CSV export.',
        },
        { status: 400 }
      );
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename =
      kind === 'summary'
        ? `fincove-summary-${dateStamp}.csv`
        : `fincove-receipts-${dateStamp}.csv`;

    return new NextResponse(result.csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to generate CSV export.',
      },
      { status: 500 }
    );
  }
}
