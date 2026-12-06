require("dotenv").config();
const express = require("express");
const { PrismaClient } = require("@prisma/client");
const { extractFiftyNoWebsiteLeads } = require("./leadExtractor");
const scheduler = require("./dailyScheduler");
const prisma = new PrismaClient();
const app = express();
app.use(express.json());
const TEAM_LINE = scheduler.TEAM_LINE || "Team Muhammad Digital Pro";
const OPT_OUT_LINE = scheduler.OPT_OUT_LINE || "if you want to silent this message in future then reply Unsubscribe";
const SLOT_LIMIT = scheduler.SLOT_LIMIT || 5;
const SCANNER_INFO = process.env.UPI_SCANNER_INFO || scheduler.SCANNER_INFO || "UPI / Scanner detail apne .env ya Render ENV mein UPI_SCANNER_INFO set karein";
function formatFooter() {
  if (typeof scheduler.formatFooter === "function") return scheduler.formatFooter();
  return `${TEAM_LINE}\n\n\n${OPT_OUT_LINE}`;
}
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
function extractDetailsFromText(text, current = {}) {
  const updated = { ...current };
  const phoneMatch = text.match(/(?:\+?91[\s-]?)?([6-9]\d{9})/);
  if (phoneMatch && !updated.contact) {
    updated.contact = digitsOnly(phoneMatch[1] || phoneMatch[0]);
  }
  const bizMatch = text.match(/(?:business|shop|clinic|store|company|firm|hospital|centre|center)\s*(?:name)?\s*(?:is|:|-)?\s*([a-zA-Z0-9\s&.-]{2,40}?)(?=\s+(?:and|with|for|services?|products?|kaam)\b|$)/i);
  if (bizMatch && !updated.businessName) {
    updated.businessName = bizMatch[1].trim();
  }
  const serviceMatch = text.match(/(?:services?|products?|work|kaam)\s*(?:are|is|:|-)?\s*([a-zA-Z0-9,\s&.-]{3,70}?)(?=\s+(?:phone|number|contact|whatsapp|logo)\b|$)/i);
  if (serviceMatch && !updated.services) {
    updated.services = serviceMatch[1].trim();
  }
  if (text.length > 0) {
    updated.notes = current.notes ? `${current.notes} | ${text}` : text;
  }
  return updated;
}
function getMissingPrompt(info) {
  const missing = [];
  if (!info.businessName) missing.push("apna *Business Name*");
  if (!info.services) missing.push("aapki *Services / Products*");
  if (!info.contact) missing.push("best *WhatsApp / Contact Number*");
  if (missing.length > 0) {
    return (
      `Bilkul! Main ${TEAM_LINE} se baat kar raha hoon.\n` +
      `Aapki website ke liye mujhe ${missing.join(", ")} bata dein (agar logo/reference link bhi ho toh saath bhej dein).\n\n` +
      `${formatFooter()}`
    );
  }
  return (
    `Saari zaroori details note ho gayi hain! Aapki test website aapko *Saturday 5 PM se Sunday 5 PM* ke beech mil jayegi.\n\n` +
    `Kaam start karne ke liye *50% advance yaani â‚¹7,500* niche diye gaye scanner/payment detail par kar dijiye:\n` +
    `${SCANNER_INFO}\n\n` +
    `Payment ke baad screenshot bhej dein taaki ${TEAM_LINE} aapki website par kaam shuru kar sake.\n\n${formatFooter()}`
  );
}
app.get("/", (req, res) => {
  res.json({
    status: "Muhammad Digital Pro Autopilot Running",
    teamName: TEAM_LINE,
    dailySchedule: "4 slots x 5 messages (20/day)",
    chatMode: "dynamic_reply_driven",
  });
});
app.post("/api/protect", async (req, res) => {
  try {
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
  } catch (err) {
    console.error("/api/protect error:", err);
    res.status(500).json({ error: err.message });
  }
});
app.post("/api/reply", async (req, res) => {
  try {
    const clean = digitsOnly(req.body && req.body.from);
    const rawMessage = String((req.body && req.body.message) || "").trim();
    const lower = rawMessage.toLowerCase();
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
    if (lower === "unsubscribe" || lower === "stop") {
      await withDbRetry(() =>
        prisma.lead.update({
          where: { phone: clean },
          data: { unsubscribed: true, label: "Unsubscribed" },
        })
      );
      return res.json({
        ok: true,
        status: "Unsubscribed",
        reply: `Aapka number future messages ke liye silent/unsubscribe kar diya gaya hai.\n\n${formatFooter()}`,
      });
    }
    let infoObj = {};
    try {
      infoObj = lead.collectedInfo ? JSON.parse(lead.collectedInfo) : {};
    } catch {
      infoObj = {};
    }
    infoObj = extractDetailsFromText(rawMessage, infoObj);
    let nextLabel = lead.label === "Queued" || lead.label === "Contacted" ? "Hot Lead" : lead.label;
    let choice = lead.lastChoice;
    let reply = "";
    const asksPaymentOrAdvance = /\b(advance|7500|50%|scanner|qr|upi|pay|payment|saturday|sunday|ready|start)\b/i.test(lower);
    const asksPackageOrTerms = /\b(price|rate|cost|package|14999|domain|netlify|update|updates|500|reuse|template)\b/i.test(lower) || lower === "2";
    const asksSample = /\b(sample|demo|layout|design|preview|yes)\b/i.test(lower) || lower === "1";
    if (asksPaymentOrAdvance) {
      nextLabel = "Advance Pending";
      reply =
        `Aapki test website aapko *Saturday 5 PM se Sunday 5 PM* ke beech mil jayegi.\n\n` +
        `Booking confirm karne ke liye *50% advance yaani â‚¹7,500* niche diye gaye scanner/payment detail par kar dijiye:\n` +
        `${SCANNER_INFO}\n\n` +
        `Payment screenshot bhejte hi ${TEAM_LINE} kaam shuru kar degi.\n\n${formatFooter()}`;
    } else if (asksPackageOrTerms) {
      choice = "2";
      reply =
        `Complete Website Package: *â‚¹14,999*\n` +
        `â€¢ Free Netlify link/hosting (custom domain chahiye toh client khud pay karega)\n` +
        `â€¢ 2 saal mein 12 updates included, uske baad *â‚¹500/update*\n` +
        `â€¢ Pasand na aane par personal domain chhod kar template aage reuse kiya ja sakta hai.\n` +
        `â€¢ Test website *Saturday 5 PM se Sunday 5 PM* ke beech milti hai (50% advance = *â‚¹7,500*).\n\n` +
        `Kya aap sample/details aage badhana chahenge? Apna business name aur services share kar sakte hain.\n\n${formatFooter()}`;
    } else if (asksSample) {
      choice = "1";
      reply = getMissingPrompt(infoObj);
    } else {
      reply = getMissingPrompt(infoObj);
    }
    const updated = await withDbRetry(() =>
      prisma.lead.update({
        where: { phone: clean },
        data: {
          label: nextLabel,
          lastChoice: choice,
          collectedInfo: JSON.stringify(infoObj),
        },
      })
    );
    res.json({
      ok: true,
      teamName: TEAM_LINE,
      status: updated.label,
      collectedInfo: infoObj,
      reply,
    });
  } catch (err) {
    console.error("/api/reply error:", err);
    res.status(500).json({ error: err.message });
  }
});
app.get("/api/hot-leads", async (req, res) => {
  try {
    const hotLeads = await withDbRetry(() =>
      prisma.lead.findMany({
        where: { label: { in: ["Hot Lead", "Advance Pending", "Order Closed"] } },
        orderBy: { updatedAt: "desc" },
      })
    );
    res.json({ hotLeads });
  } catch (err) {
    console.error("/api/hot-leads error:", err);
    res.status(500).json({ error: err.message });
  }
});
app.get("/api/analytics", async (req, res) => {
  try {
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
  } catch (err) {
    console.error("/api/analytics error:", err);
    res.status(500).json({ error: err.message });
  }
});
app.post("/api/extract-now", async (req, res) => {
  try {
    const extracted = await extractFiftyNoWebsiteLeads();
    res.json({ ok: true, extracted });
  } catch (err) {
    console.error("/api/extract-now error:", err);
    res.status(500).json({ error: err.message });
  }
});
app.post("/api/run-now", async (req, res) => {
  try {
    const slot = req.body && req.body.slot ? String(req.body.slot).toUpperCase() : "MORNING";
    const sent = await scheduler.runSlotBatch(slot, SLOT_LIMIT);
    res.json({ ok: true, slot, sent, limitPerSlot: SLOT_LIMIT });
  } catch (err) {
    console.error("/api/run-now error:", err);
    res.status(500).json({ error: err.message });
  }
});
app.post("/api/leads", async (req, res) => {
  try {
    const items = Array.isArray(req.body.leads) ? req.body.leads : [req.body];
    let added = 0;
    for (const item of items) {
      const phone = digitsOnly(item && item.phone);
      const businessName = String((item && item.businessName) || "").trim();
      if (!phone || !businessName) continue;
      const isProtected = await withDbRetry(() => prisma.protectedContact.findUnique({ where: { phone } }));
      if (isProtected) continue;
      const existing = await withDbRetry(() => prisma.lead.findUnique({ where: { phone } }));
      if (existing) continue;
      await withDbRetry(() =>
        prisma.lead.create({
          data: {
            businessName,
            phone,
            category: String((item && item.category) || "Local Business"),
            city: String((item && item.city) || "Ahmedabad"),
            hasWebsite: false,
            label: "Queued",
          },
        })
      );
      added++;
    }
    res.status(201).json({ ok: true, added });
  } catch (err) {
    console.error("/api/leads error:", err);
    res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`MDP Autopilot live on http://localhost:${PORT}`));