/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    /**
     * The parsed body of a form post, read once by the middleware. Pages must
     * use this instead of `Astro.request.formData()` — the body can only be
     * read once, and the middleware has already read it to check the CSRF
     * token.
     */
    form: FormData | null;
  }
}
