import pino, { type Logger } from "pino";

const REDACT_PATHS = [
  "password",
  "passwordHash",
  "token",
  "sessionToken",
  "secret",
  "apiKey",
  "authorization",
  "cookie",
  "databaseUrl",
  "DATABASE_URL",
  "evidenceContent",
  "req.headers.authorization",
  "req.headers.cookie",
  "*.password",
  "*.token",
  "*.secret",
];

function resolveLogLevel(): string {
  const configured = process.env.LOG_LEVEL;
  if (
    configured === "fatal" ||
    configured === "error" ||
    configured === "warn" ||
    configured === "info" ||
    configured === "debug" ||
    configured === "trace" ||
    configured === "silent"
  ) {
    return configured;
  }
  return process.env.NODE_ENV === "test" ? "silent" : "info";
}

export const logger: Logger = pino({
  name: "govlab",
  level: resolveLogLevel(),
  redact: {
    paths: REDACT_PATHS,
    censor: "[REDACTED]",
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  base: {
    service: "govlab-app",
  },
});

export function createRequestLogger(correlationId: string): Logger {
  return logger.child({ correlationId });
}
