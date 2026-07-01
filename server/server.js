const complaints = [];

const express = require("express");
const cors = require("cors");
const axios = require("axios");
require("dotenv").config();

const app = express();

const VERIFY_TOKEN = "citizenhelpdesk123";

app.use(cors());
app.use(express.json());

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

          complaints.push({
            source: "Messenger",
            sender: senderId,
            message: messageText,
            time: new Date().toLocaleTimeString(),
          });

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

app.post("/sms-webhook", (req, res) => {
  const { channel, sender, message } = req.body;

  complaints.push({
    source: channel || "SMS",
    sender,
    message,
    time: new Date().toLocaleTimeString(),
  });

  console.log("==============================");
  console.log("SMS RECEIVED");
  console.log(sender);
  console.log(message);
  console.log("==============================");

  res.json({
    success: true,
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

const PORT = 3001;

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});