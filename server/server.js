const complaints = [];

const express = require("express");
const cors = require("cors");
const axios = require("axios");
const { createClient } = require("@supabase/supabase-js");
require("dotenv").config();

const app = express();

const VERIFY_TOKEN = "citizenhelpdesk123";
const PORT = process.env.PORT || 3001;
const COMPLAINANT_TABLE = process.env.SUPABASE_COMPLAINANT_TABLE || "tb_complainant";
const TICKET_TABLE = process.env.SUPABASE_TICKET_TABLE || "tb_ticket";

const SMS_FORMAT =
  "REPORT\n" +
  "Name: Juan Dela Cruz\n" +
  "Address: 123 JP Rizal St\n" +
  "Barangay: Biga I\n" +
  "Location: Blue house near store\n" +
  "Issue: Loud videoke every night\n" +
  "Anonymous: Yes";

const supabase =
  process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
    ? createClient(
        process.env.SUPABASE_URL,
        process.env.SUPABASE_SERVICE_ROLE_KEY,
        {
          auth: {
            persistSession: false,
          },
        }
      )
    : null;

app.use(cors());
app.use(express.json());

function normalizePhoneNumber(value) {
  const digits = String(value || "").replace(/\D/g, "");

  if (digits.startsWith("63") && digits.length === 12) {
    return `0${digits.slice(2)}`;
  }

  return digits;
}

function splitFullName(fullName) {
  const parts = String(fullName || "").trim().split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return {
      first_name: "",
      last_name: "",
    };
  }

  return {
    first_name: parts[0],
    last_name: parts.slice(1).join(" ") || "Unknown",
  };
}

function parseLabeledMessage(message) {
  const fields = {};

  for (const line of String(message || "").split(/\r?\n/)) {
    const match = line.match(/^\s*([a-z ]+)\s*:\s*(.+?)\s*$/i);
    if (!match) continue;

    const key = match[1].trim().toLowerCase().replace(/\s+/g, "_");
    fields[key] = match[2].trim();
  }

  return fields;
}

function parseSmsComplaint({ sender, message }) {
  const fields = parseLabeledMessage(message);
  const name = fields.name || fields.full_name;
  const issue = fields.issue || fields.complaint || fields.report;
  const location = fields.location || fields.location_description;
  const barangay = fields.barangay || fields.location_barangay;
  const contactNumber = normalizePhoneNumber(fields.contact || fields.phone || sender);
  const { first_name, last_name } = splitFullName(name);
  const isAnonymous = /^(yes|y|true|oo)$/i.test(fields.anonymous || "yes");

  const missing = [];
  if (!first_name) missing.push("Name");
  if (!fields.address) missing.push("Address");
  if (!contactNumber) missing.push("Contact");
  if (!barangay) missing.push("Barangay");
  if (!location) missing.push("Location");
  if (!issue) missing.push("Issue");

  return {
    missing,
    complainant: {
      first_name,
      last_name,
      address: fields.address || "",
      contact_number: contactNumber,
    },
    ticket: {
      issue_description: issue || "",
      location_description: location || "",
      location_barangay: barangay || "",
      is_anonymous: isAnonymous,
      status: "pending",
    },
  };
}

async function createTicketFromSms({ sender, message }) {
  const parsed = parseSmsComplaint({ sender, message });

  if (parsed.missing.length > 0) {
    return {
      stored: false,
      invalidFormat: true,
      missing: parsed.missing,
      expectedFormat: SMS_FORMAT,
    };
  }

  if (!supabase) {
    return {
      stored: false,
      reason: "Supabase env is not configured.",
    };
  }

  const { data: complainant, error: complainantError } = await supabase
    .from(COMPLAINANT_TABLE)
    .upsert(parsed.complainant, {
      onConflict: "contact_number",
    })
    .select()
    .single();

  if (complainantError) {
    throw complainantError;
  }

  const { data: ticket, error: ticketError } = await supabase
    .from(TICKET_TABLE)
    .insert({
      ...parsed.ticket,
      complainant_id: complainant.id,
    })
    .select()
    .single();

  if (ticketError) {
    throw ticketError;
  }

  return {
    stored: true,
    complainant,
    ticket,
    referenceNumber: ticket.reference_number,
  };
}

function addLocalComplaint({ source, sender, message, stored, error }) {
  complaints.push({
    source,
    sender,
    message,
    stored,
    error,
    time: new Date().toLocaleTimeString(),
  });
}

/* ===========================
   Gateway Status
=========================== */

const gatewayStatus = {
  id: "CitizenGateway01",
  status: "offline",
  lastHeartbeat: null,

  // Feature 3
  queueCount: 0,

  // Feature 4
  smsReceived: 0,
  successfulUploads: 0,
  failedUploads: 0,
  lastSmsReceived: "",
};

setInterval(() => {
  if (!gatewayStatus.lastHeartbeat) return;

  const elapsed =
    Date.now() - new Date(gatewayStatus.lastHeartbeat).getTime();

  if (elapsed > 70000) {
    gatewayStatus.status = "offline";
  }
}, 10000);

