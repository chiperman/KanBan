import type { TzzbDiagnostic, TzzbIssue } from "@/shared/tzzb-preview";

export class PreviewError extends Error {
  constructor(message: string, readonly category?: TzzbDiagnostic["category"]) {
    super(message);
  }
}

export function transportCategory(error: unknown): TzzbDiagnostic["category"] {
  return error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network";
}

export function failureCategory(error: unknown): TzzbDiagnostic["category"] {
  if (error instanceof PreviewError && error.category) return error.category;
  if (error instanceof AuthorizationError || error instanceof QueryError) {
    if (error.issue === "reauthorize") return "denied";
    if (error.issue !== "connection") return error.issue;
  }
  return error instanceof PreviewError ? "invalid" : "failed";
}
export class AuthorizationError extends PreviewError {
  constructor(readonly issue: "connection" | "reauthorize", message: string, category?: TzzbDiagnostic["category"]) {
    super(message, category);
  }
}
export class QueryError extends PreviewError {
  constructor(readonly issue: "network" | "connection" | "timeout" | "reauthorize", message: string, category?: TzzbDiagnostic["category"]) {
    super(message, category);
  }
}
export function requirePreview(condition: unknown, message: string): asserts condition {
  if (!condition) throw new PreviewError(message);
}

export function issueForError(error: unknown, stage: TzzbDiagnostic["stage"]): TzzbIssue | null {
  if (stage === "refresh" && error instanceof AuthorizationError && error.category === "scopeMissing") {
    return "refreshScope";
  }
  if (error instanceof AuthorizationError || error instanceof QueryError) return error.issue;
  return null;
}
