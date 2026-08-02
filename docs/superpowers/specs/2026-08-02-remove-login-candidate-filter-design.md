# Remove Login Candidate Filter Design

**Date:** 2026-08-02

## Goal

Stop treating a login form, login action, or password field as an automatic
reason to reject an otherwise valid comment-page candidate.

## Scope

Change candidate analysis only. A page that contains login-related UI may be
eligible when it still satisfies every remaining candidate requirement:

- no CAPTCHA;
- no blocking consent gate;
- comments are open;
- a supported comment form can be mapped;
- a website field exists, unless body-link fallback is enabled;
- existing comments are present;
- the latest comment date is parseable and no more than two years old.

The change does not log in, fill credentials, interact with login forms, alter
publishing behavior, or weaken any non-login candidate check.

## Implementation

Remove the login-related early return from `analyzeCandidate()`. Keep
`login_required` in the persisted `SkipReason` union for backward compatibility
with historical records and exported evidence; no stored-data migration is
required.

## Testing

Use the public `analyzeCandidate()` interface. Add a regression fixture that
contains both login-related UI and a fully valid comment form with recent
comments. Before the implementation change it must return `login_required`;
after the change it must return `publishable: true`.

Run the focused candidate tests, TypeScript, the complete test suite, and the
Chrome production build. Confirm the compiled build identity is internally
consistent. Do not reload Tabbit or start collection/publishing unless the user
separately requests runtime deployment.

