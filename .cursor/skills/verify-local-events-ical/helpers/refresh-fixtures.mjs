#!/usr/bin/env node
// Re-download the Beukenlaan 25 nl page and the 1703EZ/1 error response.
// The Worker never fetches /en/. After this, re-run the feed check and
// replace the golden .ics files if the normalized calendars changed.
// node .cursor/skills/verify-local-events-ical/helpers/refresh-fixtures.mjs

import { writeFileSync } from "node:fs";
import {
  errorFixtureName,
  fixtureFile,
  houseNumber,
  missingHouseNumber,
  missingPostCode,
  nlFixtureName,
  postCode,
} from "./fixtures.mjs";

const url = `https://www.mijnafvalwijzer.nl/nl/${postCode}/${houseNumber}/`;
const tagPattern = /<(\/?)(div|p)\b([^>]*)>/gi;

const extractPickups = (html, open) => {
  tagPattern.lastIndex = open.index + open[0].length;
  let depth = 1;
  const pickups = [];

  for (let match = tagPattern.exec(html); match; match = tagPattern.exec(html)) {
    const closing = match[1] === "/";
    const tag = match[2].toLowerCase();
    const attrs = match[3];

    if (tag === "div") {
      if (closing) {
        depth -= 1;
        if (depth === 0) {
          break;
        }
      } else if (!attrs.trim().endsWith("/")) {
        depth += 1;
      }
      continue;
    }

    if (closing || depth < 1) {
      continue;
    }

    const classMatch = /class="([^"]*)"/i.exec(attrs);
    const type = classMatch?.[1].split(/\s+/)[0] ?? "";
    const end = html.indexOf("</p>", tagPattern.lastIndex);
    if (end === -1) {
      throw new Error("unclosed pickup paragraph");
    }

    const inner = html.slice(tagPattern.lastIndex, end);
    const dateMatch = /class="span-line-break"[^>]*>([^<]*)</i.exec(inner);
    const descriptionMatch = /class="afvaldescr[^"]*"[^>]*>([^<]*)</i.exec(inner);
    if (!type || !dateMatch) {
      throw new Error("pickup paragraph is missing a type or date");
    }

    pickups.push({
      type,
      dateLine: dateMatch[1].trim(),
      description: descriptionMatch?.[1].trim() ?? "",
    });
    tagPattern.lastIndex = end + 4;
  }

  if (pickups.length === 0) {
    throw new Error(`jaar-${open[1]} block has no pickup paragraphs`);
  }

  return pickups;
};

const extractYearBlocks = (html) => {
  const opens = [...html.matchAll(/<div[^>]*id="jaar-(\d{4})"[^>]*>/gi)];
  if (opens.length === 0) {
    throw new Error("page has no jaar block");
  }

  return opens.map((open) => ({
    pageYear: open[1],
    pickups: extractPickups(html, open),
  }));
};

const pickupLines = (yearId, pickups) => {
  const lines = [`<div id="jaar-${yearId}" class="ophaaldagen">`];
  for (const pickup of pickups) {
    lines.push(
      `<p class="${pickup.type}">`,
      `<span class="span-line-break">${pickup.dateLine}</span>`,
      "<br>",
      `<span class="afvaldescr">${pickup.description}</span>`,
      "</p>",
    );
  }
  lines.push("</div>");
  return lines;
};

const requestHeaders = {
  "Accept": "text/html",
  "Accept-Language": "nl",
  "User-Agent": "local-events-ical",
};

const captureMissingAddress = async () => {
  const missingUrl =
    `https://www.mijnafvalwijzer.nl/nl/${missingPostCode}/${missingHouseNumber}/`;
  const redirected = await fetch(missingUrl, {
    headers: requestHeaders,
    redirect: "manual",
  });
  if (redirected.status < 300 || redirected.status >= 400) {
    throw new Error(`${missingUrl} returned ${redirected.status}`);
  }

  const location = redirected.headers.get("location");
  const target = location ? new URL(location, missingUrl) : null;
  if (!target || target.pathname.replace(/\/+$/, "") !== "/error") {
    throw new Error(`${missingUrl} redirected to ${location}`);
  }

  const errorPage = await fetch(target, {
    headers: requestHeaders,
    redirect: "manual",
  });
  if (errorPage.status !== 404) {
    throw new Error(`${target.href} returned ${errorPage.status}`);
  }

  const bytes = Buffer.from(await errorPage.arrayBuffer());
  const file = fixtureFile(errorFixtureName);
  writeFileSync(file, bytes);
  console.log(`${file} ${bytes.length} bytes`);
};

const response = await fetch(url, {
  headers: requestHeaders,
  redirect: "follow",
});

if (!response.ok) {
  throw new Error(`${url} returned ${response.status}`);
}

const yearBlocks = extractYearBlocks(await response.text());
const capturedOn = new Date().toISOString().slice(0, 10);
const pageYears = yearBlocks.map(({ pageYear }) => pageYear).join(" and ");
const lines = [
  `<!-- Source: ${url} captured ${capturedOn}. Page years ${pageYears}. -->`,
  "<!-- Address: Stadsbedrijf, Beukenlaan 25, 1701 DA Heerhugowaard. -->",
  ...pickupLines("YEAR", yearBlocks[0].pickups),
];

if (yearBlocks[1]) {
  lines.push(...pickupLines("NEXT", yearBlocks[1].pickups));
}

lines.push("");
const file = fixtureFile(nlFixtureName);
writeFileSync(file, lines.join("\n"));
console.log(
  `${file} ${yearBlocks.map(({ pageYear, pickups }) => `${pickups.length} pickups ${pageYear}`).join(", ")}`,
);
console.log(
  "Re-run the feed check. If the normalized calendars differ, replace test/fixtures/afvalwijzer-1701DA-25.nl.ics and afvalwijzer-1701DA-25.en.ics. Keep the emitted UIDs.",
);
await captureMissingAddress();
