require("dotenv").config();
const cron = require("node-cron");
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();
const DAILY_EXTRACT_TARGET = 50;

const SEARCH_QUERIES = [
  'node["amenity"~"clinic|doctors|dentist|hospital|pharmacy"](22.95,72.48,23.12,72.68);',
  'way["amenity"~"clinic|doctors|dentist|hospital|pharmacy"](22.95,72.48,23.12,72.68);',
  'node["shop"~"beauty|hairdresser|optician|electronics|furniture"](22.95,72.48,23.12,72.68);',
];

function cleanIndianPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return "";
}

async function extractFiftyNoWebsiteLeads() {
  let savedCount = 0;

  for (const queryBlock of SEARCH_QUERIES) {
    if (savedCount >= DAILY_EXTRACT_TARGET) break;

    const overpassQuery = `[out:json][timeout:25];(${queryBlock});out center tags;`;

    try {
      const response = await fetch("https://overpass-api.de/api/interpreter", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(overpassQuery)}`,
      });

      if (!response.ok) continue;
      const data = await response.json();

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
            category: tags.amenity || tags.shop || "Local Business",
            city: tags["addr:city"] || "Ahmedabad",
            hasWebsite: false,
            label: "Queued",
          },
        });

        savedCount++;
      }
    } catch (err) {
      console.error("Overpass fetch error:", err.message);
    }
  }

  console.log(`Extractor done: ${savedCount}/${DAILY_EXTRACT_TARGET} No-Website leads saved.`);
  return savedCount;
}

cron.schedule("0 9 * * *", () => {
  extractFiftyNoWebsiteLeads().catch(console.error);
});

module.exports = { extractFiftyNoWebsiteLeads };