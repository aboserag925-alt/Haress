var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/worker/paytabs.js
var REGION_HOSTS = { egypt: "https://secure-egypt.paytabs.com" };
var PLANS = { basic: { amount: null, currency: "EGP" }, standard: { amount: null, currency: "EGP" }, plus: { amount: null, currency: "EGP" } };
var JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
var reply = /* @__PURE__ */ __name((status, body) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS }), "reply");
function paytabsConfigured(env) {
  return !!(env && env.PAYTABS_ENABLED === "true" && env.PAYTABS_PROFILE_ID && env.PAYTABS_SERVER_KEY && REGION_HOSTS[String(env.PAYTABS_REGION || "").toLowerCase()]);
}
__name(paytabsConfigured, "paytabsConfigured");
var toHex = /* @__PURE__ */ __name((buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join(""), "toHex");
async function hmacSha256Hex(key, message) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(message)));
}
__name(hmacSha256Hex, "hmacSha256Hex");
function safeEqualHex(a, b) {
  const x = String(a || "").toLowerCase(), y = String(b || "").toLowerCase();
  if (x.length !== y.length || !x.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}
__name(safeEqualHex, "safeEqualHex");
async function verifyCallbackSignature(rawBody, signature, serverKey) {
  if (!serverKey || !signature) return false;
  return safeEqualHex(await hmacSha256Hex(serverKey, rawBody), signature);
}
__name(verifyCallbackSignature, "verifyCallbackSignature");
function buildPaymentRequest(env, plan, cartId, origin) {
  const p = PLANS[plan];
  if (!p || typeof p.amount !== "number" || !(p.amount > 0)) return null;
  return {
    profile_id: Number(env.PAYTABS_PROFILE_ID),
    tran_type: "sale",
    tran_class: "ecom",
    cart_id: cartId,
    cart_currency: p.currency,
    cart_amount: p.amount,
    cart_description: "Subscription " + plan,
    callback: origin + "/api/pay/paytabs/webhook",
    return: origin + "/v3/?pay=return"
  };
}
__name(buildPaymentRequest, "buildPaymentRequest");
async function paytabsRoute(request, env, fetchImpl) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/pay/paytabs/")) return null;
  if (request.method !== "POST") return reply(405, { error: "method" });
  if (!paytabsConfigured(env)) return reply(503, { error: "payments_disabled" });
  if (url.pathname === "/api/pay/paytabs/webhook") {
    const raw = await request.text();
    if (raw.length > 1e5) return reply(413, { error: "too_large" });
    if (!await verifyCallbackSignature(raw, request.headers.get("Signature"), env.PAYTABS_SERVER_KEY)) return reply(401, { error: "bad_signature" });
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return reply(400, { error: "bad_json" });
    }
    const paid = !!(data && data.payment_result && data.payment_result.response_status === "A");
    return reply(200, { received: true, paid });
  }
  if (url.pathname === "/api/pay/paytabs/checkout") {
    let body;
    try {
      body = await request.json();
    } catch {
      return reply(400, { error: "bad_json" });
    }
    const payload = buildPaymentRequest(env, String(body && body.plan || ""), "cart_" + crypto.randomUUID(), url.origin);
    if (!payload) return reply(409, { error: "plan_unavailable" });
    const res = await fetchImpl(REGION_HOSTS[String(env.PAYTABS_REGION).toLowerCase()] + "/payment/request", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: env.PAYTABS_SERVER_KEY },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8e3)
    });
    if (!res.ok) return reply(502, { error: "gateway" });
    const out = await res.json();
    return reply(200, { redirect_url: typeof out.redirect_url === "string" && out.redirect_url.startsWith("https://") ? out.redirect_url : "" });
  }
  return reply(404, { error: "not_found" });
}
__name(paytabsRoute, "paytabsRoute");

// src/worker/public-api.js
var SUPABASE_BUCKET = "haress-media";
var LIBRARY_MANIFEST_KEY = "library/media-index.json";
var LIBRARY_MANIFEST_MAX_AGE_SECONDS = 60;
var LIBRARY_CACHE_SECONDS = 120;
var CATEGORY_NAMES = {
  audio: "\u0635\u0648\u062A\u064A\u0627\u062A",
  video: "\u0641\u064A\u062F\u064A\u0648",
  books: "\u0643\u062A\u0628",
  images: "\u0635\u0648\u0631",
  other: "\u0645\u0648\u0627\u062F \u0623\u062E\u0631\u0649"
};
var KIND_DIRECTORIES = {
  audio: "audio",
  video: "video",
  document: "books",
  books: "books",
  image: "images",
  images: "images",
  other: "other"
};
var LIBRARY_EXTENSIONS = /* @__PURE__ */ new Set([
  ".aac",
  ".epub",
  ".flac",
  ".jpeg",
  ".jpg",
  ".m4a",
  ".m4v",
  ".mp3",
  ".mp4",
  ".oga",
  ".ogg",
  ".opus",
  ".pdf",
  ".png",
  ".txt",
  ".wav",
  ".webm",
  ".webp"
]);
var MIN_QUESTION_LENGTH = 5;
var MAX_QUESTION_LENGTH = 1600;
var MAX_BODY_BYTES = 16 * 1024;
var RATE_WINDOW_MS = 15 * 60 * 1e3;
var RATE_LIMIT = 5;
var DEFAULT_QUESTIONS_DAILY_CAP = 200;
var UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
var UUID_ONLY = new RegExp("^" + UUID_PATTERN + "$", "i");
var LIBRARY_FILE_PATH = new RegExp("^/api/library/files/(" + UUID_PATTERN + ")$", "i");
function jsonResponse(status, payload, extraHeaders) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders || {}
    }
  });
}
__name(jsonResponse, "jsonResponse");
function cleanValue(value) {
  return String(value == null ? "" : value).replace(/[\uFEFF\u200B\s]/g, "");
}
__name(cleanValue, "cleanValue");
function storageConfig(env) {
  const rawUrl = cleanValue(env && env.SUPABASE_URL).replace(/\/+$/, "");
  const serviceKey = cleanValue(env && env.SUPABASE_SERVICE_ROLE_KEY);
  if (!rawUrl || !serviceKey) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.pathname !== "/" || parsed.search || parsed.hash || parsed.username) return null;
  const bucket = cleanValue(env && env.SUPABASE_STORAGE_BUCKET) || SUPABASE_BUCKET;
  return { origin: parsed.origin, serviceKey, bucket: /^[A-Za-z0-9._-]{1,80}$/.test(bucket) ? bucket : SUPABASE_BUCKET };
}
__name(storageConfig, "storageConfig");
function extensionOf(fileName) {
  const name = String(fileName || "");
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}
__name(extensionOf, "extensionOf");
function buildObjectKey(kind, id, fileName) {
  const name = String(fileName || "file").replace(/\\/g, "/").split("/").pop().replace(/[\u0000-\u001f\u007f]/g, "");
  const safe = !name || name === "." || name === ".." ? "file" : name;
  return "library/" + (KIND_DIRECTORIES[kind] || "other") + "/" + id + "/" + safe;
}
__name(buildObjectKey, "buildObjectKey");
function isValidManifest(manifest) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest) || !Array.isArray(manifest.items) || manifest.offset !== null && manifest.offset !== void 0 && (!Number.isSafeInteger(manifest.offset) || manifest.offset < 0)) {
    return false;
  }
  const statuses = /* @__PURE__ */ new Set(["pending", "approved", "rejected", "removed"]);
  const kinds = /* @__PURE__ */ new Set(["audio", "video", "document", "image"]);
  const categories = new Set(Object.keys(CATEGORY_NAMES));
  return manifest.items.every(function(item) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    if (!UUID_ONLY.test(item.id || "")) return false;
    if (typeof item.storedName !== "string") return false;
    const extension = extensionOf(item.storedName);
    if (item.storedName !== item.id + extension || !LIBRARY_EXTENSIONS.has(extension)) return false;
    if (typeof item.fileName !== "string" || item.fileName.length === 0) return false;
    if (typeof item.fileUniqueId !== "string" || item.fileUniqueId.length === 0) return false;
    if (typeof item.mimeType !== "string" || item.mimeType.length === 0) return false;
    if (!kinds.has(item.kind) || !categories.has(item.category)) return false;
    if (typeof item.title !== "string" || item.title.length === 0) return false;
    if (!statuses.has(item.status)) return false;
    if (typeof item.uploadedAt !== "string" || !Number.isFinite(Date.parse(item.uploadedAt))) return false;
    if (item.objectKey === void 0 || item.objectKey === null) return true;
    if (typeof item.objectKey !== "string") return false;
    if (item.objectKey === buildObjectKey(item.kind, item.id, item.fileName)) return true;
    return (item.kind === "document" || item.kind === "image") && item.objectKey === buildObjectKey("other", item.id, item.fileName);
  });
}
__name(isValidManifest, "isValidManifest");
function publicLibraryItems(manifest) {
  return manifest.items.filter(function(item) {
    return item.status === "approved";
  }).sort(function(left, right) {
    return String(right.uploadedAt).localeCompare(String(left.uploadedAt));
  }).map(function(item) {
    return {
      id: item.id,
      title: item.title,
      category: item.category,
      categoryName: CATEGORY_NAMES[item.category] || CATEGORY_NAMES.other,
      kind: item.kind,
      mimeType: item.mimeType,
      fileName: item.fileName,
      uploadedAt: item.uploadedAt,
      url: "/api/library/files/" + item.id
    };
  });
}
__name(publicLibraryItems, "publicLibraryItems");
function objectUrl(config, key) {
  const encoded = String(key).split("/").map(encodeURIComponent).join("/");
  return config.origin + "/storage/v1/object/" + config.bucket + "/" + encoded;
}
__name(objectUrl, "objectUrl");
async function storageRequest(config, key, init, fetchImpl) {
  const headers = new Headers(init && init.headers || {});
  headers.set("apikey", config.serviceKey);
  headers.set("Authorization", "Bearer " + config.serviceKey);
  return fetchImpl(objectUrl(config, key), { ...init || {}, headers });
}
__name(storageRequest, "storageRequest");
function manifestCacheKey(request) {
  try {
    return new Request(new URL("/__internal/library-manifest-v1", new URL(request.url).origin).href, { method: "GET" });
  } catch {
    return null;
  }
}
__name(manifestCacheKey, "manifestCacheKey");
function cacheStore() {
  try {
    return typeof caches !== "undefined" && caches && caches.default ? caches.default : null;
  } catch {
    return null;
  }
}
__name(cacheStore, "cacheStore");
async function readManifest(request, config, fetchImpl) {
  const store = cacheStore();
  const cacheKey = store ? manifestCacheKey(request) : null;
  if (store && cacheKey) {
    try {
      const hit = await store.match(cacheKey);
      if (hit) {
        const cached = await hit.json();
        if (isValidManifest(cached)) return cached;
      }
    } catch {
    }
  }
  const response = await storageRequest(config, LIBRARY_MANIFEST_KEY, { method: "GET" }, fetchImpl);
  if (!response.ok) throw new Error("library manifest HTTP " + response.status);
  let manifest;
  try {
    manifest = JSON.parse(await response.text());
  } catch {
    throw new Error("library manifest is not valid JSON");
  }
  if (!isValidManifest(manifest)) throw new Error("library manifest is invalid");
  if (store && cacheKey) {
    try {
      const headers = new Headers({ "Content-Type": "application/json; charset=utf-8" });
      headers.set("Cache-Control", "max-age=" + LIBRARY_MANIFEST_MAX_AGE_SECONDS);
      await store.put(cacheKey, new Response(JSON.stringify(manifest), { status: 200, headers }));
    } catch {
    }
  }
  return manifest;
}
__name(readManifest, "readManifest");
function libraryCacheControl(request) {
  const isPublicGet = request.method === "GET" && !request.headers.has("authorization") && !request.headers.has("cookie");
  return isPublicGet ? "public, max-age=" + LIBRARY_CACHE_SECONDS + ", s-maxage=" + LIBRARY_CACHE_SECONDS : "no-store";
}
__name(libraryCacheControl, "libraryCacheControl");
async function libraryListRoute(request, config, fetchImpl) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse(405, { error: "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0637\u0644\u0628 \u063A\u064A\u0631 \u0645\u062F\u0639\u0648\u0645\u0629." }, { Allow: "GET, HEAD" });
  }
  let manifest;
  try {
    manifest = await readManifest(request, config, fetchImpl);
  } catch {
    return jsonResponse(503, { error: "\u062A\u0639\u0630\u0631 \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0645\u0643\u062A\u0628\u0629 \u0627\u0644\u0622\u0646." });
  }
  const body = JSON.stringify({ items: publicLibraryItems(manifest) });
  return new Response(request.method === "HEAD" ? null : body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": libraryCacheControl(request),
      "X-Content-Type-Options": "nosniff",
      Vary: "Authorization, Cookie"
    }
  });
}
__name(libraryListRoute, "libraryListRoute");
function contentDisposition(item) {
  const inline = item.kind === "audio" || item.kind === "video" || item.kind === "image";
  const encoded = encodeURIComponent(String(item.fileName || "file")).replace(/[!'()*]/g, function(character) {
    return "%" + character.charCodeAt(0).toString(16).toUpperCase();
  });
  return (inline ? "inline" : "attachment") + "; filename*=UTF-8''" + encoded;
}
__name(contentDisposition, "contentDisposition");
async function libraryFileRoute(request, config, fetchImpl, fileId) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse(405, { error: "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0637\u0644\u0628 \u063A\u064A\u0631 \u0645\u062F\u0639\u0648\u0645\u0629." }, { Allow: "GET, HEAD" });
  }
  let manifest;
  try {
    manifest = await readManifest(request, config, fetchImpl);
  } catch {
    return jsonResponse(503, { error: "\u062A\u0639\u0630\u0631 \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0645\u0644\u0641 \u0627\u0644\u0622\u0646." });
  }
  const item = manifest.items.find(function(candidate) {
    return candidate.id === fileId && candidate.status === "approved";
  });
  if (!item) return jsonResponse(404, { error: "\u0627\u0644\u0645\u0644\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F." });
  const objectKey = item.objectKey || buildObjectKey(item.kind, item.id, item.fileName);
  const range = request.headers.get("range");
  const init = { method: request.method };
  if (range && request.method === "GET") init.headers = { Range: range };
  if (request.method === "HEAD") init.headers = { Range: "bytes=0-0" };
  let upstream;
  try {
    upstream = await storageRequest(config, objectKey, { ...init, signal: AbortSignal.timeout(3e4) }, fetchImpl);
  } catch {
    return jsonResponse(502, { error: "\u062A\u0639\u0630\u0631 \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0645\u0644\u0641 \u0627\u0644\u0622\u0646." });
  }
  if (upstream.status === 404) return jsonResponse(404, { error: "\u0627\u0644\u0645\u0644\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F." });
  if (upstream.status === 416) {
    const headers2 = new Headers({ "Content-Range": upstream.headers.get("content-range") || "bytes */*", "Accept-Ranges": "bytes" });
    return new Response(null, { status: 416, headers: headers2 });
  }
  if (!upstream.ok && upstream.status !== 206) {
    return jsonResponse(502, { error: "\u062A\u0639\u0630\u0631 \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0645\u0644\u0641 \u0627\u0644\u0622\u0646." });
  }
  const status = upstream.status === 206 ? 206 : 200;
  const headers = new Headers();
  headers.set("Content-Type", item.mimeType || upstream.headers.get("content-type") || "application/octet-stream");
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Disposition", contentDisposition(item));
  headers.set("X-Content-Type-Options", "nosniff");
  const length = upstream.headers.get("content-length");
  if (length) headers.set("Content-Length", length);
  const contentRange = upstream.headers.get("content-range");
  if (status === 206 && contentRange) headers.set("Content-Range", contentRange);
  if (request.method === "HEAD") return new Response(null, { status, headers });
  return new Response(upstream.body, { status, headers });
}
__name(libraryFileRoute, "libraryFileRoute");
var rateLimits = /* @__PURE__ */ new Map();
function clientAddress(request) {
  const forwarded = request.headers.get("cf-connecting-ip");
  return forwarded && forwarded.trim() || "unknown";
}
__name(clientAddress, "clientAddress");
function consumeRateLimit(address, now) {
  if (rateLimits.size > 1e4) {
    for (const [key, entry2] of rateLimits) {
      if (entry2.resetAt <= now) rateLimits.delete(key);
    }
  }
  let entry = rateLimits.get(address);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + RATE_WINDOW_MS };
    rateLimits.set(address, entry);
  }
  if (entry.count >= RATE_LIMIT) return false;
  entry.count += 1;
  return true;
}
__name(consumeRateLimit, "consumeRateLimit");
function questionsChatId(env) {
  return String(env && (env.TELEGRAM_QUESTIONS_CHAT_ID || env.TELEGRAM_CHAT_ID) || "").trim();
}
__name(questionsChatId, "questionsChatId");
function questionsDailyCap(env) {
  const parsed = Number.parseInt(env && env.QUESTIONS_DAILY_CAP, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_QUESTIONS_DAILY_CAP;
}
__name(questionsDailyCap, "questionsDailyCap");
function allowedOrigin(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  let parsedOrigin;
  let requestUrl;
  try {
    parsedOrigin = new URL(origin);
    requestUrl = new URL(request.url);
  } catch {
    return false;
  }
  if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") return false;
  const configured = [env && env.ALLOWED_ORIGINS, env && env.ALLOWED_ORIGINS_EXTRA].filter(Boolean).join(",").split(",").map(function(value) {
    return value.trim();
  }).filter(Boolean);
  if (configured.length > 0) return configured.includes(parsedOrigin.origin);
  return parsedOrigin.host.toLowerCase() === requestUrl.host.toLowerCase();
}
__name(allowedOrigin, "allowedOrigin");
async function verifyTurnstile(token, request, env, fetchImpl) {
  if (!env || !env.TURNSTILE_SECRET_KEY) return { ok: false, unavailable: true };
  if (typeof token !== "string" || token.length < 1 || token.length > 2048) {
    return { ok: false, unavailable: false };
  }
  const form = new URLSearchParams();
  form.set("secret", env.TURNSTILE_SECRET_KEY);
  form.set("response", token);
  const remoteAddress = clientAddress(request);
  if (remoteAddress !== "unknown") form.set("remoteip", remoteAddress);
  try {
    const result = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(1e4)
    });
    if (!result.ok) return { ok: false, unavailable: true };
    const payload = JSON.parse(await result.text());
    let expectedHostname = "";
    try {
      expectedHostname = new URL(request.headers.get("origin")).hostname.toLowerCase();
    } catch {
      return { ok: false, unavailable: false };
    }
    const hostname = typeof payload.hostname === "string" ? payload.hostname.toLowerCase() : "";
    return {
      ok: payload.success === true && payload.action === "submit_question" && hostname === expectedHostname,
      unavailable: false
    };
  } catch {
    return { ok: false, unavailable: true };
  }
}
__name(verifyTurnstile, "verifyTurnstile");
async function consumeSharedDailyCap(env, cap, now, fetchImpl) {
  const config = storageConfig(env);
  if (!config) throw new Error("Shared daily question budget storage is not configured");
  const response = await fetchImpl(config.origin + "/rest/v1/rpc/consume_question_daily_cap", {
    method: "POST",
    headers: {
      apikey: config.serviceKey,
      Authorization: "Bearer " + config.serviceKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      p_day: new Date(now).toISOString().slice(0, 10),
      p_cap: cap
    }),
    signal: AbortSignal.timeout(1e4)
  });
  if (!response.ok) throw new Error("Shared daily question budget request failed: HTTP " + response.status);
  return await response.json() === true;
}
__name(consumeSharedDailyCap, "consumeSharedDailyCap");
async function sendToTelegram(question, env, fetchImpl) {
  const message = "\u0633\u0624\u0627\u0644 \u062C\u062F\u064A\u062F \u0645\u0646 \u0627\u0644\u0645\u0648\u0642\u0639:\n\n" + question;
  let result;
  try {
    result = await fetchImpl("https://api.telegram.org/bot" + cleanValue(env.TELEGRAM_BOT_TOKEN) + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8", Accept: "application/json; charset=utf-8" },
      signal: AbortSignal.timeout(15e3),
      body: JSON.stringify({ chat_id: questionsChatId(env), text: message })
    });
  } catch {
    throw new Error("\u062A\u0639\u0630\u0631 \u062A\u0623\u0643\u064A\u062F \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0633\u0624\u0627\u0644 \u0625\u0644\u0649 Telegram.");
  }
  if (!result.ok) throw new Error("\u062A\u0639\u0630\u0631 \u062A\u0623\u0643\u064A\u062F \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0633\u0624\u0627\u0644 \u0625\u0644\u0649 Telegram.");
  let payload;
  try {
    payload = JSON.parse(await result.text());
  } catch {
    throw new Error("\u062A\u0639\u0630\u0631 \u062A\u0623\u0643\u064A\u062F \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0633\u0624\u0627\u0644 \u0625\u0644\u0649 Telegram.");
  }
  if (!payload || payload.ok !== true) throw new Error("\u062A\u0639\u0630\u0631 \u062A\u0623\u0643\u064A\u062F \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0633\u0624\u0627\u0644 \u0625\u0644\u0649 Telegram.");
}
__name(sendToTelegram, "sendToTelegram");
async function questionsRoute(request, env, fetchImpl) {
  if (request.method !== "POST") {
    return jsonResponse(405, { error: "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0637\u0644\u0628 \u063A\u064A\u0631 \u0645\u062F\u0639\u0648\u0645\u0629." }, { Allow: "POST" });
  }
  if (!allowedOrigin(request, env)) {
    return jsonResponse(403, { error: "\u0645\u0635\u062F\u0631 \u0627\u0644\u0637\u0644\u0628 \u063A\u064A\u0631 \u0645\u0633\u0645\u0648\u062D." });
  }
  if (!cleanValue(env.TELEGRAM_BOT_TOKEN) || !questionsChatId(env)) {
    return jsonResponse(503, { error: "\u0625\u0639\u062F\u0627\u062F\u0627\u062A Telegram \u063A\u064A\u0631 \u0645\u0643\u062A\u0645\u0644\u0629 \u0639\u0644\u0649 \u0627\u0644\u062E\u0627\u062F\u0645." });
  }
  if (!consumeRateLimit(clientAddress(request), Date.now())) {
    return jsonResponse(429, { error: "\u0648\u0635\u0644\u062A \u0625\u0644\u0649 \u062D\u062F \u0627\u0644\u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0645\u0624\u0642\u062A. \u062D\u0627\u0648\u0644 \u0644\u0627\u062D\u0642\u064B\u0627." });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
    return jsonResponse(415, { error: "\u064A\u062C\u0628 \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0633\u0624\u0627\u0644 \u0628\u0635\u064A\u063A\u0629 JSON." });
  }
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_BODY_BYTES) {
    return jsonResponse(413, { error: "\u062D\u062C\u0645 \u0627\u0644\u0637\u0644\u0628 \u0623\u0643\u0628\u0631 \u0645\u0646 \u0627\u0644\u0645\u0633\u0645\u0648\u062D." });
  }
  let body;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
      return jsonResponse(413, { error: "\u062D\u062C\u0645 \u0627\u0644\u0637\u0644\u0628 \u0623\u0643\u0628\u0631 \u0645\u0646 \u0627\u0644\u0645\u0633\u0645\u0648\u062D." });
    }
    body = JSON.parse(text);
  } catch {
    return jsonResponse(400, { error: "\u0635\u064A\u063A\u0629 \u0627\u0644\u0637\u0644\u0628 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629." });
  }
  if (!body || typeof body.question !== "string") {
    return jsonResponse(400, { error: "\u0627\u0643\u062A\u0628 \u0627\u0644\u0633\u0624\u0627\u0644 \u0628\u0635\u064A\u063A\u0629 \u0635\u062D\u064A\u062D\u0629." });
  }
  const question = body.question.trim();
  if (question.length < MIN_QUESTION_LENGTH || question.length > MAX_QUESTION_LENGTH) {
    return jsonResponse(400, { error: "\u064A\u062C\u0628 \u0623\u0646 \u064A\u0643\u0648\u0646 \u0627\u0644\u0633\u0624\u0627\u0644 \u0628\u064A\u0646 5 \u06481600 \u062D\u0631\u0641." });
  }
  const turnstileEnabled = env.DEPLOYMENT_ENV === "production" || env.TURNSTILE_ENABLED === "true" || Boolean(env.TURNSTILE_SECRET_KEY);
  if (turnstileEnabled) {
    if (!env.TURNSTILE_SECRET_KEY) {
      return jsonResponse(503, { error: "\u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0623\u0645\u0646\u064A \u063A\u064A\u0631 \u0645\u062A\u0627\u062D \u062D\u0627\u0644\u064A\u064B\u0627. \u062D\u0627\u0648\u0644 \u0644\u0627\u062D\u0642\u064B\u0627." });
    }
    const verification = await verifyTurnstile(body.turnstileToken, request, env, fetchImpl);
    if (!verification.ok) {
      return verification.unavailable ? jsonResponse(503, { error: "\u062A\u0639\u0630\u0631 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0623\u0645\u0646\u064A \u0627\u0644\u0622\u0646. \u062D\u0627\u0648\u0644 \u0644\u0627\u062D\u0642\u064B\u0627." }) : jsonResponse(403, { error: "\u0641\u0634\u0644 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0623\u0645\u0646\u064A. \u0623\u0639\u062F \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629." });
    }
  }
  let withinDailyBudget;
  try {
    withinDailyBudget = await consumeSharedDailyCap(env, questionsDailyCap(env), Date.now(), fetchImpl);
  } catch {
    return jsonResponse(503, { error: "\u062A\u0639\u0630\u0631 \u0627\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0627\u0644\u062D\u062F \u0627\u0644\u064A\u0648\u0645\u064A \u0644\u0644\u0623\u0633\u0626\u0644\u0629 \u0627\u0644\u0622\u0646. \u062D\u0627\u0648\u0644 \u0644\u0627\u062D\u0642\u064B\u0627." });
  }
  if (!withinDailyBudget) {
    return jsonResponse(429, { error: "\u0628\u0644\u063A \u0627\u0644\u0645\u0648\u0642\u0639 \u062D\u062F \u0627\u0644\u0623\u0633\u0626\u0644\u0629 \u0627\u0644\u064A\u0648\u0645\u064A. \u062D\u0627\u0648\u0644 \u063A\u062F\u064B\u0627." });
  }
  try {
    await sendToTelegram(question, env, fetchImpl);
  } catch {
    return jsonResponse(502, { error: "\u062A\u0639\u0630\u0631 \u062A\u0623\u0643\u064A\u062F \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0633\u0624\u0627\u0644 \u0625\u0644\u0649 Telegram.", telegramSent: false });
  }
  return jsonResponse(200, { telegramSent: true });
}
__name(questionsRoute, "questionsRoute");
async function publicApiRoute(request, env, fetchImpl) {
  if (!env || env.DEPLOYMENT_ENV !== "production") return null;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  if (url.pathname === "/api/library") {
    const config = storageConfig(env);
    if (!config) return null;
    return libraryListRoute(request, config, fetchImpl);
  }
  const fileMatch = url.pathname.match(LIBRARY_FILE_PATH);
  if (fileMatch) {
    const config = storageConfig(env);
    if (!config) return null;
    return libraryFileRoute(request, config, fetchImpl, fileMatch[1].toLowerCase());
  }
  if (url.pathname === "/api/questions") {
    if (!cleanValue(env.TELEGRAM_BOT_TOKEN) || !questionsChatId(env)) return null;
    if (!storageConfig(env)) return null;
    return questionsRoute(request, env, fetchImpl);
  }
  return null;
}
__name(publicApiRoute, "publicApiRoute");

