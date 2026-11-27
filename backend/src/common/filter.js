import { InvalidTransitionError } from "@saarvyn/shared";
import { ZodError } from "zod";
import { AppError } from "./errors.js";
export function toErrorBody(e, traceId) {
  if (e instanceof AppError)
    return { status: e.status, body: { error: { code: e.code, message: e.message, details: e.details, traceId } } };
  if (e instanceof ZodError) {
    const flat = e.flatten();
    return {
      status: 400,
      body: {
        error: {
          code: "VALIDATION_FAILED",
          message: "Some fields need attention.",
          details: { fieldErrors: flat.fieldErrors, formErrors: flat.formErrors },
          traceId,
        },
      },
    };
  }
  if (e instanceof InvalidTransitionError) {
    return {
      status: 409,
      body: {
        error: {
          code: "INVALID_TRANSITION",
          message: e.message,
          details: { from: e.from, to: e.to, allowed: e.allowed },
          traceId,
        },
      },
    };
  }
  const err = e;
  if (err?.code === 11000)
    return {
      status: 409,
      body: {
        error: { code: "CONFLICT", message: "That record already exists.", details: { key: err.keyValue }, traceId },
      },
    };
  if (err?.name === "StrictModeError" || err?.name === "ValidationError" || err?.name === "CastError") {
    return {
      status: 400,
      body: { error: { code: "VALIDATION_FAILED", message: err.message ?? "Invalid input.", traceId } },
    };
  }
  return {
    status: 500,
    body: { error: { code: "INTERNAL", message: "Something went wrong on our side. Try again.", traceId } },
  };
}
