export class AppError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}
export const notFound = (what) => new AppError(404, `${what} غير موجود.`);
export const conflict = (message) => new AppError(409, message);
export const invalid = (message) => new AppError(400, message);
