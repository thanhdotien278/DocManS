import { CanActivate, ExecutionContext, PayloadTooLargeException } from "@nestjs/common";

const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_UPLOAD_BODY_BYTES = 60 * 1024 * 1024;

export function maxContentLengthGuard(maxBytes = MAX_TOTAL_UPLOAD_BODY_BYTES): CanActivate {
  return {
    canActivate(context: ExecutionContext) {
      const request = context.switchToHttp().getRequest();
      const rawLength = request.headers?.["content-length"];
      const contentLength = Number(Array.isArray(rawLength) ? rawLength[0] : rawLength);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw new PayloadTooLargeException({ message: "Dung lượng yêu cầu tải lên vượt giới hạn cho phép." });
      }
      return true;
    }
  };
}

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
