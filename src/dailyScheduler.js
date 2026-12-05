require("dotenv").config();
const cron = require("node-cron");
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
const SLOT_LIMIT = 5;
const TEAM_LINE = "Team Muhammad Digital Pro";
const OPT_OUT_LINE = "if you want to silent this message in future then reply Unsubscribe";
const SCANNER_INFO = process.env.UPI_SCANNER_INFO || "UPI / Scanner detail apne .env ya Render ENV mein UPI_SCANNER_INFO set karein";
function formatFooter() {
  return `${TEAM_LINE}\n\n\n${OPT_OUT_LINE}`;
}
function makeOutreachMessage(lead, index = 0) {
  const businessName = lead.businessName || "aapki business";
  const category = lead.category || "business";
  if (index % 2 === 0) {
    return (
      `Namaste ${businessName} team, main ${TEAM_LINE} se baat kar raha hoon. ` +
      `Aapke ${category} business ki listing dekhi aur laga ki ek proper website se aapke inquiries aur trust dono kaafi badh sakte hain. ` +
      `Hum ₹14,999 mein complete website banakar dete hain (free Netlify link, custom domain client ka alag, 2 saal mein 12 updates, uske baad ₹500/update).\n\n` +
      `Kya main aapko sample layout ya package details bhejoon? Reply karein:\n` +
      `1 — Sample layout dekhne ke liye\n` +
      `2 — Package details ke liye\n\n` +
      `${formatFooter()}`
    );
  }
  return (
    `Hello ${businessName} team! Humein aapki profile achhi lagi — aapka ${category} ka kaam kaafi promising lag raha hai, ` +
    `bas ek clean aur modern website ki kami mehsoos hui jisse naye customers aasani se aapki services dekh sakein. ` +
    `Hum ₹14,999 mein complete website banakar dete hain (free Netlify link, custom domain client ka alag, 2 saal mein 12 updates, uske baad ₹500/update).\n\n` +
    `Sample layout chahiye ya package details? Reply karein:\n` +
    `1 — Sample layout dekhne ke liye\n` +
    `2 — Package details ke liye\n\n` +
    `${formatFooter()}`
  );
}
async function sendViaBridgeOrLog(phone, text) {
  const bridgeUrl = process.env.WP_BRIDGE_URL;
  if (bridgeUrl) {
    try {
      const res = await fetch(bridgeUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: phone, message: text, senderTeam: TEAM_LINE }),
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
    const ok = await sendViaBridgeOrLog(lead.phone, makeOutreachMessage(lead, count));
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
  TEAM_LINE,
  OPT_OUT_LINE,
  formatFooter,
  SCANNER_INFO,
};