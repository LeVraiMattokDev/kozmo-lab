/**
 * Progressive enhancement for the waitlist and contact forms.
 * Without JavaScript, the forms still POST to the same endpoints and the server redirects back.
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type ApiResponse = { ok: boolean; status?: string; error?: string; field?: string; message?: string };

const CHECK_ICON = `<svg viewBox="0 0 36 36" aria-hidden="true" focusable="false"><circle class="ring" cx="18" cy="18" r="16.5" fill="none" stroke="currentColor" stroke-opacity=".6" transform="rotate(-90 18 18)"/><path class="tick" d="M11 18.5l4.6 4.5L25 13.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function showSuccess(form: HTMLFormElement, title: string, body: string) {
  form.classList.add("is-done");
  form.querySelector(".success-panel")?.remove();
  const panel = document.createElement("div");
  panel.className = "success-panel";
  panel.innerHTML = `${CHECK_ICON}<div><strong tabindex="-1"></strong><p></p></div>`;
  panel.querySelector("strong")!.textContent = title;
  panel.querySelector("p")!.textContent = body;
  const status = form.querySelector(".form-status");
  form.insertBefore(panel, status);
  if (status) status.textContent = "";
  panel.querySelector<HTMLElement>("strong")!.focus({ preventScroll: true });
  window.dispatchEvent(new Event("kozmo:pulse"));
}

function setError(form: HTMLFormElement, message: string, fieldName?: string) {
  const status = form.querySelector<HTMLElement>(".form-status");
  if (status) {
    status.textContent = message;
    status.className = "form-status is-error";
  }
  if (fieldName) {
    const field = form.elements.namedItem(fieldName) as HTMLInputElement | null;
    if (field) {
      field.setAttribute("aria-invalid", "true");
      field.focus();
      const row = field.closest<HTMLElement>(".inline-row");
      if (row && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        row.classList.remove("shake");
        void row.offsetWidth;
        row.classList.add("shake");
      }
    }
  }
}

function clearErrors(form: HTMLFormElement) {
  form.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
  const status = form.querySelector<HTMLElement>(".form-status");
  if (status) {
    status.textContent = "";
    status.className = "form-status";
  }
}

function validate(form: HTMLFormElement, data: Record<string, string>): [string, string] | null {
  if (!EMAIL_RE.test(data.email ?? "")) return ["Please enter a valid email address.", "email"];
  if (form.dataset.kind === "contact" && (data.message ?? "").trim().length < 10)
    return ["Please write a message of at least 10 characters.", "message"];
  return null;
}

const SUCCESS: Record<string, Record<string, [string, string]>> = {
  waitlist: {
    joined: ["You're on the list.", "We'll email you once when early access opens. Thank you for being early."],
    already: ["You're already on the list.", "No need to sign up twice. We'll be in touch when early access opens."],
  },
  contact: {
    received: ["Message received.", "Thank you for writing. We read every message and will reply if needed."],
  },
};

export function initForms() {
  const forms = document.querySelectorAll<HTMLFormElement>("form.js-form");
  forms.forEach((form) => {
    const kind = form.dataset.kind ?? "waitlist";
    form.addEventListener("input", (e) => {
      const el = e.target as HTMLInputElement;
      el.removeAttribute("aria-invalid");
      // the waitlist button wakes up once the address looks complete
      const row = el.closest(".inline-row");
      if (row) row.classList.toggle("is-valid", EMAIL_RE.test(el.value.trim()));
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearErrors(form);
      const data = Object.fromEntries(
        Array.from(new FormData(form).entries()).map(([k, v]) => [k, String(v).trim()]),
      ) as Record<string, string>;
      const problem = validate(form, data);
      if (problem) return setError(form, problem[0], problem[1]);

      const button = form.querySelector<HTMLButtonElement>("button[type=submit]");
      button?.setAttribute("aria-busy", "true");
      if (button) button.disabled = true;
      try {
        const res = await fetch(form.action, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(data),
        });
        const json = (await res.json().catch(() => ({ ok: false }))) as ApiResponse;
        if (res.ok && json.ok) {
          const [title, body] = SUCCESS[kind]?.[json.status ?? ""] ?? Object.values(SUCCESS[kind] ?? {})[0] ?? ["Done.", ""];
          showSuccess(form, title, body);
        } else if (res.status === 429) {
          setError(form, "Too many attempts. Please wait a minute and try again.");
        } else {
          setError(form, json.message ?? "Something went wrong. Please try again.", json.field);
        }
      } catch {
        setError(form, "Network error. Check your connection and try again.");
      } finally {
        button?.removeAttribute("aria-busy");
        if (button) button.disabled = false;
      }
    });
  });

}
