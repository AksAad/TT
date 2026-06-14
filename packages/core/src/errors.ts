/**
 * Structured errors (api-spec.md: Error Standard, CLAUDE.md: Error Handling).
 * Every error carries what happened, why, and a recovery path. No silent failures.
 */

export interface ErrorShape {
  code: string;
  message: string;
  details: Record<string, unknown>;
  recovery: string | null;
  retryable: boolean;
}

export class VerakisError extends Error implements ErrorShape {
  code: string;
  details: Record<string, unknown>;
  recovery: string | null;
  retryable: boolean;
  httpStatus: number;

  constructor(opts: {
    code: string;
    message: string;
    httpStatus?: number;
    details?: Record<string, unknown>;
    recovery?: string;
    retryable?: boolean;
  }) {
    super(opts.message);
    this.name = "VerakisError";
    this.code = opts.code;
    this.httpStatus = opts.httpStatus ?? 500;
    this.details = opts.details ?? {};
    this.recovery = opts.recovery ?? null;
    this.retryable = opts.retryable ?? false;
  }

  toJSON(): ErrorShape {
    return { code: this.code, message: this.message, details: this.details, recovery: this.recovery, retryable: this.retryable };
  }
}

export const Errors = {
  notFound: (resource: string, id: string) =>
    new VerakisError({ code: "RESOURCE_NOT_FOUND", message: `${resource} does not exist`, httpStatus: 404, details: { resource, id } }),
  validation: (message: string, details: Record<string, unknown> = {}) =>
    new VerakisError({ code: "VALIDATION_ERROR", message, httpStatus: 400, details, recovery: "Correct the highlighted fields and retry." }),
  unauthorized: () =>
    new VerakisError({ code: "UNAUTHORIZED", message: "Authentication required", httpStatus: 401, recovery: "Sign in and retry." }),
  forbidden: (action: string) =>
    new VerakisError({ code: "FORBIDDEN", message: `You do not have permission to ${action}`, httpStatus: 403 }),
  integrationFailure: (connectorId: string, cause: string) =>
    new VerakisError({
      code: "INTEGRATION_FAILURE",
      message: `Integration "${connectorId}" failed: ${cause}`,
      httpStatus: 502,
      details: { connectorId, cause },
      recovery: "Check the integration credentials and connectivity, then retry the sync. Partial progress has been preserved.",
      retryable: true,
    }),
  approvalRequired: (action: string) =>
    new VerakisError({
      code: "APPROVAL_REQUIRED",
      message: `"${action}" requires human approval before execution`,
      httpStatus: 409,
      recovery: "Approve the pending item in the review queue.",
    }),
  aiProviderFailure: (provider: string, cause: string) =>
    new VerakisError({
      code: "AI_PROVIDER_FAILURE",
      message: `AI provider "${provider}" failed: ${cause}`,
      httpStatus: 502,
      details: { provider, cause },
      recovery: "Retry, or switch AI_PROVIDER to 'deterministic' for offline generation.",
      retryable: true,
    }),
};
