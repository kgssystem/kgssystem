// Cloudflare Worker: serves the static site from public/, picks the language and handles the signup forms.
//
// GET / and /seminar
//   redirect to /lt or /en, and /lt/seminar or /en/seminar: the language chosen in the picker (cookie), else the browser's languages.
//   Those pages themselves are static (public/lt.html, public/lt/seminar.html…) and never redirect.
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

// The two signup forms. "options" are the "class" checkboxes: keep them in sync with the pages.
// A form says which one it is in its hidden "event" field; without one it's the weekly classes.
const CLASSES = {
  "tr-1800": "Trečiadienį 18:00–19:30 (pradedantiesiems), Saulėtekyje",
  "tr-1930": "Trečiadienį 19:30–21:00 (jau šokantiems), Saulėtekyje",
  "kt-1800": "Ketvirtadienį 18:00–19:30 (pradedantiesiems), „Tango Place“",
  "kt-1930": "Ketvirtadienį 19:30–21:00 (jau šokantiems), „Tango Place“",
  nezinau: "Dar nežinau",
};

const SEMINAR = {
  pasas: "Savaitgalio pasas (6 pamokos ir didžioji milonga)",
  p1: "1 pamoka: D’Arienzo",
  p2: "2 pamoka: Di Sarli",
  p3: "3 pamoka: Troilo",
  p4: "4 pamoka: Pugliese",
  p5: "5 pamoka: Milonga Vieja Milonga",
  p6: "6 pamoka: Tekantis valsas",
};

const FORMS = {
  classes: { path: "", options: CLASSES, title: "Nauja registracija į tango pamokas", subject: "Nauja registracija" },
  seminar: { path: "/seminar", options: SEMINAR, title: "Nauja registracija į Martín ir Ayelén seminarą", subject: "Seminaro registracija" },
};

const LANGS = ["lt", "en"];

// Replies to the person signing up, in the language of the page they used.
// The email to MAIL_TO is always in Lithuanian.
const TEXT = {
  lt: {
    sent: {
      classes: "Ačiū! Gavome tavo registraciją. Iki pasimatymo pamokoje!",
      seminar: "Ačiū! Gavome tavo registraciją. Netrukus parašysime el. paštu.",
    },
    unreadable: "Nepavyko perskaityti formos.",
    robot: "Nepavyko patvirtinti, kad nesi robotas. Atnaujink puslapį ir bandyk dar kartą.",
    missing: "Nurodyk",
    fields: { name: "vardą", email: "teisingą el. paštą", classes: "bent vieną pasirinkimą", role: "rolę", party: "ar registruojiesi su pora", partnerName: "poros vardą", partnerEmail: "teisingą poros el. paštą" },
    tooLong: "Kai kurie laukeliai per ilgi.",
    failed: "Nepavyko išsiųsti registracijos. Bandyk vėliau arba parašyk mums.",
    page: { ok: "Ačiū!", error: "Oi…", home: "Grįžti į pradžią", form: "Grįžti į formą" },
  },
  en: {
    sent: {
      classes: "Thank you! We’ve got your registration. See you in class!",
      seminar: "Thank you! We’ve got your registration. We’ll email you soon.",
    },
    unreadable: "We couldn’t read the form.",
    robot: "We couldn’t confirm that you’re not a robot. Refresh the page and try again.",
    missing: "Please add",
    fields: { name: "your name", email: "a valid email", classes: "what you’ll come to", role: "your role", party: "whether you’re coming as a couple", partnerName: "your partner’s name", partnerEmail: "a valid email for your partner" },
    tooLong: "Some of the fields are too long.",
    failed: "We couldn’t send your registration. Try again later or email us.",
    page: { ok: "Thank you!", error: "Oops…", home: "Back to the start", form: "Back to the form" },
  },
};

const LIMITS = { name: 100, email: 200, partnerName: 100, partnerEmail: 200, question: 2000 };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/" || url.pathname === "/seminar") {
      const page = url.pathname === "/" ? "" : url.pathname;
      return new Response(null, {
        status: 302,
        headers: {
          Location: `/${preferredLanguage(request)}${page}${url.search}`,
          "Cache-Control": "private, no-store",
          Vary: "Accept-Language, Cookie",
        },
      });
    }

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

// The picker's cookie wins, then the first browser language we have.
// Other languages get English; no preference at all (e.g. crawlers) gets Lithuanian.
export function preferredLanguage(request) {
  const chosen = /(?:^|;\s*)lang=(\w+)/.exec(request.headers.get("Cookie") || "")?.[1];
  if (LANGS.includes(chosen)) return chosen;

  const accepted = (request.headers.get("Accept-Language") || "")
    .split(",")
    .map((part) => {
      const [tag, ...params] = part.trim().toLowerCase().split(";");
      const q = params.map((p) => /^\s*q=([\d.]+)/.exec(p)?.[1]).find(Boolean);
      return { lang: tag.trim().split("-")[0], q: q === undefined ? 1 : Number(q) };
    })
    .filter(({ lang, q }) => lang && lang !== "*" && q > 0)
    .sort((a, b) => b.q - a.q);
  if (!accepted.length) return "lt";
  return accepted.find(({ lang }) => LANGS.includes(lang))?.lang ?? "en";
}

