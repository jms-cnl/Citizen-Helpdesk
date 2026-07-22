const { inferTags } = require("./keywordMatcher");
const { TAG_TO_TYPE } = require("./tagTypeMap");

const { determineDepartment } = require("./department_routing");

const complaints = [];
const OUTBOUND_JOB_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes
const crypto = require("crypto");

const express = require("express");
const cors = require("cors");
const axios = require("axios");
const fs = require("fs");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
require("dotenv").config();

const app = express();

const VERIFY_TOKEN = "citizenhelpdesk123";
const PORT = process.env.PORT || 3001;
const COMPLAINANT_TABLE = process.env.SUPABASE_COMPLAINANT_TABLE || "tb_complainant";
const TICKET_TABLE = process.env.SUPABASE_TICKET_TABLE || "tb_ticket";
const TICKET_VIEW = process.env.SUPABASE_TICKET_VIEW || "vw_ticket";
const STATUS_WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || "";
const GATEWAY_API_KEY = process.env.GATEWAY_API_KEY || "";
const OUTBOUND_QUEUE_FILE =
  process.env.OUTBOUND_QUEUE_FILE ||
  path.join(__dirname, "data", "outbound-sms-queue.json");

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

function ensureQueueFile() {
  const dir = path.dirname(OUTBOUND_QUEUE_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(OUTBOUND_QUEUE_FILE)) fs.writeFileSync(OUTBOUND_QUEUE_FILE, "[]");
}

function readOutboundQueue() {
  ensureQueueFile();
  return JSON.parse(fs.readFileSync(OUTBOUND_QUEUE_FILE, "utf8"));
}

function getEligibleJobs(queue, gatewayCode) {
  return queue.filter(
    (job) =>
      (job.state === "pending" || job.state === "failed") &&
      (!job.assignedGateway ||
        job.assignedGateway === gatewayCode)
  );
}

function writeOutboundQueue(queue) {
  ensureQueueFile();
  fs.writeFileSync(OUTBOUND_QUEUE_FILE, JSON.stringify(queue, null, 2));
}

function makeId(prefix = "sms") {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function requireSecret(req, res, secret, headerName) {
  if (!secret) return true;
  const received = req.get(headerName);
  if (received === secret) return true;
  res.status(401).json({ success: false, error: "Unauthorized." });
  return false;
}

async function authenticateGateway(req) {
  const apiKey = req.get("x-gateway-api-key");

  if (!apiKey) {
    return {
      authenticated: false,
      reason: "Missing gateway API key.",
    };
  }

  // Backward compatibility
  if (GATEWAY_API_KEY && apiKey === GATEWAY_API_KEY) {
    console.log("[Gateway Auth] Legacy key");

    return {
      authenticated: true,
      compatibilityMode: true,
      gateway: {
        gateway_code: "CitizenGateway01",
      },
    };
  }

  if (!supabase) {
    return {
      authenticated: false,
      reason: "Supabase is not configured.",
    };
  }

  const { data: credential, error } = await supabase
    .from("tb_sms_gateway_credential")
    .select(`
      gateway_id,
      credential_hash,
      tb_sms_gateway (
        gateway_code,
        role,
        is_enabled,
        is_paused,
        approval_state
      )
    `)
    .eq("credential_hash", apiKey)
    .eq("state", "active")
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!credential) {
    return {
      authenticated: false,
      reason: "Invalid gateway API key.",
    };
  }

  const gateway = credential.tb_sms_gateway;

  console.log("[Gateway Auth] Code:", gateway.gateway_code);
  console.log("[Gateway Auth] Enabled:", gateway.is_enabled);
  console.log("[Gateway Auth] Approval:", gateway.approval_state);
  console.log("[Gateway Auth] API Key:", apiKey);

  if (!gateway?.is_enabled) {
    return {
      authenticated: false,
      reason: "Gateway is disabled.",
    };
  }

  return {
    authenticated: true,
    compatibilityMode: false,
    gateway,
  };
}

function isMissingSmsSchemaError(error) {
  const message = String(error?.message || "");
  return (
    error?.code === "PGRST205" ||
    error?.code === "42P01" ||
    message.includes("Could not find the table") ||
    message.includes("does not exist") ||
    message.includes("schema cache")
  );
}

