// Progressive enhancement only: every field is already in the HTML (server-rendered).
(() => {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Envelope cover: seal off, flap opens, card slides out, then the cover fades. A hash link skips it.
  const cover = document.getElementById("cover");
  if (cover) {
    const finish = () => {
      cover.classList.add("is-gone");
      document.body.classList.remove("is-locked");
    };
    if (location.hash && location.hash !== "#cover") {
      finish();
    } else {
      document.body.classList.add("is-locked");
      const button = cover.querySelector(".cover-open");
      button?.addEventListener("click", (event) => {
        event.preventDefault();
        if (reduceMotion) {
          cover.classList.add("is-leaving");
          window.setTimeout(finish, 500);
        } else {
          cover.classList.add("is-opening");
          window.setTimeout(() => cover.classList.add("is-leaving"), 1750);
          window.setTimeout(finish, 2250);
        }
        document.getElementById("thiep")?.focus({ preventScroll: true });
      });
      button?.focus({ preventScroll: true });
    }
  }


  // Countdown to the last event on the invitation.
  const countdown = document.querySelector(".countdown");
  const times = [...document.querySelectorAll(".stub-day[datetime]")].map((el) => Date.parse(el.getAttribute("datetime")));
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
    const leaf = link.closest(".ticket");
    const start = Date.parse(leaf?.querySelector(".stub-day")?.getAttribute("datetime") ?? "");
    if (!leaf || Number.isNaN(start)) continue;
    const text = (sel) => leaf.querySelector(sel)?.textContent.trim() ?? "";
    const couple = [...document.querySelectorAll(".closing-names [data-field]")].map((el) => el.textContent.trim()).filter(Boolean).join(" & ");
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//wedding-invite//vn-sen-hong//VI", "BEGIN:VEVENT",
      `UID:${start}-${encodeURIComponent(text("h3"))}@invite`,
      `DTSTAMP:${icsDate(Date.now())}`,
      `DTSTART:${icsDate(start)}`,
      `DTEND:${icsDate(start + 3 * 3600000)}`,
      `SUMMARY:${icsText(`${text("h3")} ${couple}`.trim())}`,
      `LOCATION:${icsText([text(".ticket-venue"), text(".ticket-address")].filter(Boolean).join(", "))}`,
      "END:VEVENT", "END:VCALENDAR",
    ];
    link.href = "data:text/calendar;charset=utf-8," + encodeURIComponent(lines.join("\r\n"));
    link.download = "le-cuoi.ics";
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
