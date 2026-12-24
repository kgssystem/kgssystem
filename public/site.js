/* Shared by all pages: lt.html, en.html and the seminar pages in lt/ and en/. */

/* Language picker: remember the choice, so noriutango.lt opens in it next time (read in worker/index.js),
   and stay on the same section. Without JavaScript the links still switch the language. */
document.querySelectorAll(".lang a").forEach(function (link) {
  link.addEventListener("click", function () {
    document.cookie = "lang=" + link.hreflang + "; Path=/; Max-Age=31536000; SameSite=Lax" +
      (location.protocol === "https:" ? "; Secure" : "");
    link.hash = location.hash;
  });
});

/* Videos: nothing loads from YouTube until someone presses play. Without JavaScript it's a normal link. */
document.querySelectorAll("a[data-video]").forEach(function (link) {
  link.addEventListener("click", function (event) {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    var frame = document.createElement("iframe");
    frame.className = "video";
    frame.src = "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(link.dataset.video) + "?autoplay=1";
    frame.title = link.querySelector(".video__name").lastChild.textContent;
    frame.allow = "autoplay; encrypted-media; picture-in-picture";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    link.replaceWith(frame);
    frame.focus();
  });
});

/* Prices that change on a set date (the seminar form's early prices). */
document.querySelectorAll("[data-later]").forEach(function (price) {
  if (Date.now() >= Date.parse(price.dataset.laterFrom)) price.textContent = price.dataset.later;
});

/* Signup form: load Turnstile only when the form is near, then submit without leaving the page.
   Without JavaScript the form still posts normally and the server answers with a page. */
(function () {
  var form = document.querySelector(".signup__form");
  if (!form) return;

  var text = {
    lt: {
      robot: "Palauk akimirką, kol patikrinsime, kad nesi robotas, ir bandyk dar kartą.",
      sending: "Siunčiama…",
      failed: "Nepavyko išsiųsti. Bandyk dar kartą.",
      offline: "Nepavyko prisijungti. Patikrink internetą ir bandyk dar kartą."
    },
    en: {
      robot: "Give us a moment to check that you’re not a robot, then try again.",
      sending: "Sending…",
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

  // Several boxes can be ticked, but not from different sets (data-set): "not sure yet" stands alone,
  // and a full pass replaces the separate workshops.
  // Checkbox groups have no built-in "at least one" rule, so the first box carries the error.
  var classes = Array.from(form.querySelectorAll('[name="class"]'));
  classes.forEach(function (box) {
    box.addEventListener("change", function () {
      if (box.checked && box.dataset.set) {
        classes.forEach(function (other) {
          if (other.dataset.set && other.dataset.set !== box.dataset.set) other.checked = false;
        });
      }
      classes[0].setCustomValidity("");
      classes[0].removeAttribute("aria-invalid");
    });
  });
  function checkClasses() {
    var none = !classes.some(function (box) { return box.checked; });
    classes[0].setCustomValidity(none ? form.dataset.pick : "");
    if (none) classes[0].setAttribute("aria-invalid", "true");
  }

  // Seminar form: the partner's fields are only for couples and the role only for people coming alone.
  // styles.css hides the other part; disabling it too keeps it out of the checks and the submission.
  var parties = Array.from(form.querySelectorAll('[name="party"]'));
  function syncParty() {
    var alone = parties.some(function (radio) { return radio.checked && radio.value === "vienas"; });
    form.querySelectorAll("fieldset.if-couple").forEach(function (set) { set.disabled = alone; });
    form.querySelectorAll("fieldset.if-solo").forEach(function (set) { set.disabled = !alone; });
  }
  if (parties.length) {
    parties.forEach(function (radio) { radio.addEventListener("change", syncParty); });
    form.addEventListener("reset", function () { setTimeout(syncParty); });
    window.addEventListener("pageshow", syncParty); // the browser may restore an earlier answer
    syncParty();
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
          show(r.body.message, "ok");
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