async function handleSignup(request, env) {
  const wantsJson = (request.headers.get("Accept") || "").includes("application/json");

  let form;
  try {
    form = await request.formData();
  } catch {
    const lang = preferredLanguage(request);
    return respond(wantsJson, lang, "", 400, TEXT[lang].unreadable);
  }

  const field = (key) => String(form.get(key) ?? "").trim();
  const lang = LANGS.includes(field("lang")) ? field("lang") : "lt";
  const text = TEXT[lang];
  const event = field("event") === "seminar" ? "seminar" : "classes";
  const { path, options, title, subject } = FORMS[event];
  const reply = (status, message) => respond(wantsJson, lang, path, status, message);

  // 1. Honeypot: pretend it worked so bots learn nothing
  if (field("website")) {
    return reply(200, text.sent[event]);
  }

  // 2. Turnstile
  const token = field("cf-turnstile-response");
  if (!token || token.length > 2048) {
    return reply(400, text.robot);
  }
  const human = await verifyTurnstile(token, request.headers.get("CF-Connecting-IP"), env.TURNSTILE_SECRET);
  if (!human) {
    return reply(403, text.robot);
  }

  // 3. Validate
  // Only the seminar form asks about a partner. Couples give both people's details; people coming alone
  // give their role, so we can look for a match.
  const party = event === "seminar" ? field("party") : "";
  const couple = party === "pora";
  const data = {
    name: field("name"),
    email: field("email"),
    partnerName: couple ? field("partner-name") : "",
    partnerEmail: couple ? field("partner-email") : "",
    classes: [...new Set(form.getAll("class").map(String))],
    role: field("role"),
    question: field("question"),
  };

  const problems = [];
  if (event === "seminar" && !["pora", "vienas"].includes(party)) problems.push(text.fields.party);
  if (!data.name) problems.push(text.fields.name);
  if (!EMAIL.test(data.email)) problems.push(text.fields.email);
  if (couple && !data.partnerName) problems.push(text.fields.partnerName);
  if (couple && !EMAIL.test(data.partnerEmail)) problems.push(text.fields.partnerEmail);
  if (!data.classes.length || !data.classes.every((c) => Object.hasOwn(options, c))) problems.push(text.fields.classes);
  if (!couple && !Object.hasOwn(ROLES, data.role)) problems.push(text.fields.role);
  if (problems.length) {
    return reply(400, `${text.missing} ${problems.join(", ")}.`);
  }
  for (const [key, max] of Object.entries(LIMITS)) {
    if (data[key].length > max) return reply(400, text.tooLong);
  }

  // 4. Email
  if (!env.MAIL_TO || !env.MAIL_FROM) {
    console.error("MAIL_TO or MAIL_FROM is not set");
    return reply(500, text.failed);
  }
  const oneLine = (s) => s.replace(/[\r\n]+/g, " ");
  const people = couple
    ? [
        "Registruojasi: su pora",
        "",
        `1. ${oneLine(data.name)}, ${data.email}`,
        `2. ${oneLine(data.partnerName)}, ${data.partnerEmail}`,
        "",
      ]
    : [
        ...(party ? ["Registruojasi: be poros, reikia surasti porą", ""] : []),
        `Vardas:     ${oneLine(data.name)}`,
        `El. paštas: ${data.email}`,
        `Rolė:       ${ROLES[data.role]}`,
      ];
  const who = couple
    ? `${oneLine(data.name).slice(0, 60)} ir ${oneLine(data.partnerName).slice(0, 60)}`
    : oneLine(data.name).slice(0, 80) + (party ? " (be poros)" : "");
  const mail = [
    title,
    "",
    ...people,
    `Pasirinko:  ${data.classes.map((c) => options[c]).join("\n            ")}`,
    `Kalba:      ${lang === "en" ? "anglų" : "lietuvių"}`,
    "",
    "Klausimas / žinutė:",
    data.question || "—",
    "",
    couple
      ? "Atsakyk į šį laišką, ir atsakymas nueis tik pirmam žmogui. Antro žmogaus adresą pridėk prie gavėjų."
      : "Atsakyk į šį laišką, ir atsakymas nueis registruotam žmogui.",
  ].join("\n");

  try {
    await env.EMAIL.send({
      from: env.MAIL_FROM,
      to: env.MAIL_TO,
      replyTo: data.email,
      subject: `${subject}: ${who}`,
      text: mail,
    });
  } catch (error) {
    console.error("Email send failed", error?.code, error?.message);
    return reply(502, text.failed);
  }

  return reply(200, text.sent[event]);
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

function respond(wantsJson, lang, path, status, message) {
  const ok = status < 300;
  if (wantsJson) {
    return Response.json(ok ? { ok, message } : { ok, error: message }, { status });
  }
  const page = TEXT[lang].page;
  const html = `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${ok ? page.ok : page.error} — Noriu tango</title>
<link rel="stylesheet" href="/styles.css"></head>
<body><main class="section"><div class="wrap wrap--narrow">
<h1 class="section-title section-title--emerald">${ok ? page.ok : page.error}</h1>
<p class="lead">${escapeHtml(message)}</p>
<p style="margin-top:2rem"><a class="btn" href="/${lang}${path}${ok ? "" : "#registracija"}">${ok ? page.home : page.form}</a></p>
</div></main></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
