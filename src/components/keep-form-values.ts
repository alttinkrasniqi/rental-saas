"use client";

import { startTransition, type FormEvent } from "react";

/**
 * Keeps what the user typed when a form's action finishes (FND-05, React 19).
 *
 * React 19 clears an uncontrolled form after its `action` completes — also
 * when the action returned a validation error, which would wipe a half-filled
 * rental, car or client form on a phone. React 18 never did that.
 *
 * Usage (keep `action` too, so the form still works before JS has loaded):
 *
 *   <form action={formAction} onSubmit={keepValues(formAction)}>
 *
 * How it works: we cancel the native submit and dispatch the same action in a
 * transition ourselves. React then still shows the pending state to
 * `useFormStatus` (SubmitButton spinners keep working) but does not reset the
 * form, because it no longer runs the action itself.
 */
export function keepValues(action: (formData: FormData) => unknown) {
  return (e: FormEvent<HTMLFormElement>) => {
    if (e.defaultPrevented) return; // e.g. a confirm() already cancelled it
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const formData = new FormData(e.currentTarget, submitter);
    // Async so a plain Server Action keeps the transition (and the spinner)
    // pending until it settles; useActionState's dispatch returns immediately.
    startTransition(async () => {
      await action(formData);
    });
  };
}
