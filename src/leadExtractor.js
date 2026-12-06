require("dotenv").config();
const cron = require("node-cron");
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
const DAILY_EXTRACT_TARGET = Number(process.env.DAILY_EXTRACT_TARGET || 50);
const OVERPASS_ENDPOINTS = [
  "https://lz4.overpass-api.de/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const SEARCH_QUERIES = [
  'node["amenity"~"clinic|doctors|dentist|pharmacy"](22.96,72.50,23.08,72.65);',
  'node["shop"~"beauty|hairdresser|optician|chemist|electronics|clothes"](22.96,72.50,23.08,72.65);',
  'node["office"](22.96,72.50,23.08,72.65);',
];
function cleanIndianPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  return "";
}
async function fetchOverpass(queryBlock) {
  const overpassQuery = `[out:json][timeout:15];(${queryBlock});out tags;`;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "MDP-Autopilot-PC/1.0",
        },
        body: `data=${encodeURIComponent(overpassQuery)}`,
        signal: AbortSignal.timeout(25000),
      });
      const rawText = await res.text();
      if (!res.ok) {
        console.error(`Overpass HTTP ${res.status} (${url})`);
        continue;
      }
      if (!rawText.trim().startsWith("{")) {
        console.error(`Overpass non-JSON response (${url}): ${rawText.slice(0, 60).replace(/\s+/g, " ")}`);
        continue;
      }
      return JSON.parse(rawText);
    } catch (err) {
      console.error(`Overpass error (${url}):`, err.message);
    }
  }
  return { elements: [] };
}
async function extractFiftyNoWebsiteLeads() {
  let savedCount = 0;
  for (const queryBlock of SEARCH_QUERIES) {
    if (savedCount >= DAILY_EXTRACT_TARGET) break;
    const data = await fetchOverpass(queryBlock);
    for (const el of data.elements || []) {
      if (savedCount >= DAILY_EXTRACT_TARGET) break;
      const tags = el.tags || {};
      const name = (tags.name || "").trim();
      if (!name) continue;
      const website = (tags.website || tags["contact:website"] || tags.url || "").trim();
      if (website) continue;
      const rawPhone =
        tags.phone ||
        tags["contact:phone"] ||
        tags["contact:whatsapp"] ||
        tags["contact:mobile"] ||
        "";
      const phone = cleanIndianPhone(rawPhone);
      if (!phone) continue;
      const isProtected = await prisma.protectedContact.findUnique({ where: { phone } });
      if (isProtected) continue;
      const existing = await prisma.lead.findUnique({ where: { phone } });
      if (existing) continue;
      await prisma.lead.create({
        data: {
          businessName: name,
          phone,
          category: tags.amenity || tags.shop || tags.office || "Local Business",
          city: tags["addr:city"] || "Ahmedabad",
          hasWebsite: false,
          label: "Queued",
        },
      });
      savedCount++;
    }
  }
  console.log(`Extractor done: ${savedCount}/${DAILY_EXTRACT_TARGET} No-Website leads saved.`);
  return savedCount;
}
if (require.main === module) {
  extractFiftyNoWebsiteLeads()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
} else {
  cron.schedule("0 9 * * *", () => {
    extractFiftyNoWebsiteLeads().catch(console.error);
  }, { timezone: "Asia/Kolkata" });
}
module.exports = { extractFiftyNoWebsiteLeads };