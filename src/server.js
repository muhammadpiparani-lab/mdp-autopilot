require("dotenv").config();
const express = require("express");
const { PrismaClient } = require("@prisma/client");
const { extractFiftyNoWebsiteLeads } = require("./leadExtractor");
const { runSlotBatch, SLOT_LIMIT, FOOTER_TEXT, SCANNER_INFO } = require("./dailyScheduler");
const prisma = new PrismaClient();
const app = express();
app.use(express.json());
const digitsOnly = (v) => String(v || "").replace(/\D/g, "");
async function withDbRetry(fn, retries = 4, delayMs = 2000) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}
app.get("/", (req, res) => {
  res.json({
    status: "Muhammad Digital Pro Autopilot Running",
    teamName: "Team Muhammad Digital Pro",
    dailySchedule: "4 slots x 5 messages (20/day)",
  });
});
app.post("/api/protect", async (req, res) => {
  const clean = digitsOnly(req.body.phone);
  if (clean.length < 10) return res.status(400).json({ error: "Invalid phone" });
  const item = await withDbRetry(() =>
    prisma.protectedContact.upsert({
      where: { phone: clean },
      update: {},
      create: { phone: clean },
    })
  );
  res.status(201).json({ protected: item });
});
app.post("/api/reply", async (req, res) => {
  const clean = digitsOnly(req.body.from);
  const rawMessage = String(req.body.message || "").trim();
  const upper = rawMessage.toUpperCase();
  if (!clean) return res.json({ ignored: true, reason: "missing_sender" });
  const isPersonal = await withDbRetry(() =>
    prisma.protectedContact.findUnique({ where: { phone: clean } })
  );
  if (isPersonal) return res.json({ ignored: true, reason: "personal_protected_contact" });
  const lead = await withDbRetry(() =>
    prisma.lead.findUnique({ where: { phone: clean } })
  );
  if (!lead || !["Queued", "Contacted", "Hot Lead", "Advance Pending", "Order Closed"].includes(lead.label)) {
    return res.json({ ignored: true, reason: "not_a_labeled_b2b_lead" });
  }
  if (upper === "UNSUBSCRIBE" || upper === "STOP") {
    await withDbRetry(() =>
      prisma.lead.update({
        where: { phone: clean },
        data: { unsubscribed: true, label: "Unsubscribed" },
      })
    );
    return res.json({
      ok: true,
      status: "Unsubscribed",
      reply: "Aapka number future messages ke liye silent/unsubscribe kar diya gaya hai. Shukriya — Team Muhammad Digital Pro.",
    });
  }
  let nextStep = lead.chatStep || 0;
  let nextLabel = lead.label;
  let choice = lead.lastChoice;
  let infoObj = {};
  try {
    infoObj = lead.collectedInfo ? JSON.parse(lead.collectedInfo) : {};
  } catch {
    infoObj = {};
  }
  let reply = "";
  if (nextStep === 0) {
    if (upper === "1" || upper === "YES") {
      choice = "1";
    } else if (upper === "2" || upper === "PRICE") {
      choice = "2";
    }
    nextStep = 1;
    nextLabel = "Hot Lead";
    reply =
      `Namaste! Main Team Muhammad Digital Pro se baat kar rahi hoon.\n` +
      `Hum ₹14,999 mein complete website banakar dete hain (free Netlify link, custom domain client ka alag, 2 saal mein 12 updates, uske baad ₹500/update; pasand na aane par personal domain chhod kar template reuse kiya ja sakta hai).\n\n` +
      `Website banane ke liye pehle apna *Business Name* aur *City/Area* bata dein?\n\n${FOOTER_TEXT}`;
  } else if (nextStep === 1) {
    infoObj.businessAndCity = rawMessage;
    nextStep = 2;
    nextLabel = "Hot Lead";
    reply =
      `Dhanyavaad! Note kar liya gaya hai.\n` +
      `Ab apni *Services / Products* aur *WhatsApp / Contact Number* share kar dein?\n\n${FOOTER_TEXT}`;
  } else if (nextStep === 2) {
    infoObj.servicesAndContact = rawMessage;
    nextStep = 3;
    nextLabel = "Hot Lead";
    reply =
      `Bahut badhiya! Agar aapke paas *Logo, Brand Colors, ya koi Reference Website link* hai toh woh bhej dein (agar nahi hai toh "None" likh dein).\n\n${FOOTER_TEXT}`;
  } else {
    infoObj.brandAndRef = rawMessage;
    nextStep = 4;
    nextLabel = "Advance Pending";
    reply =
      `Saari jaankari note ho chuki hai! Aapki test website aapko *Saturday 5 PM se Sunday 5 PM* ke beech mil jayegi.\n\n` +
      `Booking start karne ke liye *50% advance yaani ₹7,500* niche diye gaye scanner/payment detail par kar dijiye:\n` +
      `${SCANNER_INFO}\n\n` +
      `Payment ke baad screenshot bhej dein taaki Team Muhammad Digital Pro aapki website par kaam shuru kar sake.\n\n${FOOTER_TEXT}`;
  }
  const updated = await withDbRetry(() =>
    prisma.lead.update({
      where: { phone: clean },
      data: {
        chatStep: nextStep,
        label: nextLabel,
        lastChoice: choice,
        collectedInfo: JSON.stringify(infoObj),
      },
    })
  );
  res.json({
    ok: true,
    teamName: "Team Muhammad Digital Pro",
    status: updated.label,
    chatStep: updated.chatStep,
    reply,
  });
});
app.get("/api/hot-leads", async (req, res) => {
  const hotLeads = await withDbRetry(() =>
    prisma.lead.findMany({
      where: { label: { in: ["Hot Lead", "Advance Pending", "Order Closed"] } },
      orderBy: { updatedAt: "desc" },
    })
  );
  res.json({ hotLeads });
});
app.get("/api/analytics", async (req, res) => {
  const leads = await withDbRetry(() => prisma.lead.findMany());
  const bySlot = { MORNING: 0, AFTERNOON: 0, EVENING: 0, NIGHT: 0 };
  const byLabel = {};
  for (const l of leads) {
    if (l.outreachSlot && Object.prototype.hasOwnProperty.call(bySlot, l.outreachSlot)) {
      bySlot[l.outreachSlot]++;
    }
    byLabel[l.label] = (byLabel[l.label] || 0) + 1;
  }
  res.json({
    ok: true,
    totalLeads: leads.length,
    dailyTarget: SLOT_LIMIT * 4,
    slotWiseContacted: bySlot,
    statusBreakdown: byLabel,
  });
});
app.post("/api/extract-now", async (req, res) => {
  const extracted = await extractFiftyNoWebsiteLeads();
  res.json({ ok: true, extracted });
});
app.post("/api/run-now", async (req, res) => {
  const slot = req.body && req.body.slot ? String(req.body.slot).toUpperCase() : "MORNING";
  const sent = await runSlotBatch(slot, SLOT_LIMIT);
  res.json({ ok: true, slot, sent, limitPerSlot: SLOT_LIMIT });
});
const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`MDP Autopilot live on http://localhost:${PORT}`));
