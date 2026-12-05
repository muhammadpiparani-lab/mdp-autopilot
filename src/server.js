require("dotenv").config();
const express = require("express");
const { PrismaClient } = require("@prisma/client");
const { extractFiftyNoWebsiteLeads } = require("./leadExtractor");
const { runDailyBatch, B2B_WP_LABEL } = require("./dailyScheduler");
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
  res.json({ status: "Muhammad Digital Pro Autopilot Running", wpLabel: B2B_WP_LABEL });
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
  const text = String(req.body.message || "").trim().toUpperCase();
  if (!clean) return res.json({ ignored: true, reason: "missing_sender" });
  const isPersonal = await withDbRetry(() =>
    prisma.protectedContact.findUnique({ where: { phone: clean } })
  );
  if (isPersonal) return res.json({ ignored: true, reason: "personal_protected_contact" });
  const b2bLead = await withDbRetry(() =>
    prisma.lead.findUnique({ where: { phone: clean } })
  );
  if (!b2bLead || !["Leads", "Hot Lead", "Order Closed"].includes(b2bLead.label)) {
    return res.json({ ignored: true, reason: "not_a_labeled_b2b_lead" });
  }
  let reply = "Shukriya! Aapka message note kar liya gaya hai — Sunday review mein detail share ki jayegi.";
  let choice = null;
  if (text === "1" || text === "YES") {
    choice = "1";
    reply = "Shukriya! Muhammad Digital Pro ke under hum ₹14,999 mein complete website banate hain (free Netlify link + 2 saal mein 12 updates, uske baad ₹500/update). Apna business name aur services bhej dein taaki hum sample layout dikha sakein.";
  } else if (text === "2" || text === "PRICE") {
    choice = "2";
    reply = "Complete Website Package: ₹14,999\n• Free Netlify link (custom domain chahiye toh client khud pay karega)\n• 2 saal mein 12 free updates (uske baad ₹500/update)\n• Pasand na aane par personal domain chhod kar template aage reuse kiya ja sakta hai.\nKya aap sample layout dekhna chahenge?";
  }
  const updated = await withDbRetry(() =>
    prisma.lead.update({
      where: { phone: clean },
      data: { label: "Hot Lead", lastChoice: choice },
    })
  );
  res.json({ ok: true, wpLabel: B2B_WP_LABEL, status: updated.label, reply });
});
app.get("/api/hot-leads", async (req, res) => {
  const hotLeads = await withDbRetry(() =>
    prisma.lead.findMany({
      where: { label: "Hot Lead" },
      orderBy: { updatedAt: "desc" },
    })
  );
  res.json({ hotLeads });
});
app.post("/api/extract-now", async (req, res) => {
  const extracted = await extractFiftyNoWebsiteLeads();
  res.json({ ok: true, extracted });
});
app.post("/api/run-now", async (req, res) => {
  const sent = await runDailyBatch();
  res.json({ ok: true, sent, wpLabel: B2B_WP_LABEL });
});
const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`MDP Autopilot live on http://localhost:${PORT}`));
