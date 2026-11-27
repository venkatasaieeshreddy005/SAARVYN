import { ERROR_CODES } from "@saarvyn/shared";
export class AppError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
    this.status = ERROR_CODES[code];
  }
}
export const notFound = (what) => new AppError("NOT_FOUND", `${what} not found.`);
export const forbidden = (msg = "You do not have permission to do that.") => new AppError("FORBIDDEN", msg);
export const conflict = (msg, details) => new AppError("CONFLICT", msg, details);
export const invalid = (msg, details) => new AppError("VALIDATION_FAILED", msg, details);
