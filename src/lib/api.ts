// The dashboard's one way to read a JSON answer from its own server.
//
// One GET with no options, then the body parsed as JSON, whatever the
// status. A failed
// connection or a body that is not JSON throws, and the caller's catch
// decides what the card shows. It deliberately does not check `res.ok`:
// several cards draw the server's own `{error}` answer, and turning that
// into a throw would change what they show.
export async function readJson<T = any>(url: string): Promise<T> {
  const res = await fetch(url);
  return res.json();
}

/** Send a JSON body: the method given, one Content-Type header, the body as
 *  JSON text. It answers the Response itself, so each caller still decides
 *  what a refusal means (some read `{error}`, some only `res.ok`). */
export function sendJson(url: string, method: "POST" | "PUT" | "PATCH" | "DELETE", body: unknown): Promise<Response> {
  return fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
