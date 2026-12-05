require("dotenv").config();
const cron = require("node-cron");
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();
const DAILY_LIMIT = 20;

function makeMessage(lead) {
  return (
    `Namaste ${lead.businessName} team, main Muhammad Piparani (Muhammad Digital Pro). ` +
    `Aapke ${lead.category} profile par website link nahi dikhi. Hum ₹14,999 mein complete website ` +
    `banakar dete hain (free Netlify link + 2 saal tak 12 updates, uske baad ₹500/update).\n\n` +
    `Reply karein:\n` +
    `1️⃣ YES — Sample layout dekhne ke liye\n` +
    `2️⃣ PRICE — Package details ke liye`
  );
}

async function sendMessage(phone, text) {
  console.log(`[AUTO-SENT -> +${phone}]: ${text.split("\n")[0]}`);
  return true;
}

async function runDailyBatch() {
  const protectedList = await prisma.protectedContact.findMany({ select: { phone: true } });
  const protectedSet = new Set(protectedList.map((p) => p.phone));

  const leads = await prisma.lead.findMany({
    where: { hasWebsite: false, label: "Queued" },
    orderBy: { createdAt: "asc" },
    take: DAILY_LIMIT * 2,
  });

  let count = 0;
  for (const lead of leads) {
    if (count >= DAILY_LIMIT) break;
    if (protectedSet.has(lead.phone)) continue;

    const ok = await sendMessage(lead.phone, makeMessage(lead));
    if (ok) {
      await prisma.lead.update({
        where: { id: lead.id },
        data: { label: "Lead", sentAt: new Date() },
      });
      count++;
    }
  }

  console.log(`Daily outreach done: ${count}/${DAILY_LIMIT} sent.`);
  return count;
}

cron.schedule("0 10 * * *", () => {
  runDailyBatch().catch(console.error);
});

module.exports = { runDailyBatch };