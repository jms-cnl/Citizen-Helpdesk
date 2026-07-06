# Local Run Guide

Use this before pushing changes.

## 1. Check Secrets Are Ignored

Do not commit these files:

```text
sms-integration-dashboard/server/.env
silang_pio-main/.env.local
silang_pio-main/apps/admin/.env.local
silang_pio-main/apps/citizen/.env.local
```

Before committing:

```cmd
git status
```

If any `.env` or `.env.local` appears, do not commit it.

## 2. Start Express SMS Backend

```cmd
cd C:\Users\bomi\Downloads\Coding\Projects\HelpDesk\sms-integration-dashboard\server
npm.cmd run dev
```

Keep this terminal open.

Check from laptop:

```text
http://localhost:3001/integration-status
```

Check from phone:

```text
http://YOUR_LAPTOP_IP:3001/integration-status
```

Expected:

```json
{"supabaseConfigured":true}
```

## 3. Run Flutter SMS Gateway

```cmd
cd C:\Users\bomi\Downloads\Coding\Projects\HelpDesk\sms-gateway-mobile
flutter run
```

Phone requirements:

- USB debugging enabled
- SMS permission allowed
- Notification permission allowed
- Same Wi-Fi as laptop

Backend URL in Android code should be:

```text
http://YOUR_LAPTOP_IP:3001/sms-webhook
```

## 4. Send Manual SMS

Send this to the gateway phone:

```text
REPORT
Name: Juan Dela Cruz
Address: 123 JP Rizal St
Barangay: Biga I
Location: Blue house near store
Issue: Manual SMS test
Anonymous: Yes
```

Expected Flutter log:

```text
SMS uploaded successfully
```

## 5. Check Supabase

Open Supabase tables:

```text
tb_complainant
tb_ticket
```

Confirm:

- complainant row exists
- ticket row exists
- ticket has `reference_number`
- ticket links to correct `complainant_id`

## 6. Run Citizen App

```cmd
cd C:\Users\bomi\Downloads\Coding\Projects\HelpDesk\silang_pio-main
npm.cmd run dev:citizen
```

Open the URL Vite shows.

Use an SMS-generated reference number to test tracking.

## 7. Run Admin App

```cmd
cd C:\Users\bomi\Downloads\Coding\Projects\HelpDesk\silang_pio-main
npm.cmd run dev:admin
```

Open:

```text
http://localhost:3000/auth
```

## 8. Useful Fixes

If phone cannot reach backend, allow firewall:

```cmd
netsh advfirewall firewall add rule name="Node SMS Backend 3001" dir=in action=allow protocol=TCP localport=3001
```

If Android blocks HTTP, check:

```text
sms-gateway-mobile/android/app/src/main/AndroidManifest.xml
```

Inside `<application>`:

```xml
android:usesCleartextTraffic="true"
```

## 9. Before Push

Run:

```cmd
git status
```

Review changed files.

Do not push:

```text
.env
.env.local
node_modules
build
android/build
```
