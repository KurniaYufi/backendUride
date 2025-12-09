import express from "express";
import fetch from "node-fetch";
import base64 from "base-64";
import cors from "cors";
import dotenv from "dotenv";
import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";

dotenv.config();

const app = express();
app.use(cors());
// Middleware untuk parse JSON
app.use(express.json());

const MIDTRANS_SERVER_KEY = process.env.MIDTRANS_SERVER_KEY;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const PORT = process.env.PORT || 3000;

if (!MIDTRANS_SERVER_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error("Pastikan MIDTRANS_SERVER_KEY, SUPABASE_URL, dan SUPABASE_SERVICE_KEY ada di .env");
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

// ==================== CREATE TRANSACTION ====================
app.post("/create-transaction", async (req, res) => {
  const { totalFee, flutterOrderId } = req.body;
  if (!totalFee || !flutterOrderId) {
    return res.status(400).json({ error: "totalFee dan flutterOrderId diperlukan" });
  }

  // Buat ID sementara untuk Midtrans
  const midtransOrderId = Date.now().toString();

  const payload = {
    transaction_details: { order_id: midtransOrderId, gross_amount: totalFee },
  };

  try {
    // Request ke Midtrans Snap API
    const response = await fetch("https://app.sandbox.midtrans.com/snap/v1/transactions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Basic " + base64.encode(MIDTRANS_SERVER_KEY + ":"),
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json();

    // Update record di Supabase sesuai ID yang dikirim Flutter
    await supabase
      .from("orders")
      .update({
        midtrans_order_id: midtransOrderId,
        price: totalFee,
        paymentstatus: "pending",
        orderdate: new Date().toISOString()
      })
      .eq("id", flutterOrderId);

    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.toString() });
  }
});

// ==================== MIDTRANS WEBHOOK ====================
app.post("/midtrans-webhook", async (req, res) => {
  const payload = req.body;

  const orderId = payload.order_id;
  const statusCode = payload.status_code;
  const grossAmount = payload.gross_amount;
  const receivedSignature = payload.signature_key;

  // Validasi signature
  const data = orderId + statusCode + grossAmount + MIDTRANS_SERVER_KEY;
  const expectedSignature = crypto.createHash("sha512").update(data).digest("hex");

  if (expectedSignature !== receivedSignature) {
    console.log("Signature tidak valid!");
    return res.status(403).send("Signature mismatch");
  }

  let newStatus = "pending";
  if (payload.transaction_status === "capture" || payload.transaction_status === "settlement") {
    newStatus = "paid";
  } else if (payload.transaction_status === "cancel" || payload.transaction_status === "deny") {
    newStatus = "failed";
  }

  try {
    await supabase
      .from("orders")
      .update({ paymentstatus: newStatus })
      .eq("midtrans_order_id", orderId); // sekarang cocok dengan ID Midtrans

    console.log(`Order ${orderId} status updated to ${newStatus}`);
    res.status(200).send("OK");
  } catch (err) {
    console.error(err);
    res.status(500).send("Error updating order");
  }
});

app.listen(PORT, () => console.log(`Backend berjalan di http://localhost:${PORT}`));
