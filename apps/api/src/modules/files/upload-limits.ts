const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export function readMaxUploadCeilingBytes(value = process.env.FILE_MAX_UPLOAD_BYTES): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_MAX_UPLOAD_BYTES;
}

export function uploadInterceptorOptions(maxBytes = readMaxUploadCeilingBytes(), maxFiles = 1) {
  return {
    limits: {
      fileSize: maxBytes,
      files: maxFiles,
      fields: 30,
      fieldSize: 64 * 1024,
      parts: 39 + maxFiles
    }
  };
}
