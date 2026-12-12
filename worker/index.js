// Cloudflare Worker: serves the static site from public/ and handles the signup form.
//
// POST /api/signup
//   1. drops submissions that filled in the hidden honeypot field
//   2. verifies the Cloudflare Turnstile token (blocks bots)
//   3. validates the fields
//   4. emails the answers to MAIL_TO, with Reply-To set to the person who signed up
//
// Answers JSON when the page submits with JavaScript (Accept: application/json),
// otherwise a small HTML page, so the form also works without JavaScript.

const ROLES = {
  vedantis: "Vedantis",
  sekantis: "Sekantis",
  abi: "Abi",
  nezinau: "Dar nežinau",
};

const LIMITS = { name: 100, email: 200, faculty: 100, question: 2000 };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/signup") {
      if (request.method !== "POST") {
        return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
      }
      return handleSignup(request, env);
    }

    // Everything else is a static file from public/
    return env.ASSETS.fetch(request);
  },
};

async function handleSignup(request, env) {
  const wantsJson = (request.headers.get("Accept") || "").includes("application/json");
  const reply = (status, message) => respond(wantsJson, status, message);

  let form;
  try {
    form = await request.formData();
  } catch {
    return reply(400, "Nepavyko perskaityti formos.");
  }

  const field = (key) => String(form.get(key) ?? "").trim();

  // 1. Honeypot: pretend it worked so bots learn nothing
  if (field("website")) {
    return reply(200, "Ačiū! Gavome tavo registraciją.");
  }

  // 2. Turnstile
  const token = field("cf-turnstile-response");
  if (!token || token.length > 2048) {
    return reply(400, "Nepavyko patvirtinti, kad nesi robotas. Atnaujink puslapį ir bandyk dar kartą.");
  }
  const human = await verifyTurnstile(token, request.headers.get("CF-Connecting-IP"), env.TURNSTILE_SECRET);
  if (!human) {
    return reply(403, "Nepavyko patvirtinti, kad nesi robotas. Atnaujink puslapį ir bandyk dar kartą.");
  }

  // 3. Validate
  const data = {
    name: field("name"),
    email: field("email"),
    faculty: field("faculty"),
    role: field("role"),
    question: field("question"),
  };

  const problems = [];
  if (!data.name) problems.push("vardą");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) problems.push("teisingą el. paštą");
  if (!data.faculty) problems.push("fakultetą ir kursą");
  if (!ROLES[data.role]) problems.push("rolę");
  if (problems.length) {
    return reply(400, `Įrašyk ${problems.join(", ")}.`);
  }
  for (const [key, max] of Object.entries(LIMITS)) {
    if (data[key].length > max) return reply(400, "Kai kurie laukeliai per ilgi.");
  }

  // 4. Email
  if (!env.MAIL_TO || !env.MAIL_FROM) {
    console.error("MAIL_TO or MAIL_FROM is not set");
    return reply(500, "Nepavyko išsiųsti registracijos. Bandyk vėliau arba parašyk mums.");
  }
  const oneLine = (s) => s.replace(/[\r\n]+/g, " ");
  const text = [
    "Nauja registracija į tango pamokas",
    "",
    `Vardas:     ${oneLine(data.name)}`,
    `El. paštas: ${data.email}`,
    `Fakultetas: ${oneLine(data.faculty)}`,
    `Rolė:       ${ROLES[data.role]}`,
    "",
    "Klausimas / žinutė:",
    data.question || "—",
    "",
    "Atsakyk į šį laišką, ir atsakymas nueis registruotam žmogui.",
  ].join("\n");

  try {
    await env.EMAIL.send({
      from: env.MAIL_FROM,
      to: env.MAIL_TO,
      replyTo: data.email,
      subject: `Nauja registracija: ${oneLine(data.name).slice(0, 80)}`,
      text,
    });
  } catch (error) {
    console.error("Email send failed", error?.code, error?.message);
    return reply(502, "Nepavyko išsiųsti registracijos. Bandyk vėliau arba parašyk mums.");
  }

  return reply(200, "Ačiū! Gavome tavo registraciją. Iki trečiadienio!");
}

async function verifyTurnstile(token, ip, secret) {
  if (!secret) {
    console.error("TURNSTILE_SECRET is not set");
    return false;
  }
  const body = new FormData();
  body.append("secret", secret);
  body.append("response", token);
  if (ip) body.append("remoteip", ip);

  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(10_000),
    });
    const result = await res.json();
    if (!result.success) console.warn("Turnstile rejected", result["error-codes"]);
    return result.success === true;
  } catch (error) {
    console.error("Turnstile check failed", error?.message);
    return false;
  }
}

function respond(wantsJson, status, message) {
  const ok = status < 300;
  if (wantsJson) {
    return Response.json(ok ? { ok, message } : { ok, error: message }, { status });
  }
  const html = `<!doctype html>
<html lang="lt"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${ok ? "Ačiū!" : "Nepavyko"} — Noriu tango</title>
<link rel="stylesheet" href="/styles.css"></head>
<body class="theme-purple"><main class="section"><div class="wrap wrap--narrow">
<h1 class="section-title section-title--orange">${ok ? "Ačiū!" : "Oi…"}</h1>
<p class="lead">${escapeHtml(message)}</p>
<p style="margin-top:2rem"><a class="btn" href="/${ok ? "" : "#registracija"}">${ok ? "Grįžti į pradžią" : "Grįžti į formą"}</a></p>
</div></main></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
