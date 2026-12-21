import { ApiClientError, apiFetch, AUTH_CHANGE_EVENT } from "../../../lib/api";
import { SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT } from "../../../lib/idle-session";

const sessionEvents = [AUTH_CHANGE_EVENT, SESSION_EXPIRED_EVENT, SESSION_LOGOUT_EVENT];

/** Read a private template only while the authoring screen and identity are current. */
export function readReviewedTemplate(
  path: string,
  accept: (response: unknown) => void,
  onError: () => void,
  onIdentityChanged: () => void,
  identityChangedCode: string,
) {
  const request = new AbortController();
  let active = true;
  const timeout = window.setTimeout(() => request.abort(), 15_000);
  function stop() {
    active = false;
    request.abort();
    window.clearTimeout(timeout);
    sessionEvents.forEach((event) => window.removeEventListener(event, stop));
  }
  sessionEvents.forEach((event) => window.addEventListener(event, stop));

  void apiFetch(path, { cache: "no-store", signal: request.signal })
    .then((response) => {
      if (active && !request.signal.aborted) accept(response);
    })
    .catch((error: unknown) => {
      if (!active) return;
      if (
        error instanceof ApiClientError &&
        (error.status === 401 ||
          error.code === "UNAUTHORIZED" ||
          error.code === identityChangedCode)
      ) {
        stop();
        onIdentityChanged();
      } else {
        onError();
      }
    })
    .finally(() => window.clearTimeout(timeout));
  return stop;
}
