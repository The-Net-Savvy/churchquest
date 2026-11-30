/**
 * Supabase returns database (PostgREST) errors as plain objects
 * ({ message, details, hint, code }), not Error instances, so an
 * `instanceof Error` check alone hides the real message.
 */
export function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) {
    return error.message
  }

  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message
  ) {
    return error.message
  }

  return fallback
}
