const clientPorts = [3000, 5173, 5500, 5501, 8080];
export const localClientOrigins = ["localhost", "127.0.0.1"].flatMap((host) =>
  clientPorts.map((port) => `http://${host}:${port}`),
);
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

export function allowsOrigin(origin, apiOrigin, allowedOrigins = []) {
  return origin === apiOrigin || allowedOrigins.includes(origin);
}

export function cors(req, res, next, apiOrigin, allowedOrigins) {
  const origin = req.get("Origin");
  res.vary("Origin");
  if (req.method === "OPTIONS") {
    res.vary("Access-Control-Request-Method");
    res.vary("Access-Control-Request-Headers");
  }
  if (origin) {
    if (!allowsOrigin(origin, apiOrigin, allowedOrigins))
      return res.status(403).json({ error: "Недопустимый источник запроса." });
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Access-Control-Allow-Credentials", "true");
  }
  if (req.method !== "OPTIONS") return next();

  const requestedMethod = req.get("Access-Control-Request-Method");
  const requestedHeaders = (req.get("Access-Control-Request-Headers") || "")
    .toLowerCase()
    .split(",")
    .map((header) => header.trim())
    .filter(Boolean);
  if (
    (requestedMethod && !methods.includes(requestedMethod)) ||
    requestedHeaders.some((header) => header !== "content-type")
  )
    return res.status(403).json({ error: "Метод или заголовок запроса не разрешён." });
  return res
    .set("Allow", methods.join(", "))
    .set("Access-Control-Allow-Methods", methods.join(", "))
    .set("Access-Control-Allow-Headers", "Content-Type")
    .status(204)
    .end();
}
