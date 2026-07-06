# Supabase Integration Notes

The Express backend now supports optional Supabase persistence for inbound SMS and Messenger messages.

It still keeps the current in-memory dashboard behavior, so the server can run before Supabase is configured.

## Env

Create `server/.env` from `server/.env.example`.

Use the Supabase `service_role` key only in this Express server. Do not use it in Vite, React, Flutter, or any browser/client app.

## Target Tables

The backend follows the citizen form flow:

1. Upsert into `tb_complainant` using `contact_number`.
2. Insert into `tb_ticket` using the returned `complainant_id`.
3. Return the generated `reference_number`.

Expected columns:

```text
tb_complainant:
first_name
last_name
address
contact_number

tb_ticket:
issue_description
location_description
location_barangay
is_anonymous
status
complainant_id
```

## SMS Format

Users should send:

```text
REPORT
Name: Juan Dela Cruz
Address: 123 JP Rizal St
Barangay: Biga I
Location: Blue house near store
Issue: Loud videoke every night
Anonymous: Yes
```

`Contact:` is optional because the SMS sender number is used as the contact number.

## Endpoints

- `POST /sms-webhook` receives SMS gateway messages.
- `POST /webhook` receives Facebook Messenger webhook messages.
- `GET /integration-status` shows whether Supabase persistence is configured.
