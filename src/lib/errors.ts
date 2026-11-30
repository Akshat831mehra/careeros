import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { firstZodMessage, isZodError } from "@/lib/validations";

export function createCorrelationId() {
  return randomUUID();
}

export function logInternalError(label: string, error: unknown, correlationId: string) {
  console.error(label, {
    correlationId,
    error: error instanceof Error ? error.message : "Unknown error",
  });
}

export function safeErrorResponse(
  message: string,
  status: number,
  correlationId = createCorrelationId(),
) {
  return NextResponse.json({ error: message, correlationId }, { status });
}

/** Validation errors stay field-oriented; unexpected errors are logged with a correlation ID. */
export function handleApiError(label: string, error: unknown, fallback: string) {
  if (isZodError(error)) {
    return NextResponse.json({ error: firstZodMessage(error, fallback) }, { status: 400 });
  }
  const correlationId = createCorrelationId();
  logInternalError(label, error, correlationId);
  return safeErrorResponse(fallback, 500, correlationId);
}
