/* Shared by the Lithuanian (lt.html) and English (en.html) pages. */

/* Language picker: remember the choice, so noriutango.lt opens in it next time (read in worker/index.js),
   and stay on the same section. Without JavaScript the links still switch the language. */
document.querySelectorAll(".lang a").forEach(function (link) {
  link.addEventListener("click", function () {
    document.cookie = "lang=" + link.hreflang + "; Path=/; Max-Age=31536000; SameSite=Lax" +
      (location.protocol === "https:" ? "; Secure" : "");
    link.hash = location.hash;
  });
});

/* Signup form: load Turnstile only when the form is near, then submit without leaving the page.
   Without JavaScript the form still posts normally and the server answers with a page. */
(function () {
  var form = document.querySelector(".signup__form");
  if (!form) return;

  var text = {
    lt: {
      pickClass: "Pasirink bent vieną pamoką arba „Dar nežinau“.",
      robot: "Palauk akimirką, kol patikrinsime, kad nesi robotas, ir bandyk dar kartą.",
      sending: "Siunčiama…",
      sent: "Ačiū! Gavome tavo registraciją. Iki pasimatymo pamokoje!",
      failed: "Nepavyko išsiųsti. Bandyk dar kartą.",
      offline: "Nepavyko prisijungti. Patikrink internetą ir bandyk dar kartą."
    },
    en: {
      pickClass: "Pick at least one class, or “Not sure yet”.",
      robot: "Give us a moment to check that you’re not a robot, then try again.",
      sending: "Sending…",
      sent: "Thank you! We’ve got your registration. See you in class!",
      failed: "That didn’t send. Please try again.",
      offline: "Couldn’t connect. Check your internet connection and try again."
    }
  }[document.documentElement.lang];

  var status = form.querySelector(".signup__status");
  var button = form.querySelector('button[type="submit"]');
  var loaded = false;

  function loadTurnstile() {
    if (loaded) return;
    loaded = true;
    var s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
    s.async = true;
    document.head.appendChild(s);
  }
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) { loadTurnstile(); io.disconnect(); }
    }, { rootMargin: "600px 0px" });
    io.observe(form);
  } else {
    loadTurnstile();
  }
  form.addEventListener("focusin", loadTurnstile, { once: true });

  function show(msg, kind) {
    status.textContent = msg;
    status.dataset.kind = kind || "";
  }

  // Several classes can be picked, but "not sure yet" stands alone.
  // Checkbox groups have no built-in "at least one" rule, so the first box carries the error.
  var classes = Array.from(form.querySelectorAll('[name="class"]'));
  classes.forEach(function (box) {
    box.addEventListener("change", function () {
      if (box.checked) {
        classes.forEach(function (other) {
          if (other !== box && (box.value === "nezinau" || other.value === "nezinau")) other.checked = false;
        });
      }
      classes[0].setCustomValidity("");
      classes[0].removeAttribute("aria-invalid");
    });
  });
  function checkClasses() {
    var none = !classes.some(function (box) { return box.checked; });
    classes[0].setCustomValidity(none ? text.pickClass : "");
    if (none) classes[0].setAttribute("aria-invalid", "true");
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    checkClasses();
    if (!form.reportValidity()) return;
    var data = new FormData(form);
    if (!data.get("cf-turnstile-response")) {
      show(text.robot, "error");
      return;
    }
    button.disabled = true;
    show(text.sending);
    fetch(form.action, { method: "POST", body: data, headers: { Accept: "application/json" } })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (body) { return { ok: res.ok, body: body }; }); })
      .then(function (r) {
        if (r.ok) {
          form.reset();
          form.classList.add("is-sent");
          show(text.sent, "ok");
        } else {
          show(r.body.error || text.failed, "error");
        }
      })
      .catch(function () { show(text.offline, "error"); })
      .finally(function () {
        button.disabled = false;
        if (window.turnstile) window.turnstile.reset();
      });
  });
})();
