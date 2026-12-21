export class CanvasBoardError extends Error {
  constructor(
    public readonly code:
      | "NOT_FOUND"
      | "UNAUTHORIZED"
      | "FORBIDDEN"
      | "STALE_DRAFT"
      | "WORKSHOP_LAYOUT_UNAVAILABLE"
      | "SETUP_CONTEXT_CHANGED"
      | "IDEMPOTENCY_CONFLICT"
      | "ROOM_CLOSED"
      | "VALIDATION_ERROR"
      | "ENTITLEMENT_LIMIT"
      | "RATE_LIMITED",
    message: string,
  ) {
    super(message);
  }
}

export function canvasSetupContextChanged() {
  return new CanvasBoardError(
    "SETUP_CONTEXT_CHANGED",
    "Your account or workspace changed. Return to the account and workspace where this setup began, then retry.",
  );
}

export class CanvasBoardOrganizationRestrictedError extends CanvasBoardError {
  constructor() {
    super("NOT_FOUND", "Canvas board not found or access is no longer available");
  }
}
