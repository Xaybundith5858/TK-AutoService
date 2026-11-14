class AppError extends Error {
  constructor(status, code, message, details) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const bad = (code, message, details) => new AppError(400, code, message, details);
const notFound = (what = 'RECORD') => new AppError(404, 'NOT_FOUND', `${what} not found`);
const conflict = (code, message, details) => new AppError(409, code, message, details);
const forbidden = (code = 'FORBIDDEN', message) => new AppError(403, code, message);

module.exports = { AppError, bad, notFound, conflict, forbidden };
