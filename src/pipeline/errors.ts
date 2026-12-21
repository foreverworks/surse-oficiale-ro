// What a caught value says, in one line. The legislatie server's portal client throws tagged data
// ({ error: { kind, status?, message } }), not an Error, and String() of that is "[object Object]".

type Tagged = { readonly kind?: unknown; readonly status?: unknown; readonly message?: unknown };

function tagged(error: Tagged): string | undefined {
  if (typeof error.message !== "string") return undefined;
  const kind = typeof error.kind === "string" ? error.kind : undefined;
  const status = typeof error.status === "number" ? ` ${error.status}` : "";
  return kind ? `${kind}${status}: ${error.message}` : error.message;
}

export function describeError(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e !== null) {
    const inner = (e as { error?: unknown }).error;
    const said = (typeof inner === "object" && inner !== null ? tagged(inner as Tagged) : undefined) ?? tagged(e as Tagged);
    if (said !== undefined) return said;
    try {
      return JSON.stringify(e);
    } catch {
      return String(e);
    }
  }
  return String(e);
}
