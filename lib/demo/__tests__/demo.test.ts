import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { deriveSampleLabel, listSampleFiles } from '../manifest';
import { checkDemoEligibility, removeDemoDataForUser } from '../service';

describe('lib/demo', () => {
  it('derives readable labels, sorts filenames, enforces max 6, and handles missing/empty dirs', async () => {
    expect(deriveSampleLabel('03-foreign-currency.jpg')).toBe(
      'Foreign currency'
    );
    expect(deriveSampleLabel('01_coffee_receipt.png')).toBe('Coffee receipt');

    // Non-existent dir -> []
    const missing = await listSampleFiles(
      path.join(os.tmpdir(), `fincove-missing-${Date.now()}`)
    );
    expect(missing).toEqual([]);

    // Temp directory with 8 files (7 valid extensions + 1 unsupported .txt) -> sorted, max 6
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fincove-samples-'));
    try {
      const files = [
        '07-hotel.pdf',
        '02-blurry.jpg',
        '01-cafe.png',
        '05-duplicate.jpg',
        '03-foreign-currency.jpeg',
        '06-groceries.png',
        '04-supplies.jpg',
        '00-ignore.txt',
      ];
      for (const f of files) {
        fs.writeFileSync(path.join(tmpDir, f), Buffer.from('sample-bytes'));
      }

      const listed = await listSampleFiles(tmpDir);
      expect(listed).toHaveLength(6);
      expect(listed.map((s) => s.fileName)).toEqual([
        '01-cafe.png',
        '02-blurry.jpg',
        '03-foreign-currency.jpeg',
        '04-supplies.jpg',
        '05-duplicate.jpg',
        '06-groceries.png',
      ]);
      expect(listed[2].label).toBe('Foreign currency');
      expect(listed[2].mimeType).toBe('image/jpeg');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces once-per-account guard and removes both DB rows and Storage objects on cleanup', async () => {
    const mockCountClient = (countValue: number) =>
      ({
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: async () => ({ count: countValue, error: null }),
            }),
          }),
        }),
      }) as never;

    const first = await checkDemoEligibility(mockCountClient(0), 'u-1');
    expect(first.allowed).toBe(true);

    const second = await checkDemoEligibility(mockCountClient(4), 'u-1');
    expect(second.allowed).toBe(false);
    expect(second.existingDemoCount).toBe(4);

    // Mock removal verifying storage.remove and DB deletes across split_groups, line_items, receipts
    const removedPaths: string[][] = [];
    const deletedTables: string[] = [];

    const mockRemovalClient = {
      storage: {
        from: () => ({
          remove: vi.fn(async (paths: string[]) => {
            removedPaths.push(paths);
            return { data: [], error: null };
          }),
        }),
      },
      from: (table: string) => {
        if (table === 'receipts') {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({
                  data: [
                    {
                      id: 'd-1',
                      file_path: 'u-1/d-1/sample1.jpg',
                      file_name: 'sample1.jpg',
                    },
                    {
                      id: 'd-2',
                      file_path: 'u-1/d-2/sample2.pdf',
                      file_name: 'sample2.pdf',
                    },
                  ],
                  error: null,
                }),
              }),
            }),
            delete: () => ({
              eq: () => ({
                in: async () => {
                  deletedTables.push('receipts');
                  return { error: null };
                },
              }),
            }),
          };
        }
        return {
          delete: () => ({
            eq: () => ({
              in: async () => {
                deletedTables.push(table);
                return { error: null };
              },
            }),
          }),
        };
      },
    } as never;

    const result = await removeDemoDataForUser(mockRemovalClient, 'u-1');
    expect(result.deletedReceiptsCount).toBe(2);
    expect(result.deletedFilesCount).toBe(2);
    expect(result.failures).toEqual([]);
    expect(removedPaths).toEqual([
      ['u-1/d-1/sample1.jpg', 'u-1/d-2/sample2.pdf'],
    ]);
    expect(deletedTables).toEqual([
      'split_groups',
      'receipt_line_items',
      'receipts',
    ]);
  });
});
