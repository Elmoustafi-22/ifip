export function requestFailure(code?: string, offline = false) {
  const isTimeout = code === "ECONNABORTED" || code === "ETIMEDOUT";
  return {
    isTimeout,
    message: isTimeout
      ? "We couldn't confirm the result because the request took too long. Check whether it was completed before trying again."
      : offline
        ? "You appear to be offline. Reconnect and check whether the action was completed before trying again."
        : "We couldn't confirm the result. Check whether the action was completed before trying again.",
  };
}
