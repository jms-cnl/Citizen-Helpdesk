# SMS Integration Setup Checklist

## Goal

Incoming SMS should become a normal helpdesk ticket in Supabase.

Flow:

```text
Phone SMS -> Flutter SMS Gateway -> Express backend -> Supabase -> Citizen/Admin apps
                                   -> replyMessage -> Flutter sends SMS reply via SIM
```

## Required Backend Env

File:

```text
sms-integration-dashboard/server/.env
```

Required:

```env
PORT=3001
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key
PAGE_ACCESS_TOKEN=your_facebook_page_token
```

Important:

- `SUPABASE_SERVICE_ROLE_KEY` is server-only.
- Never put `SUPABASE_SERVICE_ROLE_KEY` in React, Vite, Flutter, or `.env.local`.
- Frontend apps should only use publishable/anon keys.

## Supabase Keys

Find in Supabase:

```text
Project Settings -> API Keys
```

Use:

- `Project URL` -> `SUPABASE_URL`
- `service_role` / secret key -> `SUPABASE_SERVICE_ROLE_KEY`

Frontend uses:

- `Project URL`
- `publishable` / `anon` key

## Tables Used

The backend inserts into existing tables:

```text
tb_complainant
tb_ticket
```

`tb_complainant` needs:

```text
first_name
last_name
address
contact_number
```

`tb_ticket` needs:

```text
issue_description
location_description
location_barangay
is_anonymous
status
complainant_id
reference_number
```

Same phone number updates/reuses the same complainant row.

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

Missing required fields should return `stored:false` and should not insert a ticket.

## Flutter Gateway URL

The Android app must post to:

```text
http://LAPTOP_IP:3001/sms-webhook
```

Example:

```text
http://192.168.100.38:3001/sms-webhook
```

Do not use:

```text
localhost
```

because `localhost` on the phone means the phone itself.

## Android Requirement

For local HTTP testing, Android must allow cleartext traffic.

In:

```text
sms-gateway-mobile/android/app/src/main/AndroidManifest.xml
```

Inside `<application>`, include:

```xml
android:usesCleartextTraffic="true"
```

For automatic replies, Android also needs:

```xml
<uses-permission android:name="android.permission.SEND_SMS"/>
```

Replies are sent by the gateway phone SIM/load promo, not Semaphore.

## Windows Firewall

Allow laptop port `3001`:

```cmd
netsh advfirewall firewall add rule name="Node SMS Backend 3001" dir=in action=allow protocol=TCP localport=3001
```

## Manual Test

Start backend:

```cmd
cd C:\Users\bomi\Downloads\Coding\Projects\HelpDesk\sms-integration-dashboard\server
npm.cmd run dev
```

Check from phone browser:

```text
http://LAPTOP_IP:3001/integration-status
```

Expected:

```json
{"supabaseConfigured":true}
```

Then send SMS and check:

```text
tb_complainant
tb_ticket
```

## Done Criteria

- SMS received by phone.
- Flutter posts to Express.
- Express returns `stored:true`.
- New row appears in `tb_ticket`.
- `reference_number` is generated.
- Citizen tracking can find that reference number.
