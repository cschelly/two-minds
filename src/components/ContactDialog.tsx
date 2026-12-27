"use client";

import { useRef } from "react";
import { CONTACT_FORM_URL } from "@/lib/config";

/** A small "Contact" button that opens a form posting to Formspree (in a new tab, so a debate on screen isn't lost). */
export default function ContactDialog({ variant = "button" }: { variant?: "button" | "link" }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button className={variant === "link" ? "linklike" : "contactBtn"} onClick={() => ref.current?.showModal()}>
        {variant === "link" ? "Contact" : "✉ Contact"}
      </button>
      <dialog ref={ref} className="contact" aria-labelledby="contact-h" onClick={(e) => e.target === ref.current && ref.current?.close()}>
        <form
          action={CONTACT_FORM_URL}
          method="POST"
          target="_blank"
          onSubmit={() => setTimeout(() => ref.current?.close(), 0)}
        >
          <h2 id="contact-h">Contact</h2>
          <p className="hint">Questions, feedback or ideas? Send a note. Please don&apos;t include API keys.</p>
          <label className="field">
            <span>Your name (optional)</span>
            <input name="name" autoComplete="name" maxLength={200} />
          </label>
          <label className="field">
            <span>Your email</span>
            <input name="email" type="email" required autoComplete="email" maxLength={320} />
          </label>
          <label className="field">
            <span>Message</span>
            <textarea name="message" required rows={5} maxLength={5000} />
          </label>
          <input type="hidden" name="_subject" value="Two Minds: contact form" />
          {/* Spam honeypot: real people never fill this in. */}
          <input type="text" name="_gotcha" tabIndex={-1} autoComplete="off" className="honeypot" aria-hidden="true" />
          <div className="row">
            <button type="submit" className="primary">
              Send
            </button>
            <button type="button" onClick={() => ref.current?.close()}>
              Cancel
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
