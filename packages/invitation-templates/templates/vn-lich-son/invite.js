// Progressive enhancement only: every field is already in the HTML (server-rendered).
(() => {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Cover gate. Skipped when the link targets a section (e.g. #rsvp after a plain POST redirect).
  const cover = document.getElementById("cover");
  if (cover) {
    const openCover = (instant) => {
      document.body.classList.remove("is-locked");
      if (instant) {
        cover.classList.add("is-gone");
        return;
      }
      cover.classList.add("is-opening");
      if (!reduceMotion) revealAnnouncement();
      window.setTimeout(() => cover.classList.add("is-gone"), reduceMotion ? 420 : 1650);
    };
    // One orchestrated moment behind the opening doors: lead line, groom, the seal stamped, bride.
    const revealAnnouncement = () => {
      const at = (selector, keyframes, delay, duration = 700, easing = "cubic-bezier(0.2, 0.7, 0.2, 1)") => {
        const el = document.querySelector(selector);
        el?.animate(keyframes, { delay, duration, easing, fill: "backwards" });
      };
      const rise = [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }];
      at(".announce .lead", rise, 700);
      at(".announce .person:first-child", rise, 900);
      at(".seal-couple", [
        { opacity: 0, transform: "scale(1.7) rotate(-12deg)" },
        { opacity: 1, transform: "scale(0.94) rotate(0deg)", offset: 0.7 },
        { opacity: 1, transform: "scale(1)" },
      ], 1250, 650, "cubic-bezier(0.5, 0, 0.75, 0)");
      at(".announce .person:last-child", rise, 1500);
    };
    if (location.hash && location.hash !== "#cover") {
      openCover(true);
    } else {
      document.body.classList.add("is-locked");
      const button = cover.querySelector(".cover-open");
      button?.addEventListener("click", (event) => {
        event.preventDefault();
        openCover(false);
        document.getElementById("thiep")?.focus({ preventScroll: true });
      });
      button?.focus({ preventScroll: true });
    }
  }

  // Countdown to the last event on the invitation.
  const countdown = document.querySelector(".countdown");
  const times = [...document.querySelectorAll(".leaf-day[datetime]")].map((el) => Date.parse(el.getAttribute("datetime")));
  const target = times.filter((t) => !Number.isNaN(t)).sort((a, b) => a - b).pop();
  if (countdown && target) {
    const days = Math.ceil((target - Date.now()) / 86400000);
    if (days > 0) {
      countdown.querySelector(".countdown-days").textContent = String(days);
      countdown.hidden = false;
    }
  }

  // RSVP: declining hides the per-event details; submit with fetch when the app gave an action URL.
  const form = document.querySelector(".rsvp-form");
  if (form) {
    const status = form.querySelector(".rsvp-status");
    const strings = Object.fromEntries([...form.querySelectorAll(".rsvp-strings [data-key]")].map((el) => [el.dataset.key, el.textContent]));
    const syncAttending = () => {
      const declining = form.querySelector('input[name="attending"]:checked')?.value === "no";
      form.classList.toggle("is-declining", declining);
    };
    form.addEventListener("change", syncAttending);
    syncAttending();

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const action = form.getAttribute("action");
      const button = form.querySelector('button[type="submit"]');
      // Static preview (no app behind it): confirm locally so the flow can be tried.
      if (!action) {
        status.textContent = strings.thanks ?? "";
        return;
      }
      button.disabled = true;
      try {
        const res = await fetch(action, { method: "POST", body: new FormData(form), headers: { Accept: "application/json" } });
        const body = await res.json().catch(() => null);
        status.textContent = body?.message ?? (res.ok ? strings.thanks : strings.networkError) ?? "";
      } catch {
        status.textContent = strings.networkError ?? "";
      } finally {
        button.disabled = false;
      }
    });
  }

  // "Save to calendar": an .ics built from what the page already shows.
  const icsText = (value) => value.replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
  const icsDate = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  for (const link of document.querySelectorAll("[data-ics]")) {
    const leaf = link.closest(".leaf");
    const start = Date.parse(leaf?.querySelector(".leaf-day")?.getAttribute("datetime") ?? "");
    if (!leaf || Number.isNaN(start)) continue;
    const text = (sel) => leaf.querySelector(sel)?.textContent.trim() ?? "";
    const couple = document.querySelector(".closing-names")?.textContent.replace(/\s+/g, " ").trim() ?? "";
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//wedding-invite//vn-lich-son//VI", "BEGIN:VEVENT",
      `UID:${start}-${encodeURIComponent(text("h3"))}@invite`,
      `DTSTAMP:${icsDate(Date.now())}`,
      `DTSTART:${icsDate(start)}`,
      `DTEND:${icsDate(start + 3 * 3600000)}`,
      `SUMMARY:${icsText(`${text("h3")} ${couple}`.trim())}`,
      `LOCATION:${icsText([text(".leaf-venue"), text(".leaf-address")].filter(Boolean).join(", "))}`,
      "END:VEVENT", "END:VCALENDAR",
    ];
    link.href = "data:text/calendar;charset=utf-8," + encodeURIComponent(lines.join("\r\n"));
    link.download = `${leaf.id || "le-cuoi"}.ics`;
    link.hidden = false;
  }

  // Copy bank account numbers.
  for (const button of document.querySelectorAll("[data-copy]")) {
    button.addEventListener("click", async () => {
      const value = button.closest(".account-number")?.querySelector(".account-number-value")?.textContent ?? "";
      const label = button.textContent;
      try {
        await navigator.clipboard.writeText(value.replace(/\s+/g, ""));
        button.textContent = button.dataset.done ?? label;
        window.setTimeout(() => (button.textContent = label), 1800);
      } catch {
        // Clipboard blocked (insecure context): the number stays selectable on screen.
      }
    });
  }

  // Background music, off until the guest asks for it.
  const music = document.querySelector(".music");
  if (music) {
    const audio = music.querySelector("audio");
    const toggle = music.querySelector(".music-toggle");
    const offLabel = toggle.textContent;
    toggle.addEventListener("click", () => {
      if (audio.paused) {
        audio.play().catch(() => {});
        toggle.setAttribute("aria-pressed", "true");
        toggle.textContent = toggle.dataset.on ?? offLabel;
      } else {
        audio.pause();
        toggle.setAttribute("aria-pressed", "false");
        toggle.textContent = offLabel;
      }
    });
  }
})();