function toGatewayOperationalState(status) {
  const normalized = String(status || "online").toLowerCase();
  const allowedStates = new Set([
    "online",
    "offline",
    "degraded",
    "rate_limited",
    "cooldown",
    "paused",
    "disabled",
  ]);

  return allowedStates.has(normalized) ? normalized : "online";
}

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

function isHelpMessage(message) {
  return /^(help|format|template|paano|how)$/i.test(String(message || "").trim());
}

function buildFormatReply() {
  return (
    "Citizen Helpdesk SMS format:\n" +
    "REPORT\n" +
    "Name: Juan Dela Cruz\n" +
    "Address: 123 JP Rizal St\n" +
    "Barangay: Biga I\n" +
    "Location: Blue house near store\n" +
    "Issue: Loud videoke every night\n" +
    "Anonymous: Yes"
  );
}

function buildSuccessReply(referenceNumber) {
  return `Your report was received. Reference number: ${referenceNumber}. Use this to track your report. Thank you.`;
}

function buildInvalidFormatReply(missing) {
  return `Your report was not submitted. Missing: ${missing.join(", ")}. Reply HELP for the correct format.`;
}

function buildFailureReply() {
  return "Your report could not be submitted right now. Please try again later or contact the helpdesk directly.";
}

function buildStatusReply({ status, referenceNumber, departmentName }) {
  const ref = referenceNumber || "your complaint";

  switch (status) {
    case "pending":
      return `Citizen Helpdesk: Your complaint ${ref} has been received and is currently pending review.`;

    case "forwarded":
      return departmentName
        ? `Citizen Helpdesk: Your complaint ${ref} has been forwarded to ${departmentName}.`
        : `Citizen Helpdesk: Your complaint ${ref} has been forwarded to the appropriate department.`;

    case "accepted":
      return `Citizen Helpdesk: Your complaint ${ref} has been accepted by the assigned department and is now being processed.`;

    case "bounced":
      return `Citizen Helpdesk: Your complaint ${ref} has been returned for reassignment or further review.`;

    case "confirmation":
      return (
        `Citizen Helpdesk\n\n` +
        `A resolution has been proposed for complaint ${ref}.\n\n` +
        `Please visit the Citizen Helpdesk portal to review the proposed resolution.\n\n` +
        `Reference Number: ${ref}\n\n` +
        `Portal: http://192.168.100.19:3002/home`
      );

    case "reopened":
      return `Citizen Helpdesk: Your complaint ${ref} has been reopened. Please review the latest update in the Citizen Helpdesk portal.`;

    case "resolved":
      return `Citizen Helpdesk: Your complaint ${ref} has been marked as resolved.`;

    default:
      return `Citizen Helpdesk: Your complaint ${ref} status was updated to ${status}.`;
  }
}

function buildActivityReply({
  referenceNumber,
  description,
}) {
  const ref = referenceNumber || "your complaint";

  return (
    `Citizen Helpdesk\n\n` +
    `Update for complaint ${ref}\n\n` +
    `${description}`
  );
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
  const normalizedSender = normalizePhoneNumber(sender);

  const { data: blacklisted } = await supabase
    .from("tb_sms_blacklist")
    .select("id")
    .eq("phone_number", normalizedSender)
    .eq("is_active", true)
    .maybeSingle();

  if (blacklisted) {
    return {
      stored: false,
      reason: "This phone number is blocked from submitting reports.",
      blacklisted: true,
    };
  }
  console.log("[Blacklist] Checking:", normalizedSender);
  console.log("[Blacklist] Result:", blacklisted);

  const tagIds = inferTags(parsed.ticket.issue_description);
  const typeId = TAG_TO_TYPE[tagIds[0]] ?? 15;

  console.log({
    tagIds,
    typeId,
  });

  const routing = await determineDepartment(
    supabase,
    typeId,
    parsed.ticket.issue_description
  );

  const payload = {
    ...parsed.complainant,
    ...parsed.ticket,

    type_id: typeId,
    department_id: routing.winningDept,
    tag_ids: tagIds,

    status: routing.winningDept ? "forwarded" : "pending",
    routing_score: routing.highestScore,
    routing_confidence: Number(routing.confidence),
  };

  console.log("=== ROUTING DEBUG ===");
  console.log({
    tagIds: routing.tagIds,
    winningDept: routing.winningDept,
    highestScore: routing.highestScore,
    confidence: routing.confidence,
  });
  console.log(payload);

  console.log("Payload type_id:", payload.type_id);

  const { data, error } = await supabase.rpc("complaint_create", {
    payload,
  });

  if (error) {
    throw error;
  }

  const rpcResult = Array.isArray(data) ? data[0] : data;

  return {
    stored: true,
    result: rpcResult,
    ticketId: rpcResult?.id,
    referenceNumber: rpcResult?.reference_number,
  };
}

