import fs from 'node:fs';
import path from 'node:path';
import { MAX_FILE_SIZE_BYTES } from '@/lib/constants';

export const MAX_SAMPLE_FILES = 6;

export interface SampleFileEntry {
  fileName: string;
  label: string;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  sizeBytes: number;
}

const SAMPLE_EXT_TO_MIME: Record<
  string,
  'image/jpeg' | 'image/png' | 'application/pdf'
> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
};

/**
 * Derives a readable human label from a sample filename.
 * Example: "03-foreign-currency.jpg" -> "Foreign currency".
 */
export function deriveSampleLabel(fileName: string): string {
  const base = path.basename(fileName);
  const ext = path.extname(base);
  const withoutExt = ext ? base.slice(0, -ext.length) : base;
  const withoutPrefix = withoutExt.replace(/^\d+[-_.\s]+/, '');
  const spaced = withoutPrefix
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!spaced) return withoutExt || base;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

export function getDefaultSamplesDirectory(): string {
  return path.join(process.cwd(), 'public', 'samples');
}

/**
 * Discovers valid sample receipt files (JPG, JPEG, PNG, PDF) in `public/samples/`,
 * sorted by filename and capped at MAX_SAMPLE_FILES (6). Returns [] when missing or empty.
 */
export async function listSampleFiles(
  samplesDir: string = getDefaultSamplesDirectory()
): Promise<SampleFileEntry[]> {
  let dirEntries: fs.Dirent[];
  try {
    dirEntries = await fs.promises.readdir(samplesDir, {
      withFileTypes: true,
    });
  } catch {
    return [];
  }

  const candidates: SampleFileEntry[] = [];

  for (const entry of dirEntries) {
    if (!entry.isFile()) continue;
    if (entry.name.startsWith('.')) continue;

    const ext = path.extname(entry.name).toLowerCase();
    const mimeType = SAMPLE_EXT_TO_MIME[ext];
    if (!mimeType) continue;

    try {
      const fullPath = path.join(samplesDir, entry.name);
      const stat = await fs.promises.stat(fullPath);
      if (stat.size <= 0 || stat.size > MAX_FILE_SIZE_BYTES) continue;

      candidates.push({
        fileName: entry.name,
        label: deriveSampleLabel(entry.name),
        mimeType,
        sizeBytes: stat.size,
      });
    } catch {
      continue;
    }
  }

  candidates.sort((a, b) => a.fileName.localeCompare(b.fileName, 'en'));
  return candidates.slice(0, MAX_SAMPLE_FILES);
}

/**
 * Loads raw sample bytes from traced disk directory, falling back to app origin URL
 * if running in an environment where public static assets are served separately.
 */
export async function loadSampleFileBytes(
  fileName: string,
  options?: { samplesDir?: string; origin?: string }
): Promise<Buffer> {
  const safeName = path.basename(fileName);
  const samplesDir = options?.samplesDir ?? getDefaultSamplesDirectory();
  const fullPath = path.join(samplesDir, safeName);

  try {
    return await fs.promises.readFile(fullPath);
  } catch (diskErr) {
    if (options?.origin) {
      const res = await fetch(
        `${options.origin}/samples/${encodeURIComponent(safeName)}`,
        { cache: 'no-store' }
      );
      if (res.ok) {
        return Buffer.from(await res.arrayBuffer());
      }
    }
    throw diskErr;
  }
}
