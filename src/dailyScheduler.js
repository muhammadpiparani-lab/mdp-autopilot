require("dotenv").config();
const cron = require("node-cron");
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
const SLOT_LIMIT = 5;
const FOOTER_TEXT = "Team Muhammad Digital Pro .   if you want to silent this message in future then reply Unsubscribe";
const SCANNER_INFO = process.env.UPI_SCANNER_INFO || "UPI / Scanner detail apne .env ya Render ENV mein UPI_SCANNER_INFO set karein";
function makeOutreachMessage(lead) {
  return (
    `Namaste ${lead.businessName} team, main Team Muhammad Digital Pro se baat kar rahi hoon. ` +
    `Aapke ${lead.category} business ke liye website link nahi dikhi. Hum ₹14,999 mein complete website banakar dete hain ` +
    `(free Netlify link, custom domain client ka alag, 2 saal mein 12 updates, uske baad ₹500/update).\n\n` +
    `Reply karein:\n` +
    `1 — Sample layout dekhne ke liye\n` +
    `2 — Package details ke liye\n\n` +
    `${FOOTER_TEXT}`
  );
}
async function sendViaBridgeOrLog(phone, text) {
  const bridgeUrl = process.env.WP_BRIDGE_URL;
  if (bridgeUrl) {
    try {
      const res = await fetch(bridgeUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: phone, message: text, senderTeam: "Team Muhammad Digital Pro" }),
      });
      if (!res.ok) {
        console.error(`Bridge send failed for +${phone}: HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (err) {
      console.error(`Bridge error for +${phone}:`, err.message);
      return false;
    }
  }
  console.log(`[QUEUED/LOGGED -> +${phone}]: ${text.split("\n")[0]}`);
  return true;
}
async function runSlotBatch(slotName = "MORNING", limit = SLOT_LIMIT) {
  const normalizedSlot = String(slotName || "MORNING").toUpperCase();
  const protectedList = await prisma.protectedContact.findMany({ select: { phone: true } });
  const protectedSet = new Set(protectedList.map((p) => p.phone));
  const leads = await prisma.lead.findMany({
    where: {
      hasWebsite: false,
      label: "Queued",
      unsubscribed: false,
    },
    orderBy: { createdAt: "asc" },
    take: limit * 2,
  });
  let count = 0;
  for (const lead of leads) {
    if (count >= limit) break;
    if (protectedSet.has(lead.phone)) continue;
    const ok = await sendViaBridgeOrLog(lead.phone, makeOutreachMessage(lead));
    if (ok) {
      await prisma.lead.update({
        where: { id: lead.id },
        data: {
          label: "Contacted",
          outreachSlot: normalizedSlot,
          sentAt: new Date(),
        },
      });
      count++;
    }
  }
  console.log(`Slot [${normalizedSlot}] outreach done: ${count}/${limit} processed.`);
  return count;
}
// 4 daily slots x 5 messages = 20 messages/day (IST / Asia/Kolkata)
cron.schedule("0 9 * * *", () => {
  runSlotBatch("MORNING", SLOT_LIMIT).catch(console.error);
}, { timezone: "Asia/Kolkata" });
cron.schedule("0 13 * * *", () => {
  runSlotBatch("AFTERNOON", SLOT_LIMIT).catch(console.error);
}, { timezone: "Asia/Kolkata" });
cron.schedule("0 17 * * *", () => {
  runSlotBatch("EVENING", SLOT_LIMIT).catch(console.error);
}, { timezone: "Asia/Kolkata" });
cron.schedule("0 21 * * *", () => {
  runSlotBatch("NIGHT", SLOT_LIMIT).catch(console.error);
}, { timezone: "Asia/Kolkata" });
module.exports = {
  runSlotBatch,
  runDailyBatch: () => runSlotBatch("MORNING", SLOT_LIMIT),
  SLOT_LIMIT,
  FOOTER_TEXT,
  SCANNER_INFO,
};
