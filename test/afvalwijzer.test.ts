import { describe, expect, it } from "vitest";
import fixtureTemplate from "./fixtures/address.html?raw";
import errorPage from "./fixtures/afvalwijzer-1703EZ-1.error.html?raw";
import {
  parsePickupEvents,
  pickupEventFromParagraph,
} from "../src/eventSources/afvalwijzer/index.ts";
import { PickupEventType } from "../src/eventSources/afvalwijzer/types.ts";
import { AddressNotFound } from "../src/types.ts";

const year = new Date().getUTCFullYear().toString(10);

const fixtureHtml = (): string => fixtureTemplate.replaceAll("YEAR", year);

const isoDate = (date: Date): string => date.toISOString().slice(0, 10);

describe("Afvalwijzer parser", () => {
  it("reads pickup dates from the year section", async () => {
    const events = await parsePickupEvents(new Response(fixtureHtml()), year);

    expect(events.map(({ type, date }) => [type, isoDate(date)])).toEqual([
      [PickupEventType.Pmd, `${year}-01-09`],
      [PickupEventType.Restafval, `${year}-01-12`],
      [PickupEventType.Gft, `${year}-01-16`],
    ]);
  });

  it("reads next-year pickup dates from the same page", async () => {
    const nextYear = (Number(year) + 1).toString(10);
    const html = `${fixtureHtml()}
<div id="jaar-${nextYear}">
  <p class="gft">
    <span class="span-line-break">maandag 04 januari</span>
  </p>
</div>`;

    const events = await parsePickupEvents(new Response(html), year);

    expect(events.map(({ type, date }) => [type, isoDate(date)])).toEqual([
      [PickupEventType.Pmd, `${year}-01-09`],
      [PickupEventType.Restafval, `${year}-01-12`],
      [PickupEventType.Gft, `${year}-01-16`],
      [PickupEventType.Gft, `${nextYear}-01-04`],
    ]);
  });

  it("keeps current-year events when the next-year section is missing", async () => {
    const events = await parsePickupEvents(new Response(fixtureHtml()), year);

    expect(events).toHaveLength(3);
    expect(events.every(({ date }) => isoDate(date).startsWith(year))).toBe(
      true,
    );
  });

  it("dates a next-year pickup with that calendar year", async () => {
    const nextYear = (Number(year) + 1).toString(10);
    const html = `<div id="jaar-${nextYear}">
  <p class="gft">maandag 04 januari</p>
</div>`;

    const asNextYear = await parsePickupEvents(new Response(html), year);
    const asCurrentYear = await parsePickupEvents(new Response(html), nextYear);

    expect(asNextYear.map(({ date }) => isoDate(date))).toEqual([
      `${nextYear}-01-04`,
    ]);
    expect(asCurrentYear.map(({ date }) => isoDate(date))).toEqual([
      `${nextYear}-01-04`,
    ]);
  });

  it("serves next-year events when the current-year section is empty", async () => {
    const nextYear = (Number(year) + 1).toString(10);
    const html = `<div id="jaar-${year}"></div>
<div id="jaar-${nextYear}">
  <p class="pmd">dinsdag 05 januari</p>
</div>`;

    const events = await parsePickupEvents(new Response(html), year);

    expect(events.map(({ type, date }) => [type, isoDate(date)])).toEqual([
      [PickupEventType.Pmd, `${nextYear}-01-05`],
    ]);
  });

  it("maps a paragraph from its first class token and first line", () => {
    const event = pickupEventFromParagraph(
      {
        pickupType: "gft",
        text: "vrijdag 16 januari\nGroente-, fruit- en tuinafval",
      },
      year,
    );

    expect(event.type).toBe(PickupEventType.Gft);
    expect(isoDate(event.date)).toBe(`${year}-01-16`);
  });

  it("reports a year section with no pickup paragraphs as address not found", async () => {
    const html = `<div id="jaar-${year}"></div>`;

    await expect(parsePickupEvents(new Response(html), year)).rejects.toThrow(
      AddressNotFound,
    );
  });

  it("reports the stored Afvalwijzer error page as address not found", async () => {
    expect(errorPage).toContain("Pagina niet gevonden");

    await expect(parsePickupEvents(new Response(errorPage), year)).rejects
      .toThrow(AddressNotFound);
  });

  it("throws when the first class token is an unknown waste type", () => {
    expect(() =>
      pickupEventFromParagraph(
        { pickupType: "papier", text: "vrijdag 09 januari" },
        year,
      )
    ).toThrow("Unknown pickup type: papier");
  });
});
