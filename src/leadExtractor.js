require("dotenv").config();
const cron = require("node-cron");
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
const DAILY_EXTRACT_TARGET = 50;
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
];
const SEARCH_QUERIES = [
  'nwr["amenity"~"clinic|doctors|dentist|hospital|pharmacy"](22.92,72.45,23.16,72.72);',
  'nwr["shop"~"beauty|hairdresser|optician|electronics|furniture|clothes|jewelry|chemist|supermarket"](22.92,72.45,23.16,72.72);',
  'nwr["office"](22.92,72.45,23.16,72.72);',
];
function cleanIndianPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`; return ""; }  async function queryOverpass(queryBlock) { const overpassQuery = `[out:json][timeout:30];(${queryBlock});out center tags;`;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "MDP-Autopilot/1.0",
        },
        body: `data=${encodeURIComponent(overpassQuery)}`,
      });
      if (response.ok) {
        return await response.json();
      }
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
    const data = await queryOverpass(queryBlock);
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
cron.schedule("0 9 * * *", () => {
  extractFiftyNoWebsiteLeads().catch(console.error);
}, { timezone: "Asia/Kolkata" });
module.exports = { extractFiftyNoWebsiteLeads };