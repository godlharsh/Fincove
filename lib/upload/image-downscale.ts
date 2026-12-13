const DEFAULT_MAX_IMAGE_DIMENSION = 2048;

/**
 * Downscales very large raster receipt images (> 2048px on longest side) in the browser
 * before Storage upload / Gemini extraction while leaving PDFs and reasonably sized images untouched.
 */
export async function downscaleLargeReceiptImage(
  file: File,
  maxDimension = DEFAULT_MAX_IMAGE_DIMENSION
): Promise<File> {
  if (file.type !== 'image/jpeg' && file.type !== 'image/png') {
    return file;
  }

  if (
    typeof window === 'undefined' ||
    typeof createImageBitmap !== 'function' ||
    typeof document === 'undefined'
  ) {
    return file;
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const longestSide = Math.max(bitmap.width, bitmap.height);
    if (longestSide <= maxDimension) {
      return file;
    }

    const scale = maxDimension / longestSide;
    const targetWidth = Math.max(1, Math.round(bitmap.width * scale));
    const targetHeight = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return file;
    }

    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

    const outputType = 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outputType, 0.88)
    );

    if (!blob || blob.size <= 0 || blob.size >= file.size) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '');
    const nextName = `${baseName}.jpg`;
    return new File([blob], nextName, {
      type: outputType,
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
