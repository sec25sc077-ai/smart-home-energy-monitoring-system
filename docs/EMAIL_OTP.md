# Email OTP configuration and reliability guide

Email OTP is used for:

- resident registration verification (`/auth/verify-otp`),
- host sign-in second factor (`/auth/host/login` → `/auth/host/verify-otp`),
- password reset for both residents and the host (`/auth/forgot-password` → `/auth/reset-password`).

## How the OTP flow works (backend)

- Codes are generated with `secrets.randbelow`, six digits, never a fixed value.
- Only an HMAC-SHA256 hash is stored (keyed with `SECRET_KEY`), together with the
  purpose, expiry, attempt counter and `invalidated_at`. Plain codes never touch
  the database or frontend storage.
- Policy: 5-minute expiry, maximum 5 wrong attempts, 60-second resend cooldown,
  previous code invalidated whenever a new one is issued, per-IP and per-email
  rate limits on register / verify / resend / forgot / reset.
- An expired, used, invalidated or over-attempted code can never authenticate a user.
- Issuing a new code invalidates older codes for the same purpose in one
  transaction.
- Every send records the true delivery outcome (`sent`, `failed`, `dev_logged`).
  If delivery fails, the account stays unverified, the API returns
  `delivery: "failed"` with a safe error reason, the UI shows the error and a
  **Resend code** button, and the user is not redirected to any dashboard.
- OTP pages show: "Your verification code has been sent to your registered email
  address." (or a clear failure message).

## Supported providers

Set `EMAIL_PROVIDER` and the provider credentials on the **backend** host. The
sender address (`EMAIL_FROM`) must be verified with the provider (a verified
domain is much more reliable than a sandbox sender).

| Provider | Variables | Notes |
|---|---|---|
| Resend (recommended) | `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` | HTTP API on port 443; works on Render. Verify your domain in Resend and use an address on it. |
| SendGrid | `EMAIL_PROVIDER=sendgrid`, `SENDGRID_API_KEY`, `EMAIL_FROM` | Sender must be a verified Single Sender or domain. |
| Brevo | `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY`, `EMAIL_FROM` | Sender must be an activated transactional sender. |
| SMTP2GO | `EMAIL_PROVIDER=smtp2go`, `SMTP2GO_API_KEY`, `EMAIL_FROM` | Sender must be verified. |
| Mailjet | `EMAIL_PROVIDER=mailjet`, `MAILJET_API_KEY`, `MAILJET_API_SECRET`, `EMAIL_FROM` | Sender must be validated. |
| SMTP | `EMAIL_PROVIDER=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`, optional `SMTP_SSL` / `SMTP_STARTTLS` | Use for Gmail app passwords, Mailtrap, MailHog (local). Many hosts block outbound SMTP ports — prefer an HTTP provider on Render. |

Optional: `EMAIL_FROM_NAME` (default `WattWise Smart Energy`).

After changing environment variables, **restart/redeploy the backend**. Check
`GET /health` → `email.configured` must be `true` and `email.provider` must name
your provider. The host console (Overview → System health and Settings →
Security configuration) shows the same flags.

## Development email testing mode

When **no** email provider is configured **and** `ENVIRONMENT != production`:

- delivery status is `dev_logged`,
- the code is written to the backend log,
- the API returns `dev_code` and the OTP page shows it in a clearly marked
  **"Development email testing mode"** box.

This mode is disabled automatically when any provider is configured and is
**never** available when `ENVIRONMENT=production`. In production with no provider,
every OTP send is recorded as `failed` and login/registration verification cannot
proceed — a deliberate fail-closed behaviour.

## Testing real delivery

1. Configure provider variables on the backend, restart, confirm `/health`.
2. Open the deployed frontend → **Register** with a real inbox you control.
3. Confirm the email arrives (check spam/transactional logs at the provider).
4. Enter the code → account verifies → sign in.
5. Wrong code ×5 → code locked ("too many incorrect attempts"), request a new code.
6. Wait 5 minutes → old code rejected as expired.
7. Click **Resend code** before 60 s → blocked with countdown; after 60 s → new
   code sent and old code rejected.
8. Temporarily set an invalid API key → delivery fails; the UI shows a failure
   message, the account stays unverified, and Resend is offered.
9. Host login: use `HOST_EMAIL` + `HOST_PASSWORD`, then the emailed host code.

> Only claim production OTP delivery works after performing these steps against
> the deployed backend with your own provider account.

## Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| `delivery: "failed"` with provider 401/403 | Wrong or revoked API key |
| Provider 403 "domain not verified" / "sender not verified" | Verify `EMAIL_FROM` or its domain at the provider |
| `failed` with timeout / connection error | Outbound network blocked; switch to an HTTP provider (Resend/SendGrid/Brevo/SMTP2GO/Mailjet) |
| Emails land in spam | Verify SPF/DKIM for your domain at the provider; use a real domain sender |
| Host receives no OTP | `HOST_EMAIL` must match the configured owner email (server env). Host credentials/OTP are never shown unless development email testing mode applies. |
| User says code never arrived | Check `otp_verifications.delivery_status` and the provider's delivery logs; ask them to check spam and resend after cooldown |
| Rate limited (429) | Wait for the cooldown/rate window; limits are intentional |