/* ===========================
   Home
=========================== */

app.get("/", (req, res) => {
  res.send("Messenger Backend is running!");
});

/* ===========================
   Webhook Verification
=========================== */

app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    console.log("Webhook verified!");
    return res.status(200).send(challenge);
  }

  return res.sendStatus(403);
});

/* ===========================
   Receive Messenger
=========================== */

app.post("/webhook", async (req, res) => {
  const body = req.body;

  if (body.object === "page") {
    for (const entry of body.entry) {
      const events = entry.messaging || [];

      for (const event of events) {
        if (event.message && event.message.text) {
          const senderId = event.sender.id;
          const messageText = event.message.text;

          const localComplaint = {
            source: "Messenger",
            sender: senderId,
            message: messageText,
          };

          try {
            const result = await createTicketFromSms({
              sender: senderId,
              message: messageText,
            });
            addLocalComplaint({
              ...localComplaint,
              stored: result.stored,
            });
          } catch (err) {
            console.error("Supabase insert failed:", err.message);
            addLocalComplaint({
              ...localComplaint,
              stored: false,
              error: err.message,
            });
          }

          console.log("==============================");
          console.log("Messenger Message");
          console.log(senderId);
          console.log(messageText);
          console.log("==============================");

          try {
            await axios.post(
              `https://graph.facebook.com/v23.0/me/messages?access_token=${process.env.PAGE_ACCESS_TOKEN}`,
              {
                recipient: { id: senderId },
                message: {
              text: "Thank you! Your complaint has been received by the Citizen Helpdesk.",
                },
              }
            );
          } catch (err) {
            console.error(err.response?.data || err.message);
          }
        }
      }
    }

    return res.sendStatus(200);
  }

  res.sendStatus(404);
});

/* ===========================
   Receive SMS
=========================== */

app.post("/sms-webhook", async (req, res) => {
  const { channel, sender, message } = req.body;
  const source = channel || "SMS";

  if (!sender || !message) {
    return res.status(400).json({
      success: false,
      error: "sender and message are required.",
    });
  }

  let persistence = {
    stored: false,
    reason: "Not attempted.",
  };

  try {
    persistence = await createTicketFromSms({
      sender,
      message,
    });
  } catch (err) {
    console.error("Supabase insert failed:", err.message);
    persistence = {
      stored: false,
      error: err.message,
    };
  }

  addLocalComplaint({
    source,
    sender,
    message,
    stored: persistence.stored,
    error: persistence.error || persistence.reason,
  });

  console.log("==============================");
  console.log("SMS RECEIVED");
  console.log(sender);
  console.log(message);
  console.log("==============================");

  res.json({
    success: true,
    stored: persistence.stored,
    referenceNumber: persistence.referenceNumber,
    missing: persistence.missing,
    expectedFormat: persistence.expectedFormat,
    reason: persistence.reason,
    error: persistence.error,
  });
});

/* ===========================
   Heartbeat
=========================== */

app.post("/heartbeat", (req, res) => {

  const {
    gatewayId,
    status,
    queueCount,
    smsReceived,
    successfulUploads,
    failedUploads,
    lastSmsReceived,
  } = req.body;

  gatewayStatus.id = gatewayId || gatewayStatus.id;
  gatewayStatus.status = status || "online";
  gatewayStatus.lastHeartbeat = new Date().toISOString();

  // Feature 3
  gatewayStatus.queueCount = queueCount ?? 0;

  // Feature 4
  gatewayStatus.smsReceived = smsReceived ?? 0;
  gatewayStatus.successfulUploads = successfulUploads ?? 0;
  gatewayStatus.failedUploads = failedUploads ?? 0;
  gatewayStatus.lastSmsReceived = lastSmsReceived ?? "";

  console.log(
    `[Heartbeat] ${gatewayStatus.lastHeartbeat}`
  );

  res.json({
    success: true,
  });

});

/* ===========================
   Gateway Status
=========================== */

app.get("/gateway-status", (req, res) => {
  res.json(gatewayStatus);
});

/* ===========================
   Complaints
=========================== */

app.get("/complaints", (req, res) => {
  res.json(complaints);
});

app.get("/integration-status", (req, res) => {
  res.json({
    supabaseConfigured: Boolean(supabase),
    complainantTable: COMPLAINANT_TABLE,
    ticketTable: TICKET_TABLE,
  });
});

/* ===========================
   Send SMS
=========================== */

app.post("/send-sms", async (req, res) => {
  try {
    const { phone, message } = req.body;

    const response = await axios.post(
      "https://api.semaphore.co/api/v4/messages",
      {
        apikey: process.env.SEMAPHORE_API_KEY,
        number: phone,
        message,
      }
    );

    res.json(response.data);
  } catch (error) {
    console.error(error.response?.data || error.message);

    res.status(500).json({
      error: "Failed to send SMS.",
    });
  }
});

/* ===========================
   Start Server
=========================== */

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(
    supabase
      ? `Supabase persistence enabled: ${COMPLAINANT_TABLE}, ${TICKET_TABLE}`
      : "Supabase persistence disabled: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY"
  );
});
