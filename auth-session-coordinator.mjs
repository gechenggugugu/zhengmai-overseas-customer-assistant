// Defer Supabase auth events until the app has restored its initial session.
// Keep this coordinator independent so account-switch races can be tested without
// contacting Supabase or exposing user data.
export function createAuthSessionCoordinator({
  currentUserId,
  isBusy,
  applySession,
  onError = () => {}
}) {
  let ready = false;
  let pendingSession;
  let hasPendingSession = false;
  let generation = 0;

  const userIdOf = session => session?.user?.id || null;

  function flush() {
    if (!ready || isBusy() || !hasPendingSession) return;
    const session = pendingSession;
    const nextUserId = userIdOf(session);
    const scheduledGeneration = generation;
    pendingSession = undefined;
    hasPendingSession = false;
    if (nextUserId === currentUserId()) return;

    queueMicrotask(() => {
      if (scheduledGeneration !== generation) return;
      if (isBusy()) {
        pendingSession = session;
        hasPendingSession = true;
        return;
      }
      if (nextUserId === currentUserId()) return;
      Promise.resolve().then(() => applySession(session))
        .catch(error => onError(error, session));
    });
  }

  return {
    observe(session) {
      generation++;
      pendingSession = session;
      hasPendingSession = true;
      flush();
    },
    finishBootstrap(session, {includeRestoredSession = true} = {}) {
      ready = true;
      if (includeRestoredSession && !hasPendingSession) {
        generation++;
        pendingSession = session;
        hasPendingSession = true;
      }
      flush();
    },
    flush
  };
}
