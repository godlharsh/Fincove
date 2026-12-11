import { getSupabaseEnv } from './env';

export interface UploadWithProgressParams {
  bucket: string;
  filePath: string;
  file: File;
  accessToken: string;
  onProgress: (percent: number) => void;
  signal?: AbortSignal;
}

export function uploadToStorageWithProgress({
  bucket,
  filePath,
  file,
  accessToken,
  onProgress,
  signal,
}: UploadWithProgressParams): Promise<void> {
  return new Promise((resolve, reject) => {
    const { url, anonKey } = getSupabaseEnv();
    const cleanPath = filePath.replace(/^\/|\/$/g, '').replace(/\/+/g, '/');
    const encodedPath = cleanPath
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    const endpoint = `${url.replace(/\/$/, '')}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`;

    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint, true);
    xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    xhr.setRequestHeader('apikey', anonKey);
    xhr.setRequestHeader('x-upsert', 'false');

    const formData = new FormData();
    formData.append('cacheControl', '3600');
    formData.append('', file);

    const handleAbort = () => {
      xhr.abort();
    };

    if (signal) {
      if (signal.aborted) {
        reject(new Error('Upload cancelled.'));
        return;
      }
      signal.addEventListener('abort', handleAbort, { once: true });
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const percent = Math.min(100, Math.max(0, Math.round((event.loaded / event.total) * 100)));
        onProgress(percent);
      }
    };

    xhr.onload = () => {
      if (signal) signal.removeEventListener('abort', handleAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
        return;
      }

      let errorMessage = `Upload failed with status ${xhr.status}.`;
      try {
        const parsed = JSON.parse(xhr.responseText) as {
          message?: string;
          error?: string;
        };
        if (parsed.message) errorMessage = parsed.message;
        else if (parsed.error) errorMessage = parsed.error;
      } catch {
        if (xhr.statusText) errorMessage = `${xhr.status} ${xhr.statusText}`;
      }
      reject(new Error(errorMessage));
    };

    xhr.onerror = () => {
      if (signal) signal.removeEventListener('abort', handleAbort);
      reject(new Error('Network error while uploading file to storage.'));
    };

    xhr.onabort = () => {
      if (signal) signal.removeEventListener('abort', handleAbort);
      reject(new Error('Upload cancelled.'));
    };

    xhr.send(formData);
  });
}
