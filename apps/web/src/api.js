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
  const data = response.status === 204 ? {} : await response.json();
  if (!response.ok) {
    // Keep the machine-readable parts so screens can react to them.
    throw Object.assign(
      new Error(data.details?.[0]?.message || data.error || "Request failed"),
      { status: response.status, code: data.code, missing: data.missing, rows: data.rows },
    );
  }
  return data;
}
