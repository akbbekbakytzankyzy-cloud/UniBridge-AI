export async function api(
  path,
  body,
  method = body === undefined ? "GET" : "POST",
) {
  const response = await fetch("/api" + path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // Reverse proxies can return HTML (for example on a 502). Keep the HTTP
  // status instead of surfacing an opaque JSON syntax error to the user.
  let data = {};
  if (response.status !== 204) {
    try {
      data = await response.json();
    } catch {
      if (response.ok)
        throw Object.assign(new Error("The server returned an unexpected response."), {
          status: response.status,
        });
    }
  }
  if (!response.ok) {
    // Keep the machine-readable parts so screens can react to them.
    throw Object.assign(
      new Error(data?.details?.[0]?.message || data?.error || `Server request failed (${response.status}).`),
      { status: response.status, code: data?.code, missing: data?.missing, rows: data?.rows },
    );
  }
  return data;
}
