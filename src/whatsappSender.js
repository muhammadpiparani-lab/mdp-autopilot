async function sendWhatsAppMessage(phone, message) {
  const cleanPhone = String(phone || "").replace(/\D/g, "");
  if (!cleanPhone || !message) {
    throw new Error("phone and message are required");
  }
  const bridgeUrl = process.env.WHATSAPP_BRIDGE_URL || "http://localhost:3005";
  const res = await fetch(`${bridgeUrl.replace(/\/$/, "")}/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: cleanPhone, message }),
  });
  const data = await res.json();
  if (!res.ok || data.ok === false) {
    throw new Error(data?.error || `Bridge HTTP ${res.status}`);
  }
  return { ok: true, provider: "local-bridge", data };
}
module.exports = { sendWhatsAppMessage };