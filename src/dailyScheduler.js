require("dotenv").config();
const cron = require("node-cron");
const { PrismaClient } = require("@prisma/client");
const { extractFiftyNoWebsiteLeads } = require("./leadExtractor");
const prisma = new PrismaClient();
const SLOT_LIMIT = 5;
const TEAM_LINE = "Team Muhammad Digital Pro";
const OPT_OUT_LINE = "Reply STOP to unsubscribe from future messages.";
const SCANNER_INFO = process.env.UPI_SCANNER_INFO || "UPI / Scanner detail apne .env ya Render ENV mein UPI_SCANNER_INFO set karein";
function isMobilePhone(phone) {
return /^91[6-9]\d{9}$/.test(String(phone || "").trim());
}
function formatFooter() {
return `${TEAM_LINE}\n${OPT_OUT_LINE}`;
}
function makeOutreachMessage(lead, index = 0) {
const businessName = lead.businessName || "aapki business";
const category = lead.category || "business";
if (index % 2 === 0) {
return (
`Namaste ${businessName} team, main ${TEAM_LINE} se baat kar raha hoon. ` +
`Aapka ${category} ka kaam dekha - local mein achhi demand hai, lekin bina website ke kaafi customers sirf search karke aage badh jaate hain. ` +
`Hum local businesses ke liye clean, mobile-friendly websites banate hain.\n\n` +
`Reply karein:\n` +
`1 - Sample layout dekhne ke liye\n` +
`2 - Quick call / demo ke liye\n` +
`STOP - Further messages band karne ke liye\n\n` +
`${formatFooter()}`
);
}
return (
`Hello ${businessName} team! Humein aapki profile achhi lagi - aapke ${category} business mein solid potential hai, ` +
`ek clean website lag jaaye toh naye clients ka trust turant banta hai.\n\n` +
`Kya aap ek sample dekhna chahenge? Reply karein:\n` +
`1 - Sample layout dekhne ke liye\n` +
`2 - Quick call / demo ke liye\n` +
`STOP - Further messages band karne ke liye\n\n` +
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
 body: JSON.stringify({ phone, message: text, senderTeam: TEAM_LINE }),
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
let leads = await prisma.lead.findMany({
where: {
hasWebsite: false,
label: "Queued",
unsubscribed: false,
},
orderBy: { createdAt: "asc" },
take: limit * 5,
});
let validLeads = leads.filter((l) => isMobilePhone(l.phone) && !protectedSet.has(l.phone));
if (validLeads.length < limit) {
await extractFiftyNoWebsiteLeads().catch(console.error);
leads = await prisma.lead.findMany({
where: {
 hasWebsite: false,
 label: "Queued",
 unsubscribed: false,
},
orderBy: { createdAt: "asc" },
take: limit * 5,
});
validLeads = leads.filter((l) => isMobilePhone(l.phone) && !protectedSet.has(l.phone));
}
let count = 0;
for (const lead of validLeads) {
if (count >= limit) break;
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
