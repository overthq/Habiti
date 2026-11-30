---
name: e2e
description: Write, run or debug end-to-end tests (Playwright for the consumer web app, Maestro for the dashboard), or drive a running app to check a change.
---

# End-to-end tests

Suites run against the e2e stack: the API, fakes, web and dashboard Metro, on the `habiti_e2e` database and Redis DB 1. The root `.env.e2e` configures it, with machine-specific overrides in `.env.e2e.local`. `bun stack --e2e` runs it in Rex; read a service with `rex capture -s "Habiti E2E" -w api --trim`. After a schema change, run `bun run --cwd api db:migrate:e2e`.

## State

Each test builds fresh rows with a **scenario** from `scenarios` in `api/src/test/factories.ts`, then acts and asserts through the UI. Tests share one database, which is never wiped, and run in parallel, so they never depend on each other.

- Needs state no scenario gives? Add a scenario there, built from the factory functions, so money moves through the ledger. Add any new key to `Scenario` in `apps/web/e2e/fixtures.ts`.
- A shopper with a saved card checks out with it by default: use `shopperWithCart` to pay with a new card and `shopperWithCards` for saved ones.
- Playwright: `scenario('name')`, `verificationCode(email)` and `signIn` from `apps/web/e2e/fixtures.ts`.
- Maestro: put `# scenario: name` on a flow's first line. `apps/dashboard/e2e/run.ts` passes the result as variables: `merchant.email` → `${MERCHANT_EMAIL}`, `products[0].name` → `${PRODUCTS_0_NAME}`. It also serves sign-in codes, so run flows through it, not bare `maestro test`.
- `bun run --cwd api e2e scenario <name>` and `e2e otp <email>` do the same from a shell.

The fakes (`api/src/test/fakes.ts`) pay new cards on a hosted checkout page (a popup on web) with a Pay button, and decline saved cards whose code contains `decline`.

## Locators

Target what a person perceives: role and accessible name on web (`getByRole`, `getByLabel`), visible or accessibility text in Maestro. When an element has no good name, give it one in the app (`aria-label`, `accessibilityLabel`, a labelled `<section>` or `<li>`) rather than reaching for a test ID. That fixes the screen reader experience at the same time.

To see what is on screen:

- Web: `await page.locator('body').ariaSnapshot()` in a scratch script, or the `error-context.md` Playwright writes on failure.
- Dashboard: `maestro hierarchy`, filtered to `accessibilityText`, `text` and `hintText`.

## Dashboard gotchas

- Maestro text matching is a case-insensitive full-string regex. `tapOn: Confirm details` also matches a "Confirm Details" title: disambiguate with `below:` or `index:`. Rows read as their merged text, e.g. `Ada Obi, Pending · 1m ago, ₦25,000.00`, so match with `.*`.
- Launch through `subflows/launch.yaml`. Its `__expo_disable_*` link params hide the dev client's onboarding, its floating tools button (which covers header buttons such as Save) and the dev menu.
- Native alerts do not appear in `maestro hierarchy`, but `tapOn` reaches their buttons.
- A field under the keyboard: tap the keyboard toolbar's `Next`. `hideKeyboard` fails on these inputs.
- The system photo picker runs out of process. `addMedia` puts the newest photo in the first cell; tap it by `point`.
- Wait for transitions with `extendedWaitUntil` or `waitForAnimationToEnd` before tapping, or add `retryTapIfNoChange`.
- Saving app code fast-refreshes the app back to its first tab.
- `console.log` from the app does not reach the Metro tab. Assert on the screen, or read the API's logs.
- Native code changed? Rebuild the dev client with `bun run --cwd apps/dashboard e2e:build`.

## Running and debugging

- One web spec: `cd apps/web && bunx playwright test e2e/cart.spec.ts`. Flakiness: add `--repeat-each=3`.
- One dashboard flow: `bun run --cwd apps/dashboard e2e <word in file name>`.
- Failures leave traces, screenshots and Maestro logs in `.e2e-artifacts/`.
- A failure is a finding until shown otherwise. Read the screenshot and the API logs (`rex capture -s "Habiti E2E" -w api`) before changing the test. Fix app bugs in the app, then keep the test strict.