async function getTicketForNotification(ticketId) {
  if (!supabase) throw new Error("Supabase env is not configured.");

  const { data: ticket, error: ticketError } = await supabase
    .from(TICKET_VIEW)
    .select("id, reference_number, status, complainant_id, department_name")
    .eq("id", ticketId)
    .maybeSingle();

  if (ticketError) throw ticketError;
  if (!ticket) return null;

  const { data: complainant, error: complainantError } = await supabase
    .from(COMPLAINANT_TABLE)
    .select("contact_number")
    .eq("id", ticket.complainant_id)
    .maybeSingle();

  if (complainantError) throw complainantError;

  return {
    ...ticket,
    complainant_contact_number: complainant?.contact_number || null,
  };
}

function createOutboundSmsJob({
  ticketId,
  referenceNumber,
  phone,
  message,
  status,
  eventKey,
}) {
  const queue = readOutboundQueue();
  const existing = queue.find((job) => job.eventKey === eventKey);

  if (existing) {
    return { created: false, job: existing };
  }

  const job = {
    id: makeId("outbound"),
    eventKey,
    ticketId,
    referenceNumber,
    phone,
    message,
    status,
    state: "pending",
    attempts: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    assignedGateway: null,
    assignedAt: null,
  };

  queue.push(job);
  console.log("[Latency] Outbound job created");
  writeOutboundQueue(queue);

  return { created: true, job };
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

async function persistGatewayHeartbeat({
  gatewayId,
  status,
  queueCount,
  smsReceived,
  successfulUploads,
  failedUploads,
  lastSmsReceived,
  device,
  androidVersion,
  sdkInt,
  batteryLevel,
  isCharging,
  internetConnected,
  networkType,
  simProvider,
  signalStrength,
  appVersion,
  uptimeSeconds,
}) {
  if (!supabase) {
    return {
      persisted: false,
      reason: "Supabase env is not configured.",
    };
  }

  const gatewayCode = gatewayId || gatewayStatus.id || "CitizenGateway01";
  const operationalState = toGatewayOperationalState(status);
  const now = new Date().toISOString();
  const metadata = {
    smsReceived: smsReceived ?? 0,
    successfulUploads: successfulUploads ?? 0,
    failedUploads: failedUploads ?? 0,
    lastSmsReceived: lastSmsReceived ?? "",

    device: device ?? "",
    androidVersion: androidVersion ?? "",
    sdkInt: sdkInt ?? null,
    batteryLevel: batteryLevel ?? null,
    isCharging: isCharging ?? null,
    internetConnected: internetConnected ?? null,
    networkType: networkType ?? null,
    simProvider: simProvider ?? null,
    signalStrength: signalStrength ?? null,
    appVersion: appVersion ?? null,
    uptimeSeconds: uptimeSeconds ?? null,
    compatibilityMode: true,
  };

  console.log(metadata);
  const { data: gateway, error: gatewayError } = await supabase
    .from("tb_sms_gateway")
    .upsert(
      {
        gateway_code: gatewayCode,
        display_name:
          gatewayCode === "CitizenGateway01"
            ? "Citizen Gateway 01"
            : gatewayCode,
        operational_state: operationalState,
        last_heartbeat_at: now,
        local_queue_count: queueCount ?? 0,
        device_model: device ?? null,
        battery_level: batteryLevel ?? null,
        is_charging: isCharging ?? null,
        metadata,
        internet_available: internetConnected ?? null,
      },
      {
        onConflict: "gateway_code",
      }
    )
    .select("id")
    .single();

  if (gatewayError) throw gatewayError;

  const { data: existingCredential } = await supabase
    .from("tb_sms_gateway_credential")
    .select("gateway_id")
    .eq("gateway_id", gateway.id)
    .maybeSingle();

  if (!existingCredential) {
    const { error: credentialError } = await supabase
    .from("tb_sms_gateway_credential")
    .insert({
      gateway_id: gateway.id,
      credential_hash: crypto.randomUUID(),
      state: "active",
    });

  if (credentialError) throw credentialError;
  }

  

  const { error: heartbeatError } = await supabase
    .from("tb_sms_gateway_heartbeat")
    .insert({
      gateway_id: gateway.id,
      gateway_code: gatewayCode,
      reported_state: operationalState,
      local_queue_count: queueCount ?? 0,
      metadata,
    });

  if (heartbeatError) throw heartbeatError;

  return {
    persisted: true,
    gatewayId: gateway.id,
  };
}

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
   Backend Registration
=========================== */

app.post("/sms-gateways/register", async (req, res) => {
  try {
    const { gatewayCode } = req.body;

    if (!gatewayCode) {
      return res.status(400).json({
        error: "gatewayCode is required",
      });
    }

    let { data: gateway, error } = await supabase
      .from("tb_sms_gateway")
      .select("*")
      .eq("gateway_code", gatewayCode)
      .maybeSingle();

    if (error) throw error;

    if (!gateway) {
      const { data, error: insertError } = await supabase
        .from("tb_sms_gateway")
        .insert({
          gateway_code: gatewayCode,
        })
        .select()
        .single();

      if (insertError) throw insertError;

      gateway = data;
    }

    let { data: credential, error: credentialError } = await supabase
      .from("tb_sms_gateway_credential")
      .select("*")
      .eq("gateway_id", gateway.id)
      .maybeSingle();

    if (credentialError) throw credentialError;

    if (!credential) {
      const apiKey = crypto.randomUUID();

      const { data, error: insertCredentialError } = await supabase
        .from("tb_sms_gateway_credential")
        .insert({
          gateway_id: gateway.id,
          credential_hash: apiKey,
          state: "active",
        })
        .select()
        .single();

      if (insertCredentialError) throw insertCredentialError;

      credential = data;
    }

    res.json({
      apiKey: credential.credential_hash,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({
      error: "Registration failed",
    });
  }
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
  const auth = await authenticateGateway(req);

  if (
    !auth.gateway.is_enabled ||
    auth.gateway.approval_state !== "approved"
  ) {
    return res.status(403).json({
      success: false,
      error: "Gateway is not approved.",
    });
  }

  if (!auth.authenticated) {
    return res.status(401).json({
      success: false,
      error: auth.reason,
    });
  }
  const { channel, sender, message } = req.body;
  const source = channel || "SMS";

  if (!sender || !message) {
    return res.status(400).json({
      success: false,
      error: "sender and message are required.",
    });
  }

  const start = Date.now();
  console.log("[Latency] SMS received");

  let persistence = {
    stored: false,
    reason: "Not attempted.",
  };
  let replyMessage = null;
  let replyType = "none";

  if (isHelpMessage(message)) {
    return res.json({
      success: true,
      stored: false,
      inquiry: true,
      replyType: "format",
      replyMessage: buildFormatReply(),
    });
  }

  try {
    persistence = await createTicketFromSms({
      sender,
      message,
    });

    console.log(`[Latency] Complaint persisted (+${Date.now() - start} ms)`);
    console.log("[SMS Persistence]", persistence);
  } catch (err) {
    console.error("Supabase insert failed:", err.message);
    console.error("[SMS Persistence Error]", err);
    persistence = {
      stored: false,
      error: err.message,
    };
  }

  if (persistence.stored) {
    replyType = "success";
    replyMessage = buildSuccessReply(persistence.referenceNumber);
  } else if (persistence.invalidFormat) {
    replyType = "invalid_format";
    replyMessage = buildInvalidFormatReply(persistence.missing || []);
  } else {
    replyType = "failure";
    replyMessage = buildFailureReply();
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
    replyType,
    replyMessage,
  });
});

/* ===========================
   Heartbeat
=========================== */

app.post("/heartbeat", async (req, res) => {
  const auth = await authenticateGateway(req);

  if (!auth.authenticated) {
    return res.status(401).json({
      success: false,
      error: auth.reason,
    });
  }

  // Heartbeat is always allowed for authenticated gateways.
  // Approval/enabled state is returned to the gateway so it can
  // pause/resume itself automatically.

  const {
    gatewayId,
    status,
    queueCount,
    smsReceived,
    successfulUploads,
    failedUploads,
    lastSmsReceived,
    device,
    androidVersion,
    sdkInt,
    batteryLevel,
    isCharging,
    internetConnected,
    networkType,
    simProvider,
    signalStrength,
    appVersion,
    uptimeSeconds,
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

  console.log(`[Heartbeat] ${gatewayStatus.lastHeartbeat}`);
  console.log(req.body);

  let persistence = {
    persisted: false,
    reason: "Not attempted.",
  };

  try {
    persistence = await persistGatewayHeartbeat({
      gatewayId,
      status,
      queueCount,
      smsReceived,
      successfulUploads,
      failedUploads,
      lastSmsReceived,
      device,
      androidVersion,
      sdkInt,
      batteryLevel,
      isCharging,
      internetConnected,
      networkType,
      simProvider,
      signalStrength,
      appVersion,
      uptimeSeconds,
    });
  } catch (err) {
    persistence = {
      persisted: false,
      reason: isMissingSmsSchemaError(err)
        ? "SMS gateway tables are not available yet."
        : err.message,
    };

    console.error(err);
    console.warn("[Heartbeat persistence]", persistence.reason);
  }

  res.json({
    success: true,
    persistence,
    gateway: auth.gateway,
  });

});

app.get("/gateway-state", async (req, res) => {
  const auth = await authenticateGateway(req);

  if (!auth.authenticated) {
    return res.status(401).json({
      success: false,
      error: auth.reason,
    });
  }

  return res.json({
    success: true,
    gateway: auth.gateway,
  });
});

/* ===========================
   Gateway Status
=========================== */

app.get("/gateway-status", (req, res) => {
  res.json(gatewayStatus);
});

/* ===========================
   SMS Gateway Management
=========================== */

app.get("/sms-gateways", async (req, res) => {
  if (!supabase) {
    return res.json({
      success: true,
      setupRequired: true,
      reason: "Supabase env is not configured.",
      gateways: [],
      globalSettings: null,
    });

  }

  try {
    const [
      { data: gateways, error: gatewaysError },
      { data: globalSettings, error: globalSettingsError },
      { data: gatewaySettings, error: gatewaySettingsError },
    ] = await Promise.all([
      supabase
        .from("tb_sms_gateway")
        .select("*")
        .order("created_at", { ascending: true }),

      supabase
        .from("tb_sms_global_setting")
        .select("*")
        .maybeSingle(),

      supabase
        .from("tb_sms_gateway_setting")
        .select("*"),
    ]);

    const firstError =
      gatewaysError || globalSettingsError || gatewaySettingsError;

    if (firstError) {
      if (isMissingSmsSchemaError(firstError)) {
        return res.json({
          success: true,
          setupRequired: true,
          reason: "SMS gateway tables are not available yet.",
          gateways: [],
          globalSettings: null,
        });
      }

      throw firstError;
    }

    const settingsByGatewayId = new Map(
      (gatewaySettings || []).map((setting) => [
        String(setting.gateway_id),
        setting,
      ])
    );

    const managedGateways = (gateways || []).map((gateway) => ({
      ...gateway,
      settings:
        settingsByGatewayId.get(String(gateway.id)) || null,
    }));

    return res.json({
      success: true,
      setupRequired: false,
      gateways: managedGateways,
      globalSettings: globalSettings || null,
    });
  } catch (err) {
    console.error(
      "SMS gateway management read failed:",
      err.message
    );

    return res.status(500).json({
      success: false,
      setupRequired: false,
      error: err.message,
      gateways: [],
      globalSettings: null,
    });
  }
});

app.post("/sms-gateways/:id/approve", async (req, res) => {
  if (!supabase) {
    return res.status(500).json({
      success: false,
      error: "Supabase is not configured.",
    });
  }

  try {
    const { error } = await supabase
      .from("tb_sms_gateway")
      .update({
        approval_state: "approved",
      })
      .eq("id", req.params.id);

    if (error) throw error;

    res.json({
      success: true,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.post("/sms-gateways/:id/reject", async (req, res) => {
  console.log("[Gateway] Reject route hit");
  if (!supabase) {
    return res.status(500).json({
      success: false,
      error: "Supabase is not configured.",
    });
  }

  try {
    const { error } = await supabase
      .from("tb_sms_gateway")
      .update({
        approval_state: "rejected",
      })
      .eq("id", req.params.id);

    if (error) throw error;

    return res.json({
      success: true,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.post("/sms-gateways/:id/enable", async (req, res) => {
  if (!supabase) {
    return res.status(500).json({
      success: false,
      error: "Supabase is not configured.",
    });
  }

  try {
    const { error } = await supabase
      .from("tb_sms_gateway")
      .update({
        is_enabled: true,
      })
      .eq("id", req.params.id);

    if (error) throw error;

    return res.json({
      success: true,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.post("/sms-gateways/:id/disable", async (req, res) => {
  if (!supabase) {
    return res.status(500).json({
      success: false,
      error: "Supabase is not configured.",
    });
  }

  try {
    const { error } = await supabase
      .from("tb_sms_gateway")
      .update({
        is_enabled: false,
      })
      .eq("id", req.params.id);

    if (error) throw error;

    return res.json({
      success: true,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.post("/sms-gateways/:id/pause", async (req, res) => {
  if (!supabase) {
    return res.status(500).json({
      success: false,
      error: "Supabase is not configured.",
    });
  }

  try {
    const { error } = await supabase
      .from("tb_sms_gateway")
      .update({
        is_paused: true,
      })
      .eq("id", req.params.id);

    if (error) throw error;

    return res.json({
      success: true,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.post("/sms-gateways/:id/resume", async (req, res) => {
  if (!supabase) {
    return res.status(500).json({
      success: false,
      error: "Supabase is not configured.",
    });
  }

  try {
    const { error } = await supabase
      .from("tb_sms_gateway")
      .update({
        is_paused: false,
      })
      .eq("id", req.params.id);

    if (error) throw error;

    return res.json({
      success: true,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.post("/sms-gateways/:id/role", async (req, res) => {
  if (!supabase) {
    return res.status(500).json({
      success: false,
      error: "Supabase is not configured.",
    });
  }

  try {
    const { role } = req.body;

    const { error } = await supabase
      .from("tb_sms_gateway")
      .update({ role })
      .eq("id", req.params.id);

    if (error) throw error;

    return res.json({
      success: true,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.get("/sms-blacklist", async (req, res) => {
  if (!supabase) {
    return res.status(500).json({
      success: false,
      error: "Supabase is not configured.",
    });
  }

  try {
    const { data, error } = await supabase
      .from("tb_sms_blacklist")
      .select("*")
      .order("created_at", {
        ascending: false,
      });

    if (error) throw error;

    res.json(data);
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.post("/sms-blacklist", async (req, res) => {
  if (!supabase) {
    return res.status(500).json({
      success: false,
      error: "Supabase is not configured.",
    });
  }

  try {
    const { phone_number, reason } = req.body;

    if (!phone_number) {
      return res.status(400).json({
        success: false,
        error: "phone_number is required.",
      });
    }

    const { data, error } = await supabase
      .from("tb_sms_blacklist")
      .insert({
        phone_number: normalizePhoneNumber(phone_number),
        reason: reason || null,
        is_active: true,
      })
      .select()
      .single();

    if (error) throw error;

    res.json({
      success: true,
      blacklist: data,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.patch("/sms-blacklist/:id", async (req, res) => {
  if (!supabase) {
    return res.status(500).json({
      success: false,
      error: "Supabase is not configured.",
    });
  }

  try {
    const { is_active } = req.body;

    const { data, error } = await supabase
      .from("tb_sms_blacklist")
      .update({
        is_active,
      })
      .eq("id", req.params.id)
      .select()
      .single();

    if (error) throw error;

    res.json({
      success: true,
      blacklist: data,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.delete("/sms-blacklist/:id", async (req, res) => {
  if (!supabase) {
    return res.status(500).json({
      success: false,
      error: "Supabase is not configured.",
    });
  }

  try {
    const { error } = await supabase
      .from("tb_sms_blacklist")
      .delete()
      .eq("id", req.params.id);

    if (error) throw error;

    res.json({
      success: true,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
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
    ticketView: TICKET_VIEW,
    outboundQueueSize: readOutboundQueue().filter(
      (job) => job.state === "pending" || job.state === "failed"
    ).length,
  });
});

/* ===========================
   Ticket Status Notifications
=========================== */

app.post("/ticket-status-webhook", async (req, res) => {
  console.log("[Status Webhook]", JSON.stringify(req.body, null, 2));
  if (!requireSecret(req, res, STATUS_WEBHOOK_SECRET, "x-status-webhook-secret")) {
    return;
  }

  try {
    const payload = req.body?.record ? req.body : { record: req.body };
    const record = payload.record || {};
    const oldRecord = payload.old_record || payload.oldRecord || {};
    const ticketId = record.id || payload.ticket_id || payload.ticketId;
    const newStatus = record.status || payload.new_status || payload.newStatus;
    const oldStatus = oldRecord.status || payload.old_status || payload.oldStatus;

    if (!ticketId || !newStatus) {
      return res.status(400).json({
        success: false,
        error: "ticket id and new status are required.",
      });
    }

    if (oldStatus && oldStatus === newStatus) {
      return res.json({
        success: true,
        ignored: true,
        reason: "Status did not change.",
      });
    }

    const ticket = await getTicketForNotification(ticketId);

    if (!ticket?.complainant_contact_number) {
      return res.json({
        success: true,
        queued: false,
        reason: "No complainant contact number found.",
      });
    }

    const eventKey =
      payload.event_id ||
      payload.eventId ||
      `${ticketId}:${oldStatus || "unknown"}:${newStatus}`;
    const message = buildStatusReply({
      status: newStatus,
      referenceNumber: ticket.reference_number,
      departmentName: ticket.department_name,
    });

    const { created, job } = createOutboundSmsJob({
      ticketId,
      referenceNumber: ticket.reference_number,
      phone: ticket.complainant_contact_number,
      message,
      status: newStatus,
      eventKey,
    });

    res.json({
      success: true,
      queued: created,
      duplicate: !created,
      jobId: job.id,
    });
  } catch (err) {
    console.error("Status webhook failed:", err.message);
    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.post("/ticket-activity-webhook", async (req, res) => {
  console.log(
    "[Activity Webhook]",
    JSON.stringify(req.body, null, 2)
  );

  if (
    !requireSecret(
      req,
      res,
      STATUS_WEBHOOK_SECRET,
      "x-status-webhook-secret"
    )
  ) {
    return;
  }

  try {
    const payload = req.body?.record
      ? req.body
      : { record: req.body };

    const record = payload.record || {};

    if (!record.ticket_id) {
      return res.status(400).json({
        success: false,
        error: "ticket_id is required.",
      });
    }

    if (!record.is_public) {
      return res.json({
        success: true,
        ignored: true,
        reason: "Internal activity.",
      });
    }

    const ticket = await getTicketForNotification(
      record.ticket_id
    );

    if (!ticket?.complainant_contact_number) {
      return res.json({
        success: true,
        queued: false,
        reason: "No complainant contact number found.",
      });
    }

    const eventKey =
      payload.event_id ||
      payload.eventId ||
      `activity:${record.id}`;

    return res.json({
      success: true,
      queued: false,
      reason: "Activity SMS disabled.",
    });

    res.json({
      success: true,
      queued: created,
      duplicate: !created,
      jobId: job.id,
    });
  } catch (err) {
    console.error(
      "Activity webhook failed:",
      err.message
    );

    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.get("/outbound-sms/next", async (req, res) => {
  console.log("[Outbound Poll]", new Date().toISOString());

  const auth = await authenticateGateway(req);
  const gateway = auth.gateway;

  if (
    !gateway.is_enabled ||
    gateway.approval_state !== "approved" ||
    gateway.is_paused
  ) {
    return res.json({
      success: true,
      job: null,
    });
  }

  if (!auth.authenticated) {
    return res.status(401).json({
      success: false,
      error: auth.reason,
    });
  }

  console.log("[Gateway Role]", gateway.role);
  console.log("[Gateway Enabled]", gateway.is_enabled);
  console.log("[Gateway Paused]", gateway.is_paused);
  console.log("[Gateway Approval]", gateway.approval_state);

  const queue = readOutboundQueue();
  const now = new Date().toISOString();
  for (const job of queue) {
    if (
      job.state === "processing" &&
      job.assignedAt &&
      Date.now() - new Date(job.assignedAt).getTime() >
        OUTBOUND_JOB_TIMEOUT_MS
    ) {
      job.state = "failed";
      job.assignedGateway = null;
      job.assignedAt = null;
    }
  }
  writeOutboundQueue(queue);

  const canSend =
  gateway.role === "hybrid" ||
  gateway.role === "outgoing_only";

  if (!canSend) {
    return res.json({
      success: true,
      job: null,
    });
  }

  const eligibleJobs = getEligibleJobs(
    queue,
    gateway.gateway_code
  );

  const index =
  eligibleJobs.length > 0
    ? queue.findIndex((job) => job.id === eligibleJobs[0].id)
    : -1;

  if (index === -1) {
  console.log("[Outbound Job] None");

  return res.json({
      success: true,
      job: null,
    });
  }

  queue[index].state = "processing";
  queue[index].assignedGateway = gateway.gateway_code;
  queue[index].assignedAt = now;
  queue[index].attempts = (queue[index].attempts || 0) + 1;
  queue[index].updatedAt = now;

  console.log(
    `[Latency] Job claimed (+${Date.now() - new Date(queue[index].createdAt).getTime()} ms)`
  );
  console.log("[Outbound Job]", queue[index]);

  writeOutboundQueue(queue);

  res.json({
    success: true,
    job: queue[index],
  });
});

app.post("/outbound-sms/:id/result", async (req, res) => {
  const auth = await authenticateGateway(req);

  if (!auth.authenticated) {
    return res.status(401).json({
      success: false,
      error: auth.reason,
    });
  }

  const queue = readOutboundQueue();
  const index = queue.findIndex((job) => job.id === req.params.id);

  if (index === -1) {
    return res.status(404).json({
      success: false,
      error: "Outbound SMS job not found.",
    });
  }

  const sent = req.body?.sent === true;
  queue[index].state = sent ? "sent" : "failed";
  queue[index].error = sent ? null : req.body?.error || "Unknown send failure.";
  queue[index].sentAt = sent ? new Date().toISOString() : queue[index].sentAt;
  queue[index].updatedAt = new Date().toISOString();

  console.log(
    `[Latency] Total (+${Date.now() - new Date(queue[index].createdAt).getTime()} ms)`
  );
  writeOutboundQueue(queue);

  res.json({
    success: true,
    job: queue[index],
  });
});


app.post("/request-resolution-otp", async (req, res) => {
  try {
    const { ticketId } = req.body;

    if (!ticketId) {
      return res.status(400).json({
        success: false,
        error: "ticketId is required.",
      });
    }

    const { data: ticket, error: ticketError } = await supabase
      .from(TICKET_VIEW)
      .select("complainant_id, complainant_contact_number")
      .eq("id", ticketId)
      .single();

    if (ticketError) throw ticketError;

    if (!ticket?.complainant_contact_number) {
      return res.status(404).json({
        success: false,
        error: "Complainant contact number not found.",
      });
    }

    const { data: otpData, error: otpError } = await supabase.rpc(
      "otp_create",
      {
        payload: {
          contact_number: ticket.complainant_contact_number,
        },
      }
    );

    if (otpError) throw otpError;

    const otp = Array.isArray(otpData) ? otpData[0] : otpData;

    await axios.post(`http://localhost:${PORT}/send-otp`, {
      phone: ticket.complainant_contact_number,
      otp: otp.otp_code,
    });

    return res.json({
      success: true,
    });
  } catch (err) {
    console.error(err);

    return res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.post("/verify-resolution-otp", async (req, res) => {
  try {
    const { ticketId, otp } = req.body;

    if (!ticketId || !otp) {
      return res.status(400).json({
        success: false,
        error: "ticketId and otp are required.",
      });
    }

    const { data: ticket, error: ticketError } = await supabase
      .from(TICKET_VIEW)
      .select("complainant_contact_number")
      .eq("id", ticketId)
      .single();

    if (ticketError) throw ticketError;

    const { error: otpError } = await supabase.rpc("otp_verify", {
      payload: {
        contact_number: ticket.complainant_contact_number,
        otp_code: otp,
      },
    });

    if (otpError) {
      return res.status(400).json({
        success: false,
        error: "Invalid or expired OTP.",
      });
    }

    const { error: acceptError } = await supabase.rpc("resolution_accept", {
      payload: {
        id: ticketId,
        description: "Resolution confirmed by complainant via OTP.",
      },
    });

    if (acceptError) throw acceptError;

    return res.json({
      success: true,
    });
  } catch (err) {
    console.error(err);

    return res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

/* ===========================
   Send SMS
=========================== */

app.post("/send-otp", (req, res) => {
  const { phone, otp } = req.body;
  console.log("[OTP] Creating job", { phone, otp });

  const { job } = createOutboundSmsJob({
    ticketId: null,
    referenceNumber: null,
    phone,
    message: `Your Citizen Helpdesk OTP is ${otp}`,
    status: "otp",
    eventKey: `otp:${phone}:${otp}`,
  });

  console.log("[OTP] Created job", job);

  res.json({
    success: true,
    jobId: job.id,
  });
});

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