// src/worker/auth-gate.js
var AUTH_TURNSTILE_ACTION = "auth";
var MAX_BODY_BYTES2 = 8 * 1024;
var GOTRUE_TIMEOUT_MS = 12e3;
var AUTH_ERRORS = Object.freeze({
  badRequest: "\u0627\u0643\u062A\u0628 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0648\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u0628\u0635\u064A\u063A\u0629 \u0635\u062D\u064A\u062D\u0629.",
  turnstileFailed: "\u0641\u0634\u0644 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0623\u0645\u0646\u064A. \u0623\u0639\u062F \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629.",
  turnstileMissing: "\u0623\u0643\u0645\u0644 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0623\u0645\u0646\u064A \u0623\u0648\u0644\u064B\u0627.",
  turnstileUnavailable: "\u062A\u0639\u0630\u0631 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0623\u0645\u0646\u064A \u0627\u0644\u0622\u0646. \u062D\u0627\u0648\u0644 \u0644\u0627\u062D\u0642\u064B\u0627.",
  badCredentials: "\u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629.",
  emailNotConfirmed: "\u0644\u0645 \u064A\u062A\u0645 \u062A\u0623\u0643\u064A\u062F \u0627\u0644\u0628\u0631\u064A\u062F \u0628\u0639\u062F. \u0627\u0641\u062A\u062D \u0631\u0633\u0627\u0644\u0629 \u0627\u0644\u062A\u0623\u0643\u064A\u062F \u0641\u064A \u0628\u0631\u064A\u062F\u0643 \u062B\u0645 \u0633\u062C\u0651\u0644 \u0627\u0644\u062F\u062E\u0648\u0644.",
  weakPassword: "\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u0636\u0639\u064A\u0641\u0629. \u0627\u0633\u062A\u062E\u062F\u0645 8 \u0623\u062D\u0631\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644.",
  invalidEmail: "\u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u063A\u064A\u0631 \u0635\u0627\u0644\u062D.",
  rateLimited: "\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u0643\u062B\u064A\u0631\u0629. \u0627\u0646\u062A\u0638\u0631 \u0642\u0644\u064A\u0644\u064B\u0627 \u062B\u0645 \u062D\u0627\u0648\u0644 \u0645\u062C\u062F\u062F\u064B\u0627.",
  signupClosed: "\u0625\u0646\u0634\u0627\u0621 \u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A \u0645\u062A\u0648\u0642\u0641 \u0627\u0644\u0622\u0646.",
  upstream: "\u062A\u0639\u0630\u0631 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0628\u062E\u062F\u0645\u0629 \u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A. \u062D\u0627\u0648\u0644 \u0644\u0627\u062D\u0642\u064B\u0627.",
  notConfigured: "\u062E\u062F\u0645\u0629 \u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A \u063A\u064A\u0631 \u0645\u0647\u064A\u0623\u0629.",
  origin: "\u0637\u0644\u0628 \u063A\u064A\u0631 \u0645\u0633\u0645\u0648\u062D \u0645\u0646 \u0647\u0630\u0627 \u0627\u0644\u0645\u0648\u0642\u0639.",
  generic: "\u062A\u0639\u0630\u0631 \u0625\u0643\u0645\u0627\u0644 \u0627\u0644\u0637\u0644\u0628. \u062D\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062E\u0631\u0649."
});
function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
__name(json, "json");
function supabaseOrigin(env) {
  const raw = String(env && env.SUPABASE_URL || "").replace(/[\uFEFF\u200B\s]/g, "").replace(/\/+$/, "");
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" || parsed.pathname !== "/" || parsed.search || parsed.hash || parsed.username) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}
__name(supabaseOrigin, "supabaseOrigin");
function sameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  try {
    const o = new URL(origin);
    const r = new URL(request.url);
    if (o.protocol !== "https:" && o.hostname !== "localhost") return null;
    return o.host.toLowerCase() === r.host.toLowerCase() ? o.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}
__name(sameOrigin, "sameOrigin");
async function verifyAuthTurnstile(token, request, env, fetchImpl, expectedHostname) {
  if (!env || !env.TURNSTILE_SECRET_KEY) return { ok: false, unavailable: true };
  if (typeof token !== "string" || token.length < 1 || token.length > 2048) return { ok: false, missing: true };
  const form = new URLSearchParams();
  form.set("secret", env.TURNSTILE_SECRET_KEY);
  form.set("response", token);
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) form.set("remoteip", ip.trim());
  try {
    const result = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(1e4)
    });
    if (!result.ok) return { ok: false, unavailable: true };
    const payload = JSON.parse(await result.text());
    const hostname = typeof payload.hostname === "string" ? payload.hostname.toLowerCase() : "";
    return {
      ok: payload.success === true && payload.action === AUTH_TURNSTILE_ACTION && hostname === expectedHostname,
      unavailable: false
    };
  } catch {
    return { ok: false, unavailable: true };
  }
}
__name(verifyAuthTurnstile, "verifyAuthTurnstile");
function mapGoTrueError(status, payload, kind) {
  const code = String(payload && (payload.error_code || payload.code) || "").toLowerCase();
  if (code === "invalid_credentials") return [401, AUTH_ERRORS.badCredentials];
  if (code === "email_not_confirmed") return [403, AUTH_ERRORS.emailNotConfirmed];
  if (code === "weak_password") return [422, AUTH_ERRORS.weakPassword];
  if (code === "email_address_invalid" || code === "validation_failed") return [422, AUTH_ERRORS.invalidEmail];
  if (code === "signup_disabled") return [403, AUTH_ERRORS.signupClosed];
  if (status === 429 || code.includes("rate_limit")) return [429, AUTH_ERRORS.rateLimited];
  if (status >= 500) return [502, AUTH_ERRORS.upstream];
  return [status >= 400 && status < 500 ? 400 : 502, kind === "login" ? AUTH_ERRORS.badCredentials : AUTH_ERRORS.generic];
}
__name(mapGoTrueError, "mapGoTrueError");
async function authGateRoute(request, env, fetchImpl) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  const kind = url.pathname === "/api/auth/login" ? "login" : url.pathname === "/api/auth/signup" ? "signup" : null;
  if (!kind) return null;
  if (request.method !== "POST") return json(405, { error: AUTH_ERRORS.generic });
  const hostname = sameOrigin(request);
  if (!hostname) return json(403, { error: AUTH_ERRORS.origin });
  const origin = supabaseOrigin(env);
  const apikey = String(env && env.SUPABASE_PUBLISHABLE_KEY || request.headers.get("apikey") || "").trim();
  if (!origin || !apikey || apikey.length > 400) return json(503, { error: AUTH_ERRORS.notConfigured });
  let body;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES2) throw new Error("large");
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: AUTH_ERRORS.badRequest });
  }
  const email = body && typeof body.email === "string" ? body.email.trim() : "";
  const password = body && typeof body.password === "string" ? body.password : "";
  if (!email || email.length > 254 || !email.includes("@") || !password || password.length > 200) {
    return json(400, { error: AUTH_ERRORS.badRequest });
  }
  const check = await verifyAuthTurnstile(body.turnstileToken, request, env, fetchImpl, hostname);
  if (!check.ok) {
    if (check.unavailable) return json(503, { error: AUTH_ERRORS.turnstileUnavailable });
    if (check.missing) return json(403, { error: AUTH_ERRORS.turnstileMissing });
    return json(403, { error: AUTH_ERRORS.turnstileFailed });
  }
  const target = kind === "login" ? origin + "/auth/v1/token?grant_type=password" : origin + "/auth/v1/signup";
  const payload = { email, password };
  if (kind === "signup") payload.data = {};
  let upstream;
  try {
    upstream = await fetchImpl(target, {
      method: "POST",
      headers: { apikey, "Content-Type": "application/json", "Accept-Charset": "utf-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(GOTRUE_TIMEOUT_MS)
    });
  } catch {
    return json(502, { error: AUTH_ERRORS.upstream });
  }
  let data = null;
  try {
    data = JSON.parse(await upstream.text());
  } catch {
    data = null;
  }
  if (!upstream.ok) {
    const [status, error] = mapGoTrueError(upstream.status, data, kind);
    return json(status, { error });
  }
  return json(200, data || {});
}
__name(authGateRoute, "authGateRoute");

