import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { generateExpenseReportPdf } from '@/lib/reports';
import { loadReportContext } from '@/lib/reports/query';

export const maxDuration = 120;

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
    const { receipts, filters, policyViolations, splitComputation, error } =
      await loadReportContext(supabase, user.id, url);

    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }

    const result = await generateExpenseReportPdf(
      receipts,
      filters,
      undefined,
      policyViolations,
      splitComputation
    );
    if (result.rowCount === 0) {
      return NextResponse.json(
        {
          error:
            'No confirmed, converted receipts match these filters for PDF export.',
        },
        { status: 400 }
      );
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename = `fincove-expense-report-${dateStamp}.pdf`;

    return new NextResponse(Buffer.from(result.bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to generate PDF report.',
      },
      { status: 500 }
    );
  }
}