// src/worker/site-stats.js
var DAY = /^\d{4}-\d{2}-\d{2}$/;
var MAX_NAME = 120;
function json2(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}
__name(json2, "json");
var SiteStats = class {
  static {
    __name(this, "SiteStats");
  }
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS cache (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS views (
      day TEXT NOT NULL,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      hits INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, kind, name)
    )`);
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/hit") {
      if (request.method !== "POST") return json2(405, { error: "method" });
      let body = null;
      try {
        body = await request.json();
      } catch {
        return json2(400, { error: "body" });
      }
      const day = String(body && body.day || "").slice(0, 10);
      if (!DAY.test(day)) return json2(400, { error: "day" });
      const kind = body.kind === "item" ? "item" : "page";
      const name = String(body && body.name || "").slice(0, MAX_NAME);
      if (!name) return json2(400, { error: "name" });
      this.sql.exec(
        "INSERT INTO views (day, kind, name, hits) VALUES (?, ?, ?, 1) ON CONFLICT(day, kind, name) DO UPDATE SET hits = hits + 1",
        day,
        kind,
        name
      );
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/cache") {
      const key = String(url.searchParams.get("key") || "").slice(0, 40);
      if (!key) return json2(400, { error: "key" });
      if (request.method === "GET") {
        const row = this.sql.exec("SELECT value, updated_at FROM cache WHERE key = ?", key).toArray()[0];
        if (!row) return json2(404, { error: "miss" });
        let value = null;
        try {
          value = JSON.parse(row.value);
        } catch {
          return json2(404, { error: "miss" });
        }
        return json2(200, { value, updatedAt: Number(row.updated_at) || 0 });
      }
      if (request.method === "POST") {
        let body = null;
        try {
          body = await request.json();
        } catch {
          return json2(400, { error: "body" });
        }
        if (!body || typeof body.value === "undefined") return json2(400, { error: "value" });
        this.sql.exec(
          "INSERT INTO cache (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
          key,
          JSON.stringify(body.value),
          Number(body.updatedAt) || Date.now()
        );
        return new Response(null, { status: 204 });
      }
      return json2(405, { error: "method" });
    }
    if (url.pathname === "/series") {
      const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 14, 1), 90);
      const from = String(url.searchParams.get("from") || "").slice(0, 10);
      const start = DAY.test(from) ? from : "0000-00-00";
      const rows = this.sql.exec(
        "SELECT day, SUM(hits) AS hits FROM views WHERE kind = ? AND day >= ? GROUP BY day ORDER BY day ASC",
        url.searchParams.get("kind") === "item" ? "item" : "page",
        start
      ).toArray();
      const byDay = new Map(rows.map((row) => [row.day, Number(row.hits) || 0]));
      const out = [];
      const base = DAY.test(from) ? /* @__PURE__ */ new Date(from + "T12:00:00Z") : /* @__PURE__ */ new Date();
      for (let i = days - 1; i >= 0; i -= 1) {
        const d = new Date(base.getTime() - i * 864e5);
        const key = d.toISOString().slice(0, 10);
        out.push({ day: key, hits: byDay.get(key) || 0 });
      }
      return json2(200, { days: out });
    }
    if (url.pathname === "/summary") {
      const today = String(url.searchParams.get("today") || "").slice(0, 10);
      const yesterday = String(url.searchParams.get("yesterday") || "").slice(0, 10);
      const weekAgo = String(url.searchParams.get("weekAgo") || "").slice(0, 10);
      const sum = /* @__PURE__ */ __name((where, args) => {
        const row = this.sql.exec("SELECT COALESCE(SUM(hits), 0) AS n FROM views WHERE kind = 'page' " + where, ...args).one();
        return Number(row && row.n) || 0;
      }, "sum");
      const todayCount = DAY.test(today) ? sum("AND day = ?", [today]) : 0;
      const yesterdayCount = DAY.test(yesterday) ? sum("AND day = ?", [yesterday]) : 0;
      const weekCount = DAY.test(weekAgo) ? sum("AND day >= ?", [weekAgo]) : 0;
      const total = sum("", []);
      const topPages = this.sql.exec(
        "SELECT name, SUM(hits) AS hits FROM views WHERE kind = 'page' AND day >= ? GROUP BY name ORDER BY hits DESC LIMIT 8",
        DAY.test(weekAgo) ? weekAgo : "0000-00-00"
      ).toArray().map((row) => ({ name: row.name, hits: Number(row.hits) || 0 }));
      const topItems = this.sql.exec(
        "SELECT name, SUM(hits) AS hits FROM views WHERE kind = 'item' AND day >= ? GROUP BY name ORDER BY hits DESC LIMIT 8",
        DAY.test(weekAgo) ? weekAgo : "0000-00-00"
      ).toArray().map((row) => ({ name: row.name, hits: Number(row.hits) || 0 }));
      return json2(200, { today: todayCount, yesterday: yesterdayCount, week: weekCount, total, topPages, topItems });
    }
    return json2(404, { error: "not found" });
  }
};
function cairoDay(date) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date || /* @__PURE__ */ new Date());
  const get = /* @__PURE__ */ __name((type) => (parts.find((part) => part.type === type) || {}).value, "get");
  return get("year") + "-" + get("month") + "-" + get("day");
}
__name(cairoDay, "cairoDay");
function dayOffset(day, days) {
  const base = /* @__PURE__ */ new Date(day + "T12:00:00Z");
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}
__name(dayOffset, "dayOffset");

// src/worker/admin-api.js
var MAX_TITLE = 180;
var MAX_DESCRIPTION = 4e3;
var MAX_SHEIKH = 120;
var MAX_DURATION_SECONDS = 86400;
var LECTURE_BODY_MAX = 16e3;
var SUGGESTION_BODY_MAX = 8192;
var UUID = "[0-9a-f-]{36}";
var LECTURE_COLUMNS = "id,title,description,starts_at,category,stream_url,recording_url,status,sheikh,duration_seconds,content_type,created_at,updated_at";
var JSON_TYPE = /^application\/json(?:\s*;|$)/i;
function headerSecret(value) {
  return typeof value === "string" ? value.replace(/^\uFEFF/, "").trim() : "";
}
__name(headerSecret, "headerSecret");
function jsonResponse2(status, payload, extraHeaders) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders || {}
    }
  });
}
__name(jsonResponse2, "jsonResponse");
function validUrl(value) {
  if (value === null || value === void 0 || value === "") return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}
__name(validUrl, "validUrl");
function validateLecture(body, partial) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u062D\u0627\u0636\u0631\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629.";
  const fields = ["title", "description", "starts_at", "category", "stream_url", "recording_url", "status", "sheikh", "duration_seconds", "content_type"];
  if (Object.keys(body).some((key) => !fields.includes(key))) return "\u062A\u0648\u062C\u062F \u062D\u0642\u0648\u0644 \u063A\u064A\u0631 \u0645\u0639\u0631\u0648\u0641\u0629.";
  if (!partial || Object.hasOwn(body, "title")) {
    if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > MAX_TITLE) return "\u0639\u0646\u0648\u0627\u0646 \u0627\u0644\u0645\u062D\u0627\u0636\u0631\u0629 \u0645\u0637\u0644\u0648\u0628 \u0648\u0628\u062D\u062F \u0623\u0642\u0635\u0649 180 \u062D\u0631\u0641\u064B\u0627.";
  }
  if (Object.hasOwn(body, "description") && (typeof body.description !== "string" || body.description.length > MAX_DESCRIPTION)) return "\u0627\u0644\u0648\u0635\u0641 \u0623\u0637\u0648\u0644 \u0645\u0646 \u0627\u0644\u0645\u0633\u0645\u0648\u062D.";
  if (Object.hasOwn(body, "starts_at") && body.starts_at !== null && (typeof body.starts_at !== "string" || !Number.isFinite(Date.parse(body.starts_at)))) return "\u0645\u0648\u0639\u062F \u0627\u0644\u0645\u062D\u0627\u0636\u0631\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D.";
  if (Object.hasOwn(body, "category") && (typeof body.category !== "string" || body.category.length > 80)) return "\u062A\u0635\u0646\u064A\u0641 \u0627\u0644\u0645\u062D\u0627\u0636\u0631\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D.";
  if (Object.hasOwn(body, "sheikh") && (typeof body.sheikh !== "string" || body.sheikh.length > MAX_SHEIKH)) return "\u0627\u0633\u0645 \u0627\u0644\u0634\u064A\u062E \u063A\u064A\u0631 \u0635\u0627\u0644\u062D (\u0627\u0644\u062D\u062F \u0627\u0644\u0623\u0642\u0635\u0649 120 \u062D\u0631\u0641\u064B\u0627).";
  if (Object.hasOwn(body, "duration_seconds") && body.duration_seconds !== null && (!Number.isInteger(body.duration_seconds) || body.duration_seconds < 0 || body.duration_seconds > MAX_DURATION_SECONDS)) return "\u0645\u062F\u0629 \u0627\u0644\u0645\u062D\u0627\u0636\u0631\u0629 \u064A\u062C\u0628 \u0623\u0646 \u062A\u0643\u0648\u0646 \u0631\u0642\u0645\u064B\u0627 \u0635\u062D\u064A\u062D\u064B\u0627 \u0628\u064A\u0646 \u0635\u0641\u0631 \u064886400 \u062B\u0627\u0646\u064A\u0629.";
  if (Object.hasOwn(body, "content_type") && body.content_type !== null && !["audio", "video", "document"].includes(body.content_type)) return "\u0646\u0648\u0639 \u0627\u0644\u0645\u062D\u062A\u0648\u0649 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D.";
  if (Object.hasOwn(body, "stream_url") && !validUrl(body.stream_url)) return "\u0631\u0627\u0628\u0637 \u0627\u0644\u0628\u062B \u064A\u062C\u0628 \u0623\u0646 \u064A\u0643\u0648\u0646 HTTPS \u0635\u062D\u064A\u062D\u064B\u0627.";
  if (Object.hasOwn(body, "recording_url") && !validUrl(body.recording_url)) return "\u0631\u0627\u0628\u0637 \u0627\u0644\u062A\u0633\u062C\u064A\u0644 \u064A\u062C\u0628 \u0623\u0646 \u064A\u0643\u0648\u0646 HTTPS \u0635\u062D\u064A\u062D\u064B\u0627.";
  if (Object.hasOwn(body, "status") && !["draft", "published", "archived"].includes(body.status)) return "\u062D\u0627\u0644\u0629 \u0627\u0644\u0646\u0634\u0631 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629.";
  return null;
}
__name(validateLecture, "validateLecture");
function normalizeLecture(body, userId) {
  return {
    title: body.title.trim(),
    description: body.description || "",
    starts_at: body.starts_at || null,
    category: body.category || "\u0645\u062D\u0627\u0636\u0631\u0629",
    stream_url: body.stream_url || null,
    recording_url: body.recording_url || null,
    status: body.status || "draft",
    created_by: userId
  };
}
__name(normalizeLecture, "normalizeLecture");
function validateAdminPatch(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "\u0627\u0644\u062A\u0639\u062F\u064A\u0644 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D." };
  const allowed = /* @__PURE__ */ new Set(["status", "priority"]);
  if (!Object.keys(input).length || Object.keys(input).some((key) => !allowed.has(key))) return { error: "\u062D\u0642\u0648\u0644 \u0627\u0644\u062A\u0639\u062F\u064A\u0644 \u063A\u064A\u0631 \u0645\u0633\u0645\u0648\u062D\u0629." };
  if (input.status !== void 0 && input.status !== "REJECTED") return { error: "\u0627\u0644\u062D\u0627\u0644\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629." };
  if (input.priority !== void 0 && !["low", "normal", "high", "urgent"].includes(input.priority)) return { error: "\u0627\u0644\u0623\u0648\u0644\u0648\u064A\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629." };
  return { value: input };
}
__name(validateAdminPatch, "validateAdminPatch");
var AUDIT_META = /* @__PURE__ */ new Set(["category", "status", "priority", "risk", "task_id", "agent", "result", "affected_areas"]);
function safeMetadata(value) {
  const result = {};
  for (const [key, item] of Object.entries(value || {})) {
    if (!AUDIT_META.has(key)) continue;
    if (typeof item === "string") result[key] = item.slice(0, 160);
    else if (typeof item === "boolean" || typeof item === "number") result[key] = item;
    else if (Array.isArray(item)) result[key] = item.filter((x) => typeof x === "string").slice(0, 20).map((x) => x.slice(0, 80));
  }
  return result;
}
__name(safeMetadata, "safeMetadata");
function supabaseAccess(env, fetchImpl) {
  const base = headerSecret(env && env.SUPABASE_URL).replace(/\/+$/, "");
  const anonKey = headerSecret(env && (env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY));
  const serviceKey = headerSecret(env && env.SUPABASE_SERVICE_ROLE_KEY);
  if (!base || !anonKey || !serviceKey) return null;
  let origin;
  try {
    const parsed = new URL(base);
    if (parsed.protocol !== "https:" || parsed.pathname !== "/" || parsed.search || parsed.hash || parsed.username) return null;
    origin = parsed.origin;
  } catch {
    return null;
  }
  async function service(path, init) {
    const response = await fetchImpl(origin + path, {
      ...init,
      headers: {
        apikey: serviceKey,
        Authorization: "Bearer " + serviceKey,
        "Content-Type": "application/json",
        ...init && init.headers || {}
      },
      signal: AbortSignal.timeout(12e3)
    });
    if (!response.ok) throw new Error("Supabase request failed: " + response.status);
    if (response.status === 204) return null;
    return response.json();
  }
  __name(service, "service");
  async function authenticateAdmin(request) {
    const match = (request.headers.get("authorization") || "").match(/^Bearer\s+([A-Za-z0-9._~-]+)$/i);
    if (!match) return null;
    const response = await fetchImpl(origin + "/auth/v1/user", {
      headers: { apikey: anonKey, Authorization: "Bearer " + match[1] },
      signal: AbortSignal.timeout(1e4)
    });
    if (!response.ok) return null;
    const user = await response.json();
    if (!user || !user.id) return null;
    const admins = await service("/rest/v1/admin_users?select=user_id&user_id=eq." + encodeURIComponent(user.id) + "&limit=1");
    return admins.length ? user : null;
  }
  __name(authenticateAdmin, "authenticateAdmin");
  async function audit(event, suggestionId, actorUserId, metadata) {
    const response = await fetchImpl(origin + "/rest/v1/ai_audit_events", {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ event_type: event, suggestion_id: suggestionId || null, actor_user_id: actorUserId || null, metadata: safeMetadata(metadata) }),
      signal: AbortSignal.timeout(1e4)
    });
    if (!response.ok) throw new Error("Audit event could not be recorded");
  }
  __name(audit, "audit");
  return { origin, anonKey, service, authenticateAdmin, audit };
}
__name(supabaseAccess, "supabaseAccess");
var BodyError = class extends Error {
  static {
    __name(this, "BodyError");
  }
  constructor(status, message) {
    super(message);
    this.statusCode = status;
  }
};
async function readJsonBody(request, maxBytes, tooLargeMessage) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new BodyError(413, tooLargeMessage);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > maxBytes) throw new BodyError(413, tooLargeMessage);
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new BodyError(400, "Invalid JSON");
  }
}
__name(readJsonBody, "readJsonBody");
var NOT_ADMIN_LECTURES = "\u0647\u0630\u0627 \u0627\u0644\u062D\u0633\u0627\u0628 \u063A\u064A\u0631 \u0645\u0633\u062C\u0644 \u0643\u0645\u0634\u0631\u0641.";
var NOT_ADMIN_WRITE = "\u0647\u0630\u0647 \u0627\u0644\u0639\u0645\u0644\u064A\u0629 \u0645\u062A\u0627\u062D\u0629 \u0644\u0644\u0645\u0634\u0631\u0641\u064A\u0646 \u0627\u0644\u0645\u0635\u0631\u062D \u0644\u0647\u0645 \u0641\u0642\u0637.";
var METHOD_NOT_SUPPORTED = "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0637\u0644\u0628 \u063A\u064A\u0631 \u0645\u062F\u0639\u0648\u0645\u0629.";
async function lectureRoute(request, access, pathname, env) {
  const method = request.method;
  if (!["GET", "POST", "PATCH", "DELETE"].includes(method)) {
    return jsonResponse2(405, { error: METHOD_NOT_SUPPORTED }, { Allow: "GET, POST, PATCH, DELETE, OPTIONS" });
  }
  if (pathname === "/api/lectures" && method === "GET") {
    try {
      const upstream = await access.fetch(
        access.origin + "/rest/v1/lectures?select=" + LECTURE_COLUMNS + "&status=eq.published&order=starts_at.asc.nullslast",
        { headers: { apikey: access.anonKey, Authorization: "Bearer " + access.anonKey, Accept: "application/json" }, signal: AbortSignal.timeout(12e3) }
      );
      if (!upstream.ok) throw new Error("Supabase request failed: " + upstream.status);
      const items = await upstream.json();
      const isPublicGet = !request.headers.has("authorization") && !request.headers.has("cookie");
      return jsonResponse2(200, { items }, {
        "Cache-Control": isPublicGet ? "public, max-age=120, s-maxage=120" : "no-store",
        Vary: "Authorization, Cookie"
      });
    } catch (error) {
      console.error("worker lectures fallback:", error && error.message || error);
      return null;
    }
  }
  try {
    if (pathname === "/api/admin/session" || pathname === "/api/admin/lectures") {
      if (method !== "GET") return jsonResponse2(405, { error: METHOD_NOT_SUPPORTED }, { Allow: "GET" });
      const admin = await access.authenticateAdmin(request);
      if (!admin) return jsonResponse2(403, { error: NOT_ADMIN_LECTURES });
      if (pathname === "/api/admin/session") {
        return jsonResponse2(200, { user: { id: admin.id, email: admin.email || null } });
      }
      const rows = await access.service("/rest/v1/lectures?select=" + LECTURE_COLUMNS + "&order=starts_at.asc.nullslast");
      return jsonResponse2(200, { items: rows });
    }
    const user = await access.authenticateAdmin(request);
    if (!user) return jsonResponse2(403, { error: NOT_ADMIN_WRITE });
    const id = pathname.match(new RegExp("^/api/lectures/(" + UUID + ")$", "i"));
    if (method === "POST" || method === "PATCH") {
      if (method === "PATCH" && !id) return jsonResponse2(400, { error: "\u0645\u0639\u0631\u0651\u0641 \u0627\u0644\u0645\u062D\u0627\u0636\u0631\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D." });
      if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) {
        return jsonResponse2(415, { error: "\u064A\u062C\u0628 \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0628\u0635\u064A\u063A\u0629 JSON." });
      }
      let body;
      try {
        body = await readJsonBody(request, LECTURE_BODY_MAX, "Request body too large");
      } catch {
        return jsonResponse2(400, { error: "\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0637\u0644\u0628 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629." });
      }
      const invalid = validateLecture(body, method === "PATCH");
      if (invalid) return jsonResponse2(400, { error: invalid });
      if (method === "POST") {
        const rows2 = await access.service("/rest/v1/lectures?select=*", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify(normalizeLecture(body, user.id))
        });
        await recordAudit(env, user, "lecture_added", rows2[0] && rows2[0].title || "", "\u0623\u0636\u0627\u0641 \u0645\u062D\u0627\u0636\u0631\u0629.");
        return jsonResponse2(201, { item: rows2[0] });
      }
      const rows = await access.service("/rest/v1/lectures?id=eq." + id[1] + "&select=*", {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ ...body, updated_at: (/* @__PURE__ */ new Date()).toISOString() })
      });
      if (!rows.length) return jsonResponse2(404, { error: "\u0627\u0644\u0645\u062D\u0627\u0636\u0631\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629." });
      await recordAudit(env, user, "lecture_updated", rows[0] && rows[0].title || id[1], "\u0639\u062F\u0651\u0644 \u0645\u062D\u0627\u0636\u0631\u0629.");
      return jsonResponse2(200, { item: rows[0] });
    }
    if (!id) return jsonResponse2(400, { error: "\u0645\u0639\u0631\u0651\u0641 \u0627\u0644\u0645\u062D\u0627\u0636\u0631\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D." });
    if (method !== "DELETE") return jsonResponse2(405, { error: METHOD_NOT_SUPPORTED }, { Allow: "DELETE" });
    await access.service("/rest/v1/lectures?id=eq." + id[1], { method: "DELETE" });
    await recordAudit(env, user, "lecture_deleted", id[1], "\u062D\u0630\u0641 \u0645\u062D\u0627\u0636\u0631\u0629.");
    return jsonResponse2(200, { ok: true });
  } catch {
    return null;
  }
}
__name(lectureRoute, "lectureRoute");
async function suggestionsAdminRoute(request, access, pathname) {
  const method = request.method;
  if (!["GET", "PATCH"].includes(method)) {
    return jsonResponse2(405, { error: METHOD_NOT_SUPPORTED }, { Allow: "GET, PATCH" });
  }
  try {
    const user = await access.authenticateAdmin(request);
    if (!user) return jsonResponse2(403, { error: NOT_ADMIN_WRITE });
    if (pathname === "/api/admin/suggestions" && method === "GET") {
      return jsonResponse2(200, { items: await access.service("/rest/v1/suggestions?select=*&order=created_at.desc&limit=200") });
    }
    const match = pathname.match(new RegExp("^/api/admin/suggestions/(" + UUID + ")$", "i"));
    if (!match) return jsonResponse2(404, { error: "\u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F." });
    if (method === "GET") {
      const rows2 = await access.service("/rest/v1/suggestions?id=eq." + encodeURIComponent(match[1]) + "&select=*&limit=1");
      const item2 = rows2[0] || null;
      return item2 ? jsonResponse2(200, { item: item2 }) : jsonResponse2(404, { error: "\u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F." });
    }
    if (!JSON_TYPE.test(request.headers.get("content-type") || "")) return jsonResponse2(415, { error: "\u0623\u0631\u0633\u0644 \u0627\u0644\u062A\u0639\u062F\u064A\u0644 \u0628\u0635\u064A\u063A\u0629 JSON." });
    const checked = validateAdminPatch(await readJsonBody(request, SUGGESTION_BODY_MAX, "Request too large"));
    if (checked.error) return jsonResponse2(400, { error: checked.error });
    const rows = await access.service("/rest/v1/suggestions?id=eq." + encodeURIComponent(match[1]) + "&select=*", {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ ...checked.value, updated_at: (/* @__PURE__ */ new Date()).toISOString() })
    });
    const item = rows[0] || null;
    if (!item) return jsonResponse2(404, { error: "\u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F." });
    try {
      await access.audit(
        checked.value.status === "REJECTED" ? "suggestion.rejected" : "suggestion.updated",
        item.id,
        user.id,
        { status: item.status, priority: item.priority, risk: item.risk }
      );
    } catch {
    }
    return jsonResponse2(200, { item });
  } catch (error) {
    if (error && error.statusCode) return jsonResponse2(error.statusCode, { error: error.message });
    return null;
  }
}
__name(suggestionsAdminRoute, "suggestionsAdminRoute");
var NOT_ADMIN_SUPERVISORS = "\u0647\u0630\u0647 \u0627\u0644\u0639\u0645\u0644\u064A\u0629 \u0645\u062A\u0627\u062D\u0629 \u0644\u0644\u0645\u0634\u0631\u0641\u064A\u0646 \u0641\u0642\u0637.";
var NOT_ADMIN_STATS = "\u0647\u0630\u0647 \u0627\u0644\u0625\u062D\u0635\u0627\u0621\u0627\u062A \u0645\u062A\u0627\u062D\u0629 \u0644\u0644\u0645\u0634\u0631\u0641\u064A\u0646 \u0641\u0642\u0637.";
var NOT_OWNER_SUPERVISORS = "\u0625\u062F\u0627\u0631\u0629 \u0627\u0644\u0645\u0634\u0631\u0641\u064A\u0646 \u0645\u062A\u0627\u062D\u0629 \u0644\u0635\u0627\u062D\u0628 \u0627\u0644\u062D\u0633\u0627\u0628 \u0641\u0642\u0637. \u0627\u0644\u0642\u0627\u0626\u0645\u0629 \u0638\u0627\u0647\u0631\u0629 \u0644\u0644\u0639\u0631\u0636 \u062F\u0648\u0646 \u0625\u0636\u0627\u0641\u0629 \u0623\u0648 \u0625\u0632\u0627\u0644\u0629.";
var SUPERVISOR_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
async function listAuthUsers(access) {
  const map = /* @__PURE__ */ new Map();
  for (let page = 1; page <= 5; page += 1) {
    const body = await access.service("/auth/v1/admin/users?page=" + page + "&per_page=200");
    const users = body && Array.isArray(body.users) ? body.users : Array.isArray(body) ? body : [];
    users.forEach((user) => {
      if (user && user.id) map.set(String(user.id), String(user.email || "").toLowerCase());
    });
    if (users.length < 200) break;
  }
  return map;
}
__name(listAuthUsers, "listAuthUsers");
function ownerList(value) {
  return String(value || "").split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
}
__name(ownerList, "ownerList");
function isOwner(admin, env) {
  if (!admin) return false;
  const ids = ownerList(env && env.OWNER_ADMIN_IDS);
  const emails = ownerList(env && env.OWNER_ADMIN_EMAILS);
  const id = String(admin.id || "").toLowerCase();
  const email = String(admin.email || "").toLowerCase();
  return id && ids.includes(id) || email && emails.includes(email);
}
__name(isOwner, "isOwner");
async function supervisorsRoute(request, access, pathname, env) {
  const method = request.method;
  if (!["GET", "POST", "DELETE"].includes(method)) {
    return jsonResponse2(405, { error: METHOD_NOT_SUPPORTED }, { Allow: "GET, POST, DELETE, OPTIONS" });
  }
  const admin = await access.authenticateAdmin(request);
  if (!admin) return jsonResponse2(403, { error: NOT_ADMIN_SUPERVISORS });
  const owner = isOwner(admin, env);
  const target = pathname.match(new RegExp("^/api/admin/supervisors/(" + UUID + ")$", "i"));
  if (method === "GET" && pathname === "/api/admin/supervisors") {
    const rows = await access.service("/rest/v1/admin_users?select=user_id,created_at&order=created_at.asc");
    let emails = /* @__PURE__ */ new Map();
    try {
      emails = await listAuthUsers(access);
    } catch {
    }
    const items = (Array.isArray(rows) ? rows : []).map((row) => ({
      id: row.user_id,
      email: emails.get(String(row.user_id)) || null,
      created_at: row.created_at || null
    }));
    return jsonResponse2(200, { items, me: admin.id, canManage: owner });
  }
  if (method === "POST" && pathname === "/api/admin/supervisors") {
    if (!owner) return jsonResponse2(403, { error: NOT_OWNER_SUPERVISORS });
    const body = await readJsonBody(request, 4096, "\u062D\u062C\u0645 \u0627\u0644\u0637\u0644\u0628 \u0643\u0628\u064A\u0631.");
    const email = String(body && body.email || "").trim().toLowerCase();
    if (!SUPERVISOR_EMAIL.test(email)) return jsonResponse2(400, { error: "\u0623\u062F\u062E\u0644 \u0628\u0631\u064A\u062F\u064B\u0627 \u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A\u064B\u0627 \u0635\u062D\u064A\u062D\u064B\u0627." });
    const users = await listAuthUsers(access);
    let userId = null;
    for (const [id, value] of users) {
      if (value === email) {
        userId = id;
        break;
      }
    }
    if (!userId) return jsonResponse2(404, { error: "\u0644\u0627 \u064A\u0648\u062C\u062F \u062D\u0633\u0627\u0628 \u0628\u0647\u0630\u0627 \u0627\u0644\u0628\u0631\u064A\u062F. \u0623\u0646\u0634\u0626 \u0627\u0644\u062D\u0633\u0627\u0628 \u0623\u0648\u0644\u064B\u0627 \u062B\u0645 \u0623\u0636\u0641\u0647 \u0645\u0634\u0631\u0641\u064B\u0627." });
    const existing = await access.service("/rest/v1/admin_users?select=user_id&user_id=eq." + encodeURIComponent(userId) + "&limit=1");
    if (Array.isArray(existing) && existing.length) return jsonResponse2(409, { error: "\u0647\u0630\u0627 \u0627\u0644\u062D\u0633\u0627\u0628 \u0645\u0634\u0631\u0641 \u0628\u0627\u0644\u0641\u0639\u0644." });
    const created = await access.service("/rest/v1/admin_users", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ user_id: userId })
    });
    const row = Array.isArray(created) ? created[0] : null;
    await recordAudit(env, admin, "supervisor_added", email, "\u0623\u0636\u0627\u0641 \u0645\u0634\u0631\u0641\u064B\u0627 \u062C\u062F\u064A\u062F\u064B\u0627.");
    return jsonResponse2(201, { item: { id: userId, email, created_at: row && row.created_at || null } });
  }
  if (method === "DELETE" && target) {
    if (!owner) return jsonResponse2(403, { error: NOT_OWNER_SUPERVISORS });
    const id = target[1].toLowerCase();
    const rows = await access.service("/rest/v1/admin_users?select=user_id");
    const admins = Array.isArray(rows) ? rows : [];
    const present = admins.some((row) => String(row.user_id).toLowerCase() === id);
    if (!present) return jsonResponse2(404, { error: "\u0647\u0630\u0627 \u0627\u0644\u062D\u0633\u0627\u0628 \u0644\u064A\u0633 \u0641\u064A \u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0645\u0634\u0631\u0641\u064A\u0646." });
    if (admins.length <= 1) return jsonResponse2(409, { error: "\u0644\u0627 \u064A\u0645\u0643\u0646 \u0625\u0632\u0627\u0644\u0629 \u0622\u062E\u0631 \u0645\u0634\u0631\u0641. \u0623\u0636\u0641 \u0645\u0634\u0631\u0641\u064B\u0627 \u0622\u062E\u0631 \u0623\u0648\u0644\u064B\u0627." });
    await access.service("/rest/v1/admin_users?user_id=eq." + encodeURIComponent(id), { method: "DELETE", headers: { Prefer: "return=minimal" } });
    await recordAudit(env, admin, "supervisor_removed", id, "\u0623\u0632\u0627\u0644 \u0645\u0634\u0631\u0641\u064B\u0627.");
    return jsonResponse2(200, { removed: id, remaining: admins.length - 1 });
  }
  return jsonResponse2(404, { error: "\u0627\u0644\u0645\u0633\u0627\u0631 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F." });
}
__name(supervisorsRoute, "supervisorsRoute");
var ACCOUNTS_TTL_MS = 10 * 60 * 1e3;
var ACCOUNTS_PAGE = 1e3;
var ACCOUNTS_MAX_PAGES = 10;
async function fetchAccounts(access) {
  const users = [];
  let truncated = false;
  for (let page = 1; page <= ACCOUNTS_MAX_PAGES; page += 1) {
    const body = await access.service("/auth/v1/admin/users?page=" + page + "&per_page=" + ACCOUNTS_PAGE);
    const list = Array.isArray(body) ? body : body && Array.isArray(body.users) ? body.users : [];
    list.forEach((user) => {
      if (!user || !user.id) return;
      users.push({
        id: String(user.id),
        email: user.email ? String(user.email) : null,
        created_at: user.created_at || user.createdAt || null
      });
    });
    if (list.length < ACCOUNTS_PAGE) return { users, truncated };
    if (page === ACCOUNTS_MAX_PAGES) truncated = true;
  }
  return { users, truncated };
}
__name(fetchAccounts, "fetchAccounts");
function summarizeAccounts(users, today, truncated) {
  const weekAgo = dayOffset(today, -6);
  let todayCount = 0;
  let weekCount = 0;
  const dated = [];
  users.forEach((user) => {
    if (!user.created_at) return;
    const when = new Date(user.created_at);
    if (Number.isNaN(when.getTime())) return;
    const day = cairoDay(when);
    if (day === today) todayCount += 1;
    if (day >= weekAgo) weekCount += 1;
    dated.push({ email: user.email, created_at: user.created_at, day });
  });
  dated.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const perDay = /* @__PURE__ */ new Map();
  dated.forEach((row) => {
    perDay.set(row.day, (perDay.get(row.day) || 0) + 1);
  });
  const signupSeries = [];
  for (let i = 29; i >= 0; i -= 1) {
    const key = dayOffset(today, -i);
    signupSeries.push({ day: key, hits: perDay.get(key) || 0 });
  }
  return {
    total: users.length,
    today: todayCount,
    week: weekCount,
    newest: dated.slice(0, 5),
    perDay: signupSeries,
    truncated,
    fetchedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
__name(summarizeAccounts, "summarizeAccounts");
async function cachedAccounts(stub, access, today) {
  const read = await stub.fetch("https://site-stats/cache?key=accounts", { method: "GET" });
  let cached = null;
  if (read.ok) {
    const payload = await read.json();
    if (payload && payload.value) cached = { value: payload.value, updatedAt: Number(payload.updatedAt) || 0 };
  }
  if (cached && Date.now() - cached.updatedAt < ACCOUNTS_TTL_MS) return cached.value;
  try {
    const { users, truncated } = await fetchAccounts(access);
    const value = summarizeAccounts(users, today, truncated);
    await stub.fetch("https://site-stats/cache?key=accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value, updatedAt: Date.now() })
    });
    return value;
  } catch {
    return cached ? cached.value : null;
  }
}
__name(cachedAccounts, "cachedAccounts");
async function recordAudit(env, admin, action, target, detail) {
  try {
    const directory = env && env.ADMIN_DIRECTORY;
    if (!directory || !admin) return;
    const stub = directory.get(directory.idFromName("admin"));
    await stub.fetch("https://admin-directory/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, target: target || "", detail: detail || "", actorId: admin.id, actorEmail: admin.email || "" })
    });
  } catch {
  }
}
__name(recordAudit, "recordAudit");
async function auditRoute(request, access, pathname, env) {
  if (request.method !== "GET") return jsonResponse2(405, { error: METHOD_NOT_SUPPORTED }, { Allow: "GET, OPTIONS" });
  const admin = await access.authenticateAdmin(request);
  if (!admin) return jsonResponse2(403, { error: NOT_ADMIN_SUPERVISORS });
  const directory = env && env.ADMIN_DIRECTORY;
  if (!directory) return jsonResponse2(200, { items: [], ready: false });
  const limit = Math.min(Math.max(Number(new URL(request.url).searchParams.get("limit")) || 50, 1), 200);
  const stub = directory.get(directory.idFromName("admin"));
  const answer = await stub.fetch("https://admin-directory/audit?limit=" + limit, { method: "GET" });
  const body = await answer.json().catch(() => ({ items: [] }));
  return jsonResponse2(200, { items: Array.isArray(body.items) ? body.items : [], ready: true });
}
__name(auditRoute, "auditRoute");
async function usernamesRoute(request, access, pathname, env) {
  const method = request.method;
  if (!["GET", "POST", "DELETE"].includes(method)) {
    return jsonResponse2(405, { error: METHOD_NOT_SUPPORTED }, { Allow: "GET, POST, DELETE, OPTIONS" });
  }
  const admin = await access.authenticateAdmin(request);
  if (!admin) return jsonResponse2(403, { error: NOT_ADMIN_SUPERVISORS });
  if (!isOwner(admin, env)) return jsonResponse2(403, { error: NOT_OWNER_SUPERVISORS });
  const directory = env && env.ADMIN_DIRECTORY;
  if (!directory) return jsonResponse2(200, { items: [], ready: false });
  const stub = directory.get(directory.idFromName("admin"));
  const send = /* @__PURE__ */ __name((path, payload) => stub.fetch("https://admin-directory" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {})
  }), "send");
  if (method === "GET" && pathname === "/api/admin/usernames") {
    const ownerEmail = ownerList(env.OWNER_ADMIN_EMAILS)[0] || "";
    if (ownerEmail) {
      try {
        await send("/seed", { email: ownerEmail });
      } catch {
      }
    }
    const answer = await stub.fetch("https://admin-directory/list", { method: "GET" });
    const body = await answer.json().catch(() => ({ items: [] }));
    return jsonResponse2(200, { items: Array.isArray(body.items) ? body.items : [], ready: true, canManage: true });
  }
  if (method === "POST" && pathname === "/api/admin/usernames") {
    const payload = await readJsonBody(request, 4096, "\u062D\u062C\u0645 \u0627\u0644\u0637\u0644\u0628 \u0643\u0628\u064A\u0631.");
    const username = String(payload && payload.username || "").trim().toLowerCase();
    const email = String(payload && payload.email || "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{2,23}$/.test(username)) return jsonResponse2(400, { error: "\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u0645\u0646 3 \u0625\u0644\u0649 24 \u062D\u0631\u0641\u064B\u0627 \u0625\u0646\u062C\u0644\u064A\u0632\u064A\u064B\u0627 \u0623\u0648 \u0631\u0642\u0645\u064B\u0627\u060C \u0628\u0644\u0627 \u0645\u0633\u0627\u0641\u0627\u062A." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResponse2(400, { error: "\u0623\u062F\u062E\u0644 \u0628\u0631\u064A\u062F\u064B\u0627 \u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A\u064B\u0627 \u0635\u062D\u064A\u062D\u064B\u0627." });
    const users = await listAuthUsers(access);
    const known = Array.from(users.values()).includes(email);
    if (!known) return jsonResponse2(404, { error: "\u0644\u0627 \u064A\u0648\u062C\u062F \u062D\u0633\u0627\u0628 \u0628\u0647\u0630\u0627 \u0627\u0644\u0628\u0631\u064A\u062F. \u0623\u0646\u0634\u0626 \u0627\u0644\u062D\u0633\u0627\u0628 \u0623\u0648\u0644\u064B\u0627 \u062B\u0645 \u0627\u0631\u0628\u0637 \u0644\u0647 \u0627\u0633\u0645 \u062F\u062E\u0648\u0644." });
    const answer = await send("/save", { username, email });
    const body = await answer.json().catch(() => ({}));
    if (!answer.ok) return jsonResponse2(400, { error: "\u062A\u0639\u0630\u0631 \u062D\u0641\u0638 \u0627\u0633\u0645 \u0627\u0644\u062F\u062E\u0648\u0644." });
    await recordAudit(env, admin, "username_saved", username, "\u0627\u0633\u0645 \u062F\u062E\u0648\u0644 \u0644\u0640 " + email);
    return jsonResponse2(200, { item: body });
  }
  if (method === "DELETE" && pathname.startsWith("/api/admin/usernames/")) {
    const username = decodeURIComponent(pathname.slice("/api/admin/usernames/".length)).toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{2,23}$/.test(username)) return jsonResponse2(400, { error: "\u0627\u0633\u0645 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D." });
    await send("/delete", { username });
    await recordAudit(env, admin, "username_removed", username, "\u062D\u0630\u0641 \u0627\u0633\u0645 \u062F\u062E\u0648\u0644.");
    return jsonResponse2(200, { removed: username });
  }
  return jsonResponse2(404, { error: "\u0627\u0644\u0645\u0633\u0627\u0631 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F." });
}
__name(usernamesRoute, "usernamesRoute");
async function statsRoute(request, access, pathname, env) {
  if (request.method !== "GET" || pathname !== "/api/admin/stats") {
    return jsonResponse2(405, { error: METHOD_NOT_SUPPORTED }, { Allow: "GET, OPTIONS" });
  }
  const admin = await access.authenticateAdmin(request);
  if (!admin) return jsonResponse2(403, { error: NOT_ADMIN_STATS });
  const empty = { today: 0, yesterday: 0, week: 0, total: 0, topPages: [], topItems: [], accounts: null, ready: false };
  const namespace = env && env.SITE_STATS;
  if (!namespace) return jsonResponse2(200, empty);
  const today = cairoDay();
  const rangeDays = Math.min(Math.max(Number(new URL(request.url).searchParams.get("days")) || 14, 7), 90);
  const rangeFrom = dayOffset(today, -(rangeDays - 1));
  const query = "?today=" + today + "&yesterday=" + dayOffset(today, -1) + "&weekAgo=" + dayOffset(today, -6);
  const stub = namespace.get(namespace.idFromName("site"));
  const response = await stub.fetch("https://site-stats/summary" + query, { method: "GET" });
  if (!response.ok) return jsonResponse2(502, { error: "\u062A\u0639\u0630\u0631 \u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0625\u062D\u0635\u0627\u0621\u0627\u062A \u0627\u0644\u0622\u0646." });
  const summary = await response.json();
  const accounts = await cachedAccounts(stub, access, today);
  let series = [];
  try {
    const answer = await stub.fetch("https://site-stats/series?days=" + rangeDays + "&from=" + rangeFrom + "&kind=page", { method: "GET" });
    const body = await answer.json();
    series = Array.isArray(body && body.days) ? body.days : [];
  } catch {
    series = [];
  }
  return jsonResponse2(200, {
    today: Number(summary.today) || 0,
    yesterday: Number(summary.yesterday) || 0,
    week: Number(summary.week) || 0,
    total: Number(summary.total) || 0,
    topPages: Array.isArray(summary.topPages) ? summary.topPages : [],
    topItems: Array.isArray(summary.topItems) ? summary.topItems : [],
    series,
    accounts,
    ready: true,
    day: today
  });
}
__name(statsRoute, "statsRoute");
async function adminApiRoute(request, env, fetchImpl) {
  if (!env || env.DEPLOYMENT_ENV !== "production") return null;
  let pathname;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return null;
  }
  const isLecture = pathname === "/api/lectures" || new RegExp("^/api/lectures/" + UUID + "$", "i").test(pathname);
  const isLectureAdmin = pathname === "/api/admin/session" || pathname === "/api/admin/lectures";
  const isSuggestionAdmin = pathname.startsWith("/api/admin/suggestions");
  const isSupervisorAdmin = pathname.startsWith("/api/admin/supervisors");
  const isStatsAdmin = pathname === "/api/admin/stats";
  const isUsernamesAdmin = pathname === "/api/admin/usernames" || pathname.startsWith("/api/admin/usernames/");
  const isAuditAdmin = pathname === "/api/admin/audit";
  const isHealth = pathname === "/api/health";
  if (!isLecture && !isLectureAdmin && !isSuggestionAdmin && !isSupervisorAdmin && !isStatsAdmin && !isUsernamesAdmin && !isAuditAdmin && !isHealth) return null;
  const access = supabaseAccess(env, fetchImpl);
  if (!access) return null;
  access.fetch = (url, init) => fetchImpl(url, init);
  if (request.method === "OPTIONS" && !isHealth) {
    return new Response(null, { status: 204, headers: { Allow: "GET, HEAD, POST, PATCH, DELETE, OPTIONS" } });
  }
  if (isHealth) {
    return request.method === "GET" ? jsonResponse2(200, { ok: true }) : null;
  }
  try {
    if (isAuditAdmin) return await auditRoute(request, access, pathname, env);
    if (isUsernamesAdmin) return await usernamesRoute(request, access, pathname, env);
    if (isStatsAdmin) return await statsRoute(request, access, pathname, env);
    if (isSupervisorAdmin) return await supervisorsRoute(request, access, pathname, env);
    if (isSuggestionAdmin) return await suggestionsAdminRoute(request, access, pathname);
    return await lectureRoute(request, access, pathname, env);
  } catch {
    return null;
  }
}
__name(adminApiRoute, "adminApiRoute");

// src/worker/approval-api.js
var MAX_BYTES = 4096;
var RATE_WINDOW_MS2 = 15 * 60 * 1e3;
var RATE_LIMIT2 = 5;
var PATH = /^\/api\/admin\/ai\/tasks\/([0-9a-f-]{36})\/approval$/i;
var JSON_TYPE2 = /^application\/json(?:\s*;|$)/i;
var limits = /* @__PURE__ */ new Map();
function consume(address, now) {
  if (limits.size > 1e4) {
    for (const [key, entry2] of limits) if (entry2.resetAt <= now) limits.delete(key);
  }
  let entry = limits.get(address);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + RATE_WINDOW_MS2 };
    limits.set(address, entry);
  }
  if (entry.count >= RATE_LIMIT2) return false;
  entry.count += 1;
  return true;
}
__name(consume, "consume");
async function approvalApiRoute(request, env, fetchImpl) {
  if (!env || env.DEPLOYMENT_ENV !== "production") return null;
  let pathname;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return null;
  }
  const match = pathname.match(PATH);
  if (!match) return null;
  const access = supabaseAccess(env, fetchImpl);
  if (!access) return null;
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { Allow: "GET, HEAD, POST, PATCH, DELETE, OPTIONS" } });
  }
  if (request.method !== "POST") return jsonResponse2(405, { error: "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0637\u0644\u0628 \u063A\u064A\u0631 \u0645\u062F\u0639\u0648\u0645\u0629." }, { Allow: "POST" });
  const address = request.headers.get("cf-connecting-ip") || "unknown";
  if (!consume(address, Date.now())) return jsonResponse2(429, { error: "\u062A\u062C\u0627\u0648\u0632\u062A \u062D\u062F \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0627\u062A. \u062D\u0627\u0648\u0644 \u0644\u0627\u062D\u0642\u064B\u0627." });
  if (!JSON_TYPE2.test(request.headers.get("content-type") || "")) return jsonResponse2(415, { error: "\u0623\u0631\u0633\u0644 \u0627\u0644\u0642\u0631\u0627\u0631 \u0628\u0635\u064A\u063A\u0629 JSON." });
  try {
    const user = await access.authenticateAdmin(request);
    if (!user) return jsonResponse2(403, { error: "\u0647\u0630\u0647 \u0627\u0644\u0639\u0645\u0644\u064A\u0629 \u0645\u062A\u0627\u062D\u0629 \u0644\u0644\u0645\u0634\u0631\u0641\u064A\u0646 \u0627\u0644\u0645\u0635\u0631\u062D \u0644\u0647\u0645 \u0641\u0642\u0637." });
    const input = await readJsonBody(request, MAX_BYTES, "Request too large");
    const allowed = /* @__PURE__ */ new Set(["action", "decision", "reason"]);
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => !allowed.has(key)) || !["IMPLEMENT", "MERGE"].includes(input.action) || !["APPROVED", "REJECTED"].includes(input.decision) || input.reason !== void 0 && typeof input.reason !== "string" || input.decision === "REJECTED" && (!input.reason || !input.reason.trim())) {
      return jsonResponse2(400, { error: "\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629." });
    }
    const approvalId = await access.service("/rest/v1/rpc/record_ai_approval", {
      method: "POST",
      body: JSON.stringify({
        p_task_id: match[1],
        p_actor_user_id: user.id,
        p_action: input.action,
        p_decision: input.decision,
        p_reason: String(input.reason || "").slice(0, 1e3)
      })
    });
    return jsonResponse2(200, { approvalId });
  } catch (error) {
    const status = error && error.statusCode ? error.statusCode : 409;
    return jsonResponse2(status, {
      error: error && error.statusCode ? error.message : "\u062A\u0639\u0630\u0631 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u0642\u0631\u0627\u0631. \u062A\u062D\u0642\u0642 \u0645\u0646 \u062D\u0627\u0644\u0629 \u0627\u0644\u0645\u0647\u0645\u0629 \u0648\u0635\u0644\u0627\u062D\u064A\u0627\u062A \u0627\u0644\u0645\u0634\u0631\u0641."
    });
  }
}
__name(approvalApiRoute, "approvalApiRoute");

// src/worker/media-bot.js
var MAX_FILE_BYTES = 20 * 1024 * 1024;
var MANIFEST_KEY = "library/media-index.json";
var MAX_LIBRARY_ITEMS = 500;
var WEBHOOK_PATH = "/api/telegram/webhook";
var WEBHOOK_WAIT_MS = 2e4;
var CATEGORY_NAMES2 = {
  audio: "\u0635\u0648\u062A\u064A\u0627\u062A",
  video: "\u0641\u064A\u062F\u064A\u0648",
  books: "\u0643\u062A\u0628",
  images: "\u0635\u0648\u0631",
  other: "\u0645\u0648\u0627\u062F \u0623\u062E\u0631\u0649"
};
var TYPES = {
  ".aac": { mimeType: "audio/aac", kind: "audio", category: "audio" },
  ".epub": { mimeType: "application/epub+zip", kind: "document", category: "books" },
  ".flac": { mimeType: "audio/flac", kind: "audio", category: "audio" },
  ".jpeg": { mimeType: "image/jpeg", kind: "image", category: "images" },
  ".jpg": { mimeType: "image/jpeg", kind: "image", category: "images" },
  ".m4a": { mimeType: "audio/mp4", kind: "audio", category: "audio" },
  ".m4v": { mimeType: "video/mp4", kind: "video", category: "video" },
  ".mp3": { mimeType: "audio/mpeg", kind: "audio", category: "audio" },
  ".mp4": { mimeType: "video/mp4", kind: "video", category: "video" },
  ".oga": { mimeType: "audio/ogg", kind: "audio", category: "audio" },
  ".ogg": { mimeType: "audio/ogg", kind: "audio", category: "audio" },
  ".opus": { mimeType: "audio/ogg", kind: "audio", category: "audio" },
  ".pdf": { mimeType: "application/pdf", kind: "document", category: "books" },
  ".png": { mimeType: "image/png", kind: "image", category: "images" },
  ".txt": { mimeType: "text/plain", kind: "document", category: "books" },
  ".wav": { mimeType: "audio/wav", kind: "audio", category: "audio" },
  ".webm": { mimeType: "video/webm", kind: "video", category: "video" },
  ".webp": { mimeType: "image/webp", kind: "image", category: "images" }
};
var MIME_EXTENSIONS = {
  "audio/aac": ".aac",
  "audio/flac": ".flac",
  "audio/mp4": ".m4a",
  "audio/mpeg": ".mp3",
  "audio/ogg": ".ogg",
  "audio/wav": ".wav",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "video/mp4": ".mp4",
  "video/webm": ".webm"
};
function extname(name) {
  const base = String(name || "").split("/").pop();
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot);
}
__name(extname, "extname");
function categoryFromCaption(caption, fallback) {
  if (/(?:^|\s)#(?:صوتيات|صوت|audio)(?=$|\s)/iu.test(caption)) return "audio";
  if (/(?:^|\s)#(?:فيديو|مرئي|video)(?=$|\s)/iu.test(caption)) return "video";
  if (/(?:^|\s)#(?:كتب|كتاب|books?)(?=$|\s)/iu.test(caption)) return "books";
  if (/(?:^|\s)#(?:صور|image|photos?)(?=$|\s)/iu.test(caption)) return "images";
  if (/(?:^|\s)#(?:أخرى|اخرى|other)(?=$|\s)/iu.test(caption)) return "other";
  return fallback;
}
__name(categoryFromCaption, "categoryFromCaption");
function parseTopicMap(raw) {
  if (!raw) return null;
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const valid = /* @__PURE__ */ new Set(["audio", "video", "books", "images", "other"]);
  const map = {};
  for (const key of Object.keys(parsed)) {
    if (valid.has(parsed[key]) && /^(\d+|general)$/.test(key)) map[key] = parsed[key];
  }
  return Object.keys(map).length ? map : null;
}
__name(parseTopicMap, "parseTopicMap");
function cleanTitle(caption, fileName) {
  const withoutTags = caption.replace(/#[\p{L}\d_]+/gu, "").replace(/\s+/g, " ").trim();
  const ext = extname(fileName);
  const fallback = String(fileName).slice(0, String(fileName).length - ext.length).replace(/[_-]+/g, " ").trim();
  return (withoutTags || fallback || "\u0645\u0644\u0641 \u0645\u0646 \u0627\u0644\u0645\u062C\u0645\u0648\u0639\u0629").slice(0, 120);
}
__name(cleanTitle, "cleanTitle");
function getAttachment(message) {
  const file = message.document || message.audio || message.video || message.voice || message.video_note || message.animation || message.photo && message.photo[message.photo.length - 1];
  if (!file) return null;
  const hintedExtension = file.file_name ? extname(file.file_name).toLowerCase() : "";
  const extension = hintedExtension || (message.voice ? ".ogg" : message.video_note ? ".mp4" : message.photo ? ".jpg" : "") || (MIME_EXTENSIONS[file.mime_type] || "");
  const type = TYPES[extension];
  if (!type || !file.file_id || !file.file_unique_id) return null;
  const fileName = (file.file_name || "telegram-file" + extension).replace(/\\/g, "/").split("/").pop().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 180) || "telegram-file" + extension;
  return { file, extension, fileName, mimeType: type.mimeType, kind: type.kind, defaultCategory: type.category };
}
__name(getAttachment, "getAttachment");
function cleanValue2(value) {
  return String(value == null ? "" : value).replace(/[\uFEFF\u200B\s]/g, "");
}
__name(cleanValue2, "cleanValue");
function createStorage(env, fetchImpl) {
  const base = cleanValue2(env.SUPABASE_URL).replace(/\/+$/, "");
  const key = cleanValue2(env.SUPABASE_SERVICE_ROLE_KEY);
  if (!base || !key) return null;
  let origin;
  try {
    const parsed = new URL(base);
    if (parsed.protocol !== "https:" || parsed.pathname !== "/" || parsed.search || parsed.hash || parsed.username) return null;
    origin = parsed.origin;
  } catch {
    return null;
  }
  const bucketRaw = cleanValue2(env.SUPABASE_STORAGE_BUCKET) || "haress-media";
  const bucket = /^[A-Za-z0-9._-]{1,80}$/.test(bucketRaw) ? bucketRaw : "haress-media";
  const objectUrl2 = /* @__PURE__ */ __name((objectKey) => origin + "/storage/v1/object/" + bucket + "/" + encodeURIComponent(objectKey).replace(/%2F/g, "/"), "objectUrl");
  const auth = { apikey: key, Authorization: "Bearer " + key };
  return {
    async get(objectKey) {
      const res = await fetchImpl(objectUrl2(objectKey), { headers: auth });
      if (res.status === 404) return null;
      if (res.status === 400) {
        let errorBody = null;
        try {
          errorBody = await res.json();
        } catch {
        }
        const code = errorBody && (errorBody.code || errorBody.error);
        const status = errorBody && Number(errorBody.statusCode || errorBody.httpStatusCode);
        if (code === "not_found" || code === "NoSuchKey" || status === 404) return null;
        throw new Error("Supabase storage 400");
      }
      if (!res.ok) throw new Error("Supabase storage " + res.status);
      return new Uint8Array(await res.arrayBuffer());
    },
    async put(objectKey, data, contentType, upsert) {
      const res = await fetchImpl(objectUrl2(objectKey), {
        method: "POST",
        headers: { ...auth, "Content-Type": contentType || "application/octet-stream", "x-upsert": upsert ? "true" : "false" },
        body: data
      });
      if (!res.ok) throw new Error("Supabase storage " + res.status);
    },
    // Size check without downloading the object again: a one-byte range read returns the total in Content-Range.
    async size(objectKey) {
      const res = await fetchImpl(objectUrl2(objectKey), { headers: { ...auth, Range: "bytes=0-0" } });
      if (res.status === 404) return null;
      if (!res.ok && res.status !== 206) throw new Error("Supabase storage " + res.status);
      const range = res.headers.get("content-range") || "";
      const total = range.match(/\/(\d+)$/);
      if (total) return Number(total[1]);
      return new Uint8Array(await res.arrayBuffer()).length;
    },
    async remove(objectKey) {
      const res = await fetchImpl(origin + "/storage/v1/object/" + bucket, {
        method: "DELETE",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: [objectKey] })
      });
      if (!res.ok) throw new Error("Supabase storage " + res.status);
    }
  };
}
__name(createStorage, "createStorage");
async function processMediaUpdate(update, env, fetchImpl) {
  const botToken = cleanValue2(env.TELEGRAM_BOT_TOKEN);
  const mediaGroupId = cleanValue2(env.TELEGRAM_MEDIA_GROUP_ID || env.TELEGRAM_CHAT_ID);
  const storage = createStorage(env, fetchImpl);
  if (!botToken || !mediaGroupId || !storage) throw new Error("Telegram media is not configured.");
  const topicMap = parseTopicMap(env.TELEGRAM_MEDIA_TOPIC_MAP);
  const threadKey = /* @__PURE__ */ __name((message) => message && message.message_thread_id ? String(message.message_thread_id) : "general", "threadKey");
  const threadExtra = /* @__PURE__ */ __name((message) => message && message.message_thread_id ? { message_thread_id: message.message_thread_id } : {}, "threadExtra");
  let items = [];
  let offset = null;
  async function load() {
    const stored = await storage.get(MANIFEST_KEY);
    if (!stored) return;
    let manifest;
    try {
      manifest = JSON.parse(new TextDecoder().decode(stored));
    } catch {
      throw new Error("Invalid remote media library index.");
    }
    if (!isValidManifest(manifest)) throw new Error("Invalid remote media library index.");
    items = manifest.items;
    offset = manifest.offset === void 0 ? null : manifest.offset;
  }
  __name(load, "load");
  async function save() {
    const contents = JSON.stringify({ offset, items });
    await storage.put(MANIFEST_KEY, new TextEncoder().encode(contents), "text/plain", true);
  }
  __name(save, "save");
  async function telegram(method, payload) {
    const response = await fetchImpl("https://api.telegram.org/bot" + botToken + "/" + method, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8", Accept: "application/json; charset=utf-8" },
      signal: AbortSignal.timeout(15e3),
      body: JSON.stringify(payload)
    });
    let result;
    try {
      result = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await response.arrayBuffer()));
    } catch {
      throw new Error("Telegram returned an invalid response.");
    }
    if (!response.ok || !result.ok) throw new Error("Telegram API request failed for " + method + ".");
    return result.result;
  }
  __name(telegram, "telegram");
  async function storeFile(item, data) {
    const objectKey = buildObjectKey(item.kind, item.id, item.fileName);
    await storage.put(objectKey, data, item.mimeType, false);
    const size = await storage.size(objectKey);
    if (size !== data.length) throw new Error("Supabase object verification failed.");
    item.objectKey = objectKey;
  }
  __name(storeFile, "storeFile");
  async function deleteStoredFile(item) {
    let objectKey = item.objectKey;
    if (!objectKey) {
      objectKey = buildObjectKey(item.kind, item.id, item.fileName);
      let stored = await storage.get(objectKey);
      if (!stored && (item.kind === "document" || item.kind === "image")) {
        const legacyKey = buildObjectKey("other", item.id, item.fileName);
        if (legacyKey !== objectKey) {
          stored = await storage.get(legacyKey);
          if (stored) objectKey = legacyKey;
        }
      }
    }
    if (objectKey) await storage.remove(objectKey);
  }
  __name(deleteStoredFile, "deleteStoredFile");
  async function sendReviewMessage(item, extra) {
    const message = "\u0645\u0644\u0641 \u062C\u062F\u064A\u062F \u0644\u0644\u0645\u0631\u0627\u062C\u0639\u0629 \u0642\u0628\u0644 \u0646\u0634\u0631\u0647 \u0641\u064A \u0627\u0644\u0645\u0646\u0635\u0629:\n\u0627\u0644\u0639\u0646\u0648\u0627\u0646: " + item.title + "\n\u0627\u0644\u062A\u0635\u0646\u064A\u0641: " + CATEGORY_NAMES2[item.category] + "\n\u0627\u0644\u0646\u0648\u0639: " + item.fileName;
    await telegram("sendMessage", Object.assign({
      chat_id: mediaGroupId,
      text: message,
      reply_markup: {
        inline_keyboard: [[
          { text: "\u0627\u0639\u062A\u0645\u0627\u062F \u0648\u0646\u0634\u0631", callback_data: "media:approve:" + item.id },
          { text: "\u0631\u0641\u0636", callback_data: "media:reject:" + item.id }
        ]]
      }
    }, extra || {}));
  }
  __name(sendReviewMessage, "sendReviewMessage");
  async function receiveFile(message) {
    const attachment = getAttachment(message);
    if (!attachment) return;
    const topicCategory = topicMap ? topicMap[threadKey(message)] : void 0;
    if (topicMap && !topicCategory) return;
    if (items.filter((item2) => item2.status === "approved" || item2.status === "pending").length >= MAX_LIBRARY_ITEMS) {
      await telegram("sendMessage", {
        chat_id: mediaGroupId,
        text: "\u0644\u0645 \u064A\u064F\u062D\u0641\u0638 \u0627\u0644\u0645\u0644\u0641\u061B \u0648\u0635\u0644\u062A \u0627\u0644\u0645\u0643\u062A\u0628\u0629 \u0625\u0644\u0649 \u0627\u0644\u062D\u062F \u0627\u0644\u0645\u0633\u0645\u0648\u062D. \u0627\u062D\u0630\u0641 \u0628\u0639\u0636 \u0627\u0644\u0645\u0648\u0627\u062F \u0623\u0648\u0644\u064B\u0627.",
        ...threadExtra(message)
      });
      return;
    }
    if (attachment.file.file_size > MAX_FILE_BYTES) {
      await telegram("sendMessage", {
        chat_id: mediaGroupId,
        text: "\u0644\u0645 \u064A\u064F\u062D\u0641\u0638 \u0627\u0644\u0645\u0644\u0641\u061B \u0627\u0644\u062D\u062F \u0627\u0644\u0623\u0642\u0635\u0649 \u0644\u062D\u062C\u0645 \u0627\u0644\u0645\u0644\u0641 \u0647\u0648 20 \u0645\u064A\u062C\u0627\u0628\u0627\u064A\u062A.",
        ...threadExtra(message)
      });
      return;
    }
    if (items.some((item2) => item2.status !== "removed" && item2.fileUniqueId === attachment.file.file_unique_id)) return;
    const fileInfo = await telegram("getFile", { file_id: attachment.file.file_id });
    if (!fileInfo.file_path || fileInfo.file_path.split("/").some((segment) => !/^[A-Za-z0-9._-]+$/.test(segment) || segment === "." || segment === "..")) {
      throw new Error("Telegram returned an invalid file path.");
    }
    const downloadUrl = "https://api.telegram.org/file/bot" + botToken + "/" + fileInfo.file_path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
    const download = await fetchImpl(downloadUrl, { signal: AbortSignal.timeout(3e4) });
    if (!download.ok) throw new Error("Telegram file download failed.");
    const data = new Uint8Array(await download.arrayBuffer());
    if (data.length === 0 || data.length > MAX_FILE_BYTES) throw new Error("Telegram file size is outside the allowed limit.");
    const id = crypto.randomUUID();
    const caption = typeof message.caption === "string" ? message.caption : "";
    const item = {
      id,
      storedName: id + attachment.extension,
      fileName: attachment.fileName.split("/").pop().slice(0, 180),
      fileUniqueId: attachment.file.file_unique_id,
      mimeType: attachment.mimeType,
      kind: attachment.kind,
      category: categoryFromCaption(caption, topicCategory || attachment.defaultCategory),
      title: cleanTitle(caption, attachment.fileName),
      status: "pending",
      uploadedAt: new Date((message.date || Date.now() / 1e3) * 1e3).toISOString()
    };
    item.objectKey = buildObjectKey(item.kind, item.id, item.fileName);
    await storeFile(item, data);
    items.push(item);
    try {
      await save();
    } catch (error) {
      items = items.filter((candidate) => candidate.id !== id);
      await deleteStoredFile(item);
      throw error;
    }
    try {
      await sendReviewMessage(item, threadExtra(message));
    } catch (error) {
      items = items.filter((candidate) => candidate.id !== id);
      await save();
      await deleteStoredFile(item);
      throw error;
    }
  }
  __name(receiveFile, "receiveFile");
  async function isGroupAdministrator(userId) {
    if (!userId) return false;
    const member = await telegram("getChatMember", { chat_id: mediaGroupId, user_id: userId });
    return Boolean(member && ["creator", "administrator"].includes(member.status));
  }
  __name(isGroupAdministrator, "isGroupAdministrator");
  async function removeApprovedMedia(message) {
    const match = typeof message.text === "string" && message.text.match(/^\/media-remove(?:@\w+)?\s+([0-9a-f-]{36})\s*$/i);
    if (!match) return false;
    if (!await isGroupAdministrator(message.from && message.from.id)) {
      await telegram("sendMessage", { chat_id: mediaGroupId, text: "\u062D\u0630\u0641 \u0645\u0648\u0627\u062F \u0627\u0644\u0645\u0643\u062A\u0628\u0629 \u0645\u062A\u0627\u062D \u0644\u0645\u0634\u0631\u0641\u064A \u0627\u0644\u0645\u062C\u0645\u0648\u0639\u0629 \u0641\u0642\u0637.", ...threadExtra(message) });
      return true;
    }
    const item = items.find((candidate) => candidate.id === match[1] && candidate.status === "approved");
    if (!item) {
      await telegram("sendMessage", { chat_id: mediaGroupId, text: "\u0627\u0644\u0645\u0627\u062F\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629 \u0623\u0648 \u0633\u0628\u0642 \u062D\u0630\u0641\u0647\u0627.", ...threadExtra(message) });
      return true;
    }
    const previousStatus = item.status;
    item.status = "removed";
    item.removedAt = (/* @__PURE__ */ new Date()).toISOString();
    try {
      await save();
    } catch (error) {
      item.status = previousStatus;
      delete item.removedAt;
      throw error;
    }
    await deleteStoredFile(item);
    await telegram("sendMessage", { chat_id: mediaGroupId, text: "\u062D\u064F\u0630\u0641\u062A \u0627\u0644\u0645\u0627\u062F\u0629 \u0645\u0646 \u0645\u0643\u062A\u0628\u0629 \u0627\u0644\u0645\u0646\u0635\u0629: " + item.title, ...threadExtra(message) });
    return true;
  }
  __name(removeApprovedMedia, "removeApprovedMedia");
  async function processCallback(callback) {
    const match = typeof callback.data === "string" && callback.data.match(/^media:(approve|reject):([0-9a-f-]{36})$/i);
    if (!match || !callback.message || String(callback.message.chat.id) !== String(mediaGroupId)) {
      await telegram("answerCallbackQuery", { callback_query_id: callback.id, text: "\u0627\u0644\u0637\u0644\u0628 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D." });
      return;
    }
    if (!await isGroupAdministrator(callback.from && callback.from.id)) {
      await telegram("answerCallbackQuery", { callback_query_id: callback.id, text: "\u0627\u0639\u062A\u0645\u0627\u062F \u0627\u0644\u0645\u0644\u0641\u0627\u062A \u0645\u062A\u0627\u062D \u0644\u0645\u0634\u0631\u0641\u064A \u0627\u0644\u0645\u062C\u0645\u0648\u0639\u0629 \u0641\u0642\u0637.", show_alert: true });
      return;
    }
    const item = items.find((candidate) => candidate.id === match[2] && candidate.status === "pending");
    if (!item) {
      await telegram("answerCallbackQuery", { callback_query_id: callback.id, text: "\u062A\u0645\u062A \u0645\u0639\u0627\u0644\u062C\u0629 \u0627\u0644\u0645\u0644\u0641 \u0623\u0648 \u0644\u0645 \u064A\u0639\u062F \u0645\u0648\u062C\u0648\u062F\u064B\u0627." });
      return;
    }
    const approved = match[1] === "approve";
    item.status = approved ? "approved" : "rejected";
    item.reviewedAt = (/* @__PURE__ */ new Date()).toISOString();
    try {
      await save();
    } catch (error) {
      item.status = "pending";
      delete item.reviewedAt;
      throw error;
    }
    if (!approved) await deleteStoredFile(item);
    try {
      await telegram("answerCallbackQuery", { callback_query_id: callback.id, text: approved ? "\u062A\u0645 \u0627\u0639\u062A\u0645\u0627\u062F \u0627\u0644\u0645\u0644\u0641 \u0648\u0646\u0634\u0631\u0647." : "\u062A\u0645 \u0631\u0641\u0636 \u0627\u0644\u0645\u0644\u0641." });
      await telegram("editMessageText", {
        chat_id: mediaGroupId,
        message_id: callback.message.message_id,
        text: approved ? "\u062A\u0645 \u0627\u0639\u062A\u0645\u0627\u062F \u0648\u0646\u0634\u0631 \u0627\u0644\u0645\u0644\u0641: " + item.title + "\n\u0644\u0644\u062D\u0630\u0641 \u0644\u0627\u062D\u0642\u064B\u0627 \u0627\u0633\u062A\u062E\u062F\u0645 /media-remove " + item.id : "\u062A\u0645 \u0631\u0641\u0636 \u0627\u0644\u0645\u0644\u0641: " + item.title
      });
    } catch (error) {
      console.error("Telegram media review notification failed: " + error.message);
    }
  }
  __name(processCallback, "processCallback");
  await load();
  try {
    const message = update && update.message;
    if (message) {
      const chatId = message.chat && message.chat.id;
      if (chatId != null && String(chatId) === String(mediaGroupId)) {
        if (await removeApprovedMedia(message)) return;
        await receiveFile(message);
        return;
      }
    }
    if (update && update.callback_query) await processCallback(update.callback_query);
  } finally {
    if (update && Number.isSafeInteger(update.update_id)) {
      const next = update.update_id + 1;
      if (offset === null || next > offset) {
        offset = next;
        await save();
      }
    }
  }
}
__name(processMediaUpdate, "processMediaUpdate");
function constantTimeEqual(a, b) {
  const left = new TextEncoder().encode(String(a));
  const right = new TextEncoder().encode(String(b));
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) diff |= (left[i] || 0) ^ (right[i] || 0);
  return diff === 0;
}
__name(constantTimeEqual, "constantTimeEqual");
var MediaBotQueue = class {
  static {
    __name(this, "MediaBotQueue");
  }
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.tail = Promise.resolve();
  }
  async fetch(request) {
    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("bad request", { status: 400 });
    }
    const run = this.tail.then(async () => {
      try {
        await processMediaUpdate(update, this.env, globalThis.fetch.bind(globalThis));
      } catch (error) {
        console.error("Telegram media update " + (update && update.update_id) + " skipped: " + error.message);
      }
    });
    this.tail = run;
    await run;
    return new Response("ok", { status: 200 });
  }
};
async function mediaWebhookRoute(request, env, ctx) {
  if (!env || env.DEPLOYMENT_ENV !== "production") return null;
  let pathname;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return null;
  }
  if (pathname !== WEBHOOK_PATH) return null;
  const secret = cleanValue2(env.TELEGRAM_WEBHOOK_SECRET);
  if (!secret || !env.MEDIA_BOT_QUEUE || !cleanValue2(env.TELEGRAM_BOT_TOKEN) || !cleanValue2(env.TELEGRAM_MEDIA_GROUP_ID || env.TELEGRAM_CHAT_ID) || !cleanValue2(env.SUPABASE_URL) || !cleanValue2(env.SUPABASE_SERVICE_ROLE_KEY)) return null;
  const json4 = /* @__PURE__ */ __name((status, body) => new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
  }), "json");
  if (request.method !== "POST") return json4(405, { error: "method" });
  const provided = request.headers.get("x-telegram-bot-api-secret-token") || "";
  if (!constantTimeEqual(provided, secret)) return json4(403, { error: "forbidden" });
  const text = await request.text();
  if (text.length > 1024 * 1024) return json4(413, { error: "too large" });
  let update;
  try {
    update = JSON.parse(text);
  } catch {
    return json4(400, { error: "bad request" });
  }
  if (!update || typeof update !== "object" || !Number.isSafeInteger(update.update_id)) return json4(400, { error: "bad request" });
  const stub = env.MEDIA_BOT_QUEUE.get(env.MEDIA_BOT_QUEUE.idFromName("media"));
  const work = stub.fetch("https://media-bot.internal/update", { method: "POST", body: JSON.stringify(update) });
  const guarded = work.catch((error) => console.error("Media bot queue failed: " + error.message));
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(guarded);
  let timer;
  await Promise.race([guarded, new Promise((resolve) => {
    timer = setTimeout(resolve, WEBHOOK_WAIT_MS);
  })]);
  clearTimeout(timer);
  return json4(200, { ok: true });
}
__name(mediaWebhookRoute, "mediaWebhookRoute");

// src/worker/admin-directory.js
var USERNAME = /^[a-z0-9][a-z0-9._-]{2,23}$/;
var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function json3(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}
__name(json3, "json");
function normalizeUsername(value) {
  return String(value || "").trim().toLowerCase();
}
__name(normalizeUsername, "normalizeUsername");
function validUsername(value) {
  return USERNAME.test(normalizeUsername(value));
}
__name(validUsername, "validUsername");
function validEmail(value) {
  return EMAIL.test(String(value || "").trim());
}
__name(validEmail, "validEmail");
var AdminDirectory = class {
  static {
    __name(this, "AdminDirectory");
  }
  constructor(state) {
    this.state = state;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      actor_id TEXT,
      actor_email TEXT,
      action TEXT NOT NULL,
      target TEXT,
      detail TEXT
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS usernames (
      username TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/audit") {
      if (request.method === "POST") {
        let body = null;
        try {
          body = await request.json();
        } catch {
          return json3(400, { error: "body" });
        }
        const action = String(body && body.action || "").slice(0, 60);
        if (!action) return json3(400, { error: "action" });
        this.sql.exec(
          "INSERT INTO audit (ts, actor_id, actor_email, action, target, detail) VALUES (?, ?, ?, ?, ?, ?)",
          (/* @__PURE__ */ new Date()).toISOString(),
          String(body && body.actorId || "").slice(0, 80),
          String(body && body.actorEmail || "").slice(0, 160),
          action,
          String(body && body.target || "").slice(0, 160),
          String(body && body.detail || "").slice(0, 300)
        );
        return new Response(null, { status: 204 });
      }
      if (request.method === "GET") {
        const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
        const rows = this.sql.exec("SELECT id, ts, actor_id, actor_email, action, target, detail FROM audit ORDER BY id DESC LIMIT ?", limit).toArray();
        return json3(200, { items: rows });
      }
      return json3(405, { error: "method" });
    }
    if (url.pathname === "/lookup") {
      if (request.method !== "POST") return json3(405, { error: "method" });
      let body = null;
      try {
        body = await request.json();
      } catch {
        return json3(400, { error: "body" });
      }
      const username = normalizeUsername(body && body.username);
      if (!validUsername(username)) return json3(404, { error: "not found" });
      const row = this.sql.exec("SELECT email FROM usernames WHERE username = ?", username).toArray()[0];
      if (!row) return json3(404, { error: "not found" });
      return json3(200, { username, email: row.email });
    }
    if (url.pathname === "/list") {
      if (request.method !== "GET") return json3(405, { error: "method" });
      const rows = this.sql.exec("SELECT username, email, updated_at FROM usernames ORDER BY username ASC").toArray();
      return json3(200, { items: rows.map((row) => ({ username: row.username, email: row.email, updated_at: row.updated_at })) });
    }
    if (url.pathname === "/save") {
      if (request.method !== "POST") return json3(405, { error: "method" });
      let body = null;
      try {
        body = await request.json();
      } catch {
        return json3(400, { error: "body" });
      }
      const username = normalizeUsername(body && body.username);
      const email = String(body && body.email || "").trim().toLowerCase();
      if (!validUsername(username)) return json3(400, { error: "username" });
      if (!validEmail(email)) return json3(400, { error: "email" });
      this.sql.exec("DELETE FROM usernames WHERE email = ? AND username <> ?", email, username);
      this.sql.exec(
        "INSERT INTO usernames (username, email, updated_at) VALUES (?, ?, ?) ON CONFLICT(username) DO UPDATE SET email = excluded.email, updated_at = excluded.updated_at",
        username,
        email,
        (/* @__PURE__ */ new Date()).toISOString()
      );
      return json3(200, { username, email });
    }
    if (url.pathname === "/delete") {
      if (request.method !== "POST") return json3(405, { error: "method" });
      let body = null;
      try {
        body = await request.json();
      } catch {
        return json3(400, { error: "body" });
      }
      const username = normalizeUsername(body && body.username);
      if (!validUsername(username)) return json3(400, { error: "username" });
      this.sql.exec("DELETE FROM usernames WHERE username = ?", username);
      return json3(200, { removed: username });
    }
    if (url.pathname === "/seed") {
      if (request.method !== "POST") return json3(405, { error: "method" });
      let body = null;
      try {
        body = await request.json();
      } catch {
        return json3(400, { error: "body" });
      }
      const email = String(body && body.email || "").trim().toLowerCase();
      if (!validEmail(email)) return json3(400, { error: "email" });
      const existing = this.sql.exec("SELECT count(*) AS n FROM usernames").toArray()[0];
      if (Number(existing && existing.n) > 0) return json3(200, { seeded: false });
      this.sql.exec("INSERT INTO usernames (username, email, updated_at) VALUES (?, ?, ?)", "admin", email, (/* @__PURE__ */ new Date()).toISOString());
      return json3(200, { seeded: true, username: "admin", email });
    }
    return json3(404, { error: "not found" });
  }
};

// src/worker/index.js
var API_PATH_PREFIX = "/api/";
var HOP_BY_HOP_HEADERS = /* @__PURE__ */ new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "cf-connecting-ip",
  "cf-ray",
  "cf-visitor",
  "cf-ipcountry",
  "cf-worker",
  "x-client-ip",
  "x-proxy-secret"
]);
var STATIC_FONT_PATH = /\.(?:woff2?|ttf|otf)$/i;
var SHARED_ROOT_SCRIPTS = /* @__PURE__ */ new Set(["/auth-client.js", "/runtime-config.js", "/supabase-config.js", "/turnstile-config.js", "/onesignal-config.js"]);
var STATIC_IMAGE_PATH = /\.(?:avif|webp|jpe?g|png|gif|svg|ico)$/i;
var SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://www.youtube.com https://static.cloudflareinsights.com https://cdn.onesignal.com https://api.onesignal.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; media-src 'self' https:; connect-src 'self' https://*.supabase.co https://challenges.cloudflare.com https://cloudflareinsights.com https://onesignal.com https://api.onesignal.com; frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "geolocation=(self), camera=(), microphone=(), payment=()"
};
function apiPathFrom(urlPathname) {
  if (typeof urlPathname !== "string") return null;
  if (!urlPathname.startsWith(API_PATH_PREFIX)) return null;
  return urlPathname;
}
__name(apiPathFrom, "apiPathFrom");
function isSecureBackendUrl(value) {
  if (typeof value !== "string" || value.trim().length === 0) return false;
  try {
    const parsed = new URL(value);
    if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) return false;
    if (parsed.protocol === "https:") return true;
    if (parsed.protocol === "http:" && parsed.hostname === "localhost") return true;
    return false;
  } catch {
    return false;
  }
}
__name(isSecureBackendUrl, "isSecureBackendUrl");
function copyHeaders(source) {
  const headers = new Headers();
  for (const [key, value] of source.entries()) {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) continue;
    headers.set(key, value);
  }
  return headers;
}
__name(copyHeaders, "copyHeaders");
function supabaseFunctionRoute(pathname) {
  if (pathname === "/api/lectures") return { name: "lectures-admin", path: "/lectures" };
  if (/^\/api\/lectures\/[0-9a-f-]{36}$/i.test(pathname)) return { name: "lectures-admin", path: pathname.slice(4) };
  if (pathname === "/api/admin/session") return { name: "lectures-admin", path: "/admin/session" };
  if (pathname === "/api/admin/lectures") return { name: "lectures-admin", path: "/admin/lectures" };
  if (pathname === "/api/suggestions") return { name: "submit-suggestion", path: "" };
  if (pathname === "/api/admin/suggestions") return { name: "admin-operations", path: "/admin/suggestions" };
  if (/^\/api\/admin\/suggestions\/[0-9a-f-]{36}$/i.test(pathname)) return { name: "admin-operations", path: pathname.slice(4) };
  if (/^\/api\/admin\/ai\/tasks\/[0-9a-f-]{36}\/approval$/i.test(pathname)) return { name: "admin-operations", path: pathname.slice(4) };
  return null;
}
__name(supabaseFunctionRoute, "supabaseFunctionRoute");
async function proxyToSupabaseFunction(request, env, fetchImpl) {
  if (!env || !["preview", "production"].includes(env.DEPLOYMENT_ENV)) return null;
  const requestUrl = new URL(request.url);
  const functionRoute = supabaseFunctionRoute(requestUrl.pathname);
  if (!functionRoute) return null;
  if (env.DEPLOYMENT_ENV === "production" && requestUrl.pathname !== "/api/suggestions") return null;
  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim() : "";
  const publishableKey = (env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || request.headers.get("apikey") || "").trim();
  const approvedProjects = {
    preview: "bevyztwoijjzfngutnys.supabase.co",
    production: "uzepglfimareggswjzlf.supabase.co"
  };
  let approvedProject = false;
  try {
    const expectedHost = approvedProjects[env.DEPLOYMENT_ENV];
    approvedProject = Boolean(expectedHost) && new URL(supabaseUrl).hostname === expectedHost;
  } catch {
    approvedProject = false;
  }
  if (!isSecureBackendUrl(supabaseUrl) || request.method !== "OPTIONS" && !publishableKey || !approvedProject) {
    if (env.DEPLOYMENT_ENV === "production") return null;
    return new Response(JSON.stringify({ error: "\u0625\u0639\u062F\u0627\u062F \u062E\u062F\u0645\u0629 Supabase \u063A\u064A\u0631 \u0645\u0643\u062A\u0645\u0644 \u0623\u0648 \u0644\u0627 \u064A\u0637\u0627\u0628\u0642 \u0645\u0634\u0631\u0648\u0639 \u0627\u0644\u0628\u064A\u0626\u0629 \u0627\u0644\u0645\u0639\u062A\u0645\u062F." }), {
      status: 503,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
    });
  }
  const targetUrl = new URL("/functions/v1/" + functionRoute.name + functionRoute.path, supabaseUrl);
  targetUrl.search = requestUrl.search;
  const headers = copyHeaders(request.headers);
  if (request.method !== "OPTIONS" && publishableKey) headers.set("apikey", publishableKey);
  try {
    const response = await fetchImpl(targetUrl.href, {
      method: request.method,
      headers,
      body: request.body,
      signal: request.signal
    });
    const outHeaders = {};
    for (const [key, value] of response.headers.entries()) {
      if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
      outHeaders[key] = value;
    }
    outHeaders["Cache-Control"] = "no-store";
    outHeaders["X-Content-Type-Options"] = "nosniff";
    const proxiedResponse = new Response(response.body, { status: response.status, statusText: response.statusText, headers: outHeaders });
    return withPublicGetCache(request, proxiedResponse, requestUrl.pathname);
  } catch (error) {
    console.error("worker supabase function fallback:", error && error.message || error);
    if (env.DEPLOYMENT_ENV === "production") return null;
    return new Response(JSON.stringify({ error: "\u062A\u0639\u0630\u0631 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0628\u062E\u062F\u0645\u0629 Supabase." }), {
      status: 502,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
    });
  }
}
__name(proxyToSupabaseFunction, "proxyToSupabaseFunction");
function withPublicGetCache(request, response, pathname) {
  if (!["/api/lectures", "/api/library"].includes(pathname)) return response;
  const headers = new Headers(response.headers);
  const isPublicGet = request.method === "GET" && !request.headers.has("authorization") && !request.headers.has("cookie") && response.ok;
  headers.set("Cache-Control", isPublicGet ? "public, max-age=120, s-maxage=120" : "no-store");
  if (headers.get("Vary") !== "*") {
    const vary = headers.get("Vary");
    headers.set("Vary", [vary, "Authorization", "Cookie"].filter(Boolean).join(", "));
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
__name(withPublicGetCache, "withPublicGetCache");
async function proxyToBackend(request, backendUrl, fetchImpl, env, cacheRequest = request) {
  const requestUrl = new URL(request.url);
  const apiPath = apiPathFrom(requestUrl.pathname);
  if (!apiPath) return null;
  if (!isSecureBackendUrl(backendUrl)) {
    return new Response(
      JSON.stringify({ error: "\u062E\u0627\u062F\u0645 \u0627\u0644\u0648\u0627\u062C\u0647\u0629 \u0627\u0644\u062E\u0644\u0641\u064A\u0629 \u063A\u064A\u0631 \u0645\u0636\u0628\u0637 \u0628\u0634\u0643\u0644 \u0622\u0645\u0646." }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Content-Type-Options": "nosniff"
        }
      }
    );
  }
  const targetUrl = new URL(apiPath, backendUrl);
  targetUrl.search = requestUrl.search;
  const target = targetUrl.href;
  const headers = copyHeaders(request.headers);
  const realIp = request.headers.get("cf-connecting-ip") || "";
  if (realIp) {
    headers.set("x-client-ip", realIp);
  }
  if (env && env.PROXY_SHARED_SECRET) {
    headers.set("x-proxy-secret", env.PROXY_SHARED_SECRET);
  }
  const init = {
    method: request.method,
    headers,
    body: request.body,
    signal: request.signal
  };
  try {
    const response = await fetchImpl(target, init);
    const outHeaders = {};
    for (const [key, value] of response.headers.entries()) {
      const lower = key.toLowerCase();
      if (HOP_BY_HOP_HEADERS.has(lower)) continue;
      outHeaders[key] = value;
    }
    outHeaders["X-Content-Type-Options"] = "nosniff";
    const proxiedResponse = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: outHeaders
    });
    return withPublicGetCache(cacheRequest, proxiedResponse, requestUrl.pathname);
  } catch {
    return new Response(
      JSON.stringify({ error: "\u062A\u0639\u0630\u0631 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0628\u0627\u0644\u062E\u0627\u062F\u0645 \u0627\u0644\u062E\u0644\u0641\u064A." }),
      {
        status: 502,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Content-Type-Options": "nosniff"
        }
      }
    );
  }
}
__name(proxyToBackend, "proxyToBackend");
var LIBRARY_BACKEND_ORIGIN = "https://haress-production.up.railway.app";
var LIBRARY_PATH = /^\/api\/library(?:\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/i;
async function proxyPublicLibraryRoutes(request, env, fetchImpl, url) {
  if (!env || env.DEPLOYMENT_ENV !== "production" || !env.LIBRARY_BACKEND_URL) return null;
  const isLibrary = LIBRARY_PATH.test(url.pathname);
  const isQuestions = url.pathname === "/api/questions";
  if (!isLibrary && !isQuestions) return null;
  const allowed = isLibrary ? ["GET", "HEAD"] : ["POST"];
  if (!allowed.includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: allowed.join(", ") } });
  }
  if (String(env.LIBRARY_BACKEND_URL) !== LIBRARY_BACKEND_ORIGIN) return new Response(null, { status: 503 });
  const forwarded = new Request(request);
  forwarded.headers.delete("authorization");
  forwarded.headers.delete("cookie");
  forwarded.headers.delete("apikey");
  return proxyToBackend(forwarded, LIBRARY_BACKEND_ORIGIN, fetchImpl, {}, request);
}
__name(proxyPublicLibraryRoutes, "proxyPublicLibraryRoutes");
function prefersMarkdown(accept) {
  const qualities = /* @__PURE__ */ new Map();
  for (const part of (accept || "").toLowerCase().split(",")) {
    const [type, ...params] = part.trim().split(";");
    const qparam = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    const q = qparam ? Number(qparam.slice(2)) : 1;
    if (type && Number.isFinite(q) && q >= 0 && q <= 1) qualities.set(type, q);
  }
  const markdown = qualities.get("text/markdown") || 0;
  const html = qualities.get("text/html") ?? qualities.get("text/*") ?? qualities.get("*/*") ?? 0;
  return markdown > 0 && markdown >= html;
}
__name(prefersMarkdown, "prefersMarkdown");
async function publicDiscovery(request, env) {
  const url = new URL(request.url);
  if (!["GET", "HEAD"].includes(request.method) || !env?.ASSETS?.fetch) return null;
  const representations = {
    "/robots.txt": "text/plain; charset=utf-8",
    "/sitemap.xml": "application/xml; charset=utf-8",
    "/.well-known/api-catalog": "application/linkset+json; charset=utf-8",
    "/openapi.json": "application/vnd.oai.openapi+json; charset=utf-8",
    "/docs/api.md": "text/markdown; charset=utf-8",
    "/index.md": "text/markdown; charset=utf-8"
  };
  const home = url.pathname === "/" || url.pathname === "/index.html";
  const privateRequest = request.headers.has("authorization") || request.headers.has("cookie") || Boolean(url.search);
  const markdown = home && !privateRequest && prefersMarkdown(request.headers.get("accept"));
  const type = markdown ? "text/markdown; charset=utf-8" : representations[url.pathname];
  if (!type) return null;
  const assetUrl = new URL(markdown ? "/index.md" : url.pathname, url.origin);
  const response = await env.ASSETS.fetch(new Request(assetUrl, { method: request.method }));
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  if (response.ok) headers.set("Content-Type", type);
  headers.set("Vary", "Accept, Authorization, Cookie");
  headers.set("Cache-Control", privateRequest ? "no-store" : "public, max-age=60");
  return new Response(request.method === "HEAD" ? null : response.body, { status: response.status, headers });
}
__name(publicDiscovery, "publicDiscovery");
var LIVE_CHANNEL_ID = "UCV5OsYvO1DU44VcmhYSIe7w";
function parseLiveStatus(html) {
  const text = String(html || "");
  const canonical = text.match(/rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})"/);
  const live = /"isLiveNow":true/.test(text);
  if (live && canonical) return { state: "live", videoId: canonical[1] };
  const current = text.match(/"currentVideoEndpoint":\{[^}]*?"url":"\/watch\?v=([A-Za-z0-9_-]{11})"/);
  if (current && /"isLive":true/.test(text) && !/"isUpcoming":true/.test(text) && !/"status":"LIVE_STREAM_OFFLINE"/.test(text)) {
    return { state: "live", videoId: current[1] };
  }
  if (/"isLiveNow":false/.test(text) || /"isLive":true/.test(text) || canonical) return { state: "offline" };
  return { state: "unknown" };
}
__name(parseLiveStatus, "parseLiveStatus");
var LIVE_DETAILS_TTL_MS = 6e4;
var liveDetailsCache = /* @__PURE__ */ new Map();
function parseLiveDetails(json4) {
  const item = json4 && Array.isArray(json4.items) ? json4.items[0] : null;
  if (!item) return null;
  const snippet = item.snippet || {};
  const live = item.liveStreamingDetails || {};
  const viewers = Number(live.concurrentViewers);
  return {
    title: typeof snippet.title === "string" ? snippet.title.slice(0, 200) : "",
    viewers: Number.isFinite(viewers) ? viewers : null,
    startedAt: typeof live.actualStartTime === "string" ? live.actualStartTime : null
  };
}
__name(parseLiveDetails, "parseLiveDetails");
async function fetchLiveDetails(videoId, key, fetchImpl, now = Date.now()) {
  const cached = liveDetailsCache.get(videoId);
  if (cached && cached.expiresAt > now) return cached.value;
  const endpoint = "https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails,snippet&id=" + encodeURIComponent(videoId) + "&key=" + encodeURIComponent(key);
  const res = await fetchImpl(endpoint, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(4e3) });
  if (!res.ok) throw new Error("youtube " + res.status);
  const value = parseLiveDetails(await res.json());
  liveDetailsCache.set(videoId, { value, expiresAt: now + LIVE_DETAILS_TTL_MS });
  if (liveDetailsCache.size > 20) {
    for (const [id, entry] of liveDetailsCache) if (entry.expiresAt <= now) liveDetailsCache.delete(id);
  }
  return value;
}
__name(fetchLiveDetails, "fetchLiveDetails");
function clearLiveDetailsCache() {
  liveDetailsCache.clear();
}
__name(clearLiveDetailsCache, "clearLiveDetailsCache");
async function liveStatusRoute(request, fetchImpl, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/live-status") return null;
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "public, max-age=30",
    "X-Content-Type-Options": "nosniff"
  };
  if (request.method !== "GET") return new Response(JSON.stringify({ error: "method" }), { status: 405, headers });
  let body = { state: "unknown" };
  try {
    const res = await fetchImpl(`https://www.youtube.com/channel/${LIVE_CHANNEL_ID}/live`, {
      headers: { "Accept-Language": "en", "User-Agent": "Mozilla/5.0 (compatible; HaressLiveCheck/1.0)" },
      signal: AbortSignal.timeout(5e3)
    });
    if (res.ok) body = parseLiveStatus(await res.text());
  } catch {
  }
  const key = env && typeof env.YOUTUBE_API_KEY === "string" ? env.YOUTUBE_API_KEY.trim() : "";
  if (key && body.state === "live" && body.videoId) {
    try {
      const details = await fetchLiveDetails(body.videoId, key, fetchImpl);
      if (details) body = { ...body, ...details };
    } catch {
    }
  }
  return new Response(JSON.stringify({ channelId: LIVE_CHANNEL_ID, checkedAt: (/* @__PURE__ */ new Date()).toISOString(), ...body }), { status: 200, headers });
}
__name(liveStatusRoute, "liveStatusRoute");
function decodeXml(value) {
  return String(value || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
}
__name(decodeXml, "decodeXml");
function parseYouTubeFeed(xml) {
  const items = [];
  const entries = String(xml || "").match(/<entry>[\s\S]*?<\/entry>/g) || [];
  for (const entry of entries) {
    const id = (entry.match(/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/) || [])[1];
    const title = decodeXml((entry.match(/<title>([\s\S]*?)<\/title>/) || [])[1]).trim();
    const published = (entry.match(/<published>([^<]+)<\/published>/) || [])[1] || "";
    if (!id || !title) continue;
    items.push({ id, title, published, url: `https://www.youtube.com/watch?v=${id}` });
  }
  return items;
}
__name(parseYouTubeFeed, "parseYouTubeFeed");
function parseYouTubeApiItems(json4) {
  const items = [];
  const rows = json4 && Array.isArray(json4.items) ? json4.items : [];
  for (const row of rows) {
    const sn = row && row.snippet;
    const id = sn && sn.resourceId && sn.resourceId.videoId;
    const title = sn && typeof sn.title === "string" ? sn.title.trim() : "";
    if (!/^[A-Za-z0-9_-]{11}$/.test(id || "") || !title || /^(Private|Deleted) video$/i.test(title)) continue;
    items.push({ id, title, published: sn.publishedAt || "", url: `https://www.youtube.com/watch?v=${id}` });
  }
  return items;
}
__name(parseYouTubeApiItems, "parseYouTubeApiItems");
async function youtubeApiList(env, fetchImpl, pageToken) {
  const key = env && typeof env.YOUTUBE_API_KEY === "string" ? env.YOUTUBE_API_KEY.trim() : "";
  if (!key) return null;
  const api = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
  api.searchParams.set("part", "snippet");
  api.searchParams.set("maxResults", "50");
  api.searchParams.set("playlistId", "UU" + LIVE_CHANNEL_ID.slice(2));
  if (/^[A-Za-z0-9_-]{1,100}$/.test(pageToken || "")) api.searchParams.set("pageToken", pageToken);
  api.searchParams.set("key", key);
  try {
    const res = await fetchImpl(api.href, { signal: AbortSignal.timeout(5e3) });
    if (!res.ok) return null;
    const json4 = await res.json();
    const items = parseYouTubeApiItems(json4);
    if (!items.length) return null;
    const next = typeof json4.nextPageToken === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(json4.nextPageToken) ? json4.nextPageToken : "";
    return { items, nextPageToken: next };
  } catch {
    return null;
  }
}
__name(youtubeApiList, "youtubeApiList");
async function youtubeVideosRoute(request, fetchImpl, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/youtube-videos") return null;
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=600", "X-Content-Type-Options": "nosniff" };
  if (request.method !== "GET") return new Response(JSON.stringify({ error: "method" }), { status: 405, headers });
  let items = [];
  let ok = false;
  const viaApi = await youtubeApiList(env, fetchImpl, url.searchParams.get("page"));
  if (viaApi) {
    return new Response(JSON.stringify({ channelId: LIVE_CHANNEL_ID, ok: true, source: "api", items: viaApi.items, nextPageToken: viaApi.nextPageToken }), { status: 200, headers });
  }
  try {
    const res = await fetchImpl(`https://www.youtube.com/feeds/videos.xml?channel_id=${LIVE_CHANNEL_ID}`, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; HaressVideoList/1.0)" },
      signal: AbortSignal.timeout(5e3)
    });
    if (res.ok) {
      items = parseYouTubeFeed(await res.text()).slice(0, 15);
      ok = true;
    }
  } catch {
  }
  return new Response(JSON.stringify({ channelId: LIVE_CHANNEL_ID, ok, items }), { status: 200, headers: ok ? headers : { ...headers, "Cache-Control": "no-store" } });
}
__name(youtubeVideosRoute, "youtubeVideosRoute");
var TELEGRAM_LIBRARY_CHANNEL = "horaseosona";
function decodeTelegramText(value) {
  return String(value || "").replace(/<br\s*\/?>/g, " ").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim().slice(0, 200);
}
__name(decodeTelegramText, "decodeTelegramText");
function parseTelegramLibrary(html, channel = TELEGRAM_LIBRARY_CHANNEL) {
  const items = [];
  const posts = String(html || "").split("tgme_widget_message_wrap").slice(1);
  for (const post of posts) {
    const id = (post.match(/data-post="([A-Za-z0-9_]+)\/(\d+)"/) || [])[2];
    if (!id) continue;
    const text = decodeTelegramText((post.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/) || [])[1]);
    const doc = post.match(/tgme_widget_message_document_title[^>]*>([^<]*)</);
    const extra = (post.match(/tgme_widget_message_document_extra[^>]*>([^<]*)</) || [])[1] || "";
    const audioIcon = /tgme_widget_message_document_icon[^"]*\baudio\b/.test(post);
    const audio = post.match(/tgme_widget_message_audio_title[^>]*>([^<]*)</);
    const voice = /tgme_widget_message_voice/.test(post);
    const voiceLen = (post.match(/tgme_widget_message_voice_duration[^>]*>([^<]*)</) || [])[1] || "";
    const docName = doc ? decodeTelegramText(doc[1]) : "";
    const isAudioFile = /\.(mp3|m4a|ogg|opus|wav|flac|aac)\s*$/i.test(docName);
    const generic = /^(audio|voice message|voice)?$/i.test(docName);
    let type = "";
    let title = "";
    let duration = "";
    const lenOf = /* @__PURE__ */ __name((v) => {
      const m = String(v).trim().match(/^(\d{1,2}:)?\d{1,2}:\d{2}$/);
      return m ? m[0] : "";
    }, "lenOf");
    if (doc && (audioIcon || isAudioFile)) {
      type = "audio";
      title = generic ? text : docName.replace(/\.(mp3|m4a|ogg|opus|wav|flac|aac)$/i, "");
      duration = lenOf(extra);
    } else if (doc) {
      type = /\.pdf\s*$/i.test(docName) ? "book" : "file";
      title = docName;
    } else if (audio) {
      type = "audio";
      title = decodeTelegramText(audio[1]);
      duration = lenOf(extra);
    } else if (voice) {
      type = "audio";
      title = text || "\u062A\u0633\u062C\u064A\u0644 \u0635\u0648\u062A\u064A";
      duration = lenOf(voiceLen);
    }
    if (!type || type === "file") continue;
    const by = type === "audio" && !duration && extra && !/^[\d.,]+\s?(B|KB|MB|GB)$/i.test(extra.trim()) ? decodeTelegramText(extra) : "";
    if (type === "audio" && !title && !text) title = "\u062A\u0633\u062C\u064A\u0644 \u0635\u0648\u062A\u064A \u0631\u0642\u0645 " + id;
    items.push({ id: Number(id), type, title: title || text || "\u0628\u062F\u0648\u0646 \u0639\u0646\u0648\u0627\u0646", note: text && text !== title ? text : "", duration, by, url: `https://t.me/${channel}/${id}` });
  }
  return items.reverse();
}
__name(parseTelegramLibrary, "parseTelegramLibrary");
var TELEGRAM_MAX_PAGES = 10;
async function telegramLibraryRoute(request, fetchImpl) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/telegram-library") return null;
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" };
  if (request.method !== "GET") return new Response(JSON.stringify({ error: "method" }), { status: 405, headers });
  const pages = Math.min(TELEGRAM_MAX_PAGES, Math.max(1, parseInt(url.searchParams.get("pages") || "1", 10) || 1));
  const onlyAudio = url.searchParams.get("type") === "audio";
  const cacheStore2 = typeof caches !== "undefined" && caches && caches.default ? caches.default : null;
  const cacheKey = new Request(`${url.origin}/api/telegram-library?type=${onlyAudio ? "audio" : "all"}&pages=${pages}`, { method: "GET" });
  if (cacheStore2) {
    try {
      const hit = await cacheStore2.match(cacheKey);
      if (hit) return hit;
    } catch {
    }
  }
  let items = [];
  let ok = false;
  try {
    let before = 0;
    for (let n = 0; n < pages; n++) {
      const src = `https://t.me/s/${TELEGRAM_LIBRARY_CHANNEL}` + (before ? `?before=${before}` : "");
      const res = await fetchImpl(src, { headers: { "Accept-Language": "ar,en" }, signal: AbortSignal.timeout(5e3) });
      if (!res.ok) break;
      const html = await res.text();
      ok = true;
      items = items.concat(parseTelegramLibrary(html));
      const ids = [...html.matchAll(/data-post="[A-Za-z0-9_]+\/(\d+)"/g)].map((m) => Number(m[1]));
      const lowest = ids.length ? Math.min(...ids) : 0;
      if (!lowest || lowest <= 1 || before && lowest >= before) break;
      before = lowest;
    }
  } catch {
  }
  const seen = /* @__PURE__ */ new Set();
  items = items.filter((i) => !seen.has(i.id) && seen.add(i.id) && (!onlyAudio || i.type === "audio"));
  const response = new Response(JSON.stringify({ channel: TELEGRAM_LIBRARY_CHANNEL, ok, items }), { status: 200, headers });
  if (cacheStore2 && ok && items.length) {
    try {
      await cacheStore2.put(cacheKey, response.clone());
    } catch {
    }
  }
  return response;
}
__name(telegramLibraryRoute, "telegramLibraryRoute");
var BOOK_PDF_PATH = /^\/books\/[A-Za-z0-9_.-]+\.pdf$/;
function parseByteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || "").trim());
  if (!m || m[1] === "" && m[2] === "" || !Number.isFinite(size) || size <= 0) return null;
  let start;
  let end;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return { unsatisfiable: true };
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return { unsatisfiable: true };
  return { start, end };
}
__name(parseByteRange, "parseByteRange");
function sliceStream(body, start, length) {
  let skipped = 0;
  let sent = 0;
  const reader = body.getReader();
  return new ReadableStream({
    async pull(controller) {
      while (true) {
        if (sent >= length) {
          controller.close();
          reader.cancel().catch(() => {
          });
          return;
        }
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        let chunk = value;
        if (skipped < start) {
          const skip = Math.min(start - skipped, chunk.length);
          skipped += skip;
          chunk = chunk.subarray(skip);
          if (!chunk.length) continue;
        }
        const take = Math.min(length - sent, chunk.length);
        sent += take;
        controller.enqueue(take === chunk.length ? chunk : chunk.subarray(0, take));
        return;
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    }
  });
}
__name(sliceStream, "sliceStream");
async function bookPdfRoute(request, env) {
  const url = new URL(request.url);
  if (!["GET", "HEAD"].includes(request.method) || !BOOK_PDF_PATH.test(url.pathname) || !env?.ASSETS?.fetch) return null;
  const upstream = await env.ASSETS.fetch(new Request(url.href, { method: "GET" }));
  if (!upstream.ok || !upstream.body) return null;
  let size = Number(upstream.headers.get("content-length"));
  let bytes = null;
  if (!Number.isFinite(size) || size <= 0) {
    bytes = new Uint8Array(await upstream.arrayBuffer());
    size = bytes.byteLength;
    if (!size) return null;
  }
  const headers = new Headers(upstream.headers);
  headers.delete("content-length");
  const bodyOf = /* @__PURE__ */ __name((start, length2) => bytes ? bytes.subarray(start, start + length2) : start === 0 && length2 === size ? upstream.body : sliceStream(upstream.body, start, length2), "bodyOf");
  const cancelBody = /* @__PURE__ */ __name(() => {
    if (!bytes) upstream.body.cancel().catch(() => {
    });
  }, "cancelBody");
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  headers.set("Content-Type", "application/pdf");
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", "public, max-age=3600");
  headers.delete("content-encoding");
  const range = request.headers.has("range") ? parseByteRange(request.headers.get("range"), size) : null;
  const head = request.method === "HEAD";
  if (range && range.unsatisfiable) {
    cancelBody();
    headers.set("Content-Range", "bytes */" + size);
    return new Response(null, { status: 416, headers });
  }
  if (!range) {
    headers.set("Content-Length", String(size));
    if (head) cancelBody();
    return new Response(head ? null : bodyOf(0, size), { status: 200, headers });
  }
  const length = range.end - range.start + 1;
  headers.set("Content-Range", "bytes " + range.start + "-" + range.end + "/" + size);
  headers.set("Content-Length", String(length));
  if (head) {
    cancelBody();
    return new Response(null, { status: 206, headers });
  }
  return new Response(bodyOf(range.start, length), { status: 206, headers });
}
__name(bookPdfRoute, "bookPdfRoute");
var AUDIO_STREAM_PATH = /^\/audio\/(majlis-[0-9]{3,4}\.(?:mp3|m4a))$/;
var AUDIO_RELEASE_BASE = "https://github.com/aboserag925-alt/haress-audio/releases/download/majalis/";
async function audioStreamRoute(request, env, fetchImpl = globalThis.fetch) {
  const url = new URL(request.url);
  const match = AUDIO_STREAM_PATH.exec(url.pathname);
  if (!match) return null;
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(null, { status: 405, headers: { ...SECURITY_HEADERS, Allow: "GET, HEAD" } });
  }
  const upstreamHeaders = new Headers();
  const range = request.headers.get("range");
  if (range) upstreamHeaders.set("range", range);
  upstreamHeaders.set("accept", "*/*");
  upstreamHeaders.set("accept-encoding", "identity");
  let upstream;
  try {
    upstream = await fetchImpl(AUDIO_RELEASE_BASE + match[1], { method: "GET", headers: upstreamHeaders, redirect: "follow" });
  } catch (error) {
    upstream = null;
  }
  if (!upstream || !upstream.ok || !upstream.body) {
    const status = upstream && [404, 416].includes(upstream.status) ? upstream.status : 502;
    return new Response(null, { status, headers: { ...SECURITY_HEADERS, "Cache-Control": "no-store" } });
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  headers.set("Content-Type", "audio/mpeg");
  headers.set("Accept-Ranges", "bytes");
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Cache-Control", "public, max-age=86400");
  const length = upstream.headers.get("content-length");
  if (length) headers.set("Content-Length", length);
  const contentRange = upstream.headers.get("content-range");
  if (contentRange) headers.set("Content-Range", contentRange);
  if (request.method === "HEAD") {
    if (upstream.body && typeof upstream.body.cancel === "function") upstream.body.cancel().catch(() => {
    });
    return new Response(null, { status: upstream.status, headers });
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
__name(audioStreamRoute, "audioStreamRoute");
async function handleRequest(request, env, fetchImpl = globalThis.fetch, ctx) {
  if (["GET", "HEAD"].includes(request.method)) {
    const dashboardUrl = new URL(request.url);
    if (dashboardUrl.pathname === "/dashboard" || dashboardUrl.pathname === "/dashboard/") {
      dashboardUrl.pathname = "/dashboard/";
      request = new Request(dashboardUrl.href, request);
    }
  }
  const discovery = await publicDiscovery(request, env);
  if (discovery) return discovery;
  const entryUrl = new URL(request.url);
  if (["GET", "HEAD"].includes(request.method) && ["/", "/index.html"].includes(entryUrl.pathname)) {
    entryUrl.pathname = "/v3/";
    return new Response(null, { status: 307, headers: {
      ...SECURITY_HEADERS,
      Location: entryUrl.href,
      "Cache-Control": "no-store",
      Vary: "Accept, Authorization, Cookie",
      Link: '</.well-known/api-catalog>; rel="api-catalog", </docs/api.md>; rel="service-doc"; type="text/markdown", </index.md>; rel="alternate"; type="text/markdown"'
    } });
  }
  const bookPdf = await bookPdfRoute(request, env);
  if (bookPdf) return bookPdf;
  const audioStream = await audioStreamRoute(request, env, fetchImpl);
  if (audioStream) return audioStream;
  const supabaseProxied = await proxyToSupabaseFunction(request, env, fetchImpl);
  if (supabaseProxied) return supabaseProxied;
  const liveStatus = await liveStatusRoute(request, fetchImpl, env);
  if (liveStatus) return liveStatus;
  const youtubeVideos = await youtubeVideosRoute(request, fetchImpl, env);
  if (youtubeVideos) return youtubeVideos;
  const paytabs = await paytabsRoute(request, env, fetchImpl);
  if (paytabs) return paytabs;
  const telegramLibrary = await telegramLibraryRoute(request, fetchImpl);
  if (telegramLibrary) return telegramLibrary;
  const mediaWebhook = await mediaWebhookRoute(request, env, ctx);
  if (mediaWebhook) return mediaWebhook;
  const authGate = await authGateRoute(request, env, fetchImpl);
  if (authGate) return authGate;
  const nativePublic = await publicApiRoute(request, env, fetchImpl);
  if (nativePublic) return nativePublic;
  if (new URL(request.url).pathname === "/api/track") {
    if (request.method !== "POST") return new Response(null, { status: 204 });
    try {
      const body = await request.json();
      const stats = env && env.SITE_STATS;
      if (stats) {
        const kind = body && body.kind === "item" ? "item" : "page";
        const name = String(body && body.name || "").slice(0, 120);
        if (name) {
          const id = stats.idFromName("site");
          await stats.get(id).fetch("https://site-stats/hit", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ day: cairoDay(), kind, name })
          });
        }
      }
    } catch {
    }
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  if (new URL(request.url).pathname === "/api/admin/lookup") {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    try {
      const body = await request.json();
      const username = String(body && body.username || "").trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{2,23}$/.test(username)) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
      const directory = env && env.ADMIN_DIRECTORY;
      if (!directory) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
      const stub = directory.get(directory.idFromName("admin"));
      const answer = await stub.fetch("https://admin-directory/lookup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username }) });
      return new Response(await answer.text(), { status: answer.status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    } catch {
      return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    }
  }
  const nativeAdmin = await adminApiRoute(request, env, fetchImpl);
  if (nativeAdmin) return nativeAdmin;
  const nativeApproval = await approvalApiRoute(request, env, fetchImpl);
  if (nativeApproval) return nativeApproval;
  const libraryPublic = await proxyPublicLibraryRoutes(request, env, fetchImpl, entryUrl);
  if (libraryPublic) return libraryPublic;
  const backendUrl = env && env.API_BACKEND_URL ? String(env.API_BACKEND_URL) : "";
  const proxied = await proxyToBackend(request, backendUrl, fetchImpl, env);
  if (proxied) return proxied;
  const assets = env && env.ASSETS;
  if (assets && typeof assets.fetch === "function") {
    const response = await assets.fetch(request);
    const newHeaders = new Headers(response.headers);
    const url = new URL(request.url);
    if (response.ok && ["/", "/index.html"].includes(url.pathname)) {
      newHeaders.append("Vary", "Accept, Authorization, Cookie");
      newHeaders.append("Link", '</.well-known/api-catalog>; rel="api-catalog", </docs/api.md>; rel="service-doc"; type="text/markdown", </index.md>; rel="alternate"; type="text/markdown"');
    }
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
      newHeaders.set(key, value);
    }
    const privateAssetRequest = request.headers.has("authorization") || request.headers.has("cookie");
    if (response.ok && url.searchParams.has("v") && /\.(?:css|js|json|svg|jpg|png|webp|woff2?)$/i.test(url.pathname)) {
      newHeaders.set("Cache-Control", "public, max-age=31536000, immutable");
    } else if (response.ok && STATIC_FONT_PATH.test(url.pathname)) {
      newHeaders.set("Cache-Control", "public, max-age=31536000, immutable");
    } else if (response.ok && STATIC_IMAGE_PATH.test(url.pathname)) {
      newHeaders.set("Cache-Control", "public, max-age=2592000, stale-while-revalidate=86400");
    } else if (response.ok && SHARED_ROOT_SCRIPTS.has(url.pathname)) {
      newHeaders.set("Cache-Control", "public, max-age=300, stale-while-revalidate=86400");
    } else if (privateAssetRequest) {
      newHeaders.set("Cache-Control", "no-store");
    } else if (response.ok && (url.pathname.endsWith(".html") || url.pathname === "/v3/")) {
      newHeaders.set("Cache-Control", "public, max-age=60");
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders
    });
  }
  return new Response(JSON.stringify({ error: "\u0627\u0644\u0635\u0641\u062D\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629." }), {
    status: 404,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
__name(handleRequest, "handleRequest");
var worker_default = {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, globalThis.fetch, ctx);
  }
};

// ../.npm/_npx/c943b712072b77c4/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../.npm/_npx/c943b712072b77c4/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-QgMPRL/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = worker_default;

// ../.npm/_npx/c943b712072b77c4/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-QgMPRL/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  AdminDirectory,
  MediaBotQueue,
  SECURITY_HEADERS,
  SiteStats,
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  audioStreamRoute,
  bookPdfRoute,
  clearLiveDetailsCache,
  middleware_loader_entry_default as default,
  handleRequest,
  isSecureBackendUrl,
  parseByteRange,
  parseLiveDetails,
  parseLiveStatus,
  parseTelegramLibrary,
  parseYouTubeApiItems,
  parseYouTubeFeed
};
//# sourceMappingURL=index.js.map
